// A pretend car on a pretend CAN bus, answering frame by frame like ISO 15765 control units.
// Time is simulated: waiting costs nothing.
#pragma once
#include <deque>
#include <functional>
#include <map>
#include <string>
#include <vector>

#include "gb/obd.h"

struct SimEcu {
  uint32_t reply_id;
  std::map<gb::Bytes, gb::Bytes> answers;  // request -> whole message
  int pending_first = 0;                   // answers "please wait" this many times
  bool mute = false;
  int address = -1;                        // shares its id: first byte of every frame
  gb::Bytes rest;                          // what is left of a long answer, waiting for the go-ahead
  uint8_t next = 1;
  uint32_t request_id = 0;                 // 0: 8 below the answer
};

class SimBus : public gb::CanBus {
 public:
  bool ext = false;
  bool plugged = true;
  int drop_frame = -1;  // lose the n-th frame of the next long answer
  bool noise = false;   // other traffic on the bus
  std::vector<SimEcu> ecus;
  std::vector<gb::Frame> sent;
  std::function<void()> on_request, on_clear;
  uint32_t now = 1000;

  uint32_t now_ms() override { return now; }

  bool send(const gb::Frame& f) override {
    now += 1;
    sent.push_back(f);
    if (!plugged) return false;
    if (f.ext != ext) return true;  // someone acknowledges it, nobody answers
    for (auto& e : ecus) {
      const uint32_t phys = ext ? 0x18DA00F1u | ((e.reply_id & 0xFF) << 8) : e.request_id ? e.request_id : e.reply_id - 8;
      const bool functional = f.id == (ext ? 0x18DB33F1u : 0x7DFu);
      if (e.mute || (!functional && f.id != phys)) continue;
      const int skip = e.address >= 0 ? 1 : 0;
      if (skip && (functional || f.data[0] != e.address)) continue;
      if ((f.data[skip] >> 4) == 3) { flow(e); continue; }
      if (on_request) on_request();
      const gb::Bytes req(f.data + skip + 1, f.data + skip + 1 + (f.data[skip] & 15));
      const auto it = e.answers.find(req);
      if (it == e.answers.end()) {
        if (!functional) push(e, {0x03, 0x7F, req[0], 0x12}, 10);  // not supported
        continue;
      }
      for (int i = 0; i < e.pending_first; i++) push(e, {0x03, 0x7F, req[0], 0x78}, 20);
      if (req[0] == 4 && &e == &ecus[0] && on_clear) on_clear();
      if (e.mute) continue;
      reply(e, it->second, e.pending_first ? 400 : 10);
    }
    return true;
  }

  bool recv(gb::Frame& f, uint32_t timeout_ms) override {
    if (noise && timeout_ms && ++noise_n_ % 2) { f = {}; f.id = 0x2C4; f.len = 8; now += 1; return true; }
    if (queue_.empty() || queue_.front().at > now + timeout_ms) { now += timeout_ms; return false; }
    now = std::max(now, queue_.front().at);
    f = queue_.front().f;
    queue_.pop_front();
    return true;
  }

 private:
  struct Timed { uint32_t at; gb::Frame f; };
  std::deque<Timed> queue_;
  uint32_t noise_n_ = 0;

