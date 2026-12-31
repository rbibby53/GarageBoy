// The dongle's own main program (main/main.cpp) on a PC: the drive loop, the check-ins during a drive, clearing
// codes, the back-off and the sleep cycle, against the simulated car of sim_can.h and a pretend GarageBoy.
// Time is simulated, so six hours on a battery charger take a moment. Run by ./run.sh, one scenario at a time.
// Not real here: the CAN controller (can.cpp), Wi-Fi and HTTPS (net.cpp), the ADC and sleep (board.cpp) and
// the stored settings (settings.cpp). Those still need the board.
#include <dirent.h>
#include <unistd.h>

#include <condition_variable>
#include <thread>

static const char* queue_dir;
#define GB_QUEUE_DIR queue_dir
bool stub_log = false;
#include "../main/main.cpp"
#include "sim_can.h"

// ---- simulated time, shared by the main task and the check-in task --------------------
// It moves only when every task is waiting, and then to the earliest moment one of them waits for.
namespace sim {
std::mutex m;
std::condition_variable cv;
std::atomic<int64_t> now_us{0};
int tasks = 1;
std::map<std::thread::id, int64_t> waiting;
void world(double t);  // called whenever time has moved
double t() { return static_cast<double>(now_us) / 1e6; }
void delay_ms(uint32_t ms) {
  std::unique_lock<std::mutex> l(m);
  const auto me = std::this_thread::get_id();
  const int64_t target = now_us + ms * 1000LL;
  waiting[me] = target;
  cv.notify_all();
  while (now_us < target) {
    if (static_cast<int>(waiting.size()) == tasks) {
      int64_t first = target;
      for (const auto& w : waiting) first = std::min(first, w.second);
      if (first == target) {
        now_us = target;
        world(t());
        cv.notify_all();
        break;
      }
    }
    cv.wait(l);
  }
  waiting.erase(me);
}
}  // namespace sim

// ---- the scenario ---------------------------------------------------------------------
static const std::function<bool(double)> kAlways = [](double) { return true; }, kNever = [](double) { return false; };
struct Scenario {
  bool sense = true;     // `set sense on`: the 12 V divider is fitted
  bool usb = false;      // a computer is attached
  bool gateway = false;  // `set gateway on`
  double end = 600;
  std::function<float(double)> volts = [](double) { return 12.6f; };
  std::function<bool(double)> ignition = kAlways;  // the control units answer and there is traffic on the bus
  std::function<bool(double)> wifi = kNever;       // home network in reach
  std::function<bool(double)> server = kAlways;    // GarageBoy answers
  std::function<bool(double)> wanted = kNever;     // the website lists a request to clear the codes
  std::function<void(double, SimCar&)> car = [](double, SimCar&) {};
  std::function<uint32_t(double)> slow_ms = [](double) { return 0; };  // how long the car takes over each question
  std::function<void()> verdict;
};
static Scenario sc;

static SimBus bus;
static SimCar car(bus);
struct Cleared04 { double t; double rpm, speed; float volts; size_t saved; };
static std::vector<Cleared04> cleared;  // every service 04 that went out
static std::vector<double> sent_at;     // every frame that went out
static std::vector<std::string> notes;
static std::mutex notes_lock;
static int opens = 0, sleeps = 0, check_ins = 0;
static bool result_seen = false;
static double moving_since = -1, last_sent = 0, blind_s = 0;  // longest stretch of driving that nobody read
static int failures = 0;

static void note(const std::string& s) {
  char t[32];
  snprintf(t, sizeof t, "  t=%7.1f s  ", sim::t());
  std::lock_guard<std::mutex> l(notes_lock);
  notes.push_back(t + s);
}
static void expect(bool ok, const char* what) {
  if (ok) return;
  failures++;
  printf("FAILED: %s\n", what);
}
static int frames(double from, double to) {
  return static_cast<int>(std::count_if(sent_at.begin(), sent_at.end(), [&](double t) { return t >= from && t < to; }));
}

