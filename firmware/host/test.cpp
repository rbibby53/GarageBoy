// Tests for components/core on a PC. Run with ./run.sh
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <fstream>

#include "gb/drive.h"
#include "gb/store.h"
#include "sim_can.h"

using namespace gb;

static int failed = 0, checks = 0;
#define CHECK(x) do { checks++; if (!(x)) { failed++; printf("FAILED %s:%d  %s\n", __FILE__, __LINE__, #x); } } while (0)
static bool near(double a, double b, double by = 0.01) { return std::fabs(a - b) <= by; }
static bool has(const std::string& s, const std::string& part) { return s.find(part) != std::string::npos; }

static int ids = 0;
struct Rig {
  SimBus bus;
  SimCar car;
  ObdClient obd{bus};
  std::vector<Record> events;
  int64_t clock = 1800000000;
  explicit Rig(bool ext = false) : car(bus, ext) {}
  Env env() {
    return {[this] { return clock; }, [] { char s[40]; snprintf(s, sizeof s, "test-id-%08d", ++ids); return std::string(s); }, [this](Record r) { events.push_back(std::move(r)); }};
  }
  void drive(Drive& d, int seconds, double kmh, float volts = 14.2f) {
    for (int i = 0; i < seconds; i++) { car.second(kmh); d.tick(1, volts); if (clock) clock++; }
  }
};
static std::string temp_dir() { char t[] = "/tmp/gbstore-XXXXXX"; return mkdtemp(t); }

static void decoding() {
  const uint8_t rpm[] = {0x1A, 0xF8}, temp[] = {0x7B}, trim[] = {0x80}, maf[] = {0x04, 0xB0};
  CHECK(near(decode_pid(0x0C, rpm, 2), 1726));
  CHECK(near(decode_pid(0x05, temp, 1), 83));
  CHECK(near(decode_pid(0x06, trim, 1), 0));
  CHECK(near(decode_pid(0x10, maf, 2), 12));
  CHECK(std::isnan(decode_pid(0x0C, rpm, 1)));
  CHECK(std::isnan(decode_pid(0xEE, rpm, 2)));
  CHECK(decode_dtc(0x03, 0x01) == "P0301");
  CHECK(decode_dtc(0xC1, 0x23) == "U0123");
  CHECK(decode_dtc(0x5A, 0xBC) == "C1ABC");
  const uint8_t r[] = {0x81, 0x07, 0xE5, 0x04};
  Readiness out;
  CHECK(decode_readiness(r, 4, out) && out.mil && out.monitors.size() == 8 && !out.monitors["evap"] && out.monitors["catalyst"]);
  CHECK(!decode_readiness(r, 3, out));
  CHECK(valid_vin("JTMS1M00000000001") && !valid_vin("JTMSIM00000000001") && !valid_vin("SHORT"));
}

static void transport() {
  for (bool ext : {false, true}) {
    Rig r(ext);
    CHECK(r.obd.connect());
    CHECK(r.obd.extended() == ext);
    CHECK(r.obd.ecu() == (ext ? 0x18DAF110u : 0x7E8u));
    CHECK(r.obd.supports(0x0D) && r.obd.supports(0xA6) && !r.obd.supports(0x5E));
    CHECK(r.obd.vin() == "JTMS1M00000000001");  // three frames
    r.bus.noise = true;                         // the rest of the car talking
    CHECK(r.obd.vin() == "JTMS1M00000000001");
    CHECK(near(r.obd.value(0x0F), 25));
  }
  Rig r;
  r.obd.connect();
  r.bus.drop_frame = 0;
  CHECK(r.obd.vin() == "");  // never half a VIN
  CHECK(r.obd.vin() == "JTMS1M00000000001");
  r.bus.ecus[0].pending_first = 2;
  CHECK(near(r.obd.value(0x0F), 25));  // waited as asked
  r.bus.ecus[0].pending_first = 0;
  const uint32_t t = r.bus.now;
  CHECK(r.obd.read(0x5E).empty());
  CHECK(r.bus.now - t < 50);  // "not supported" is an answer, no need to sit out the timeout
  r.bus.plugged = false;
  CHECK(!r.obd.connect());
}

// A control unit that never finishes: "please wait" for ever, or one first frame after another.
struct StuckBus : CanBus {
  uint32_t now = 0;
  int mode = 0, go_aheads = 0;
  long frames = 0;
  uint8_t asked = 0;
  bool send(const Frame& f) override { if ((f.data[0] >> 4) == 3) go_aheads++; else asked = f.data[1]; now++; return true; }
  bool recv(Frame& f, uint32_t timeout) override {
    if (!timeout) return false;
    if (++frames > 100000) { printf("FAILED: a request that never returns\n"); exit(1); }
    f = {};
    f.id = 0x7E8;
    f.len = 8;
    now += 20;
    if (mode == 0) { f.data[0] = 3; f.data[1] = 0x7F; f.data[2] = asked; f.data[3] = 0x78; }
    else { f.data[0] = 0x10; f.data[1] = 0x14; f.data[2] = 0x49; f.data[3] = 2; }
    return true;
  }
  uint32_t now_ms() override { return now; }
};
static void stuck() {
  for (int mode : {0, 1}) {
    StuckBus b;
    b.mode = mode;
    ObdClient o(b);
    CHECK(o.ask({0x01, 0x00}).empty());
    CHECK(b.now <= 10100 && (mode || b.now >= 9000));  // ten seconds at most, well inside the watchdog's 60
    CHECK(b.go_aheads == (mode ? 16 : 0));
  }
}

