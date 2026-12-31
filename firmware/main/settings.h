// What the owner types in over USB. Kept in the chip's own storage, never in the source.
#pragma once
#include <string>

struct Settings {
  std::string ssid, pass, url, key;
  std::string vin;       // for cars that do not report one
  bool sense = false;    // the 12 V divider is fitted: sleep and wake by voltage
  bool gateway = false;  // the car keeps its plug silent until asked: transmit at 500 kbit/s without having heard it
  bool plain = false;    // an http:// address is allowed
  float ratio = 5.545f;  // car volts per volt at the pin, 1M over 220k; corrected by `volts`

  void load();
  bool set(const std::string& name, const std::string& value);  // saves; false if the name or value is no good
};

// https, or http if the owner has allowed it: over http anyone on the way can read the key and put a request
// to clear the codes into the answer.
inline bool url_allowed(const std::string& url, bool plain) {
  return url.rfind("https://", 0) == 0 || (plain && url.rfind("http://", 0) == 0);
}
