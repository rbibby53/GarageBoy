// OBD-II over CAN (ISO 15765-4): asking questions and decoding the answers.
// No ESP32 code in this component, so it also builds and runs on a PC (see firmware/host).
#pragma once
#include <cmath>
#include <cstdint>
#include <map>
#include <set>
#include <string>
#include <vector>

namespace gb {

struct Frame {
  uint32_t id = 0;
  bool ext = false;  // 29-bit id
  uint8_t len = 0;
  uint8_t data[8] = {};
};

class CanBus {
 public:
  virtual ~CanBus() = default;
  virtual bool send(const Frame& f) = 0;                 // false if nobody acknowledged it
  virtual bool recv(Frame& f, uint32_t timeout_ms) = 0;  // false on timeout
  virtual uint32_t now_ms() = 0;
};

using Bytes = std::vector<uint8_t>;
struct Reply {
  uint32_t id;  // which control unit answered
  Bytes data;   // the message without the transport bytes, e.g. 41 0C 1A F8
};

// Which control unit to ask: the id it answers with, and for units that share one id an address in the first byte.
struct Unit {
  uint32_t reply_id = 0;  // 0: all of them
  int address = -1;
  uint32_t request_id = 0;  // where to ask; 0: 8 below the answer, as the standard has it
};

struct Readiness {
  bool mil = false;
  bool diesel = false;
  std::map<std::string, bool> monitors;  // only the ones this car has; true = finished
};

// ---- decoding (SAE J1979). `d` is the data after the mode and PID bytes. ----
// NAN when the PID is unknown or the data too short.
float decode_pid(uint8_t pid, const uint8_t* d, size_t n);
bool decode_readiness(const uint8_t* d, size_t n, Readiness& out);
std::string decode_dtc(uint8_t hi, uint8_t lo);
bool valid_vin(const std::string& vin);

enum class Cleared { kYes, kRefused, kNotNow };

class ObdClient {
 public:
  explicit ObdClient(CanBus& bus) : bus_(bus) {}

  // Finds out whether the car answers, and with which kind of id. Reads the list of supported PIDs.
  bool connect();
  bool connected() const { return ecu_ != 0; }
  bool extended() const { return ext_; }
  uint32_t ecu() const { return ecu_; }
  const std::set<uint8_t>& pids() const { return pids_; }
  bool supports(uint8_t pid) const { return pids_.count(pid) != 0; }

  // Raw data of a mode 01 PID from the engine computer; empty when there is no answer.
  Bytes read(uint8_t pid);
  float value(uint8_t pid);
  std::string vin();
  // Mode 03 (stored), 07 (pending) or 0A (permanent, cars from about 2010), from every control unit. False when the list may be
  // incomplete: a missing code would be taken for a repaired one.
  bool codes(uint8_t mode, std::vector<std::string>& out);
  // Misfires counted by the engine computer itself, from the standard's test results (mode 06, monitors A2 to
  // AD). How many cylinders it reports, 0 if it does not; then the counts of one, from 1.
  int misfire_cylinders();
  bool misfires(int cylinder, int& this_drive, int& ten_drives);
  // Freeze frame 0: the code it belongs to and the raw values of the given PIDs. False when the engine
  // computer did not answer; true with an empty code when it answered that it holds no frame.
  bool freeze(const std::vector<uint8_t>& pids, std::string& code, std::map<uint8_t, float>& values);

  // One request. Without a unit it asks every control unit and collects all answers.
  // Refuses anything but the services that only read.
  std::vector<Reply> ask(const Bytes& request, Unit to = {});

  // The one thing that changes the car: service 04 erases the codes, the freeze frame and the finished
  // self-tests. Sent only when the engine computer has just said that the car stands still with the engine
  // off, the one state in which the standard has every car accept it. kNotNow: it was not sent.
  // A stopped engine is not proof of that by itself (auto start-stop, a hybrid that is switched on): the
  // caller must also have seen the ignition go off and on again. See clear_codes() in drive.h.
  Cleared clear_codes();

 private:
  std::vector<Reply> exchange(const Bytes& request, Unit to);
  bool send_single(uint32_t id, const Bytes& payload, int address);
  uint32_t request_id(uint32_t reply_id, const Unit& unit) const;
  bool is_reply(const Frame& f) const;

  CanBus& bus_;
  bool ext_ = false;
  uint32_t ecu_ = 0;  // reply id of the engine computer
  std::set<uint8_t> pids_;
  std::map<uint8_t, std::set<uint32_t>> code_ecus_;  // who has answered mode 03 / 07 so far
};

}  // namespace gb