// Whatever the code above asks for, nothing that could change the car goes out.
static void read_only() {
  Rig r;
  r.obd.connect();
  r.bus.sent.clear();
  for (int mode = 0; mode < 256; mode++) {
    if (mode == 1 || mode == 2 || mode == 3 || mode == 6 || mode == 7 || mode == 9 || mode == 0x0A || mode == 0x21 || mode == 0x22) continue;
    CHECK(r.obd.ask({static_cast<uint8_t>(mode)}).empty());
    r.obd.ask({static_cast<uint8_t>(mode), 0x01}, Unit{r.obd.ecu()});
    r.obd.ask({static_cast<uint8_t>(mode), 0x01}, Unit{0x758, 0x2A});
  }
  CHECK(r.bus.sent.empty());
}

static void clearing() {
  auto nothing = [](uint32_t) {};
  auto keep = [](const Record&) { return true; };
  const std::string vin = "JTMS1M00000000001";
  Rig r;
  r.car.stored = {{0x03, 0x01}};
  r.car.gearbox_stored = {{0x07, 0x00}};
  r.obd.connect();
  // Not with the engine running, not while moving, not without knowing.
  r.car.second(0);
  CHECK(r.obd.clear_codes() == Cleared::kNotNow && clear_codes(r.obd, r.env(), vin, "7", nothing, keep).empty());
  r.car.second(30);
  CHECK(r.obd.clear_codes() == Cleared::kNotNow);
  r.car.rpm = 0;
  CHECK(r.obd.clear_codes() == Cleared::kNotNow);
  r.car.speed = 0;
  r.bus.ecus[0].mute = true;
  CHECK(r.obd.clear_codes() == Cleared::kNotNow);
  r.bus.ecus[0].mute = false;
  // Not in another car, and not if the codes could not be read first.
  CHECK(clear_codes(r.obd, r.env(), "JTMS1M00000000002", "7", nothing, keep).empty());
  std::vector<std::string> list;
  r.obd.codes(3, list);
  r.bus.ecus[1].mute = true;
  CHECK(clear_codes(r.obd, r.env(), vin, "7", nothing, keep).empty());
  r.bus.ecus[1].mute = false;
  // Not if the engine computer does not answer for the freeze frame.
  r.bus.on_request = [&] { r.car.refresh(); r.bus.ecus[0].answers.erase({2, 0x02, 0}); };
  CHECK(clear_codes(r.obd, r.env(), vin, "7", nothing, keep).empty());
  r.bus.on_request = [&] { r.car.refresh(); };
  // Not if the check from before could not be saved, and not if GarageBoy's request has gone stale by then.
  int asked_to_save = 0;
  CHECK(clear_codes(r.obd, r.env(), vin, "7", nothing, [&](const Record&) { asked_to_save++; return false; }).empty() && asked_to_save == 1);
  CHECK(r.car.cleared == 0);
  for (const auto& f : r.bus.sent) CHECK(!(f.data[0] == 1 && f.data[1] == 4));

  // The check from before, with codes and freeze frame, is in safe hands before 04 goes out.
  std::vector<Record> saved;
  size_t saved_at_clear = 0;
  bool freeze_at_clear = false;
  r.bus.on_clear = [&] {
    saved_at_clear = saved.size();
    freeze_at_clear = !saved.empty() && has(saved[0].json, "P0301") && has(saved[0].json, "\"freeze\":{\"coolant_c\":90,\"rpm\":750}");
    r.car.cleared++; r.car.stored.clear(); r.car.pending.clear(); r.car.gearbox_stored.clear(); r.car.since_clear_km = 0;
  };
  auto out = clear_codes(r.obd, r.env(), vin, "7", nothing, [&](const Record& x) { saved.push_back(x); return true; });
  CHECK(r.car.cleared == 1 && out.size() == 3 && saved.size() == 3);
  CHECK(saved_at_clear == 1 && freeze_at_clear);
  CHECK(saved[0].id == out[0].id && saved[1].id == out[1].id && saved[2].id == out[2].id);
  CHECK(has(out[0].json, "P0301") && has(out[0].json, "P0700") && has(out[0].json, "\"since_clear_km\":4200,") && has(out[0].json, "\"battery_run_v\":null"));
  CHECK(out[1].kind == 'r' && has(out[1].json, "\"kind\":\"result\"") && has(out[1].json, "\"command\":\"7\",\"result\":\"cleared\",\"since_clear_km\":0}"));
  CHECK(has(out[2].json, "\"codes\":[]"));
  // A power cut right after 04: the check from before has been saved all the same.
  r.car.stored = {{0x03, 0x01}};
  saved.clear();
  bool cut = false;
  try {
    clear_codes(r.obd, r.env(), vin, "7", [](uint32_t) { throw 1; }, [&](const Record& x) { saved.push_back(x); return true; });
  } catch (int) { cut = true; }
  CHECK(cut && r.car.cleared == 2 && saved.size() == 1 && has(saved[0].json, "P0301"));

  // Nothing stored and nothing pending: 04 would only wipe the finished self-tests, so it is not sent.
  out = clear_codes(r.obd, r.env(), vin, "7", nothing, keep);
  CHECK(r.car.cleared == 2 && out.size() == 1 && out[0].kind == 'c' && has(out[0].json, "\"codes\":[]"));
  // A pending code alone is worth clearing.
  r.car.pending = {{0x01, 0x71}};
  out = clear_codes(r.obd, r.env(), vin, "7", nothing, keep);
  CHECK(r.car.cleared == 3 && out.size() == 3 && has(out[0].json, "{\"code\":\"P0171\",\"state\":\"pending\"}"));
  // A code in the gearbox only: the engine computer says it holds no freeze frame, and that is an answer.
  r.car.gearbox_stored = {{0x07, 0x00}};
  out = clear_codes(r.obd, r.env(), vin, "7", nothing, keep);
  CHECK(r.car.cleared == 4 && out.size() == 3 && has(out[0].json, "P0700") && !has(out[0].json, "freeze"));

  r.car.stored = {{0x03, 0x01}};
  r.car.refuses_clearing = true;
  out = clear_codes(r.obd, r.env(), vin, "8", nothing, keep);
  CHECK(out.size() == 3 && has(out[1].json, "\"refused\"") && has(out[2].json, "P0301"));

  // One that clears without saying so: what counts is that the codes are gone.
  r.bus.on_clear = [&] { r.car.cleared++; r.car.stored.clear(); r.bus.ecus[0].mute = true; };
  r.car.refuses_clearing = false;
  r.car.stored = {{0x03, 0x01}};
  out = clear_codes(r.obd, r.env(), vin, "9", [&](uint32_t) { r.bus.ecus[0].mute = false; }, keep);
  CHECK(out.size() == 3 && has(out[1].json, "\"cleared\""));

  // A car that reports no VIN cannot be told from another one: never, whatever VIN the request is for.
  Rig n;
  n.car.vin = "";
  n.car.stored = {{0x03, 0x01}};
  n.obd.connect();
  CHECK(clear_codes(n.obd, n.env(), vin, "7", nothing, keep).empty() && clear_codes(n.obd, n.env(), "", "7", nothing, keep).empty());
  CHECK(n.car.cleared == 0);

  // A reading asked for during a drive is a check of its own, without the resting voltage.
  Rig q;
  q.obd.connect();
  Drive d(q.obd, q.env(), 12.6f);
  q.drive(d, 5, 0);
  q.car.stored = {{0x03, 0x01}};
  const auto s = d.snapshot();
  CHECK(s.size() == 1 && has(s[0].json, "P0301") && has(s[0].json, "\"battery_rest_v\":null") && s[0].id != d.summary()[0].id);
  CHECK(has(d.summary()[0].json, "\"battery_rest_v\":12.6"));

  auto c = parse_commands("{\"time\":\"x\",\"results\":[{\"id\":\"a\"}],\"commands\":[{\"id\":\"12\",\"do\":\"read\"},{\"id\":\"13\",\"do\":\"clear\"}]}");
  CHECK(c.size() == 2 && c[0].id == "12" && c[0].what == "read" && c[1].id == "13" && c[1].what == "clear");
  CHECK(parse_commands("{\"commands\":[]}").empty() && parse_commands("{}").empty() && parse_commands("{\"commands\":[{\"id\":\"1").empty());
}

