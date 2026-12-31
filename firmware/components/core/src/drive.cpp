#include "gb/drive.h"

#include <algorithm>
#include <cstdio>
#include <ctime>

namespace gb {

namespace {
constexpr float kPreS = 120, kPostS = 60;
constexpr float kOverheatC = 115, kLowRunningV = 11.8f;
constexpr float kLowVoltsForS = 5;                  // starting a big load dips for a moment
constexpr float kMafToLitres = 1.0f / (14.7f * 745.0f);  // grams of air to litres of petrol; a diesel runs on far more air, so not for those
constexpr size_t kMaxRows = 280;                    // the server takes 300
// What the server takes; it refuses the whole check for one value outside. A sensor that is not there
// reads FF: 215 C outside, 429 million km on the odometer.
constexpr float kOutsideMinC = -60, kOutsideMaxC = 100;
constexpr double kOdometerMaxKm = 5e6;

// Round to `decimals` and drop trailing zeros; null for what is not known.
std::string num(double x, int decimals = 1) {
  if (std::isnan(x) || std::isinf(x)) return "null";
  char s[40];
  snprintf(s, sizeof s, "%.*f", decimals, x);
  std::string out = s;
  if (out.find('.') != std::string::npos) {
    while (out.back() == '0') out.pop_back();
    if (out.back() == '.') out.pop_back();
  }
  return out == "-0" ? "0" : out;
}
std::string head(const char* kind, const std::string& id, const std::string& vin, int64_t at) {
  return std::string("{\"id\":\"") + id + "\",\"kind\":\"" + kind + "\",\"vin\":\"" + vin + "\",\"at\":" + (at ? "\"" + iso_time(at) + "\"" : "null");
}
const std::map<uint8_t, const char*> kFreeze = {
    {0x04, "load"}, {0x05, "coolant_c"}, {0x06, "stft"}, {0x07, "ltft"}, {0x0C, "rpm"}, {0x0D, "speed_kmh"}, {0x0F, "intake_c"}, {0x10, "maf"}, {0x11, "throttle"}};
}  // namespace

const char* const Drive::kNames[kFields] = {"speed_kmh", "rpm", "load", "throttle", "maf", "coolant_c", "intake_c", "stft", "ltft", "volts", "fuel_level", "gearbox_c", "oil_c", "catalyst_c", "gear"};

std::string iso_time(int64_t unix_s) {
  const time_t t = static_cast<time_t>(unix_s);
  struct tm tm;
  gmtime_r(&t, &tm);
  char s[32];
  strftime(s, sizeof s, "%Y-%m-%dT%H:%M:%SZ", &tm);
  return s;
}

Drive::Drive(ObdClient& obd, Env env, float rest_volts, std::string fallback_vin)
    : obd_(obd), env_(std::move(env)), check_id_(env_.new_id()), trip_id_(env_.new_id()), rest_volts_(rest_volts) {
  std::fill(now_.v, now_.v + kFields, NAN);
  now_.t = 0;
  vin_ = obd_.vin();
  if (vin_.empty() && valid_vin(fallback_vin)) vin_ = fallback_vin;
  has_maf_ = obd_.supports(0x10);
  maker_.probe(obd_, vin_);
  cylinders_ = obd_.misfire_cylinders();
  diesel_ = obd_.value(0x51) == 4 || known_diesel(vin_);
  last_answer_at_ = env_.unix_time();
}

bool Drive::poll(uint8_t pid, Field f) {
  const float x = obd_.value(pid);
  now_.v[f] = x;  // an unanswered question is a gap, not a repeat of the last value
  return !std::isnan(x);
}

bool Drive::tick(float dt_s, float volts) {
  duration_ += dt_s;
  now_.t = duration_;
  const float before = now_.v[kSpeed];
  bool answered = poll(0x0D, kSpeed);
  answered |= poll(0x0C, kRpm);
  if (answered) {
    poll(0x04, kLoad);
    poll(0x11, kThrottle);
    poll(0x10, kMaf);
    now_.v[kGear] = maker_.read(obd_, Extra::kGear, extras_) ? extras_.gear : NAN;
    if (ticks_ % 10 == 0) {
      poll(0x05, kCoolant);
      poll(0x0F, kIntake);
      poll(0x06, kStft);
      poll(0x07, kLtft);
      if (maker_.read(obd_, Extra::kGearboxTemp, extras_)) now_.v[kGearbox] = extras_.gearbox_c, gearbox_max_ = std::fmax(gearbox_max_, extras_.gearbox_c);
      if (maker_.read(obd_, Extra::kOilTemp, extras_)) now_.v[kOil] = extras_.oil_c, oil_max_ = std::fmax(oil_max_, extras_.oil_c);
      else if (poll(0x5C, kOil)) oil_max_ = std::fmax(oil_max_, now_.v[kOil]);
      const float cat = std::fmax(obd_.value(0x3C), obd_.value(0x3D));  // the hotter bank
      now_.v[kCatalyst] = cat < 1300 ? cat : NAN;
      catalyst_max_ = std::fmax(catalyst_max_, now_.v[kCatalyst]);
    }
    if (ticks_ % 60 == 0) slow_poll();
    else if (before > 0 && now_.v[kSpeed] == 0) read_meter();  // this may be the last stop
    ticks_++;
    last_answer_at_ = env_.unix_time();
  } else {
    for (Field f : {kLoad, kThrottle, kMaf}) now_.v[f] = NAN;
  }
  now_.v[kVolts] = volts;

  const float speed = now_.v[kSpeed], maf = now_.v[kMaf], coolant = now_.v[kCoolant];
  if (!std::isnan(speed)) {
    distance_ += speed * dt_s / 3600.0f;
    if (speed == 0) idle_ += dt_s;
    max_speed_ = std::max(max_speed_, speed);
  }
  if (speed > 0 || now_.v[kRpm] > 0) ran_ = true;
  if (!std::isnan(maf)) fuel_ += maf * kMafToLitres * dt_s;
  if (!std::isnan(coolant)) coolant_max_ = std::isnan(coolant_max_) ? coolant : std::max(coolant_max_, coolant);
  if (answered && !std::isnan(volts)) run_volts_ = volts;

  ring_.push_back(now_);
  while (!ring_.empty() && ring_.front().t < duration_ - kPreS) ring_.pop_front();
  if (rec_) {
    rec_->rows.push_back(now_);
    if (duration_ - rec_->zero >= kPostS || rec_->rows.size() >= kMaxRows) end_recording();
  }

  if (coolant >= kOverheatC && fired_.insert("overheat").second) trigger("overheat", num(coolant) + " C");
  if (answered && now_.v[kRpm] > 0 && volts < kLowRunningV) {
    // Held for a few seconds, counted back through the ring.
    float since = duration_;
    for (auto it = ring_.rbegin(); it != ring_.rend() && it->v[kVolts] < kLowRunningV && it->v[kRpm] > 0; ++it) since = it->t;
    if (duration_ - since >= kLowVoltsForS && fired_.insert("voltage").second) trigger("voltage", num(volts, 2) + " V");
  }
  return answered;
}

void Drive::slow_poll() {
  poll(0x2F, kFuel);
  if (vin_.empty() && !(vin_ = obd_.vin()).empty()) maker_.probe(obd_, vin_), diesel_ |= known_diesel(vin_);
  if (ticks_ == 60) maker_.probe(obd_, vin_);  // units that were still starting up the first time
  for (Extra e : {Extra::kTank, Extra::kTires, Extra::kMisfires, Extra::kOilReset, Extra::kTireTemps, Extra::kOutside, Extra::kCabin, Extra::kAcPressure}) maker_.read(obd_, e, extras_);
  if (ticks_ == 60 && !cylinders_) cylinders_ = obd_.misfire_cylinders();
  read_misfires();
  if (const float c = obd_.value(0x46); c >= kOutsideMinC && c <= kOutsideMaxC) extras_.outside_c = c;
  if (const float km = obd_.value(0x21); !std::isnan(km)) light_km_ = km;
  read_meter();
  const Bytes ready = obd_.read(0x01);
  Readiness r;
  if (decode_readiness(ready.data(), ready.size(), r)) readiness_ = r, diesel_ |= r.diesel;

  std::vector<std::string> list;
  if (obd_.codes(0x0A, list)) permanent_ = list;
  if (obd_.codes(0x07, list)) { pending_ = list; pending_ok_ = true; }
  if (!obd_.codes(0x03, list)) return;
  stored_ = list;
  stored_ok_ = true;
  freeze_ok_ = true;
  if (!stored_.empty() && (freeze_code_.empty() || std::find(stored_.begin(), stored_.end(), freeze_code_) == stored_.end())) {
    std::vector<uint8_t> pids;
    for (const auto& p : kFreeze) pids.push_back(p.first);
    std::string code;
    std::map<uint8_t, float> values;
    freeze_ok_ = obd_.freeze(pids, code, values);
    if (freeze_ok_) { freeze_code_ = code; freeze_ = values; }
  }
  for (const auto& c : stored_) {
    if (known_.insert(c).second && baseline_) trigger("code", c);  // codes from before this drive are not news
  }
  baseline_ = true;
}

// The standard's counts, where the car has them, before the maker's own.
void Drive::read_misfires() {
  std::vector<int> now, ten;
  for (int c = 1; c <= cylinders_; c++) {
    int n = 0, avg = -1;
    if (!obd_.misfires(c, n, avg)) return;
    now.push_back(n);
    if (avg >= 0) ten.push_back(avg);
  }
  if (now.empty()) return;
  extras_.misfires = now;
  if (ten.size() == now.size()) misfires_ten_ = ten;
}

void Drive::read_meter() {
  if (obd_.supports(0xA6)) {
    const Bytes d = obd_.read(0xA6);
    const double km = d.size() >= 4 ? ((static_cast<uint32_t>(d[0]) << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) / 10.0 : NAN;
    if (km <= kOdometerMaxKm) odometer_km_ = km;
  } else if (maker_.read(obd_, Extra::kOdometer, extras_)) {
    odometer_km_ = extras_.odometer_km;
  }
  const float since = obd_.value(0x31);
  if (!std::isnan(since)) since_clear_km_ = since;
}

void Drive::trigger(const char* reason, const std::string& detail) {
  if (rec_) return;  // one at a time; the running one covers it
  rec_ = Recording{reason, detail, duration_, env_.unix_time(), {}};
  for (const Row& r : ring_) if (r.t >= duration_ - kPreS) rec_->rows.push_back(r);
}

void Drive::end_recording() {
  if (!rec_) return;
  Recording r = std::move(*rec_);
  rec_.reset();
  if (vin_.empty()) return;
  std::string s = head("event", env_.new_id(), vin_, r.at);
  const std::string id = s.substr(7, s.find('"', 7) - 7);
  s += ",\"reason\":\"" + std::string(r.reason) + "\",\"detail\":\"" + r.detail + "\",\"fields\":[\"t\"";
  // The maker's own only where the car has them.
  auto has = [&](int f) { return f == kGearbox ? maker_.has(Extra::kGearboxTemp) : f == kOil ? maker_.has(Extra::kOilTemp) || obd_.supports(0x5C)
    : f == kCatalyst ? obd_.supports(0x3C) || obd_.supports(0x3D) : f == kGear ? maker_.has(Extra::kGear) : true; };
  for (int f = 0; f < kFields; f++) if (has(f)) s += std::string(",\"") + kNames[f] + "\"";
  s += "],\"rows\":[";
  for (size_t i = 0; i < r.rows.size(); i++) {
    s += (i ? ",[" : "[") + num(r.rows[i].t - r.zero);
    for (int f = 0; f < kFields; f++) if (has(f)) s += "," + num(r.rows[i].v[f]);
    s += "]";
  }
  s += "]}";
  env_.emit({'e', id, std::move(s)});
}

void Drive::finish() { end_recording(); }

std::vector<Record> Drive::snapshot() {
  slow_poll();
  if (vin_.empty()) return {};
  const std::string id = env_.new_id();
  // Without the resting voltage: the check at the end of the drive has it, and twice would count as two mornings.
  return {{'c', id, check(id, NAN)}};
}

std::string Drive::check(const std::string& id, float rest_volts) const {
  std::string c = head("check", id, vin_, last_answer_at_);
  c += ",\"odometer_km\":" + num(odometer_km_) + ",\"since_clear_km\":" + num(since_clear_km_, 0);
  c += ",\"battery_rest_v\":" + num(rest_volts, 2) + ",\"battery_run_v\":" + num(run_volts_, 2) + ",\"readiness\":";
  if (readiness_) {
    c += std::string("{\"mil\":") + (readiness_->mil ? "true" : "false") + ",\"monitors\":{";
    bool first = true;
    for (const auto& m : readiness_->monitors) { c += (first ? "\"" : ",\"") + m.first + "\":" + (m.second ? "true" : "false"); first = false; }
    c += "}}";
  } else c += "null";
  c += ",\"codes\":";
  if (stored_ok_ && pending_ok_) {
    c += "[";
    bool first = true;
    auto add = [&](const std::string& code, const char* state, bool with_freeze) {
      c += std::string(first ? "" : ",") + "{\"code\":\"" + code + "\",\"state\":\"" + state + "\"";
      first = false;
      if (with_freeze && !freeze_.empty()) {
        c += ",\"freeze\":{";
        bool f1 = true;
        for (const auto& v : freeze_) { c += std::string(f1 ? "\"" : ",\"") + kFreeze.at(v.first) + "\":" + num(v.second); f1 = false; }
        c += "}";
      }
      c += "}";
    };
    for (const auto& x : stored_) add(x, "stored", x == freeze_code_);
    for (const auto& x : pending_) if (std::find(stored_.begin(), stored_.end(), x) == stored_.end()) add(x, "pending", false);
    c += "]";
  } else c += "null";  // not the same as none: the server would mark them all as gone
  std::string x;
  auto extra = [&](const char* name, const std::string& value) { x += (x.empty() ? "\"" : ",\"") + std::string(name) + "\":" + value; };
  if (!std::isnan(extras_.tank_l)) extra("tank_l", num(extras_.tank_l));
  if (!std::isnan(extras_.since_oil_reset_km)) extra("since_oil_reset_km", num(extras_.since_oil_reset_km, 0));
  if (!extras_.tires_bar.empty()) {
    std::string a;
    for (float b : extras_.tires_bar) a += (a.empty() ? "" : ",") + num(b, 2);
    extra("tires_bar", "[" + a + "]");
  }
  auto list = [&](const char* name, const std::vector<int>& v) {
    std::string a;
    for (int n : v) a += (a.empty() ? "" : ",") + std::to_string(n);
    if (!v.empty()) extra(name, "[" + a + "]");
  };
  list("misfires", extras_.misfires);
  list("misfires_ten", misfires_ten_);
  if (!extras_.tires_c.empty()) {
    std::string a;
    for (float t : extras_.tires_c) a += (a.empty() ? "" : ",") + num(t, 0);
    extra("tires_c", "[" + a + "]");
  }
  if (!std::isnan(extras_.outside_c)) extra("outside_c", num(extras_.outside_c));
  if (!std::isnan(extras_.cabin_c)) extra("cabin_c", num(extras_.cabin_c));
  if (!std::isnan(extras_.ac_kpa)) extra("ac_kpa", num(extras_.ac_kpa, 0));
  if (!std::isnan(light_km_)) extra("light_km", num(light_km_, 0));
  if (permanent_) {
    std::string a;
    for (const auto& p : *permanent_) a += (a.empty() ? "\"" : ",\"") + p + "\"";
    extra("permanent", "[" + a + "]");
  }
  if (!x.empty()) c += ",\"extra\":{" + x + "}";
  return c + "}";
}

std::vector<Record> Drive::summary() const {
  if (vin_.empty() || duration_ < 1) return {};
  std::string t = head("trip", trip_id_, vin_, last_answer_at_);
  t += ",\"duration_s\":" + num(duration_, 0) + ",\"distance_km\":" + num(distance_, 2) + ",\"idle_s\":" + num(std::min(idle_, duration_), 0);
  t += ",\"max_kmh\":" + num(max_speed_, 0) + ",\"fuel_l\":" + (has_maf_ && !diesel_ ? num(fuel_, 2) : "null") + ",\"coolant_max_c\":" + num(coolant_max_, 0);
  if (!std::isnan(gearbox_max_)) t += ",\"gearbox_max_c\":" + num(gearbox_max_, 0);
  if (!std::isnan(oil_max_)) t += ",\"oil_max_c\":" + num(oil_max_, 0);
  if (!std::isnan(catalyst_max_)) t += ",\"catalyst_max_c\":" + num(catalyst_max_, 0);
  t += "}";
  std::vector<Record> out{{'c', check_id_, check(check_id_, rest_volts_)}};
  if (distance_ >= 0.1f) out.push_back({'t', trip_id_, std::move(t)});  // warming up in the drive is not a trip
  return out;
}

std::vector<Record> clear_codes(ObdClient& obd, const Env& env, const std::string& vin, const std::string& command,
                                const std::function<void(uint32_t)>& wait_ms, const std::function<bool(const Record&)>& save) {
  if (!valid_vin(vin)) return {};
  bool codes = false;
  auto look = [&](std::vector<Record>& out, float* since) {
    Env quiet = env;
    quiet.emit = [](Record) {};
    Drive d(obd, quiet, NAN);  // no VIN to fall back on: it has to come from the car, now
    if (!d.tick(1, NAN) || d.vin() != vin || !d.codes_known() || d.rpm() != 0 || d.speed() != 0) return false;
    // Before clearing, the freeze frame too; afterwards it is gone and some cars are slow to say so.
    if (!since && !d.freeze_known()) return false;
    codes = d.has_codes();
    if (since) *since = d.since_clear_km();
    for (auto& r : d.summary()) out.push_back(std::move(r));
    return true;
  };
  std::vector<Record> out;
  if (!look(out, nullptr) || out.empty()) return {};
  // Stored for good before anything is erased: power may go at any moment.
  for (const auto& r : out) if (!save(r)) return {};
  if (!codes) return out;
  const Cleared done = obd.clear_codes();
  if (done == Cleared::kNotNow) return {};
  float since = NAN;
  std::vector<Record> after;
  for (int i = 0; i < 3 && after.empty(); i++) {  // some control units restart after this
    wait_ms(2000);
    look(after, &since);
  }
  // Some clear without answering in time.
  const bool gone = done == Cleared::kYes || (!after.empty() && !codes);
  const std::string id = env.new_id();
  out.push_back({'r', id, head("result", id, vin, env.unix_time()) + ",\"command\":\"" + command + "\",\"result\":\"" +
                              (gone ? "cleared" : "refused") + "\",\"since_clear_km\":" + num(since, 0) + "}"});
  save(out.back());
  for (auto& r : after) {
    save(r);
    out.push_back(std::move(r));
  }
  return out;
}

float RestVolts::value() const {
  const int have = static_cast<int>(std::min<uint32_t>(n, kSize));
  if (rested_s < kRestS || have < 5) return NAN;
  std::vector<float> s(v, v + have);
  std::sort(s.begin(), s.end());
  return s[static_cast<size_t>(have / 2)];
}

bool EndWatch::over(bool answered, float rpm, float speed, float volts, float dt_s) {
  silent_ = answered ? 0 : silent_ + dt_s;
  // A hybrid at a light has no rpm and no speed, but its 12 V supply stays up. A start-stop car at a light
  // has neither and its voltage drops, so that takes kStillS; only silence says for sure the ignition is off.
  const bool low = r_.has_sense && volts < r_.off_volts;
  const bool still = answered && !(rpm > 0) && !(speed > 0) && low;
  still_ = still ? still_ + dt_s : 0;
  // Five minutes of nothing at all: more likely a charger on a parked car than a hybrid at a light.
  parked_ = answered && !(rpm > 0) && !(speed > 0) ? parked_ + dt_s : 0;
  return silent_ >= kSilentS || still_ >= kStillS || parked_ >= kParkedS;
}

}  // namespace gb
