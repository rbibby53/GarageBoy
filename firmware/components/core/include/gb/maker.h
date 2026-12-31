// Readings beyond the OBD-II standard. Each maker has its own, and only the cars listed in maker.cpp are asked.
//
// Requests and scalings are facts taken from the community database OBDb (https://github.com/OBDb,
// CC BY-SA 4.0): Toyota-RAV4, Hyundai-Sonata, Infiniti-QX60 and Buick-Enclave. Each is tried on the car first
// and used only if a believable answer comes back. docs/obd-protocol.md says how sure each one is.
#pragma once
#include "gb/obd.h"

namespace gb {

enum class Extra : uint8_t { kOdometer, kTank, kGearboxTemp, kOilTemp, kTires, kMisfires, kOilReset, kTireTemps, kGear, kOutside, kCabin, kAcPressure, kCount };
const char* extra_name(Extra e);

struct Extras {
  double odometer_km = NAN;
  float tank_l = NAN;           // fuel in the tank
  float gearbox_c = NAN;        // transmission fluid
  float oil_c = NAN;            // engine oil
  float since_oil_reset_km = NAN;
  std::vector<float> tires_bar;  // in the order the car lists them, which need not be wheel order; NAN = silent
  std::vector<int> misfires;     // per cylinder
  std::vector<float> tires_c;    // same order as the pressures
  float gear = NAN;              // 0 in park and neutral on some cars
  float outside_c = NAN;
  float cabin_c = NAN;
  float ac_kpa = NAN;            // refrigerant
};

// Turns an answer, without the service and identifier in front, into a value. False if it makes no sense.
using Decoder = bool (*)(const Bytes& d, Extras& out);

struct ExtraItem {
  Extra what;
  Unit unit;        // which control unit
  uint8_t service;  // 21 or 22
  uint16_t id;
  Decoder decode;
  int count = 1;    // this many identifiers in a row, answers joined
};

class Maker {
 public:
  // Tries everything known for the car with this VIN that has not answered yet. Nothing at all is asked of a car that is not described.
  void probe(ObdClient& obd, const std::string& vin);
  bool has(Extra e) const { return found_[static_cast<int>(e)] != nullptr; }
  // Reads one value into `out`; on failure `out` keeps what it had.
  bool read(ObdClient& obd, Extra e, Extras& out) const;

  // May list the same reading more than once: the first that answers is used.
  static const std::vector<ExtraItem>* items_for(const std::string& vin);

 private:
  const std::vector<ExtraItem>* items_ = nullptr;
  const ExtraItem* found_[static_cast<int>(Extra::kCount)] = {};
};

Bytes maker_request(uint8_t service, uint16_t id);
bool known_diesel(const std::string& vin);

// Every identifier the database lists for these cars, for printing raw answers to decode later.
struct SweepUnit { const char* name; Unit unit; uint8_t service; std::vector<uint16_t> ids; };
const std::vector<SweepUnit>* sweep_for(const std::string& vin);

}  // namespace gb