static void codes() {
  Rig r;
  r.obd.connect();
  std::vector<std::string> list;
  CHECK(r.obd.codes(3, list) && list.empty());
  r.car.stored = {{0x03, 0x01}, {0x04, 0x20}, {0x01, 0x71}, {0x04, 0x42}};  // long answer
  r.car.gearbox_stored = {{0x07, 0x00}, {0x03, 0x01}};
  CHECK(r.obd.codes(3, list) && list.size() == 5);  // P0301 once
  r.bus.ecus[1].mute = true;
  CHECK(!r.obd.codes(3, list));  // the gearbox answered before, so this list has a hole in it
  r.bus.ecus[1].mute = false;
  r.bus.ecus[0].mute = true;
  CHECK(!r.obd.codes(3, list));
}

static void a_drive() {
  Rig r;
  r.obd.connect();
  Drive d(r.obd, r.env(), 12.61f);
  r.drive(d, 60, 0);
  CHECK(d.summary().size() == 1);  // no trip yet, only a check
  r.drive(d, 600, 72);
  const auto s = d.summary();
  CHECK(s.size() == 2 && s[0].kind == 'c' && s[1].kind == 't');
  const std::string &c = s[0].json, &t = s[1].json;
  CHECK(has(c, "\"vin\":\"JTMS1M00000000001\",\"at\":\"2027-01-15T"));
  CHECK(has(c, "\"battery_rest_v\":12.61,\"battery_run_v\":14.2"));
  CHECK(has(c, "\"codes\":[]"));
  CHECK(has(c, "\"evap\":false"));
  CHECK(has(t, "\"duration_s\":660,\"distance_km\":12,\"idle_s\":60,\"max_kmh\":72"));
  CHECK(d.summary()[0].id == s[0].id);  // a checkpoint and the final version are the same record
  CHECK(r.events.empty());
  r.drive(d, 30, 72);
  r.drive(d, 1, 0);
  CHECK(has(d.summary()[0].json, "\"odometer_km\":93857.8"));  // read again on stopping
  CHECK(d.ran());
  // The car goes silent: gaps, not frozen values, and no distance.
  r.bus.ecus[0].mute = true;
  CHECK(!d.tick(1, 14.2f));
  CHECK(std::isnan(d.speed()));
  CHECK(has(d.summary()[1].json, "\"distance_km\":12.6,"));
}