void sim::world(double t) {
  const bool was_moving = car.speed > 0;
  sc.car(t, car);
  if (car.speed > 0 && !was_moving) moving_since = t;
  for (auto& e : bus.ecus) e.mute = !sc.ignition(t);
  if (t < sc.end) return;
  sc.verdict();
  if (failures || stub_log) {
    printf("  bus opened %d times, %zu frames sent, %d deep sleeps, %d check-ins, %.0f s simulated\n", opens, sent_at.size(), sleeps, check_ins, t);
    for (const auto& n : notes) printf("%s\n", n.c_str());
  }
  fflush(stdout);
  if (DIR* d = opendir(queue_dir)) {  // tidy up the queue
    while (const dirent* e = readdir(d)) unlink((std::string(queue_dir) + "/" + e->d_name).c_str());
    closedir(d);
    rmdir(queue_dir);
  }
  _exit(failures ? 1 : 0);  // the tasks are in the middle of things; there is nothing to unwind
}

// ---- stand-ins --------------------------------------------------------------------------
void vTaskDelay(uint32_t ms) { sim::delay_ms(ms); }
BaseType_t xTaskCreate(void (*fn)(void*), const char*, uint32_t, void* arg, int, TaskHandle_t*) {
  { std::lock_guard<std::mutex> l(sim::m); sim::tasks++; }
  std::thread([fn, arg] { fn(arg); }).detach();
  return pdPASS;
}
void vTaskDelete(TaskHandle_t) {
  std::lock_guard<std::mutex> l(sim::m);
  sim::tasks--;
  sim::cv.notify_all();
}
bool usb_serial_jtag_is_connected() { return sc.usb; }
const esp_app_desc_t* esp_app_get_description() { static esp_app_desc_t d{"host"}; return &d; }
uint32_t esp_random() { return static_cast<uint32_t>(random()); }
static esp_reset_reason_t reset_reason = ESP_RST_POWERON;
esp_reset_reason_t esp_reset_reason() { return reset_reason; }
int64_t esp_timer_get_time() { return sim::now_us; }

void Settings::load() {
  ssid = "home";
  pass = "x";
  url = "https://garage.example";
  key = "gbd_x";
  sense = sc.sense;
  gateway = sc.gateway;
}
bool Settings::set(const std::string&, const std::string&) { return false; }

struct DeepSleep { float s; };
namespace board {
float volts(float) { return sc.volts(sim::t()); }
void can_awake(bool) {}
void sleep(float s) { throw DeepSleep{s}; }
}  // namespace board

// A car with the ignition off has nothing on its bus, and one with it on has plenty.
bool TwaiBus::open(bool ask_unheard) {
  opens++;
  quiet_ = !sc.ignition(sim::t()) && !ask_unheard;
  return !quiet_;
}
void TwaiBus::close() {}
bool TwaiBus::send(const gb::Frame& f) {
  if (const uint32_t ms = sc.slow_ms(sim::t())) sim::delay_ms(ms);
  const double t = sim::t();
  sent_at.push_back(t);
  if (car.speed > 0) blind_s = std::max(blind_s, t - std::max(last_sent, moving_since));
  last_sent = t;
  if ((f.data[0] >> 4) != 3 && f.data[1] == 0x04) {
    cleared.push_back({t, car.rpm, car.speed, sc.volts(t), store->count()});
    char s[120];
    snprintf(s, sizeof s, "SERVICE 04 sent to %03lX; rpm %.0f, speed %.0f, %.1f V, %zu records saved", static_cast<unsigned long>(f.id), car.rpm, car.speed, sc.volts(t), store->count());
    note(s);
  }
  return bus.send(f);
}
bool TwaiBus::recv(gb::Frame& f, uint32_t timeout_ms) { return bus.recv(f, timeout_ms); }
uint32_t TwaiBus::now_ms() { return bus.now_ms(); }

namespace net {
void init() {}
int64_t now() { return 1800000000 + static_cast<int64_t>(sim::t()); }
bool join(const Settings&, uint32_t timeout_ms, const std::function<bool()>& go) {
  const double until = sim::t() + timeout_ms / 1000.0;
  while (sim::t() < until && (!go || go())) {
    if (sc.wifi(sim::t())) { sim::delay_ms(2000); return true; }
    sim::delay_ms(1000);
  }
  return false;
}
void leave() {}
const char* upload(const Settings&, gb::Store& st, const std::string& vin, std::vector<gb::Command>& commands) {
  if (!sc.wifi(sim::t()) || !sc.server(sim::t())) {
    sim::delay_ms(1000);
    note("check-in failed");
    return "no answer from GarageBoy (address, certificate or network)";
  }
  sim::delay_ms(300);
  std::vector<std::string> ids;
  for (std::string body; !(body = st.batch("host", ids, 20, now(), 48 * 1024, vin)).empty();) {
    if (body.find("\"kind\":\"result\"") != std::string::npos) result_seen = true;
    std::string answer = "{\"time\":\"x\",\"results\":[";
    for (const auto& id : ids) answer += "{\"id\":\"" + id + "\",\"status\":\"ok\"},";
    st.settle(ids, answer + "]}");
  }
  commands.clear();
  const bool open = sc.wanted(sim::t()) && !result_seen && !vin.empty();
  if (open) commands.push_back({"13", "clear"});
  check_ins++;
  note(std::string("checked in; GarageBoy lists ") + (open ? "a request to clear" : "nothing"));
  return nullptr;
}
}  // namespace net

