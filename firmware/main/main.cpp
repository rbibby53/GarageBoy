// GarageBoy OBD dongle. Reads the car while it runs, reports to GarageBoy when it is home.
//
// With the 12 V divider (`set sense on`): asleep, waking every 10 s for a look at the battery voltage.
// Only when that says the engine is running does anything go out on the car's bus.
// Without it (on the bench, on USB power): never sleeps, and asks the car every 10 s.
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <set>

#include "board.h"
#include "can.h"
#include "driver/usb_serial_jtag.h"
#include "esp_app_desc.h"
#include "esp_console.h"
#include "esp_littlefs.h"
#include "esp_log.h"
#include "esp_random.h"
#include "esp_sleep.h"
#include "esp_system.h"
#include "esp_task_wdt.h"
#include "esp_timer.h"
#include "net.h"
#include "nvs_flash.h"

static const char* TAG = "dongle";
static constexpr float kPeekS = 10;
static constexpr uint32_t kFindHomeMs = 3 * 60 * 1000;

// Survives deep sleep, not a power cut.
RTC_DATA_ATTR static gb::RestVolts rest;
RTC_DATA_ATTR static gb::Backoff backoff;

static Settings settings;
static gb::Store* store;
enum class Ask : int { kNone, kScan, kSweep, kUpload };
static std::atomic<Ask> asked{Ask::kNone};  // from the console, carried out by the main task
static std::atomic<bool> driving{false};

static double seconds() { return static_cast<double>(esp_timer_get_time()) / 1e6; }
static bool usb_host() { return usb_serial_jtag_is_connected(); }
static void wait_ms(uint32_t ms) {
  vTaskDelay(pdMS_TO_TICKS(ms));
  esp_task_wdt_reset();
}
static float volts() { return settings.sense ? board::volts(settings.ratio) : NAN; }

static gb::EngineRules rules() {
  gb::EngineRules r;
  r.on_volts = CONFIG_GB_ON_CENTIVOLTS / 100.0f;
  r.off_volts = CONFIG_GB_OFF_CENTIVOLTS / 100.0f;
  r.has_sense = settings.sense;
  return r;
}

static std::string random_id() {
  char s[25];
  snprintf(s, sizeof s, "%08lx%08lx%08lx", static_cast<unsigned long>(esp_random()), static_cast<unsigned long>(esp_random()), static_cast<unsigned long>(esp_random()));
  return s;
}

// ---- what the owner asks for on the website -------------------------------------
// GarageBoy cannot call the dongle, so the dongle asks: while the car stands with its engine running and
// home Wi-Fi is in reach, and after every drive.

static std::mutex orders_lock;                 // for the three below
static std::string in_car;                     // VIN of the car it was last in
static std::string clear_order;                // id of a request to clear the codes
static std::string read_order;                 // same for a fresh reading

static void take_orders(const std::vector<gb::Command>& commands) {
  std::lock_guard<std::mutex> l(orders_lock);
  clear_order.clear();  // no longer in the answer: cancelled, or done
  read_order.clear();
  for (const auto& c : commands) {
    if (c.what == "clear") clear_order = c.id;
    if (c.what == "read") read_order = c.id;
  }
}
static std::string order(const std::string& which) {
  std::lock_guard<std::mutex> l(orders_lock);
  return which;
}
static void forget(std::string& which) {
  std::lock_guard<std::mutex> l(orders_lock);
  which.clear();
}

// Talks to GarageBoy during a drive, in a task of its own so the car is still read every second.
class HomeLink {
 public:
  void start() {
    run_ = true;
    done_ = false;
    if (settings.ssid.empty() || settings.url.empty() || settings.key.empty() || xTaskCreate(task, "home", 10240, this, 1, nullptr) != pdPASS) done_ = true;
  }
  void standing(bool yes) { standing_ = yes; }
  // The Wi-Fi is free for others once this returns.
  void stop() {
    run_ = false;
    standing_ = false;
    while (!done_) wait_ms(100);
  }