static void faults() {
  Rig r;
  r.car.stored = {{0x04, 0x42}};  // old news
  r.obd.connect();
  Drive d(r.obd, r.env(), NAN);
  r.drive(d, 200, 50);
  CHECK(r.events.empty());
  r.car.stored.insert(r.car.stored.begin(), {0x03, 0x01});
  r.drive(d, 150, 50);
  CHECK(r.events.size() == 1);
  if (!r.events.empty()) {
    const std::string& e = r.events[0].json;
    CHECK(has(e, "\"reason\":\"code\",\"detail\":\"P0301\""));
    CHECK(has(e, "\"rows\":[[-120,50,1800,"));
    CHECK(has(e, "],[60,50,"));
    CHECK(has(e, "\"id\":\"" + r.events[0].id + "\""));
  }
  const std::string c = d.summary()[0].json;
  CHECK(has(c, "{\"code\":\"P0301\",\"state\":\"stored\"") && has(c, "\"code\":\"P0442\""));
  CHECK(has(c, "\"battery_rest_v\":null"));

  // Cranking or a window motor dips for a moment; a dead alternator does not come back.
  r.drive(d, 2, 50, 11.0f);
  r.drive(d, 5, 50);
  d.finish();
  CHECK(r.events.size() == 1);
  r.drive(d, 20, 50, 11.5f);
  d.finish();
  CHECK(r.events.size() == 2 && has(r.events[1].json, "\"reason\":\"voltage\""));
  r.car.coolant = 120;
  r.drive(d, 30, 50);
  d.finish();
  CHECK(r.events.size() == 3 && has(r.events[2].json, "\"reason\":\"overheat\",\"detail\":\"120 C\""));

  // A code list that cannot be read is null, never "none".
  Rig q;
  q.car.refresh();
  q.obd.connect();
  q.bus.on_request = nullptr;
  q.bus.ecus[0].answers.erase({3});
  Drive e(q.obd, q.env(), NAN);
  q.clock = 0;
  for (int i = 0; i < 70; i++) e.tick(1, 14);
  CHECK(has(e.summary()[0].json, "\"codes\":null"));
}