  void push(const SimEcu& e, gb::Bytes d, uint32_t delay) {
    const uint32_t id = e.reply_id;
    if (e.address >= 0) d.insert(d.begin(), static_cast<uint8_t>(e.address));
    gb::Frame f;
    f.id = id;
    f.ext = ext;
    f.len = 8;
    std::fill(f.data, f.data + 8, 0xAA);  // padding must not be read as data
    std::copy(d.begin(), d.end(), f.data);
    const uint32_t at = std::max(now + delay, queue_.empty() ? 0 : queue_.back().at);
    queue_.push_back({at, f});
  }
  void reply(SimEcu& e, const gb::Bytes& m, uint32_t delay) {
    const size_t skip = e.address >= 0 ? 1 : 0;
    if (m.size() <= 7 - skip) {
      gb::Bytes d{static_cast<uint8_t>(m.size())};
      d.insert(d.end(), m.begin(), m.end());
      push(e, d, delay);
      return;
    }
    gb::Bytes d{static_cast<uint8_t>(0x10 | (m.size() >> 8)), static_cast<uint8_t>(m.size())};
    const auto cut = m.begin() + static_cast<long>(6 - skip);
    d.insert(d.end(), m.begin(), cut);
    push(e, d, delay);
    e.rest.assign(cut, m.end());
    e.next = 1;
  }
  void flow(SimEcu& e) {
    for (int n = 0; !e.rest.empty(); n++) {
      const size_t k = std::min<size_t>(e.address >= 0 ? 6 : 7, e.rest.size());
      gb::Bytes d{static_cast<uint8_t>(0x20 | e.next)};
      d.insert(d.end(), e.rest.begin(), e.rest.begin() + static_cast<long>(k));
      if (n != drop_frame) push(e, d, 2);
      e.rest.erase(e.rest.begin(), e.rest.begin() + static_cast<long>(k));
      e.next = (e.next + 1) & 15;
    }
    drop_frame = -1;
  }
};

// What the car is doing, turned into answers.
struct SimCar {
  SimBus& bus;
  std::string vin = "JTMS1M00000000001";
  double odometer_km = 93845.2;
  bool has_odometer = true;
  double since_clear_km = 4200;
  double speed = 0, coolant = 20, rpm = 0;
  std::vector<gb::Bytes> stored, pending;  // {hi, lo}
  std::vector<gb::Bytes> gearbox_stored;
  bool refuses_clearing = false;
  int cleared = 0;
  bool modern = false;                     // answers the newer parts of the standard too
  std::vector<gb::Bytes> permanent;
  int misfires = 0;                        // of cylinder 3

  explicit SimCar(SimBus& b, bool ext = false) : bus(b) {
    b.ext = ext;
    b.ecus.resize(2);
    b.ecus[0].reply_id = ext ? 0x18DAF110 : 0x7E8;
    b.ecus[1].reply_id = ext ? 0x18DAF118 : 0x7E9;
    b.on_request = [this] { refresh(); };
    b.on_clear = [this] { cleared++; stored.clear(); pending.clear(); gearbox_stored.clear(); since_clear_km = 0; };
    refresh();
  }

  // A 2013 RAV4 as far as anyone has recorded one: the answers are frames captured from 2014 and 2015 cars.
  void make_rav4() {
    vin = "2T3DFREV0DW000001";
    has_odometer = false;
    bus.ecus.resize(4);
    auto& engine = bus.ecus[0].answers;
    engine[{0x21, 0x28}] = {0x61, 0x28, 0x02, 0x57, 0xFF};
    engine[{0x21, 0x82}] = {0x61, 0x82, 0x75, 0x80};
    engine[{0x21, 0x51}] = {0x61, 0x51, 0, 0, 0, 0, 0, 0x29, 0xB7, 0x80, 0x3C, 0x7F, 0x7F, 0x36, 0x30, 0, 0, 0xF1, 0x9E, 0x60, 0x3D, 0x40, 0, 0x80, 0xCD, 0x89, 0xC5, 0x80, 0, 0x80, 0, 0x80, 0};
    engine[{0x21, 0x85}] = {0x61, 0x85, 0x05, 0xA0, 0x18};
    engine[{0x21, 0x45}] = {0x61, 0x45, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x76, 0, 0x80};
    bus.ecus[2].reply_id = 0x7C8;
    bus.ecus[2].answers[{0x21, 0x29}] = {0x61, 0x29, 0x6B};
    bus.ecus[3].reply_id = 0x758;
    bus.ecus[3].address = 0x2A;
    bus.ecus[3].answers[{0x21, 0x30}] = {0x61, 0x30, 0xAD, 0xAB, 0xA9, 0xAF, 0};
    auto& climate = add(0x7CC).answers;
    climate[{0x21, 0x21}] = {0x61, 0x21, 0x74};
    climate[{0x21, 0x22}] = {0x61, 0x22, 0x5B};
    climate[{0x21, 0x53}] = {0x61, 0x53, 0x43};
    refresh();
  }

