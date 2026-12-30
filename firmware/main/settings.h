// What the owner types in over USB. Kept in the chip's own storage, never in the source.
#pragma once
#include <string>

struct Settings {
  std::string ssid, pass, url, key;
  std::string vin;       // for cars that do not report one
  bool sense = false;    // the 12 V divider is fitted: sleep and wake by voltage
  float ratio = 5.545f;  // car volts per volt at the pin, 1M over 220k; corrected by `volts`

  void load();
  bool set(const std::string& name, const std::string& value);  // saves; false if the name or value is no good
};