static void toyota() {
  Rig r;
  r.car.make_rav4();
  r.obd.connect();
  CHECK(r.obd.vin() == "2T3DFREV0DW000001");
  Drive d(r.obd, r.env(), NAN);
  r.drive(d, 90, 60);
  auto s = d.summary();
  CHECK(has(s[0].json, "\"odometer_km\":153599,"));
  CHECK(has(s[0].json, "\"extra\":{\"tank_l\":53.5,\"tires_bar\":[2.48,2.45,2.41,2.52],\"misfires\":[0,0,0,0],\"outside_c\":8.6,\"cabin_c\":22.5,\"ac_kpa\":529}"));
  CHECK(has(s[1].json, "\"gearbox_max_c\":78,\"oil_max_c\":87"));
  // A sensor goes quiet: its last value stays, and is not mistaken for a flat tire.
  r.bus.ecus[3].answers[{0x21, 0x30}] = {0x61, 0x30, 0xAD, 0, 0xFF, 0x80, 0};
  // Counts are kept at their highest.
  auto& m = r.bus.ecus[0].answers[{0x21, 0x45}];
  m[6] = 7;
  r.drive(d, 60, 60);
  m[6] = 2;
  r.drive(d, 60, 60);
  s = d.summary();
  CHECK(has(s[0].json, "\"tires_bar\":[2.48,2.45,2.41,1.71],\"misfires\":[0,7,0,0]"));
  r.car.stored = {{0x03, 0x02}};
  r.drive(d, 130, 60);
  CHECK(r.events.size() == 1 && has(r.events[0].json, "\"fuel_level\",\"gearbox_c\",\"oil_c\",\"gear\"]") && has(r.events[0].json, ",77.5,87,5]"));

  // The dash is slower to start than the engine computer.
  Rig late;
  late.car.make_rav4();
  late.obd.connect();
  late.bus.ecus[2].mute = true;
  Drive e(late.obd, late.env(), NAN);
  late.drive(e, 5, 60);
  late.bus.ecus[2].mute = false;
  late.drive(e, 60, 60);
  CHECK(has(e.summary()[0].json, "\"tank_l\":53.5"));

  // Answers that make no sense are not used.
  Rig odd;
  odd.car.make_rav4();
  odd.bus.ecus[0].answers[{0x21, 0x28}] = {0x61, 0x28, 0xFF, 0xFF, 0xFF};
  odd.bus.ecus[0].answers[{0x21, 0x82}] = {0x61, 0x82, 0xFF, 0xFF};
  odd.obd.connect();
  Drive f(odd.obd, odd.env(), NAN);
  odd.drive(f, 60, 60);
  CHECK(has(f.summary()[0].json, "\"odometer_km\":null") && !has(f.summary()[1].json, "gearbox"));

  // Any other car is not asked a thing beyond the standard.
  for (const char* vin : {"JTMS1M00000000001", "JTMHY7AJ0D4000001", "5N1DR2MN0KC000001", "KMHE24L10GA000001", "1GCHK23U06F000001", "2GCEK13T061000001", "2T3DFREV0KW000001", "1FTDFREV0DW000001"}) {
    Rig o;
    o.car.vin = vin;
    o.car.refresh();
    o.obd.connect();
    Drive g(o.obd, o.env(), NAN);
    o.drive(g, 70, 60);
    for (const auto& x : o.bus.sent) CHECK(x.data[1] != 0x21 && x.data[2] != 0x21 && x.data[1] != 0x22);
    CHECK(!has(g.summary()[0].json, "extra"));
  }
}

static void family() {
  auto summary = [](Rig& r) {
    r.obd.connect();
    Drive d(r.obd, r.env(), NAN);
    r.drive(d, 90, 60);
    auto s = d.summary();
    return s[0].json + s[1].json;
  };
  Rig sonata;
  sonata.car.make_sonata();
  std::string s = summary(sonata);
  CHECK(has(s, "\"extra\":{\"tank_l\":11,\"tires_bar\":[1.46,1.65,1.63,1.65],\"tires_c\":[6,7,5,5]}"));  // 21.2, 24, 23.6 and 24 psi
  CHECK(has(s, "\"gearbox_max_c\":70,\"oil_max_c\":91"));
  CHECK(has(s, "\"odometer_km\":null") && has(s, "\"since_clear_km\":42"));  // so GarageBoy asks for a starting point

  Rig qx60;
  qx60.car.make_qx60(false);
  s = summary(qx60);
  CHECK(has(s, "\"odometer_km\":141687,") && !has(s, "extra"));
  Rig newer;
  newer.car.make_qx60(true);
  s = summary(newer);
  CHECK(has(s, "\"tires_bar\":[2.14,2.15,null,2.19]"));

  Rig truck;
  truck.car.make_duramax();
  s = summary(truck);
  CHECK(has(s, "\"gearbox_max_c\":90") && has(s, "\"fuel_l\":null"));  // airflow says nothing about a diesel's fuel
  Rig petrol;
  s = summary(petrol);
  CHECK(!has(s, "\"fuel_l\":null"));

  // A late answer to another identifier is not taken for this one.
  Rig late;
  late.car.make_qx60(true);
  late.obd.connect();
  auto& dash = late.bus.ecus.back().answers;
  dash[{0x22, 0x0E, 0x26}] = {0x62, 0x0E, 0x25, 0x7C};
  CHECK(late.obd.ask({0x22, 0x0E, 0x26}, Unit{0x763, -1, 0x743}).empty());
  CHECK(late.obd.ask({0x22, 0x0E}, Unit{0x763, -1, 0x743}).empty());
}