  SimEcu& add(uint32_t reply_id, uint32_t request_id = 0) {
    bus.ecus.push_back({});
    bus.ecus.back().reply_id = reply_id;
    bus.ecus.back().request_id = request_id;
    return bus.ecus.back();
  }
  // Frames captured from 2016 Sonatas.
  void make_sonata() {
    vin = "5NPE24AF0GH000001";
    has_odometer = false;
    add(0x7CE).answers[{0x22, 0xB0, 0x02}] = {0x62, 0xB0, 0x02, 0xC0, 0, 0, 0, 0x16, 0x9F, 0};
    add(0x7DE).answers[{0x21, 0x06}] = {0x61, 0x06, 0x80, 0x37, 0xA3, 0xE4, 0x6A, 0x38, 0x1C, 0x0A, 0x80, 0x37, 0xBB, 0xA7, 0x78, 0x39, 0x1C, 0x12, 0x80, 0x37,
                                        0x9A, 0xBE, 0x76, 0x37, 0x1C, 0x1A, 0x80, 0x37, 0xB7, 0xF0, 0x78, 0x37, 0x1D, 0x22};
    bus.ecus[0].answers[{0x22, 0xE0, 0x01}] = {0x62, 0xE0, 0x01, 0x9B, 0xB7, 0x3E, 0, 0xD1, 0xCE, 0x4B, 0, 0, 0x64, 0, 0, 0, 0, 0x1D, 0x03, 0x8B,
                                               0x62, 0x80, 0x29, 0x15, 0, 0, 0x5D, 0, 0xB8, 0x0D, 0x01, 0x69, 0x22, 0x03, 0x04, 0x01, 0x80, 0xB9, 0x60, 0x1B, 0x06};
    bus.ecus[1].answers[{0x21, 0xA0}] = {0x61, 0xA0, 0xFF, 0x3F, 0, 0, 0, 0, 0, 0x11, 0, 0, 0, 0, 0, 0x6E, 0, 0, 0, 0, 0, 0, 0x0B, 0, 0, 0xFF, 0xF0};
    refresh();
  }
  // The odometer frames are from a 2014 QX60, the tires from a 2023.
  void make_qx60(bool with_tires) {
    vin = "5N1DL0MN0KC000001";
    has_odometer = false;
    auto& dash = add(0x763, 0x743).answers;
    dash[{0x21, 0x01}] = {0x61, 0x01, 0, 0, 0, 0, 0, 0, 0, 0x02, 0x29, 0x77, 0x22, 0xF8, 0x10};
    if (with_tires) for (uint8_t i = 0; i < 4; i++) dash[{0x22, 0x0E, static_cast<uint8_t>(0x25 + i)}] = {0x62, 0x0E, static_cast<uint8_t>(0x25 + i), static_cast<uint8_t>(i == 2 ? 0 : 0x7C + i)};
    refresh();
  }
  // Made up: nobody has recorded these.
  void make_duramax() {
    vin = "1GCHK23D06F000001";
    has_odometer = false;
    add(0x7EA).answers[{0x22, 0x19, 0x40}] = {0x62, 0x19, 0x40, 130};
    refresh();
  }

