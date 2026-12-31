// The queue of records waiting for home Wi-Fi: one small file each, so it survives a power cut.
// Plain C/POSIX file calls, which LittleFS on the ESP32 and a PC both provide.
#pragma once
#include <mutex>

#include "gb/drive.h"

namespace gb {

// What the owner asked for on the website, from GarageBoy's answer.
struct Command {
  std::string id;
  std::string what;  // "read" or "clear"
};
std::vector<Command> parse_commands(const std::string& answer);

// May be used from two tasks at once: one drives, the other uploads.
class Store {
 public:
  Store(std::string dir, size_t max_files = 1000, size_t max_bytes = 3 * 1024 * 1024);

  bool put(const Record& r);
  size_t count() const { std::lock_guard<std::recursive_mutex> l(lock_); return entries_.size(); }
  size_t bytes() const { std::lock_guard<std::recursive_mutex> l(lock_); return bytes_; }

  // The drive in progress. If power goes, recover() files the last checkpoint at the next start.
  bool checkpoint(const std::vector<Record>& records);
  void clear_checkpoint();
  size_t recover();

  // A request body with the oldest records, and the ids in it. Empty when there is nothing to send.
  // now: a trusted time, or 0. A record dated later than that was stamped by a clock that ran fast; the
  // server would refuse it, so it goes out dated now.
  std::string batch(const char* fw, std::vector<std::string>& ids, size_t max_records = 20, int64_t now = 0, size_t max_body = 48 * 1024, const std::string& vin = "");
  // Forgets the records the server answered for. Returns how many that was.
  size_t settle(const std::vector<std::string>& ids, const std::string& answer);

 private:
  mutable std::recursive_mutex lock_;
  struct Entry { uint32_t seq; char kind; std::string id; size_t size; };
  std::string path(const Entry& e) const;
  void drop(size_t i);
  std::string dir_;
  size_t max_files_, max_bytes_, bytes_ = 0;
  uint32_t next_ = 1;
  std::vector<Entry> entries_;  // oldest first
};

}  // namespace gb
