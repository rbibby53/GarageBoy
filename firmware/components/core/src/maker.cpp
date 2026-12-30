#include "gb/maker.h"

#include <algorithm>

namespace gb {

namespace {
constexpr Unit kEngine{0x7E8}, kDash{0x7C8}, kClimate{0x7CC}, kTireUnit{0x758, 0x2A};

const std::vector<ExtraItem> kRav4Xa40 = {
    {Extra::kOdometer, kEngine, 0x28, "Odometer"},
    {Extra::kTank, kDash, 0x29, "Fuel in tank"},
    {Extra::kGearboxTemp, kEngine, 0x82, "Transmission fluid"},
    {Extra::kOilTemp, kEngine, 0x51, "Engine oil"},
    {Extra::kTires, kTireUnit, 0x30, "Tire pressures"},
    {Extra::kMisfires, kEngine, 0x45, "Misfires per cylinder"},
    {Extra::kOilReset, kDash, 0x41, "Since oil reset"},  // seen on a 2017 only
};
// The brake unit (7B0) is in the database too. It is left alone on purpose.
const std::vector<SweepUnit> kRav4Sweep = {
    {"engine and gearbox (7E0)", kEngine, {0x01, 0x03, 0x04, 0x05, 0x06, 0x21, 0x24, 0x25, 0x28, 0x31, 0x37, 0x39, 0x3A, 0x3C, 0x41, 0x42, 0x44, 0x45, 0x51, 0x52, 0x54, 0x81, 0x82, 0x83, 0x85, 0xB2, 0xC1, 0xE1, 0xE3}},
    {"dash (7C0)", kDash, {0x12, 0x13, 0x21, 0x23, 0x29, 0x41, 0x68, 0xA1, 0xA7}},
    {"climate (7C4)", kClimate, {0x21, 0x22, 0x24, 0x26, 0x29, 0x3C, 0x3D, 0x41, 0x43, 0x44, 0x4B, 0x4C, 0x53}},
    {"tires (750/2A)", kTireUnit, {0x16, 0x30}},
};

// RAV4 of 2013 to 2018. 2T3 and JTM are the plants that built it; the tenth character is the model year.
bool is_rav4_xa40(const std::string& vin) {
  if (!valid_vin(vin)) return false;
  const std::string maker = vin.substr(0, 3);
  return (maker == "2T3" || maker == "JTM") && vin[9] >= 'D' && vin[9] <= 'J';
}

// d: the answer after 61 and the identifier.
bool decode(Extra e, const Bytes& d, Extras& out) {
  auto temp = [](float c) { return c > -40 && c < 200; };
  switch (e) {
    case Extra::kOdometer: {
      if (d.size() < 3) return false;
      const uint32_t km = static_cast<uint32_t>(d[0]) << 16 | static_cast<uint32_t>(d[1]) << 8 | d[2];
      if (km == 0 || km > 2000000) return false;
      out.odometer_km = km;
      return true;
    }
    case Extra::kTank:
      if (d.empty() || d[0] == 0xFF || d[0] > 160) return false;  // half litres; the tank holds about 60 l
      out.tank_l = d[0] / 2.0f;
      return true;
    case Extra::kGearboxTemp: {
      if (d.size() < 2) return false;
      const float c = static_cast<float>(d[0] * 256 + d[1]) / 256.0f - 40;
      if (!temp(c)) return false;
      out.gearbox_c = c;
      return true;
    }
    case Extra::kOilTemp: {
      if (d.size() < 10) return false;
      const float c = d[9] - 40.0f;
      if (!temp(c)) return false;
      out.oil_c = c;
      return true;
    }
    case Extra::kTires: {
      if (d.size() < 4) return false;
      std::vector<float> t;
      bool any = false;
      for (int i = 0; i < 4; i++) {
        // Zero until the wheel has turned and the sensor has woken up; FF is "not known".
        const bool ok = d[i] > 29 && d[i] != 0xFF;
        t.push_back(ok ? static_cast<float>(d[i]) / 58.0f - 0.5f : NAN);
        any |= ok;
      }
      // One that has gone quiet since keeps its last value.
      for (size_t i = 0; i < 4; i++) if (std::isnan(t[i]) && out.tires_bar.size() == 4) t[i] = out.tires_bar[i];
      if (any) out.tires_bar = t;
      return true;
    }
    case Extra::kMisfires:
      if (d.size() < 7) return false;
      out.misfires.resize(4);
      for (size_t i = 0; i < 4; i++) out.misfires[i] = std::max<int>(out.misfires[i], d[3 + i]);
      return true;
    case Extra::kOilReset:
      if (d.empty() || d[0] == 0xFF) return false;
      out.since_oil_reset_km = static_cast<float>(d[0]) * 160.9344f;  // counted in hundreds of miles
      return true;
    case Extra::kCount: break;
  }
  return false;
}
}  // namespace

const std::vector<ExtraItem>* Maker::items_for(const std::string& vin) { return is_rav4_xa40(vin) ? &kRav4Xa40 : nullptr; }
const std::vector<SweepUnit>* sweep_for(const std::string& vin) { return is_rav4_xa40(vin) ? &kRav4Sweep : nullptr; }

void Maker::probe(ObdClient& obd, const std::string& vin) {
  const auto* items = items_for(vin);
  if (items != items_) have_ = 0;
  items_ = items;
  if (!items_ || obd.extended()) return;
  for (const auto& i : *items_) {
    if (has(i.what)) continue;
    Extras ignored;
    have_ |= 1u << static_cast<int>(i.what);  // read() looks at this
    if (!read(obd, i.what, ignored)) have_ &= ~(1u << static_cast<int>(i.what));
  }
}

bool Maker::read(ObdClient& obd, Extra e, Extras& out) const {
  if (!items_ || !has(e)) return false;
  for (const auto& i : *items_) {
    if (i.what != e) continue;
    const auto r = obd.ask({0x21, i.id}, i.unit);
    return !r.empty() && decode(e, Bytes(r[0].data.begin() + 2, r[0].data.end()), out);
  }
  return false;
}

}  // namespace gb
