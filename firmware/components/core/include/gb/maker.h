// Readings beyond the OBD-II standard. Each maker has its own; so far only one car is described.
//
// The Toyota requests and scalings are facts taken from the community database OBDb
// (https://github.com/OBDb/Toyota-RAV4, CC BY-SA 4.0), where they were read from 2014, 2015 and 2017
// cars of the same generation. Nobody has recorded them for a 2013 one, so each is tried on the car
// first and used only if a believable answer comes back.
#pragma once
#include "gb/obd.h"

namespace gb {

enum class Extra : uint8_t { kOdometer, kTank, kGearboxTemp, kOilTemp, kTires, kMisfires, kOilReset, kCount };

struct ExtraItem {
  Extra what;
  Unit unit;    // which control unit
  uint8_t id;   // service 21 identifier
  const char* name;
};

struct Extras {
  double odometer_km = NAN;
  float tank_l = NAN;           // fuel in the tank
  float gearbox_c = NAN;        // transmission fluid, pan
  float oil_c = NAN;            // engine oil
  float since_oil_reset_km = NAN;
  std::vector<float> tires_bar;  // in the order the sensors are registered, which is not wheel order; NAN = silent
  std::vector<int> misfires;     // per cylinder
};

class Maker {
 public:
  // Tries everything known for the car with this VIN that has not answered yet. Nothing at all is asked of a car that is not described.
  void probe(ObdClient& obd, const std::string& vin);
  bool has(Extra e) const { return have_ & (1u << static_cast<int>(e)); }
  // Reads one value into `out`; on failure `out` keeps what it had.
  bool read(ObdClient& obd, Extra e, Extras& out) const;

  static const std::vector<ExtraItem>* items_for(const std::string& vin);

 private:
  const std::vector<ExtraItem>* items_ = nullptr;
  uint32_t have_ = 0;
};

// Every identifier the database lists for these cars, for printing raw answers to decode later.
struct SweepUnit { const char* name; Unit unit; std::vector<uint8_t> ids; };
const std::vector<SweepUnit>* sweep_for(const std::string& vin);

}  // namespace gb
