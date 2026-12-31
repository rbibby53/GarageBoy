#include "settings.h"

#include <cstdlib>

#include "gb/obd.h"
#include "nvs.h"

static std::string get(nvs_handle_t h, const char* k) {
  size_t n = 0;
  if (nvs_get_str(h, k, nullptr, &n) != ESP_OK || !n) return "";
  std::string s(n, '\0');
  if (nvs_get_str(h, k, s.data(), &n) != ESP_OK) return "";
  s.resize(n - 1);
  return s;
}

void Settings::load() {
  nvs_handle_t h;
  if (nvs_open("gb", NVS_READONLY, &h) != ESP_OK) return;
  ssid = get(h, "ssid");
  pass = get(h, "pass");
  url = get(h, "url");
  key = get(h, "key");
  vin = get(h, "vin");
  sense = get(h, "sense") == "on";
  gateway = get(h, "gateway") == "on";
  plain = get(h, "plain") == "on";
  const float r = strtof(get(h, "ratio").c_str(), nullptr);
  if (r > 1 && r < 50) ratio = r;
  nvs_close(h);
}

bool Settings::set(const std::string& name, const std::string& value) {
  std::string v = value;
  if (name == "url") {
    while (!v.empty() && v.back() == '/') v.pop_back();
    if (!url_allowed(v, plain)) return false;
  } else if (name == "key") {
    if (v.rfind("gbd_", 0) != 0) return false;
  } else if (name == "vin") {
    if (!v.empty() && !gb::valid_vin(v)) return false;
  } else if (name == "sense" || name == "gateway" || name == "plain") {
    if (v != "on" && v != "off") return false;
  } else if (name == "ratio") {
    const float r = strtof(v.c_str(), nullptr);
    if (!(r > 1 && r < 50)) return false;
  } else if (name == "ssid") {
    if (v.empty() || v.size() > 32) return false;
  } else if (name == "pass") {
    if (v.size() > 63) return false;
  } else {
    return false;
  }
  nvs_handle_t h;
  if (nvs_open("gb", NVS_READWRITE, &h) != ESP_OK) return false;
  const bool ok = nvs_set_str(h, name.c_str(), v.c_str()) == ESP_OK && nvs_commit(h) == ESP_OK;
  nvs_close(h);
  if (ok) load();
  return ok;
}