  static gb::Bytes bitmap(std::initializer_list<int> offsets) {
    gb::Bytes b(4);
    for (int o : offsets) b[(o - 1) / 8] |= 0x80 >> ((o - 1) % 8);
    return b;
  }
  void refresh() {
    using gb::Bytes;
    auto& a = bus.ecus[0].answers;
    auto set = [&](Bytes req, Bytes data) {
      Bytes m{static_cast<uint8_t>(req[0] | 0x40)};
      m.insert(m.end(), req.begin() + 1, req.end());
      m.insert(m.end(), data.begin(), data.end());
      a[req] = m;
    };
    auto u8 = [](double x) { return static_cast<uint8_t>(x); };
    auto u16 = [&](double x) { const auto n = static_cast<uint32_t>(x); return Bytes{static_cast<uint8_t>(n >> 8), static_cast<uint8_t>(n)}; };
    set({1, 0x00}, bitmap({1, 4, 5, 6, 7, 0x0C, 0x0D, 0x0F, 0x10, 0x11, 32}));
    set({1, 0x20}, has_odometer ? bitmap({0x0F, 0x11, 32}) : bitmap({0x0F, 0x11}));
    if (has_odometer) {
      set({1, 0x40}, bitmap({32}));
      set({1, 0x60}, bitmap({32}));
      set({1, 0x80}, bitmap({32}));
      set({1, 0xA0}, bitmap({6}));
      const auto o = static_cast<uint32_t>(odometer_km * 10);
      set({1, 0xA6}, {u8(o >> 24), u8((o >> 16) & 255), u8((o >> 8) & 255), u8(o & 255)});
    }
    set({1, 0x01}, {static_cast<uint8_t>((stored.empty() ? 0 : 0x80) | stored.size()), 0x07, 0xE5, 0x04});
    set({1, 0x04}, {90});
    set({1, 0x05}, {u8(coolant + 40)});
    set({1, 0x06}, {131});
    set({1, 0x07}, {133});
    set({1, 0x0C}, u16(rpm * 4));
    set({1, 0x0D}, {u8(speed)});
    set({1, 0x0F}, {65});
    set({1, 0x10}, u16(speed > 0 ? 1200 : 250));
    set({1, 0x11}, {50});
    set({1, 0x2F}, {180});
    set({1, 0x31}, u16(since_clear_km));
    set({9, 0x02}, [&] { Bytes b{1}; b.insert(b.end(), vin.begin(), vin.end()); return b; }());
    if (modern) {
      set({1, 0x20}, bitmap({1, 0x0F, 0x11, 0x1C, 0x1D, 32}));
      set({1, 0x40}, bitmap({6, 0x1C}));
      set({1, 0x21}, u16(stored.empty() ? 0 : 120));
      set({1, 0x3C}, u16((600 + 40) * 10));
      set({1, 0x3D}, u16((640 + 40) * 10));
      set({1, 0x46}, {70});
      set({1, 0x5C}, {135});
      set({6, 0xA0}, {0xFE, 0, 0, 0});  // the engine and six cylinders
      for (uint8_t c = 0; c < 6; c++) {
        const uint8_t m = static_cast<uint8_t>(0xA2 + c), n = c == 2 ? static_cast<uint8_t>(misfires) : 0;
        a[{6, m}] = {0x46, m, 0x0B, 0x24, 0, static_cast<uint8_t>(n / 2), 0, 0, 0xFF, 0xFF, m, 0x0C, 0x24, 0, n, 0, 0, 0xFF, 0xFF};
      }
    }
    auto codes = [](uint8_t mode, const std::vector<Bytes>& list) {
      Bytes m{mode, static_cast<uint8_t>(list.size())};
      for (const auto& c : list) m.insert(m.end(), c.begin(), c.end());
      return m;
    };
    a.erase({4});
    if (!refuses_clearing) a[{4}] = {0x44};
    a[{3}] = codes(0x43, stored);
    a[{7}] = codes(0x47, pending);
    if (modern) a[{0x0A}] = codes(0x4A, permanent);
    bus.ecus[1].answers[{3}] = codes(0x43, gearbox_stored);
    bus.ecus[1].answers[{7}] = codes(0x47, {});
    bus.ecus[1].answers[{1, 0x00}] = Bytes{0x41, 0x00, 0x80, 0, 0, 0};
    if (!stored.empty()) {
      a[{2, 0x02, 0}] = {0x42, 0x02, 0, stored[0][0], stored[0][1]};
      a[{2, 0x0C, 0}] = {0x42, 0x0C, 0, 0x0B, 0xB8};
      a[{2, 0x05, 0}] = {0x42, 0x05, 0, 130};
    } else {
      a[{2, 0x02, 0}] = {0x42, 0x02, 0, 0, 0};
    }
  }
  void second(double kmh) {
    speed = kmh;
    rpm = kmh > 0 ? 1800 : 750;
    odometer_km += kmh / 3600;
    since_clear_km += kmh / 3600;
    if (coolant < 90) coolant += 0.2;
  }
};
