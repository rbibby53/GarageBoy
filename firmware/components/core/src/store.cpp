#include "gb/store.h"

#include <dirent.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <cstdio>
#include <cstring>

namespace gb {

namespace {
// Written beside the target and renamed over it, so a file is either whole or absent.
bool write_file(const std::string& path, const std::string& data) {
  const std::string tmp = path + ".tmp";
  FILE* f = fopen(tmp.c_str(), "wb");
  if (!f) return false;
  bool ok = fwrite(data.data(), 1, data.size(), f) == data.size();
  ok = fflush(f) == 0 && ok;
  ok = fsync(fileno(f)) == 0 && ok;
  ok = fclose(f) == 0 && ok;
  if (ok) ok = rename(tmp.c_str(), path.c_str()) == 0;
  if (!ok) unlink(tmp.c_str());
  return ok;
}
bool read_file(const std::string& path, std::string& out) {
  FILE* f = fopen(path.c_str(), "rb");
  if (!f) return false;
  out.clear();
  char buf[512];
  size_t n;
  while ((n = fread(buf, 1, sizeof buf, f)) > 0) out.append(buf, n);
  const bool ok = !ferror(f);
  fclose(f);
  return ok;
}
bool ends_with(const std::string& s, const char* end) {
  const size_t n = strlen(end);
  return s.size() >= n && s.compare(s.size() - n, n, end) == 0;
}
}  // namespace

// ..."commands":[{"id":"12","do":"read"}]}   Written by GarageBoy itself, always in this shape.
std::vector<Command> parse_commands(const std::string& answer) {
  std::vector<Command> out;
  static const char kKey[] = "\"commands\":[";
  size_t at = answer.rfind(kKey);
  if (at == std::string::npos) return out;
  at += sizeof kKey - 1;
  while (at < answer.size() && answer[at] != ']') {
    char id[21], what[11];
    int used = 0;
    if (sscanf(answer.c_str() + at, "{\"id\":\"%20[0-9]\",\"do\":\"%10[a-z]\"}%n", id, what, &used) != 2 || !used) return {};
    out.push_back({id, what});
    at += static_cast<size_t>(used);
    if (at < answer.size() && answer[at] == ',') at++;
  }
  return out;
}

Store::Store(std::string dir, size_t max_files, size_t max_bytes) : dir_(std::move(dir)), max_files_(max_files), max_bytes_(max_bytes) {
  DIR* d = opendir(dir_.c_str());
  if (!d) return;
  std::vector<std::string> junk;
  while (const dirent* e = readdir(d)) {
    const std::string name = e->d_name;
    if (ends_with(name, ".tmp")) { junk.push_back(name); continue; }  // a write that never finished
    // 0000000012-c-<id>.json
    if (name.size() < 19 || !ends_with(name, ".json") || name[10] != '-' || name[12] != '-') continue;
    Entry x{static_cast<uint32_t>(strtoul(name.c_str(), nullptr, 10)), name[11], name.substr(13, name.size() - 18), 0};
    struct stat st;
    if (stat((dir_ + "/" + name).c_str(), &st) == 0) x.size = static_cast<size_t>(st.st_size);
    bytes_ += x.size;
    next_ = std::max(next_, x.seq + 1);
    entries_.push_back(x);
  }
  closedir(d);
  for (const auto& j : junk) unlink((dir_ + "/" + j).c_str());
  std::sort(entries_.begin(), entries_.end(), [](const Entry& a, const Entry& b) { return a.seq < b.seq; });
}

std::string Store::path(const Entry& e) const {
  char s[24];
  snprintf(s, sizeof s, "/%010lu-%c-", static_cast<unsigned long>(e.seq), e.kind);
  return dir_ + s + e.id + ".json";
}

void Store::drop(size_t i) {
  unlink(path(entries_[i]).c_str());
  bytes_ -= std::min(bytes_, entries_[i].size);
  entries_.erase(entries_.begin() + static_cast<long>(i));
}

bool Store::put(const Record& r) {
  std::lock_guard<std::recursive_mutex> l(lock_);
  // Full: the oldest recording goes first, being the biggest and least needed, then the oldest check or trip.
  // The result of clearing the codes goes last of all: it is the only record of something done to the car.
  while (!entries_.empty() && (entries_.size() >= max_files_ || bytes_ + r.json.size() > max_bytes_)) {
    auto it = std::find_if(entries_.begin(), entries_.end(), [](const Entry& e) { return e.kind == 'e'; });
    if (it == entries_.end()) it = std::find_if(entries_.begin(), entries_.end(), [](const Entry& e) { return e.kind != 'r'; });
    drop(it == entries_.end() ? 0 : static_cast<size_t>(it - entries_.begin()));
  }
  Entry e{next_++, r.kind, r.id, r.json.size()};
  if (!write_file(path(e), r.json)) return false;
  bytes_ += e.size;
  entries_.push_back(e);
  return true;
}

bool Store::checkpoint(const std::vector<Record>& records) {
  std::lock_guard<std::recursive_mutex> l(lock_);
  if (records.empty()) return true;
  std::string s;
  for (const auto& r : records) s += std::string(1, r.kind) + " " + r.id + " " + r.json + "\n";
  return write_file(dir_ + "/current", s);
}
void Store::clear_checkpoint() { std::lock_guard<std::recursive_mutex> l(lock_); unlink((dir_ + "/current").c_str()); }

size_t Store::recover() {
  std::lock_guard<std::recursive_mutex> l(lock_);
  std::string s;
  if (!read_file(dir_ + "/current", s)) return 0;
  size_t n = 0, pos = 0;
  bool all = true;
  while (pos < s.size()) {
    const size_t end = s.find('\n', pos), sp = s.find(' ', pos + 2);
    if (end == std::string::npos || sp == std::string::npos || sp > end) break;
    const Record r{s[pos], s.substr(pos + 2, sp - pos - 2), s.substr(sp + 1, end - sp - 1)};
    // Already queued if power went between queueing it and clearing the checkpoint.
    if (std::none_of(entries_.begin(), entries_.end(), [&](const Entry& e) { return e.id == r.id; })) {
      if (put(r)) n++; else all = false;
    }
    pos = end + 1;
  }
  if (all) clear_checkpoint();
  return n;
}

std::string Store::batch(const char* fw, std::vector<std::string>& ids, size_t max_records, int64_t now, size_t max_body, const std::string& vin) {
  std::lock_guard<std::recursive_mutex> l(lock_);
  ids.clear();
  std::string body = std::string("{\"v\":1,\"fw\":\"") + fw + "\",\"vin\":\"" + vin + "\",\"records\":[", one;
  for (size_t i = 0; i < entries_.size() && ids.size() < max_records;) {
    if (!ids.empty() && body.size() + entries_[i].size > max_body) break;
    if (!read_file(path(entries_[i]), one) || one.size() < 2 || one.back() != '}') { drop(i); continue; }  // damaged: it would sink the batch
    const size_t at = one.find("\"at\":\"");
    if (now && at != std::string::npos && at + 26 <= one.size() && one.compare(at + 6, 20, iso_time(now)) > 0) one.replace(at + 6, 20, iso_time(now));
    if (!ids.empty()) body += ",";
    body += one;
    ids.push_back(entries_[i].id);
    i++;
  }
  return ids.empty() ? "" : body + "]}";
}

size_t Store::settle(const std::vector<std::string>& ids, const std::string& answer) {
  std::lock_guard<std::recursive_mutex> l(lock_);
  const size_t results = answer.find("\"results\"");
  if (results == std::string::npos) return 0;
  size_t n = 0;
  for (const auto& id : ids) {
    // The ids are long and random, so finding one quoted in the results is proof enough.
    if (answer.find("\"" + id + "\"", results) == std::string::npos) continue;
    for (size_t i = 0; i < entries_.size(); i++) if (entries_[i].id == id) { drop(i); n++; break; }
  }
  return n;
}

}  // namespace gb