static void newer_standard() {
  Rig r;
  r.car.modern = true;
  r.car.misfires = 40;
  r.car.permanent = {{0x04, 0x20}};
  r.car.refresh();
  r.obd.connect();
  CHECK(r.obd.misfire_cylinders() == 6);
  Drive d(r.obd, r.env(), NAN);
  r.drive(d, 90, 60);
  auto s = d.summary();
  CHECK(has(s[0].json, "\"extra\":{\"misfires\":[0,0,40,0,0,0],\"misfires_ten\":[0,0,20,0,0,0],\"outside_c\":30,\"light_km\":0,\"permanent\":[\"P0420\"]}"));
  CHECK(has(s[1].json, "\"oil_max_c\":95,\"catalyst_max_c\":640"));
  r.car.stored = {{0x03, 0x03}};
  r.car.permanent.clear();
  r.drive(d, 130, 60);
  s = d.summary();
  CHECK(has(s[0].json, "\"light_km\":120,\"permanent\":[]"));
  CHECK(r.events.size() == 1 && has(r.events[0].json, "\"fuel_level\",\"oil_c\",\"catalyst_c\"]") && has(r.events[0].json, ",95,640]"));
  // Another unit of measure is not a count.
  Rig o;
  o.car.modern = true;
  o.obd.connect();
  o.bus.on_request = nullptr;
  o.bus.ecus[0].answers[{6, 0xA2}] = {0x46, 0xA2, 0x0C, 0x01, 0, 9, 0, 0, 0xFF, 0xFF};
  int now = -1, ten = -1;
  CHECK(!o.obd.misfires(1, now, ten) && o.obd.misfires(2, now, ten) && now == 0);
  // An older car says nothing about any of it.
  Rig old;
  old.obd.connect();
  CHECK(old.obd.misfire_cylinders() == 0);
  Drive e(old.obd, old.env(), NAN);
  old.drive(e, 70, 60);
  CHECK(!has(e.summary()[0].json, "extra") && !has(e.summary()[1].json, "catalyst"));
}

// A sensor that is not there reads FF. GarageBoy refuses a whole check for one value out of range, so the
// value is left out instead.
static void out_of_range() {
  for (bool modern : {false, true}) {  // the simulated car has its odometer or the newer PIDs, not both
    Rig r;
    r.car.modern = modern;
    r.car.stored = {{0x03, 0x01}};
    r.obd.connect();
    CHECK(r.obd.supports(modern ? 0x46 : 0xA6));
    bool broken = true;
    r.bus.on_request = [&] {
      r.car.refresh();
      if (!broken) return;
      r.bus.ecus[0].answers[{1, 0x46}] = {0x41, 0x46, 0xFF};
      r.bus.ecus[0].answers[{1, 0xA6}] = {0x41, 0xA6, 0xFF, 0xFF, 0xFF, 0xFF};
    };
    Drive d(r.obd, r.env(), 12.5f);
    r.drive(d, 5, 0);
    std::string c = d.summary()[0].json;
    CHECK(has(c, "\"odometer_km\":null") && !has(c, "outside_c") && has(c, "P0301") && has(c, "\"battery_rest_v\":12.5"));
    broken = false;
    r.drive(d, 60, 0);
    c = d.summary()[0].json;
    CHECK(modern ? has(c, "\"outside_c\":30") : has(c, "\"odometer_km\":93845.2"));
  }
  // The edges of what the server takes: 100 C and 5 000 000 km are in, the next step is out.
  for (const auto& edge : std::vector<std::pair<Bytes, bool>>{{{0x41, 0xA6, 0x02, 0xFA, 0xF0, 0x80}, true}, {{0x41, 0xA6, 0x02, 0xFA, 0xF0, 0x81}, false}}) {
    Rig e;
    e.obd.connect();
    e.bus.on_request = [&] { e.car.refresh(); e.bus.ecus[0].answers[{1, 0xA6}] = edge.first; };
    Drive x(e.obd, e.env(), NAN);
    e.drive(x, 2, 0);
    CHECK(has(x.summary()[0].json, "\"odometer_km\":5000000,") == edge.second && has(x.summary()[0].json, "\"odometer_km\":null") != edge.second);
  }
  for (const auto& edge : std::vector<std::pair<uint8_t, bool>>{{140, true}, {141, false}}) {
    Rig e;
    e.car.modern = true;
    e.obd.connect();
    e.bus.on_request = [&] { e.car.refresh(); e.bus.ecus[0].answers[{1, 0x46}] = {0x41, 0x46, edge.first}; };
    Drive x(e.obd, e.env(), NAN);
    e.drive(x, 2, 0);
    CHECK(has(x.summary()[0].json, "\"outside_c\":100") == edge.second && has(x.summary()[0].json, "outside_c") == edge.second);
  }
}

static void no_clock_no_vin() {
  Rig r;
  r.clock = 0;
  r.obd.connect();
  Drive d(r.obd, r.env(), NAN);
  r.drive(d, 5, 10);
  CHECK(has(d.summary()[0].json, "\"at\":null"));
  Rig n;
  n.car.vin = "";
  n.obd.connect();
  Drive x(n.obd, n.env(), NAN);
  n.drive(x, 5, 10);
  CHECK(x.summary().empty());
  Drive y(n.obd, n.env(), NAN, "JTMS1M00000000002");
  n.drive(y, 5, 10);
  CHECK(has(y.summary()[0].json, "JTMS1M00000000002"));
}

