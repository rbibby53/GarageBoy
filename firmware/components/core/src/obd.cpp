#include "gb/obd.h"

#include <algorithm>
#include <cstdio>
#include <cstring>

namespace gb {

namespace {
constexpr uint32_t kFunctional11 = 0x7DF, kFunctional29 = 0x18DB33F1;
constexpr uint32_t kFirstAnswerMs = 100;   // the standard allows a control unit 50 ms
constexpr uint32_t kNextFrameMs = 250;     // between frames of a long answer
constexpr uint32_t kPendingMs = 5000;      // after "please wait" (7F xx 78)
constexpr uint32_t kTotalMs = 10000;       // for one question, whatever the control units say; the watchdog allows 60 s
constexpr int kMaxFirstFrames = 16;        // long answers started per question; there are at most 8 control units
constexpr size_t kMaxMessage = 512;

// 01 to 0A are the standard ones (04 clears codes and 08 operates parts, so not those); 21 and 22 are "read data by identifier", which have no way to write.
bool read_only(uint8_t mode) { return mode == 0x01 || mode == 0x02 || mode == 0x03 || mode == 0x06 || mode == 0x07 || mode == 0x09 || mode == 0x0A || mode == 0x21 || mode == 0x22; }
}  // namespace

// ---- decoding ----------------------------------------------------------------

float decode_pid(uint8_t pid, const uint8_t* d, size_t n) {
  auto u16 = [&] { return static_cast<float>(d[0] * 256 + d[1]); };
  switch (pid) {
    case 0x04: case 0x11: case 0x2F: return n >= 1 ? d[0] * 100.0f / 255.0f : NAN;  // load, throttle, fuel level: %
    case 0x05: case 0x0F: case 0x46: case 0x5C: return n >= 1 ? d[0] - 40.0f : NAN;                       // coolant, intake air, outside air, engine oil: C
    case 0x06: case 0x07: return n >= 1 ? (d[0] - 128) * 100.0f / 128.0f : NAN;     // fuel trims: %
    case 0x0C: return n >= 2 ? u16() / 4.0f : NAN;                                  // rpm
    case 0x0D: return n >= 1 ? static_cast<float>(d[0]) : NAN;                      // km/h
    case 0x10: return n >= 2 ? u16() / 100.0f : NAN;                                // airflow: g/s
    case 0x21: case 0x31: return n >= 2 ? u16() : NAN;                              // km with the light on, km since codes were cleared
    case 0x3C: case 0x3D: return n >= 2 ? u16() / 10.0f - 40.0f : NAN;              // catalyst, bank 1 and 2: C
    case 0x51: return n >= 1 ? static_cast<float>(d[0]) : NAN;                      // kind of fuel; 4 is diesel
    default: return NAN;
  }
}

bool decode_readiness(const uint8_t* d, size_t n, Readiness& out) {
  if (n < 4) return false;
  static const char* const kAlways[3] = {"misfire", "fuel_system", "components"};
  static const char* const kSpark[8] = {"catalyst", "heated_catalyst", "evap", "secondary_air", nullptr, "o2_sensor", "o2_heater", "egr"};
  static const char* const kDiesel[8] = {"nmhc_catalyst", "nox", nullptr, "boost", nullptr, "exhaust_sensor", "pm_filter", "egr"};
  out.mil = d[0] & 0x80;
  out.diesel = d[1] & 0x08;
  out.monitors.clear();
  for (int i = 0; i < 3; i++) if (d[1] & (1 << i)) out.monitors[kAlways[i]] = !(d[1] & (1 << (i + 4)));
  const auto& names = d[1] & 0x08 ? kDiesel : kSpark;
  for (int i = 0; i < 8; i++) if (names[i] && d[2] & (1 << i)) out.monitors[names[i]] = !(d[3] & (1 << i));
  return true;
}

std::string decode_dtc(uint8_t hi, uint8_t lo) {
  char s[8];
  snprintf(s, sizeof s, "%c%d%X%02X", "PCBU"[hi >> 6], (hi >> 4) & 3, hi & 15, lo);
  return s;
}

bool valid_vin(const std::string& vin) {
  return vin.size() == 17 && std::all_of(vin.begin(), vin.end(), [](char c) {
    return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z' && c != 'I' && c != 'O' && c != 'Q');
  });
}

// ---- transport (ISO 15765-2) -------------------------------------------------

bool ObdClient::send_single(uint32_t id, const Bytes& payload, int address) {
  Frame f;
  f.id = id;
  f.ext = ext_;
  f.len = 8;
  uint8_t* p = f.data;
  if (address >= 0) *p++ = static_cast<uint8_t>(address);
  *p++ = static_cast<uint8_t>(payload.size());
  std::copy(payload.begin(), payload.end(), p);
  return bus_.send(f);
}

uint32_t ObdClient::request_id(uint32_t reply_id, const Unit& unit) const {
  if (unit.request_id) return unit.request_id;
  return ext_ ? 0x18DA00F1u | ((reply_id & 0xFF) << 8) : reply_id - 8;
}

bool ObdClient::is_reply(const Frame& f) const {
  if (f.ext != ext_ || f.len < 2) return false;
  return ext_ ? (f.id & 0xFFFFFF00u) == 0x18DAF100u : f.id >= 0x7E8 && f.id <= 0x7EF;
}

std::vector<Reply> ObdClient::ask(const Bytes& request, Unit unit) {
  return request.empty() || !read_only(request[0]) ? std::vector<Reply>{} : exchange(request, unit);
}

Cleared ObdClient::clear_codes() {
  if (!ecu_ || value(0x0C) != 0 || value(0x0D) != 0) return Cleared::kNotNow;  // no answer is NAN, so not 0 either
  for (const auto& r : exchange({0x04}, {})) if (r.id == ecu_) return Cleared::kYes;
  return Cleared::kRefused;
}

std::vector<Reply> ObdClient::exchange(const Bytes& request, Unit unit) {
  std::vector<Reply> done;
  const uint32_t to = unit.reply_id;
  const int skip = unit.address >= 0 ? 1 : 0;  // the address takes the first byte of every frame
  if (request.empty() || request.size() > 7u - static_cast<size_t>(skip) || (skip && !to) || (request[0] == 0x22 && request.size() != 3)) return done;
  const uint8_t mode = request[0];

  Frame f;
  for (int i = 0; i < 64 && bus_.recv(f, 0); i++) {}  // late answers to an earlier question
  if (!send_single(to ? request_id(to, unit) : ext_ ? kFunctional29 : kFunctional11, request, unit.address)) return done;

  struct Partial { size_t want; uint8_t next; Bytes data; uint32_t deadline; };
  std::map<uint32_t, Partial> parts;
  std::map<uint32_t, uint32_t> waiting;  // asked us to be patient, until when
  const uint32_t start = bus_.now_ms();
  int first_frames = 0;

  auto finish = [&](uint32_t id, Bytes data) {
    if (data.size() >= 3 && data[0] == 0x7F && data[1] == mode) {
      if (data[2] == 0x78) waiting[id] = bus_.now_ms() + kPendingMs;
      else waiting.erase(id);
      return;
    }
    // Must be the answer to this very question.
    if (data.empty() || data[0] != (mode | 0x40)) return;
    const size_t echo = mode == 0x22 ? 3 : std::min<size_t>(request.size(), 2);  // service 22 has two-byte identifiers
    if (data.size() < echo || !std::equal(request.begin() + 1, request.begin() + static_cast<long>(echo), data.begin() + 1)) return;
    waiting.erase(id);
    for (const auto& r : done) if (r.id == id) return;
    done.push_back({id, std::move(data)});
  };

  for (;;) {
    const uint32_t now = bus_.now_ms();
    // How much longer is anything still expected?
    int32_t left = static_cast<int32_t>(start + kFirstAnswerMs - now);
    for (auto it = parts.begin(); it != parts.end();) {
      const int32_t l = static_cast<int32_t>(it->second.deadline - now);
      if (l <= 0) { it = parts.erase(it); continue; }
      left = std::max(left, l);
      ++it;
    }
    for (const auto& w : waiting) left = std::max(left, static_cast<int32_t>(w.second - now));
    // A control unit that keeps saying "please wait", or keeps starting over, does not hold us for ever.
    left = std::min(left, static_cast<int32_t>(start + kTotalMs - now));
    if (left <= 0) break;
    if (!bus_.recv(f, static_cast<uint32_t>(left))) continue;
    if (to ? f.id != to || f.ext != ext_ : !is_reply(f)) continue;
    if (skip && f.data[0] != unit.address) continue;
    const uint8_t* b = f.data + skip;
    const int len = f.len - skip;
    if (len < 2) continue;

    const uint8_t kind = b[0] >> 4;
    if (kind == 0) {  // the whole message in one frame
      const int n = b[0] & 15;
      if (n >= 1 && n < len) finish(f.id, Bytes(b + 1, b + 1 + n));
    } else if (kind == 1 && f.len == 8) {  // first of several
      const size_t n = (b[0] & 15) * 256u + b[1];
      if (n < static_cast<size_t>(len) || n > kMaxMessage || ++first_frames > kMaxFirstFrames) continue;
      parts[f.id] = {n, 1, Bytes(b + 2, b + len), bus_.now_ms() + kNextFrameMs};
      Frame go;  // "send the rest, no pauses"
      go.id = request_id(f.id, unit);
      go.ext = ext_;
      go.len = 8;
      if (skip) go.data[0] = static_cast<uint8_t>(unit.address);
      go.data[skip] = 0x30;
      bus_.send(go);
    } else if (kind == 2) {
      auto it = parts.find(f.id);
      if (it == parts.end()) continue;
      Partial& p = it->second;
      if ((b[0] & 15) != p.next) { parts.erase(it); continue; }  // a frame went missing
      p.next = (p.next + 1) & 15;
      p.deadline = bus_.now_ms() + kNextFrameMs;
      for (int i = 1; i < len && p.data.size() < p.want; i++) p.data.push_back(b[i]);
      if (p.data.size() == p.want) {
        Bytes whole = std::move(p.data);
        parts.erase(it);
        finish(f.id, std::move(whole));
      }
    }
    if (to && (!done.empty() || (parts.empty() && waiting.empty() && b[1] == 0x7F))) break;
  }
  return done;
}

// ---- questions ---------------------------------------------------------------

bool ObdClient::connect() {
  ecu_ = 0;
  pids_.clear();
  code_ecus_.clear();
  std::vector<Reply> r;
  for (bool ext : {false, true}) {
    ext_ = ext;
    r = ask({0x01, 0x00});
    if (!r.empty()) break;
  }
  if (r.empty()) return false;
  // The engine computer is the lowest id: 7E8, or 18DAF110.
  uint32_t ecu = r[0].id;
  for (const auto& x : r) ecu = std::min(ecu, x.id);
  ecu_ = ecu;
  for (int base = 0; base <= 0xE0; base += 0x20) {
    const Bytes map = read(static_cast<uint8_t>(base));
    if (map.size() < 4) break;
    for (int i = 0; i < 32; i++) if (map[i / 8] & (0x80 >> (i % 8))) pids_.insert(static_cast<uint8_t>(base + i + 1));
    if (!(map[3] & 1)) break;
  }
  return true;
}

Bytes ObdClient::read(uint8_t pid) {
  if (!ecu_) return {};
  const auto r = ask({0x01, pid}, Unit{ecu_});
  return r.empty() ? Bytes{} : Bytes(r[0].data.begin() + 2, r[0].data.end());
}

float ObdClient::value(uint8_t pid) {
  if (!supports(pid)) return NAN;
  const Bytes d = read(pid);
  return decode_pid(pid, d.data(), d.size());
}

std::string ObdClient::vin() {
  for (const auto& r : ask({0x09, 0x02})) {
    // 49 02 01 and then 17 characters; some cars pad the front with zeros.
    std::string s;
    for (size_t i = 3; i < r.data.size(); i++) if (r.data[i] > ' ' && r.data[i] < 0x7F) s += static_cast<char>(r.data[i]);
    if (valid_vin(s)) return s;
  }
  return "";
}

bool ObdClient::codes(uint8_t mode, std::vector<std::string>& out) {
  out.clear();
  const auto replies = ask({mode});
  std::set<uint32_t> answered;
  for (const auto& r : replies) {
    const size_t count = r.data.size() > 1 ? r.data[1] : 0;
    if (r.data.size() < 2 + count * 2) continue;  // cut short
    answered.insert(r.id);
    for (size_t i = 0; i < count; i++) {
      const uint8_t hi = r.data[2 + i * 2], lo = r.data[3 + i * 2];
      const std::string code = decode_dtc(hi, lo);
      if ((hi || lo) && std::find(out.begin(), out.end(), code) == out.end()) out.push_back(code);
    }
  }
  auto& known = code_ecus_[mode];
  const bool complete = answered.count(ecu_) && std::includes(answered.begin(), answered.end(), known.begin(), known.end());
  known.insert(answered.begin(), answered.end());
  return complete;
}

int ObdClient::misfire_cylinders() {
  if (!ecu_) return 0;
  const auto r = ask({0x06, 0xA0}, Unit{ecu_});  // which of A1 to C0 there are; A1 is the engine as a whole
  if (r.empty() || r[0].data.size() < 6) return 0;
  int n = 0;
  while (n < 12 && r[0].data[2 + static_cast<size_t>((n + 1) / 8)] & (0x80 >> ((n + 1) % 8))) n++;
  return n;
}

bool ObdClient::misfires(int cylinder, int& this_drive, int& ten_drives) {
  if (!ecu_ || cylinder < 1 || cylinder > 12) return false;
  const uint8_t monitor = static_cast<uint8_t>(0xA1 + cylinder);
  const auto r = ask({0x06, monitor}, Unit{ecu_});
  if (r.empty()) return false;
  bool found = false;
  // 46, then for each test: monitor, test, unit, value, lowest, highest; the last three in two bytes.
  const Bytes& d = r[0].data;
  for (size_t i = 1; i + 9 <= d.size(); i += 9) {
    if (d[i] != monitor || d[i + 2] != 0x24) continue;  // 24: plain counts
    const int count = d[i + 3] * 256 + d[i + 4];
    if (d[i + 1] == 0x0C) this_drive = count, found = true;
    if (d[i + 1] == 0x0B) ten_drives = count;
  }
  return found;
}

bool ObdClient::freeze(const std::vector<uint8_t>& pids, std::string& code, std::map<uint8_t, float>& values) {
  values.clear();
  if (!ecu_) return false;
  const auto r = ask({0x02, 0x02, 0x00}, Unit{ecu_});  // 42 02 00 hi lo
  if (r.empty() || r[0].data.size() < 5) return false;
  code.clear();
  if (!(r[0].data[3] || r[0].data[4])) return true;  // it answered: no frame is held
  code = decode_dtc(r[0].data[3], r[0].data[4]);
  for (uint8_t pid : pids) {
    const auto v = ask({0x02, pid, 0x00}, Unit{ecu_});
    if (v.empty() || v[0].data.size() < 4) continue;
    const float x = decode_pid(pid, v[0].data.data() + 3, v[0].data.size() - 3);
    if (!std::isnan(x)) values[pid] = x;
  }
  return true;
}

}  // namespace gb