 private:
  static void task(void* self) {
    esp_task_wdt_add(nullptr);
    static_cast<HomeLink*>(self)->loop();
    esp_task_wdt_delete(nullptr);
    static_cast<HomeLink*>(self)->done_ = true;
    vTaskDelete(nullptr);
  }
  void pause(int s) { for (int i = 0; i < s * 10 && standing_; i++) wait_ms(100); }
  void loop() {
    while (run_) {
      if (!standing_) { wait_ms(500); continue; }
      pause(5);  // not at every stop sign
      if (!standing_) continue;
      if (!net::join(settings, 20000, &standing_)) { pause(60); continue; }
      while (standing_) {
        std::vector<gb::Command> commands;
        const char* problem = net::upload(settings, *store, order(in_car), commands);
        if (problem) ESP_LOGW(TAG, "not uploaded: %s", problem);
        else take_orders(commands);
        pause(problem ? 30 : 5);
      }
      net::leave();
    }
  }
  std::atomic<bool> run_{false}, standing_{false}, done_{true};
};
static HomeLink home;

static const char* send_home(uint32_t timeout_ms) {
  if (settings.ssid.empty() || settings.url.empty() || settings.key.empty()) return "set ssid, pass, url and key first";
  const char* problem = "home Wi-Fi not found";
  if (net::join(settings, timeout_ms)) {
    std::vector<gb::Command> commands;
    problem = net::upload(settings, *store, order(in_car), commands);
    if (!problem) take_orders(commands);
    net::leave();
  }
  if (problem) ESP_LOGW(TAG, "not uploaded: %s (%u waiting)", problem, static_cast<unsigned>(store->count()));
  else ESP_LOGI(TAG, "GarageBoy is up to date");
  return problem;
}

static gb::Env drive_env() {
  gb::Env env;
  env.unix_time = net::now;
  env.new_id = random_id;
  env.emit = [](gb::Record r) { if (!store->put(r)) ESP_LOGE(TAG, "could not save a recording"); };
  return env;
}

// Returns whether there was a drive worth the name.
static bool drive(gb::ObdClient& car) {
  gb::Drive d(car, drive_env(), rest.value(), settings.vin);
  gb::EndWatch end(rules());
  driving = true;
  ESP_LOGI(TAG, "drive started, VIN %s", d.vin().empty() ? "not reported (set vin)" : "read");
  { std::lock_guard<std::mutex> l(orders_lock); in_car = d.vin(); }
  forget(clear_order);
  forget(read_order);
  std::set<std::string> answered_orders;
  home.start();
  double last = seconds(), saved = last;
  for (bool over = false; !over;) {
    const double left = last + 1 - seconds();
    if (left > 0) wait_ms(static_cast<uint32_t>(left * 1000) + 1); else esp_task_wdt_reset();
    const double t = seconds();
    const float dt = static_cast<float>(t - last), v = volts();
    last = t;
    const bool answered = d.tick(dt, v);
    over = end.over(answered, d.rpm(), d.speed(), v, dt);
    home.standing(answered && d.speed() == 0);
    if (d.speed() > 0) forget(clear_order);  // driving off calls it off; asked again when standing at home
    if (const std::string id = order(read_order); !id.empty() && answered && answered_orders.insert(id).second) {
      for (const auto& r : d.snapshot()) if (!store->put(r)) ESP_LOGE(TAG, "could not save a reading");
    }
    // The engine is off, the ignition is not, and there are codes to clear: the drive ends here.
    if (d.ran() && answered && d.rpm() == 0 && d.speed() == 0 && !order(clear_order).empty()) over = true;
    if (t - saved >= 10 && (d.ran() || !settings.sense)) {  // power can go at any moment
      saved = t;
      if (!store->checkpoint(d.summary())) ESP_LOGW(TAG, "could not save the drive so far");
    }
  }
  home.stop();
  d.finish();
  { std::lock_guard<std::mutex> l(orders_lock); in_car = d.vin(); }
  // On the bench a car with only the ignition on is worth a report; in use it is not a drive.
  const bool counts = d.ran() || !settings.sense;
  if (counts) {
    bool ok = true;
    for (const auto& r : d.summary()) ok &= store->put(r);
    if (ok) store->clear_checkpoint(); else ESP_LOGE(TAG, "could not save the drive");
  }
  driving = false;
  ESP_LOGI(TAG, "drive over after %.0f s, %u records waiting", d.seconds(), static_cast<unsigned>(store->count()));
  return counts;
}