// ---- the scenarios ------------------------------------------------------------------------
static bool between(double t, double a, double b) { return t >= a && t < b; }
static void idle_until(double off) {  // at home, engine idling, then switched off
  sc.car = [=](double t, SimCar& c) { c.speed = 0; c.rpm = t < off ? 750 : 0; };
  sc.volts = [=](double t) { return t < off ? 14.2f : 12.5f; };
}
static void no_clear() { expect(cleared.empty(), "service 04 must not be sent"); }

struct Named { const char* name; const char* what; std::function<void()> set; };
static const std::vector<Named> kScenarios = {
    {"clear", "asked at home; engine off, ignition off at 60 s and on again at 85 s: the codes are cleared, once", [] {
       sc.usb = true; sc.end = 200;
       sc.wifi = kAlways; sc.wanted = kAlways;
       idle_until(60);
       sc.ignition = [](double t) { return !between(t, 60, 85); };
       sc.verdict = [] {
         expect(cleared.size() == 1, "service 04 goes out exactly once");
         if (cleared.empty()) return;
         expect(between(cleared[0].t, 85, 130) && cleared[0].rpm == 0 && cleared[0].speed == 0, "with the ignition back on and the engine off");
         expect(cleared[0].saved >= 1, "after the check from before was saved");
         expect(result_seen && car.stored.empty(), "and GarageBoy gets the result");
       };
     }},
    {"clear-bench", "the same without the 12 V divider, the default", [] {
       sc.sense = false; sc.usb = true; sc.end = 200;
       sc.wifi = kAlways; sc.wanted = kAlways;
       idle_until(60);
       sc.ignition = [](double t) { return !between(t, 60, 85); };
       sc.verdict = [] { expect(cleared.size() == 1 && between(cleared[0].t, 85, 130) && result_seen, "service 04 goes out exactly once, with the ignition back on"); };
     }},
    {"late-cycle", "the same in a car that goes on answering for a while with the ignition off: cleared once it has been silent", [] {
       sc.usb = true; sc.end = 400;
       sc.wifi = kAlways; sc.wanted = kAlways;
       idle_until(60);
       sc.ignition = [](double t) { return !between(t, 200, 215); };
       sc.verdict = [] { expect(cleared.size() == 1 && between(cleared[0].t, 215, 260) && result_seen, "service 04 goes out exactly once, after the silence"); };
     }},
    {"no-cycle", "asked at home; engine stopped at 60 s but the ignition never goes off: not cleared", [] {
       sc.usb = true; sc.end = 600;
       sc.wifi = kAlways; sc.wanted = kAlways;
       idle_until(60);
       sc.verdict = no_clear;
     }},
    {"start-stop", "asked; backs out of the garage, auto start-stop cuts the engine at the kerb for 30 s, drives off", [] {
       sc.usb = true; sc.end = 200;
       sc.wifi = [](double t) { return t < 80; };
       sc.wanted = kAlways;
       sc.volts = [](double t) { return between(t, 40, 70) ? 12.4f : 14.2f; };
       sc.car = [](double t, SimCar& c) {
         if (t < 20) c.speed = 0, c.rpm = 750;
         else if (t < 40) c.speed = 8, c.rpm = 1100;
         else if (t < 70) c.speed = 0, c.rpm = 0;
         else c.speed = 50, c.rpm = 1800;
       };
       sc.verdict = [] {
         no_clear();
         expect(check_ins > 0, "the request was fetched while it stood");
         expect(blind_s <= 3, "and the car is read all the way");
       };
     }},
    {"hybrid", "asked; a hybrid at home, switched on and ready, engine stopped, for ten minutes", [] {
       sc.usb = true; sc.end = 700;
       sc.wifi = kAlways; sc.wanted = kAlways;
       sc.volts = [](double) { return 14.2f; };
       sc.car = [](double t, SimCar& c) { c.speed = 0; c.rpm = t < 30 ? 1200 : 0; };
       sc.verdict = no_clear;
     }},
    {"hybrid-cycle", "the same after switching it off and on again: the battery is being charged, so it is not just the ignition that is on", [] {
       sc.usb = true; sc.end = 400;
       sc.wifi = kAlways; sc.wanted = kAlways;
       sc.volts = [](double) { return 14.2f; };
       sc.car = [](double t, SimCar& c) { c.speed = 0; c.rpm = t < 30 ? 1200 : 0; };
       sc.ignition = [](double t) { return !between(t, 30, 55); };
       sc.verdict = no_clear;
     }},
    {"stale", "asked at 10 s, cancelled at 30 s with GarageBoy out of reach from 25 s; engine off and ignition cycled an hour later", [] {
       sc.usb = true; sc.end = 4200;
       sc.wifi = kAlways;
       sc.server = [](double t) { return t < 25; };
       sc.wanted = [](double t) { return t < 30; };
       idle_until(4000);
       sc.ignition = [](double t) { return !between(t, 4000, 4025); };
       sc.verdict = [] {
         no_clear();
         expect(check_ins > 0, "the request had been fetched");
       };
     }},
    {"cancelled", "asked; cancelled on the website while the ignition is off", [] {
       sc.usb = true; sc.end = 300;
       sc.wifi = kAlways;
       sc.wanted = [](double t) { return t < 75; };
       idle_until(60);
       sc.ignition = [](double t) { return !between(t, 60, 85); };
       sc.verdict = no_clear;
     }},
    {"unreachable", "asked; GarageBoy cannot be reached once the engine is off", [] {
       sc.usb = true; sc.end = 300;
       sc.wifi = kAlways; sc.wanted = kAlways;
       sc.server = [](double t) { return t < 62; };
       idle_until(60);
       sc.ignition = [](double t) { return !between(t, 60, 85); };
       sc.verdict = no_clear;
     }},
    {"unreachable-2", "the same with the ignition back on at once, while the last answer is still fresh: a failed check-in drops the request", [] {
       sc.usb = true; sc.end = 300;
       sc.wifi = kAlways; sc.wanted = kAlways;
       sc.server = [](double t) { return t < 62; };
       idle_until(60);
       sc.ignition = [](double t) { return !between(t, 60, 72); };
       sc.verdict = no_clear;
     }},
    {"slow-car", "asked, ignition cycled, but the car takes so long over its answers that GarageBoy's word is over 30 s old by then", [] {
       sc.usb = true; sc.end = 400;
       sc.wifi = kAlways; sc.wanted = kAlways;
       idle_until(60);
       sc.ignition = [](double t) { return !between(t, 60, 85); };
       sc.slow_ms = [](double t) { return t >= 85 ? 1500 : 0; };
       sc.verdict = no_clear;
     }},
    {"red-light", "a start-stop car away from home: 45 s at a red light with the engine stopped", [] {
       sc.end = 420;
       sc.volts = [](double t) { return between(t, 60, 105) ? 12.4f : 14.2f; };
       sc.car = [](double t, SimCar& c) { const bool stop = between(t, 60, 105); c.speed = stop ? 0 : 50; c.rpm = stop ? 0 : 1800; };
       sc.verdict = [] {
         expect(blind_s <= 3, "the car is read all the way");
         expect(sleeps == 0, "and the drive does not end at the light");
       };
     }},
    {"long-light", "the same for 150 s: the drive ends, but reading starts again as the engine does", [] {
       sc.end = 600;
       sc.volts = [](double t) { return between(t, 60, 210) ? 12.4f : 14.2f; };
       sc.car = [](double t, SimCar& c) { const bool stop = between(t, 60, 210); c.speed = stop ? 0 : 50; c.rpm = stop ? 0 : 1800; };
       sc.verdict = [] { expect(blind_s <= 5 && frames(215, 600) > 1000, "no more than a few seconds of driving go unread"); };
     }},
    {"parked", "parked for an hour, battery at 12.6 V: nothing goes out", [] {
       sc.end = 3600;
       sc.ignition = kNever;
       sc.verdict = [] { expect(opens == 0 && sent_at.empty() && sleeps > 300, "the bus is not touched"); };
     }},
    {"maintainer", "parked for six hours on a battery maintainer floating right at 13.2 V, `gateway on`", [] {
       sc.end = 6 * 3600; sc.gateway = true;
       sc.ignition = kNever;
       sc.volts = [](double t) { return 13.2f + static_cast<float>((static_cast<long>(t / 10) * 7919) % 7 - 3) * 0.01f; };
       sc.verdict = [] {
         expect(frames(5 * 3600, 6 * 3600) <= 8, "asked about once an hour in the end");
         expect(opens < 40, "and not woken every few seconds on the way there");
       };
     }},
    {"charger", "parked for six hours on a charger at a steady 13.6 V, `gateway on`", [] {
       sc.end = 6 * 3600; sc.gateway = true;
       sc.ignition = kNever;
       sc.volts = [](double) { return 13.6f; };
       sc.verdict = [] { expect(frames(5 * 3600, 6 * 3600) <= 8 && opens < 40, "asked about once an hour in the end"); };
     }},
    {"bench", "default settings, no computer attached, parked for an hour: listens, sends nothing", [] {
       sc.sense = false; sc.end = 3600;
       sc.ignition = kNever;
       sc.verdict = [] { expect(sent_at.empty() && opens > 300, "nothing goes out on a silent bus"); };
     }},
    {"bench-gateway", "the same with `gateway on`: asks, and backs off", [] {
       sc.sense = false; sc.gateway = true; sc.end = 2 * 3600;
       sc.ignition = kNever;
       sc.verdict = [] { expect(frames(0, 3600) <= 40 && frames(3600, 7200) <= 8, "less and less often, down to once an hour"); };
     }},
    {"bench-usb", "the same with a computer attached: every 10 s, as the bench needs", [] {
       sc.sense = false; sc.gateway = true; sc.usb = true; sc.end = 3600;
       sc.ignition = kNever;
       sc.verdict = [] { expect(opens >= 350, "asked every 10 s"); };
     }},
    {"bench-drive", "default settings in a car: asleep for ten minutes, then driven; the drive is picked up within seconds", [] {
       sc.sense = false; sc.end = 900;
       sc.ignition = [](double t) { return t >= 600; };
       sc.car = [](double t, SimCar& c) { c.speed = t >= 620 ? 50 : 0; c.rpm = t >= 600 ? 1800 : 0; };
       sc.verdict = [] { expect(frames(0, 600) == 0 && blind_s <= 3 && frames(620, 900) > 500, "silent while parked, reading while driven"); };
     }},
};

