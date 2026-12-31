// One drive: samples the car once a second and turns it into the records GarageBoy takes
// (docs/obd-protocol.md): a check, a trip, and a recording around each fault.
#pragma once
#include <deque>
#include <functional>
#include <optional>

#include "gb/maker.h"

namespace gb {

struct Record {
  char kind;         // 'c'heck, 't'rip, 'e'vent or 'r'esult
  std::string id;
  std::string json;
};

struct Env {
  std::function<int64_t()> unix_time;    // seconds, or 0 while the clock is not set
  std::function<std::string()> new_id;   // random, 8 to 64 of [A-Za-z0-9_-]
  std::function<void(Record)> emit;      // a finished recording
};

class Drive {
 public:
  // rest_volts: battery before the engine ran, NAN if not known. vin: used only if the car does not give one.
  Drive(ObdClient& obd, Env env, float rest_volts, std::string fallback_vin = "");

  // Call about once a second while the engine runs. Returns false if the car did not answer.
  bool tick(float dt_s, float volts);
  // The check and trip as they stand now; same ids every time, so it doubles as a checkpoint.
  // Empty while there is no VIN to file them under.
  std::vector<Record> summary() const;
  // Reads everything again, right now, into a check of its own. Empty while there is no VIN.
  std::vector<Record> snapshot();
  void finish();  // closes a recording that is still running

  float rpm() const { return now_.v[kRpm]; }
  float speed() const { return now_.v[kSpeed]; }
  const std::string& vin() const { return vin_; }
  bool codes_known() const { return stored_ok_ && pending_ok_; }
  bool has_codes() const { return !stored_.empty() || !pending_.empty(); }
  // The engine computer answered for the freeze frame of its stored codes, if only to say it holds none.
  bool freeze_known() const { return freeze_ok_; }
  float since_clear_km() const { return since_clear_km_; }
  float seconds() const { return duration_; }
  bool ran() const { return ran_; }  // the engine has turned or the car has moved

 private:
  enum Field { kSpeed, kRpm, kLoad, kThrottle, kMaf, kCoolant, kIntake, kStft, kLtft, kVolts, kFuel, kGearbox, kOil, kCatalyst, kGear, kFields };
  struct Row { float t; float v[kFields]; };
  struct Recording { const char* reason; std::string detail; float zero; int64_t at; std::vector<Row> rows; };

  bool poll(uint8_t pid, Field f);
  void slow_poll();
  std::string check(const std::string& id, float rest_volts) const;
  void read_meter();
  void read_misfires();
  void trigger(const char* reason, const std::string& detail);
  void end_recording();
  static const char* const kNames[kFields];

  ObdClient& obd_;
  Env env_;
  std::string vin_, check_id_, trip_id_;
  int64_t last_answer_at_ = 0;
  uint32_t ticks_ = 0;
  Row now_;
  std::deque<Row> ring_;
  std::optional<Recording> rec_;

  // trip
  float duration_ = 0, distance_ = 0, idle_ = 0, max_speed_ = 0, fuel_ = 0, coolant_max_ = NAN;
  bool has_maf_ = false, ran_ = false;
  // check: the last good values
  float rest_volts_, run_volts_ = NAN;
  double odometer_km_ = NAN;
  float since_clear_km_ = NAN;
  std::optional<Readiness> readiness_;
  bool stored_ok_ = false, pending_ok_ = false, baseline_ = false, freeze_ok_ = false;
  std::vector<std::string> stored_, pending_;
  std::set<std::string> known_;
  std::set<std::string> fired_;
  Maker maker_;
  bool diesel_ = false;
  Extras extras_;
  float gearbox_max_ = NAN, oil_max_ = NAN, catalyst_max_ = NAN;
  int cylinders_ = 0;                  // that the standard misfire counts cover
  std::vector<int> misfires_ten_;      // average of the last ten drives, per cylinder
  float light_km_ = NAN;               // driven with the check engine light on
  std::optional<std::vector<std::string>> permanent_;
  std::string freeze_code_;
  std::map<uint8_t, float> freeze_;
};

// Clears the codes for a request from GarageBoy. Reads the codes and their freeze frame first and hands
// that check to `save`, which must put it where a power cut cannot reach it; only when save says yes does
// service 04 go out. Returns what was saved: a check from before, the result, a check from after.
// Just the check from before if the car has no stored or pending code: there is nothing to clear, and 04
// would only wipe the finished self-tests.
// Empty if this is not the moment: engine running, ignition off, codes or freeze frame not answered for,
// the check could not be saved, or another car. The car must report the VIN itself; one that does not
// cannot be told from another, so it is never cleared. Try again a little later.
// The caller must have seen the ignition go off and on again since the engine ran: rpm 0 and speed 0 are
// also what a start-stop car at a light and a hybrid that is switched on report.
std::vector<Record> clear_codes(ObdClient& obd, const Env& env, const std::string& vin, const std::string& command,
                                const std::function<void(uint32_t)>& wait_ms, const std::function<bool(const Record&)>& save);

std::string iso_time(int64_t unix_s);  // "2027-01-15T17:04:05Z"

// Is the engine (or a hybrid's drive system) on? Decides from the battery voltage alone whether it is
// all right to talk to the car at all, so a parked car is left asleep.
struct EngineRules {
  float on_volts = 13.2f;
  float off_volts = 13.0f;
  bool has_sense = true;  // false on a bench without the 12 V divider
};
inline bool may_ask(const EngineRules& r, float volts) { return !r.has_sense || volts >= r.on_volts; }

// Fed once a second during a drive; says when it is over.
class EndWatch {
 public:
  explicit EndWatch(EngineRules r) : r_(r) {}
  bool over(bool answered, float rpm, float speed, float volts, float dt_s);
  // The car has stopped answering: the ignition is off. The other endings leave that open.
  bool silent() const { return silent_ >= kSilentS; }

  static constexpr float kSilentS = 10;
  // Engine stopped, standing, battery not charging, yet the car still answers. A start-stop car at a long
  // light looks the same, so this waits longer than most lights last.
  static constexpr float kStillS = 120;
  static constexpr float kParkedS = 300;

 private:
  EngineRules r_;
  float silent_ = 0, still_ = 0, parked_ = 0;
};

// The battery voltage of a car that has been left alone. The median of the last readings, so a crank or
// an opened door does not count, and nothing until it has rested: right after a drive it still reads high.
// Plain data, so it can live in memory that survives deep sleep.
struct RestVolts {
  static constexpr int kSize = 31;
  static constexpr float kRestS = 3600;
  float v[kSize];
  uint32_t n;
  float rested_s;
  void reset() { n = 0; rested_s = 0; }
  void add(float volts, float dt_s) { v[n++ % kSize] = volts; rested_s += dt_s; }
  float value() const;
};

// When to ask the car again after it did not answer or turned out not to be running. A battery charger
// looks just like a running engine, and must not have the car woken up every few seconds.
struct Backoff {
  uint32_t fails;
  float wait_s;
  void reset() { fails = 0; wait_s = 0; }
  void failed() { wait_s = fails < 3 ? 10.0f : fails < 9 ? 60.0f * static_cast<float>(1u << (fails - 3)) : 3600.0f; if (fails < 9) fails++; }
  bool ready(float dt_s) { wait_s -= dt_s; return wait_s <= 0; }
};

}  // namespace gb
