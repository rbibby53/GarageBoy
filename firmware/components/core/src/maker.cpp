#include "gb/maker.h"

#include <algorithm>

namespace gb {

namespace {
constexpr Unit kEngine{0x7E8}, kGearbox{0x7E9}, kGearboxGm{0x7EA};
constexpr Unit kToyotaDash{0x7C8}, kToyotaClimate{0x7CC}, kToyotaTires{0x758, 0x2A};
constexpr Unit kHyundaiDash{0x7CE}, kHyundaiTires{0x7DE}, kHyundaiBody{0x7A8};
// These answer 20 above the question (hex), General Motors' body unit 400 above.
constexpr Unit kNissanDash{0x763, -1, 0x743}, kNissanClimate{0x764, -1, 0x744}, kNissanTires{0x778, -1, 0x758}, kGmBody{0x641, -1, 0x241};

// ---- decoders ----------------------------------------------------------------

bool odometer(const Bytes& d, size_t at, Extras& out) {
  if (d.size() < at + 3) return false;
  const uint32_t km = static_cast<uint32_t>(d[at]) << 16 | static_cast<uint32_t>(d[at + 1]) << 8 | d[at + 2];
  if (km == 0 || km > 2000000) return false;
  out.odometer_km = km;
  return true;
}
bool temperature(float c, float& out) {
  if (!(c > -40 && c < 200)) return false;
  out = c;
  return true;
}
bool half_litres(const Bytes& d, size_t at, Extras& out) {
  if (d.size() <= at || d[at] > 160) return false;  // FF is "not known"; no tank here holds 80 l
  out.tank_l = static_cast<float>(d[at]) / 2.0f;
  return true;
}
// NAN for a sensor that has not reported: they sleep until the wheel has turned.
bool tires(std::vector<float> t, Extras& out) {
  bool any = false;
  for (size_t i = 0; i < t.size(); i++) {
    any |= !std::isnan(t[i]);
    // One that has gone quiet since keeps its last value.
    if (std::isnan(t[i]) && out.tires_bar.size() == t.size()) t[i] = out.tires_bar[i];
  }
  if (any) out.tires_bar = std::move(t);
  return true;
}
constexpr float kPsi = 14.50377f;

bool toyota_odometer(const Bytes& d, Extras& out) { return odometer(d, 0, out); }
bool toyota_tank(const Bytes& d, Extras& out) { return half_litres(d, 0, out); }
bool toyota_gearbox(const Bytes& d, Extras& out) {
  return d.size() >= 2 && temperature(static_cast<float>(d[0] * 256 + d[1]) / 256.0f - 40, out.gearbox_c);
}
bool toyota_oil(const Bytes& d, Extras& out) { return d.size() >= 10 && temperature(d[9] - 40.0f, out.oil_c); }
bool toyota_tires(const Bytes& d, Extras& out) {
  if (d.size() < 4) return false;
  std::vector<float> t;
  for (int i = 0; i < 4; i++) t.push_back(d[i] > 29 && d[i] != 0xFF ? static_cast<float>(d[i]) / 58.0f - 0.5f : NAN);
  return tires(std::move(t), out);
}
bool toyota_gear(const Bytes& d, Extras& out) {
  if (d.empty() || d[0] > 6) return false;
  out.gear = d[0];
  return true;
}
bool toyota_outside(const Bytes& d, Extras& out) { return d.size() == 1 && d[0] && d[0] != 0xFF && temperature(static_cast<float>(d[0]) * 0.35f - 23.3f, out.outside_c); }
bool toyota_cabin(const Bytes& d, Extras& out) { return d.size() == 1 && d[0] && d[0] != 0xFF && temperature(static_cast<float>(d[0]) * 0.25f - 6.5f, out.cabin_c); }
bool toyota_ac(const Bytes& d, Extras& out) {
  if (d.size() != 1 || d[0] == 0xFF) return false;
  const float kpa = static_cast<float>(d[0]) * 14.71f - 456.68f;
  if (kpa < 0) return false;
  out.ac_kpa = kpa;
  return true;
}
bool toyota_misfires(const Bytes& d, Extras& out) {
  if (d.size() < 7) return false;
  out.misfires.resize(4);
  for (size_t i = 0; i < 4; i++) out.misfires[i] = std::max<int>(out.misfires[i], d[3 + i]);
  return true;
}
bool toyota_oil_reset(const Bytes& d, Extras& out) {
  if (d.empty() || d[0] == 0xFF) return false;
  out.since_oil_reset_km = static_cast<float>(d[0]) * 160.9344f;  // counted in hundreds of miles
  return true;
}

bool hyundai_tank(const Bytes& d, Extras& out) { return half_litres(d, 4, out); }
bool hyundai_gearbox(const Bytes& d, Extras& out) { return d.size() >= 14 && d[13] != 0xFF && temperature(d[13] - 40.0f, out.gearbox_c); }
bool hyundai_oil(const Bytes& d, Extras& out) { return d.size() >= 35 && d[34] != 0xFF && temperature(static_cast<float>(d[34]) * 0.75f - 48, out.oil_c); }
bool hyundai_tires(const Bytes& d, Extras& out) {
  if (d.size() < 29) return false;
  std::vector<float> t;
  for (size_t i : {4, 12, 20, 28}) t.push_back(d[i] && d[i] != 0xFF ? static_cast<float>(d[i]) / 5.0f / kPsi : NAN);
  return tires(std::move(t), out);
}

bool hyundai_tire_temps(const Bytes& d, Extras& out) {
  if (d.size() < 30) return false;
  std::vector<float> t;
  for (size_t i : {4, 12, 20, 28}) t.push_back(d[i] && d[i] != 0xFF && d[i + 1] != 0xFF ? d[i + 1] - 50.0f : NAN);  // no pressure: still asleep
  if (std::all_of(t.begin(), t.end(), [](float c) { return std::isnan(c); })) return true;
  out.tires_c = std::move(t);
  return true;
}
bool hyundai_gear(const Bytes& d, Extras& out) {
  if (d.size() < 22 || d[21] > 8) return false;
  out.gear = d[21];
  return true;
}

bool nissan_odometer(const Bytes& d, Extras& out) { return odometer(d, 7, out); }
bool nissan_tires(const Bytes& d, Extras& out) {
  std::vector<float> t;
  for (uint8_t x : d) t.push_back(x && x != 0xFF ? static_cast<float>(x) / 4.0f / kPsi : NAN);
  return t.size() == 4 && tires(std::move(t), out);
}

bool gm_gearbox(const Bytes& d, Extras& out) { return d.size() == 1 && d[0] && d[0] != 0xFF && temperature(d[0] - 40.0f, out.gearbox_c); }
bool gm_oil(const Bytes& d, Extras& out) { return d.size() == 1 && d[0] && d[0] != 0xFF && temperature(d[0] - 40.0f, out.oil_c); }

// ---- cars ----------------------------------------------------------------------
// Brake, steering, airbag and driver-assistance units are in the database too. They are left alone on purpose.

const std::vector<ExtraItem> kRav4 = {
    {Extra::kOdometer, kEngine, 0x21, 0x28, toyota_odometer},
    {Extra::kTank, kToyotaDash, 0x21, 0x29, toyota_tank},
    {Extra::kGearboxTemp, kEngine, 0x21, 0x82, toyota_gearbox},
    {Extra::kOilTemp, kEngine, 0x21, 0x51, toyota_oil},
    {Extra::kTires, kToyotaTires, 0x21, 0x30, toyota_tires},
    {Extra::kMisfires, kEngine, 0x21, 0x45, toyota_misfires},
    {Extra::kOilReset, kToyotaDash, 0x21, 0x41, toyota_oil_reset},  // seen on a 2017 only
    {Extra::kGear, kEngine, 0x21, 0x85, toyota_gear},
    {Extra::kOutside, kToyotaClimate, 0x21, 0x22, toyota_outside},
    {Extra::kCabin, kToyotaClimate, 0x21, 0x21, toyota_cabin},
    {Extra::kAcPressure, kToyotaClimate, 0x21, 0x53, toyota_ac},
};
const std::vector<SweepUnit> kRav4Sweep = {
    {"engine and gearbox (7E0)", kEngine, 0x21, {0x01, 0x03, 0x04, 0x05, 0x06, 0x21, 0x24, 0x25, 0x28, 0x31, 0x37, 0x39, 0x3A, 0x3C, 0x41, 0x42, 0x44, 0x45, 0x51, 0x52, 0x54, 0x81, 0x82, 0x83, 0x85, 0xB2, 0xC1, 0xE1, 0xE3}},
    {"dash (7C0)", kToyotaDash, 0x21, {0x12, 0x13, 0x21, 0x23, 0x29, 0x41, 0x68, 0xA1, 0xA7}},
    {"climate (7C4)", kToyotaClimate, 0x21, {0x21, 0x22, 0x24, 0x26, 0x29, 0x3C, 0x3D, 0x41, 0x43, 0x44, 0x4B, 0x4C, 0x53}},
    {"tires (750/2A)", kToyotaTires, 0x21, {0x16, 0x30}},
};

const std::vector<ExtraItem> kSonata = {
    {Extra::kTank, kHyundaiDash, 0x22, 0xB002, hyundai_tank},
    {Extra::kGearboxTemp, kGearbox, 0x21, 0xA0, hyundai_gearbox},
    {Extra::kOilTemp, kEngine, 0x22, 0xE001, hyundai_oil},
    {Extra::kTires, kHyundaiTires, 0x21, 0x06, hyundai_tires},
    {Extra::kTireTemps, kHyundaiTires, 0x21, 0x06, hyundai_tire_temps},
    {Extra::kGear, kGearbox, 0x21, 0xA0, hyundai_gear},
};
const std::vector<SweepUnit> kSonataSweep = {
    {"engine (7E0)", kEngine, 0x21, {0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x07, 0x08, 0x0A, 0x0B, 0x0D, 0x0E, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1D, 0x20, 0x21, 0x22, 0x23, 0x27, 0xA0, 0xB3}},
    {"engine (7E0)", kEngine, 0x22, {0x21A0, 0xE001, 0xE002, 0xE003, 0xE004, 0xE005, 0xE006, 0xE007, 0xE009, 0xE00A, 0xE00D, 0xE00E, 0xE010, 0xE011, 0xE013, 0xE014, 0xE019, 0xE01D, 0xE020, 0xE021, 0xE023, 0xE0F2, 0xED01, 0xED02, 0xED03, 0xED04, 0xED05, 0xED06, 0xED07, 0xED08, 0xED13, 0xED27}},
    {"gearbox (7E1)", kGearbox, 0x21, {0xA0, 0xA1}},
    {"gearbox (7E1)", kGearbox, 0x22, {0x01A0, 0x01A4, 0x01A5}},
    {"dash (7C6)", kHyundaiDash, 0x22, {0xB002}},
    {"tires (7D6)", kHyundaiTires, 0x21, {0x06}},
    {"body (7A0)", kHyundaiBody, 0x22, {0xB008, 0xB009, 0xB00C, 0xC002, 0xC00B, 0xC00C, 0xC00D, 0xC00E, 0xC00F}},
};

const std::vector<ExtraItem> kQx60 = {
    {Extra::kOdometer, kNissanDash, 0x21, 0x01, nissan_odometer},        // seen on a 2014
    {Extra::kTires, kNissanDash, 0x22, 0x0E25, nissan_tires, 4},         // seen on a 2023, refused by a 2014
};
const std::vector<SweepUnit> kQx60Sweep = {
    {"dash (743)", kNissanDash, 0x21, {0x01}},
    {"dash (743)", kNissanDash, 0x22, {0x0E01, 0x0E25, 0x0E26, 0x0E27, 0x0E28}},
    {"climate (744)", kNissanClimate, 0x22, {0x4007, 0x4008, 0xF467}},
    {"tires (758)", kNissanTires, 0x21, {0x10}},
    {"engine (7E0)", kEngine, 0x22, {0x1124, 0x112A, 0x1139, 0x1223, 0x1225, 0x1307, 0x130D, 0x1313}},
    {"gearbox (7E1)", kGearbox, 0x21, {0x03, 0x10}},
    {"gearbox (7E1)", kGearbox, 0x22, {0x1101, 0x1102, 0x1103, 0x110C, 0x110D, 0x110E, 0x110F, 0x1110, 0x1111, 0x1112, 0x1113, 0x1114, 0x1201, 0x1202, 0x1203, 0x1204, 0x1205, 0x1206, 0x1207, 0x1208, 0x120C, 0x120D, 0x120E, 0x120F, 0x1210, 0x1212, 0x1213, 0x1214, 0x1215, 0x1216, 0x1218, 0x1219, 0x121A, 0x121B, 0x121C, 0x121D, 0x121E, 0x121F, 0x1221, 0x1222, 0x1223}},
};

// Listed for General Motors in general; nobody has recorded an answer from these two cars.
const std::vector<ExtraItem> kEnclave = {
    {Extra::kGearboxTemp, kGearboxGm, 0x22, 0x1940, gm_gearbox},
    {Extra::kGearboxTemp, kGearbox, 0x22, 0x1940, gm_gearbox},
    {Extra::kGearboxTemp, kEngine, 0x22, 0x1940, gm_gearbox},
    {Extra::kOilTemp, kEngine, 0x22, 0x1154, gm_oil},
};
const std::vector<ExtraItem> kDuramax = {
    {Extra::kGearboxTemp, kGearboxGm, 0x22, 0x1940, gm_gearbox},
    {Extra::kGearboxTemp, kGearbox, 0x22, 0x1940, gm_gearbox},
    {Extra::kGearboxTemp, kEngine, 0x22, 0x1940, gm_gearbox},
};
const std::vector<SweepUnit> kGmSweep = {
    {"engine (7E0)", kEngine, 0x22, {0x000D, 0x0010, 0x0052, 0x005C, 0x005E, 0x009D, 0x1141, 0x1145, 0x114B, 0x1154, 0x1161, 0x1170, 0x1171, 0x1172, 0x1192, 0x1193, 0x1194, 0x1195, 0x1196, 0x1197, 0x1198, 0x1199, 0x119D, 0x119E, 0x119F, 0x11A1, 0x11A6, 0x11EA, 0x11EB, 0x11EC, 0x11ED, 0x11F8, 0x11F9, 0x11FA, 0x11FB, 0x1200, 0x1201, 0x1202, 0x1203, 0x1204, 0x1205, 0x1206, 0x1207, 0x1208, 0x1251, 0x125D, 0x125E, 0x129A, 0x12C3, 0x12C4, 0x12D9, 0x13AF, 0x1470, 0x1538, 0x153E, 0x1564, 0x162F, 0x1630, 0x1631, 0x1632, 0x1633, 0x1634, 0x1635, 0x1636, 0x1940, 0x1991, 0x1992, 0x1993, 0x1994, 0x1995, 0x1997, 0x1998, 0x1999, 0x199A, 0x199E, 0x199F, 0x19DE, 0x20AC, 0x20E3, 0x30AD, 0x30AE, 0x3201, 0x3218, 0x328A, 0x3318, 0x3372, 0x3635, 0x36A7, 0x3812, 0x4DC0, 0xF432}},
    {"gearbox (7E1)", kGearbox, 0x22, {0x1940, 0x280D}},
    {"gearbox (7E2)", kGearboxGm, 0x22, {0x1940, 0x1991, 0x199A, 0x1B30, 0x280D, 0x295A}},
    {"body and tires (241)", kGmBody, 0x22, {0x4005, 0x4006, 0x4007, 0x4008, 0x5005, 0x5006, 0x5007, 0x5008}},
};

// Checked against the VIN decoder of the US road safety agency. The tenth character is the model year.
struct Car {
  bool (*is)(const std::string& vin, char year);
  const std::vector<ExtraItem>* items;
  const std::vector<SweepUnit>* sweep;
  bool diesel;
};
const Car kCars[] = {
    // RAV4 2013-2018. JTM alone is not enough: Land Cruisers have it too.
    {[](const std::string& v, char y) { return (!v.compare(0, 3, "2T3") || !v.compare(0, 3, "JTM")) && !v.compare(5, 3, "REV") && y >= 'D' && y <= 'J'; }, &kRav4, &kRav4Sweep, false},
    // Sonata 2015-2017, petrol, built in Alabama. The hybrids are KMH.
    {[](const std::string& v, char y) { return !v.compare(0, 4, "5NPE") && y >= 'F' && y <= 'H'; }, &kSonata, &kSonataSweep, false},
    // QX60 2014-2020
    {[](const std::string& v, char y) { return !v.compare(0, 3, "5N1") && !v.compare(4, 3, "L0M") && y >= 'E' && y <= 'L'; }, &kQx60, &kQx60Sweep, false},
    // Enclave 2010-2017
    {[](const std::string& v, char y) { return !v.compare(0, 4, "5GAK") && y >= 'A' && y <= 'H'; }, &kEnclave, &kGmSweep, false},
    // Silverado 2500HD and 3500 of 2006 and 2007, old body: D is the LBZ diesel, 2 the LLY
    {[](const std::string& v, char y) { return !v.compare(0, 3, "1GC") && (v[5] == '2' || v[5] == '3') && (v[7] == 'D' || v[7] == '2') && (y == '6' || y == '7'); }, &kDuramax, &kGmSweep, true},
};
const Car* car_for(const std::string& vin) {
  if (!valid_vin(vin)) return nullptr;
  for (const Car& c : kCars) if (c.is(vin, vin[9])) return &c;
  return nullptr;
}
}  // namespace

const std::vector<ExtraItem>* Maker::items_for(const std::string& vin) { const Car* c = car_for(vin); return c ? c->items : nullptr; }
const std::vector<SweepUnit>* sweep_for(const std::string& vin) { const Car* c = car_for(vin); return c ? c->sweep : nullptr; }
bool known_diesel(const std::string& vin) { const Car* c = car_for(vin); return c && c->diesel; }

const char* extra_name(Extra e) {
  static const char* const kNames[] = {"Odometer", "Fuel in tank", "Transmission fluid", "Engine oil", "Tire pressures", "Misfires per cylinder", "Since oil reset",
                                       "Tire temperatures", "Gear", "Outside temperature", "Cabin temperature", "A/C pressure"};
  return kNames[static_cast<int>(e)];
}

Bytes maker_request(uint8_t service, uint16_t id) {
  if (service == 0x22) return {service, static_cast<uint8_t>(id >> 8), static_cast<uint8_t>(id)};
  return {service, static_cast<uint8_t>(id)};
}

static bool fetch(ObdClient& obd, const ExtraItem& item, Extras& out) {
  Bytes all;
  for (int n = 0; n < item.count; n++) {
    const Bytes request = maker_request(item.service, static_cast<uint16_t>(item.id + n));
    const auto r = obd.ask(request, item.unit);
    if (r.empty()) return false;
    all.insert(all.end(), r[0].data.begin() + static_cast<long>(request.size()), r[0].data.end());
  }
  return item.decode(all, out);
}

void Maker::probe(ObdClient& obd, const std::string& vin) {
  const auto* items = items_for(vin);
  if (items != items_) std::fill(std::begin(found_), std::end(found_), nullptr);
  items_ = items;
  if (!items_ || obd.extended()) return;
  for (const auto& i : *items_) {
    Extras ignored;
    if (!has(i.what) && fetch(obd, i, ignored)) found_[static_cast<int>(i.what)] = &i;
  }
}

bool Maker::read(ObdClient& obd, Extra e, Extras& out) const {
  const ExtraItem* i = found_[static_cast<int>(e)];
  return i && fetch(obd, *i, out);
}

}  // namespace gb