int main(int argc, char** argv) {
  const std::string name = argc > 1 ? argv[1] : "";
  stub_log = argc > 2;  // any second argument: show what happened
  if (name == "list") {
    for (const auto& s : kScenarios) printf("%s\n", s.name);
    return 0;
  }
  const auto it = std::find_if(kScenarios.begin(), kScenarios.end(), [&](const Named& s) { return name == s.name; });
  if (it == kScenarios.end()) {
    printf("usage: main-test list | <scenario> [verbose]\n");
    return 1;
  }
  // What settings.cpp and net.cpp do with an address, since neither runs here.
  expect(url_allowed("https://garage.example", false) && !url_allowed("http://garage.example", false) && url_allowed("http://garage.example", true) &&
             !url_allowed("ftp://garage.example", true) && !url_allowed("", true),
         "http only when allowed, and nothing but http and https");
  char dir[] = "/tmp/gbmain-XXXXXX";
  queue_dir = mkdtemp(dir);
  car.stored = {{0x03, 0x01}};
  it->set();
  printf("main: %-13s %s\n", it->name, it->what);
  fflush(stdout);
  sc.car(0, car);
  if (car.speed > 0) moving_since = 0;
  for (auto& e : bus.ecus) e.mute = !sc.ignition(0);
  for (;;) {
    try {
      app_main();
    } catch (const DeepSleep& d) {
      sleeps++;
      // What deep sleep wipes: everything but the RTC_DATA_ATTR variables.
      in_car.clear();
      clear_order.clear();
      read_order.clear();
      clear_seen = 0;
      asked = Ask::kNone;
      driving = false;
      delete store;
      store = nullptr;
      reset_reason = ESP_RST_DEEPSLEEP;
      sim::delay_ms(static_cast<uint32_t>(d.s * 1000));
    }
  }
}