// Waits up to three minutes for the ignition to be on with the engine off, then clears the codes.
static void clear_if_asked() {
  const std::string id = order(clear_order), vin = order(in_car);
  if (id.empty() || vin.empty()) return;
  ESP_LOGI(TAG, "asked to clear the codes: ignition on, engine off");
  for (const double until = seconds() + 180; seconds() < until;) {
    std::vector<gb::Record> records;
    bool running = false;
    {
      TwaiBus bus;
      gb::ObdClient car(bus);
      if (bus.open() && car.connect()) {
        running = car.value(0x0C) > 0 || car.value(0x0D) > 0;
        if (!running) records = gb::clear_codes(car, drive_env(), vin, id, wait_ms);
      }
      bus.close();
      board::can_awake(false);
    }
    for (const auto& r : records) if (!store->put(r)) ESP_LOGE(TAG, "could not save the result");
    if (!records.empty() || running) break;  // done, or off on another drive
    wait_ms(2000);
  }
  forget(clear_order);
}

static bool try_drive() {
  TwaiBus bus;
  gb::ObdClient car(bus);
  const bool found = bus.open() && car.connect();
  const bool drove = found && drive(car);
  bus.close();
  board::can_awake(false);
  return drove;
}

// What the car can tell us: the first thing to run on a new one.
static void scan() {
  TwaiBus bus;
  if (!bus.open()) { printf("Could not use the bus. Check CAN-H, CAN-L and ground.\n"); return; }
  gb::ObdClient car(bus);
  if (!car.connect()) {
    printf("No answer at %lu kbit/s. Is the ignition on?\n", static_cast<unsigned long>(bus.bitrate() / 1000));
  } else {
    printf("%lu kbit/s, %d-bit ids, engine computer %lX\n", static_cast<unsigned long>(bus.bitrate() / 1000), car.extended() ? 29 : 11, static_cast<unsigned long>(car.ecu()));
    const std::string vin = car.vin();
    printf("VIN: %s\nPIDs:", vin.empty() ? "not reported" : vin.c_str());
    for (uint8_t p : car.pids()) printf(" %02X", p);
    printf("\nOdometer (A6): %s\nDistance since codes were cleared (31): %s\n", car.supports(0xA6) ? "yes" : "no", car.supports(0x31) ? "yes" : "no");
    printf("Misfire counts (06): %d cylinders\n", car.misfire_cylinders());
    std::vector<std::string> permanent;
    const bool known = car.codes(0x0A, permanent);
    printf("Permanent codes (0A): %s", !known ? "not reported" : permanent.empty() ? "none" : "");
    for (const auto& c : permanent) printf(" %s", c.c_str());
    printf("\n");
    for (uint8_t p : {0x05, 0x0C, 0x0D, 0x0F, 0x10, 0x21, 0x2F, 0x31, 0x3C, 0x3D, 0x46, 0x5C}) if (car.supports(p)) printf("  %02X = %.1f\n", p, car.value(p));
    std::vector<std::string> codes;
    for (uint8_t mode : {0x03, 0x07}) {
      const bool ok = car.codes(mode, codes);
      printf("%s codes:", mode == 3 ? "Stored" : "Pending");
      for (const auto& c : codes) printf(" %s", c.c_str());
      printf("%s\n", !ok ? " (list not complete)" : codes.empty() ? " none" : "");
    }
    const std::string known_as = vin.empty() ? settings.vin : vin;
    if (const auto* items = gb::Maker::items_for(known_as)) {
      gb::Maker maker;
      gb::Extras x;
      maker.probe(car, known_as);
      printf("Beyond the standard:\n");
      for (int e = 0; e < static_cast<int>(gb::Extra::kCount); e++) {
        const auto what = static_cast<gb::Extra>(e);
        if (std::any_of(items->begin(), items->end(), [&](const gb::ExtraItem& i) { return i.what == what; }))
          printf("  %s: %s\n", gb::extra_name(what), maker.read(car, what, x) ? "yes" : "no");
      }
      if (maker.has(gb::Extra::kOdometer)) printf("Odometer %.0f km = %.0f miles. COMPARE IT WITH THE DASH.\n", x.odometer_km, x.odometer_km / 1.609344);
      if (maker.has(gb::Extra::kTank)) printf("Tank %.1f l = %.1f gal\n", x.tank_l, x.tank_l / 3.785412f);
      if (maker.has(gb::Extra::kGearboxTemp)) printf("Transmission fluid %.0f C\n", x.gearbox_c);
      if (maker.has(gb::Extra::kOilTemp)) printf("Engine oil %.0f C\n", x.oil_c);
      for (float b : x.tires_bar) printf("Tire %.2f bar = %.0f psi (nan until the car has been driven)\n", b, b * 14.50377f);
      for (float t : x.tires_c) printf("Tire %.0f C\n", t);
      if (maker.has(gb::Extra::kGear)) printf("Gear %.0f\n", x.gear);
      if (maker.has(gb::Extra::kOutside)) printf("Outside %.0f C\n", x.outside_c);
      if (maker.has(gb::Extra::kCabin)) printf("Cabin %.0f C\n", x.cabin_c);
      if (maker.has(gb::Extra::kAcPressure)) printf("A/C refrigerant %.0f kPa\n", x.ac_kpa);
      if (maker.has(gb::Extra::kOilReset)) printf("Since oil reset: %.0f km\n", x.since_oil_reset_km);
    }
  }
  bus.close();
  board::can_awake(false);
}