static void engine_rules() {
  EngineRules r;
  CHECK(!may_ask(r, 12.6f) && may_ask(r, 14.1f) && !may_ask(r, NAN));
  auto run = [&](EngineRules rules, bool answered, float rpm, float speed, float volts) {
    EndWatch w(rules);
    for (int i = 1; i <= 1000; i++) if (w.over(answered, rpm, speed, volts, 1)) return i;
    return 0;
  };
  CHECK(run(r, false, NAN, NAN, 14.0f) == 10);  // silence
  CHECK(run(r, true, 0, 0, 12.5f) == 120);      // key off, car still answering; or a start-stop car at a long light
  {
    EndWatch w(r);
    for (int i = 0; i < 45; i++) CHECK(!w.over(true, 0, 0, 12.4f, 1));  // a start-stop car at a red light
    CHECK(!w.over(true, 800, 0, 14.1f, 1) && !w.silent());
    for (int i = 0; i < 9; i++) CHECK(!w.over(false, NAN, NAN, 12.4f, 1));
    CHECK(w.over(false, NAN, NAN, 12.4f, 1) && w.silent());                // only this says the ignition is off
    EndWatch parked(r);
    for (int i = 0; i < 300; i++) parked.over(true, 0, 0, 14.1f, 1);
    CHECK(!parked.silent());
  }
  CHECK(run(r, true, 0, 0, 14.1f) == 300);      // a hybrid at a light has five minutes; so has a charger
  CHECK(run(r, true, 0, 60, 12.9f) == 0);       // a hybrid on battery
  CHECK(run(r, true, 750, 0, 12.8f) == 0);      // idling with a lazy alternator
  EngineRules bench;
  bench.has_sense = false;
  Backoff b;
  b.reset();
  float total = 0;
  for (int i = 0; i < 3; i++) { b.failed(); total += b.wait_s; }
  CHECK(total == 30);  // the car may still be starting up
  for (int i = 0; i < 20; i++) b.failed();
  CHECK(b.wait_s == 3600 && !b.ready(10) && b.ready(3600));

  RestVolts v;
  v.reset();
  for (int i = 0; i < 100; i++) v.add(12.9f, 10);
  CHECK(std::isnan(v.value()));  // still settling after the drive
  for (int i = 0; i < 400; i++) v.add(12.5f, 10);
  v.add(9.8f, 10);  // caught it cranking
  CHECK(near(v.value(), 12.5));
  CHECK(may_ask(bench, NAN) && run(bench, true, 0, 0, NAN) == 300);
}

static Record rec(const char* id, char kind = 'c', size_t pad = 0) {
  return {kind, id, std::string("{\"id\":\"") + id + "\",\"pad\":\"" + std::string(pad, 'x') + "\"}"};
}
static void store() {
  const std::string dir = temp_dir();
  std::vector<std::string> sent;
  {
    Store s(dir);
    CHECK(s.batch("t", sent).empty());
    CHECK(s.put(rec("record-aaaa")) && s.put(rec("record-bbbb")) && s.put(rec("record-cccc")));
  }
  Store s(dir);  // after a restart
  CHECK(s.count() == 3);
  std::string body = s.batch("1.0", sent, 2);
  CHECK(body == "{\"v\":1,\"fw\":\"1.0\",\"vin\":\"\",\"records\":[" + rec("record-aaaa").json + "," + rec("record-bbbb").json + "]}");
  CHECK(s.settle(sent, "") == 0 && s.count() == 3);
  CHECK(s.settle(sent, "{\"error\":\"record-aaaa\"}") == 0);  // not a list of results
  CHECK(s.settle(sent, "{\"time\":\"x\",\"results\": [ { \"id\": \"record-bbbb\", \"status\":\"ok\"}]}") == 1);
  CHECK(s.count() == 2);

  // power fails mid-drive, and once more between queueing and cleaning up
  CHECK(s.checkpoint({rec("drive-check"), rec("drive-trip", 't')}));
  CHECK(s.checkpoint({rec("drive-check", 'c', 5), rec("drive-trip", 't')}));
  CHECK(s.put(rec("drive-check", 'c', 5)));
  Store again(dir);
  CHECK(again.recover() == 1);
  CHECK(again.count() == 4 && again.recover() == 0);

  // stamped by a clock that ran fast
  const std::string fast = temp_dir();
  Store q(fast);
  q.put({'c', "fast-clock", "{\"id\":\"fast-clock\",\"at\":\"2027-01-15T10:00:00Z\"}"});
  CHECK(has(q.batch("t", sent, 20, 1800000000), "\"at\":\"2027-01-15T08:00:00Z\""));
  CHECK(has(q.batch("t", sent, 20, 1900000000), "\"at\":\"2027-01-15T10:00:00Z\""));
  CHECK(has(q.batch("t", sent), "T10:00:00Z"));

  // half-written and damaged files do not get in the way
  std::ofstream(dir + "/0000000099-c-halfhalf.json.tmp") << "{";
  std::ofstream(dir + "/0000000000-c-damaged1.json") << "{\"id\":";
  Store third(dir);
  CHECK(third.count() == 5);
  third.batch("t", sent);
  CHECK(sent.size() == 4 && third.count() == 4);

  // full: recordings go before anything else
  const std::string small = temp_dir();
  Store f(small, 3);
  f.put(rec("first-check"));
  f.put(rec("first-event", 'e', 100));
  f.put(rec("second-check"));
  f.put(rec("third-check"));
  f.batch("t", sent);
  CHECK((sent == std::vector<std::string>{"first-check", "second-check", "third-check"}));
  f.put(rec("fourth-check"));
  f.batch("t", sent);
  CHECK(sent[0] == "second-check" && f.count() == 3);

  // the result of clearing the codes outlasts everything else
  const std::string tiny = temp_dir();
  Store g(tiny, 3);
  g.put(rec("the-result", 'r'));
  for (const char* id : {"check-one", "check-two", "check-three", "check-four"}) g.put(rec(id));
  g.put(rec("an-event", 'e', 100));
  g.batch("t", sent);
  CHECK((sent == std::vector<std::string>{"the-result", "check-four", "an-event"}));
  Store only(temp_dir(), 2);
  for (const char* id : {"result-one", "result-two", "result-three"}) only.put(rec(id, 'r'));
  only.batch("t", sent);
  CHECK((sent == std::vector<std::string>{"result-two", "result-three"}));  // still bounded
}