// Raw answers to everything the community database knows about this model, to be decoded later.
static void sweep() {
  TwaiBus bus;
  gb::ObdClient car(bus);
  if (!bus.open() || !car.connect()) {
    printf("No answer. Is the ignition on?\n");
  } else {
    const std::string vin = car.vin();
    const auto* units = gb::sweep_for(vin.empty() ? settings.vin : vin);
    if (!units) printf("Nothing beyond the standard is known for this car.\n");
    else for (const auto& u : *units) {
      printf("%s\n", u.name);
      for (uint16_t id : u.ids) {
        esp_task_wdt_reset();
        const auto r = car.ask(gb::maker_request(u.service, id), u.unit);
        if (r.empty()) continue;
        printf("  %02X %0*X:", u.service, u.service == 0x22 ? 4 : 2, id);
        for (uint8_t b : r[0].data) printf(" %02X", b);
        printf("\n");
      }
    }
    printf("done\n");
  }
  bus.close();
  board::can_awake(false);
}

// ---- console -----------------------------------------------------------------

static int cmd_set(int argc, char** argv) {
  if (argc != 3 || !settings.set(argv[1], argv[2])) {
    printf("set ssid|pass|url|key|vin|sense <value>   (quotes around spaces; sense is on or off)\n");
    return 1;
  }
  printf("saved\n");
  return 0;
}
static int cmd_status(int, char**) {
  printf("firmware %s, %s\n", esp_app_get_description()->version, driving ? "recording a drive" : "waiting for a drive");
  printf("ssid %s, pass %s, url %s, key %s, vin %s, sense %s\n", settings.ssid.empty() ? "-" : settings.ssid.c_str(), settings.pass.empty() ? "-" : "set",
         settings.url.empty() ? "-" : settings.url.c_str(), settings.key.empty() ? "-" : "set", settings.vin.empty() ? "from the car" : settings.vin.c_str(), settings.sense ? "on" : "off");
  printf("%u records waiting, %u bytes; clock %s\n", static_cast<unsigned>(store->count()), static_cast<unsigned>(store->bytes()), net::now() ? gb::iso_time(net::now()).c_str() : "not set");
  if (settings.sense) printf("battery %.2f V\n", board::volts(settings.ratio));
  return 0;
}
static int request(Ask what) {
  if (driving) { printf("a drive is being recorded; try again when it is over\n"); return 1; }
  asked = what;
  return 0;
}
static int cmd_scan(int, char**) { return request(Ask::kScan); }
static int cmd_sweep(int, char**) { return request(Ask::kSweep); }
static int cmd_upload(int, char**) { return request(Ask::kUpload); }
static int cmd_volts(int argc, char** argv) {
  const float real = argc == 2 ? strtof(argv[1], nullptr) : 0, seen = board::volts(settings.ratio);
  if (!(real > 8 && real < 16) || !(seen > 5)) { printf("volts <what a multimeter says, 8 to 16>   (now reading %.2f)\n", seen); return 1; }
  char s[16];
  snprintf(s, sizeof s, "%.4f", settings.ratio * real / seen);
  if (!settings.set("ratio", s)) { printf("that is too far off; check the divider\n"); return 1; }
  printf("saved, now reading %.2f\n", board::volts(settings.ratio));
  return 0;
}

static void start_console() {
  esp_console_repl_t* repl = nullptr;
  esp_console_repl_config_t c = ESP_CONSOLE_REPL_CONFIG_DEFAULT();
  c.prompt = "dongle>";
  c.task_stack_size = 6144;
  c.max_history_len = 1;  // passwords are typed here
  esp_console_dev_usb_serial_jtag_config_t dev = ESP_CONSOLE_DEV_USB_SERIAL_JTAG_CONFIG_DEFAULT();
  ESP_ERROR_CHECK(esp_console_new_repl_usb_serial_jtag(&dev, &c, &repl));
  const struct { const char* name; const char* help; esp_console_cmd_func_t f; } list[] = {
      {"status", "Settings, queue and clock", cmd_status},
      {"set", "set ssid|pass|url|key|vin|sense <value>", cmd_set},
      {"scan", "Ask the car what it supports (ignition on)", cmd_scan},
      {"sweep", "Print raw maker-specific answers, parked with the ignition on", cmd_sweep},
      {"upload", "Join Wi-Fi, check the key and send what is queued", cmd_upload},
      {"volts", "Calibrate the 12 V reading against a multimeter", cmd_volts},
  };
  for (const auto& x : list) {
    esp_console_cmd_t cmd = {};
    cmd.command = x.name;
    cmd.help = x.help;
    cmd.func = x.f;
    ESP_ERROR_CHECK(esp_console_cmd_register(&cmd));
  }
  esp_console_register_help_command();
  ESP_ERROR_CHECK(esp_console_start_repl(repl));
}

// ---- main --------------------------------------------------------------------

// Is it time to talk to the car? Call every dt seconds.
static bool should_ask(float dt) {
  const float v = volts();
  if (settings.sense && !gb::may_ask(rules(), v)) {
    if (!std::isnan(v)) rest.add(v, dt);
    backoff.reset();
    return false;
  }
  return backoff.ready(dt);
}

extern "C" void app_main() {
  esp_err_t e = nvs_flash_init();
  if (e == ESP_ERR_NVS_NO_FREE_PAGES || e == ESP_ERR_NVS_NEW_VERSION_FOUND) {
    ESP_ERROR_CHECK(nvs_flash_erase());
    e = nvs_flash_init();
  }
  ESP_ERROR_CHECK(e);
  settings.load();

  // Most wake-ups end right here.
  const bool woke = esp_reset_reason() == ESP_RST_DEEPSLEEP;
  if (!woke) {
    rest.reset();
    backoff.reset();
  }
  bool ask = should_ask(woke ? kPeekS : 0);
  if (woke && settings.sense && !ask) board::sleep(kPeekS);

  ESP_ERROR_CHECK(esp_task_wdt_add(nullptr));
  esp_vfs_littlefs_conf_t fs = {};
  fs.base_path = "/q";
  fs.partition_label = "queue";
  fs.format_if_mount_failed = true;
  ESP_ERROR_CHECK(esp_vfs_littlefs_register(&fs));
  store = new gb::Store("/q");
  if (const size_t n = store->recover()) ESP_LOGW(TAG, "power was lost during a drive; %u records saved from it", static_cast<unsigned>(n));
  net::init();
  start_console();

  for (double last = seconds();;) {
    if (ask) {
      if (try_drive()) {
        rest.reset();
        backoff.reset();
        clear_if_asked();
        send_home(kFindHomeMs);
        if (!order(clear_order).empty()) {  // asked for while driving home
          clear_if_asked();
          send_home(30000);
        }
        backoff.failed();  // a pause before asking again, in case the engine is still on
      } else {
        backoff.failed();
      }
      if (!settings.sense) backoff.reset();  // on the bench: simply every 10 s
      last = seconds();
    }
    // Awake while a computer is attached, and for two minutes after being plugged in.
    if (settings.sense && !usb_host() && (woke || seconds() > 120)) board::sleep(kPeekS);
    wait_ms(1000);
    switch (asked.exchange(Ask::kNone)) {
      case Ask::kScan: scan(); break;
      case Ask::kSweep: sweep(); break;
      case Ask::kUpload: {
        const char* problem = send_home(30000);
        printf("%s\n", problem ? problem : "GarageBoy is up to date");
        break;
      }
      case Ask::kNone: break;
    }
    const double t = seconds();
    ask = false;
    if (t - last >= kPeekS) {
      ask = should_ask(static_cast<float>(t - last));
      last = t;
    }
  }
}