// For the end-to-end test: one drive with a fault, queued in `dir`.
static int demo(const std::string& dir, int64_t start, char kind) {
  srandom(static_cast<unsigned>(start) * 31 + static_cast<unsigned>(kind));  // two cars started in the same second must not share ids
  Rig r;
  r.car.has_odometer = kind != '0';
  if (kind == 't') r.car.make_rav4();
  r.clock = start;
  r.obd.connect();
  Store s(dir);
  Env env = r.env();
  env.new_id = [] { char x[40]; snprintf(x, sizeof x, "%08lx%08lx%08lx", random(), random(), random()); return std::string(x); };
  env.emit = [&](Record e) { s.put(e); };
  Drive d(r.obd, env, 12.5f);
  r.drive(d, 60, 0);
  r.drive(d, 600, 72);
  r.car.stored = {{0x03, 0x01}};
  r.drive(d, 230, 50);
  r.drive(d, 10, 0);
  d.finish();
  for (const auto& x : d.summary()) s.put(x);
  return 0;
}

int main(int argc, char** argv) {
  const std::string cmd = argc > 2 ? argv[1] : "";
  if (cmd == "drive" && argc == 5) return demo(argv[2], atoll(argv[3]), argv[4][0]);
  if (cmd == "batch") {
    std::vector<std::string> x;
    const std::string vin = argc > 3 ? argv[3] : "", body = Store(argv[2]).batch("host", x, 20, 0, 48 * 1024, vin);
    printf("%s", body.empty() ? ("{\"v\":1,\"fw\":\"host\",\"vin\":\"" + vin + "\",\"records\":[]}").c_str() : body.c_str());
    return 0;
  }
  if (cmd == "clear") {  // the parked car, and GarageBoy's answer on stdin
    std::string answer;
    for (int c; (c = getchar()) != EOF;) answer += static_cast<char>(c);
    srandom(4);
    Rig r;
    r.clock = time(nullptr);
    r.car.stored = {{0x03, 0x01}};
    r.obd.connect();
    Env env = r.env();
    env.new_id = [] { char x[40]; snprintf(x, sizeof x, "%08lx%08lx%08lx", random(), random(), random()); return std::string(x); };
    Store s(argv[2]);
    for (const auto& c : parse_commands(answer))
      if (c.what == "clear") clear_codes(r.obd, env, r.car.vin, c.id, [](uint32_t) {}, [&](const Record& x) { return s.put(x); });
    return 0;
  }
  if (cmd == "settle") {  // answer on stdin
    Store s(argv[2]);
    std::vector<std::string> x;
    s.batch("host", x);
    std::string answer;
    for (int c; (c = getchar()) != EOF;) answer += static_cast<char>(c);
    s.settle(x, answer);
    printf("%zu", s.count());
    return 0;
  }
  decoding();
  transport();
  stuck();
  read_only();
  clearing();
  codes();
  a_drive();
  faults();
  toyota();
  family();
  newer_standard();
  out_of_range();
  no_clock_no_vin();
  engine_rules();
  store();
  printf("%d checks, %d failed\n", checks, failed);
  return failed ? 1 : 0;
}
