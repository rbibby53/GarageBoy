#include "net.h"

#include <sys/time.h>

#include <cstdio>
#include <cstring>
#include <ctime>

#include "esp_app_desc.h"
#include "esp_crt_bundle.h"
#include "esp_event.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_task_wdt.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"

static const char* TAG = "net";
static EventGroupHandle_t events;
static constexpr int kUp = 1;
static volatile bool wanted;

namespace net {

int64_t now() {
  const time_t t = time(nullptr);
  return t > 1577836800 ? static_cast<int64_t>(t) : 0;  // 2020: before that the clock was never set
}

static void on_event(void*, esp_event_base_t base, int32_t id, void*) {
  if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
    xEventGroupSetBits(events, kUp);
  } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
    esp_wifi_connect();
  } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
    xEventGroupClearBits(events, kUp);
    if (wanted) esp_wifi_connect();  // each attempt scans, so this does not spin
  }
}

void init() {
  events = xEventGroupCreate();
  ESP_ERROR_CHECK(esp_netif_init());
  ESP_ERROR_CHECK(esp_event_loop_create_default());
  esp_netif_create_default_wifi_sta();
  wifi_init_config_t c = WIFI_INIT_CONFIG_DEFAULT();
  ESP_ERROR_CHECK(esp_wifi_init(&c));
  ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, on_event, nullptr));
  ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, on_event, nullptr));
  ESP_ERROR_CHECK(esp_wifi_set_storage(WIFI_STORAGE_RAM));
  ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
}

bool join(const Settings& s, uint32_t timeout_ms, const std::function<bool()>& go) {
  wifi_config_t w = {};
  memcpy(w.sta.ssid, s.ssid.data(), std::min(s.ssid.size(), sizeof w.sta.ssid));
  memcpy(w.sta.password, s.pass.data(), std::min(s.pass.size(), sizeof w.sta.password));
  w.sta.threshold.authmode = s.pass.empty() ? WIFI_AUTH_OPEN : WIFI_AUTH_WPA2_PSK;
  w.sta.scan_method = WIFI_ALL_CHANNEL_SCAN;
  w.sta.sort_method = WIFI_CONNECT_AP_BY_SIGNAL;
  xEventGroupClearBits(events, kUp);
  wanted = true;
  if (esp_wifi_set_config(WIFI_IF_STA, &w) != ESP_OK || esp_wifi_start() != ESP_OK) return false;
  const int64_t until = esp_timer_get_time() + timeout_ms * 1000LL;
  while (esp_timer_get_time() < until && (!go || go())) {
    esp_task_wdt_reset();
    if (xEventGroupWaitBits(events, kUp, pdFALSE, pdTRUE, pdMS_TO_TICKS(1000)) & kUp) return true;
  }
  leave();
  return false;
}

void leave() {
  wanted = false;
  esp_wifi_stop();
}

// One POST. Returns the status, or 0 when there was no complete answer.
static int post(const Settings& s, const std::string& body, std::string& answer) {
  answer.clear();
  const std::string url = s.url + "/api/obd/report", auth = "Bearer " + s.key;
  esp_http_client_config_t c = {};
  c.url = url.c_str();
  c.method = HTTP_METHOD_POST;
  c.timeout_ms = 15000;
  c.disable_auto_redirect = true;  // the key goes to the configured address only
  c.crt_bundle_attach = esp_crt_bundle_attach;
  esp_http_client_handle_t h = esp_http_client_init(&c);
  if (!h) return 0;
  esp_http_client_set_header(h, "Authorization", auth.c_str());
  esp_http_client_set_header(h, "Content-Type", "application/json");
  int status = 0;
  if (esp_http_client_open(h, static_cast<int>(body.size())) == ESP_OK) {
    size_t sent = 0;
    while (sent < body.size()) {
      const int n = esp_http_client_write(h, body.data() + sent, static_cast<int>(body.size() - sent));
      if (n <= 0) break;
      sent += static_cast<size_t>(n);
      esp_task_wdt_reset();
    }
    if (sent == body.size() && esp_http_client_fetch_headers(h) >= 0) {
      char buf[512];
      int n;
      while ((n = esp_http_client_read(h, buf, sizeof buf)) > 0 && answer.size() < 32768) answer.append(buf, static_cast<size_t>(n));
      if (n >= 0 && esp_http_client_is_complete_data_received(h)) status = esp_http_client_get_status_code(h);
    }
    esp_http_client_close(h);
  }
  esp_http_client_cleanup(h);
  esp_task_wdt_reset();
  return status;
}

// {"time":"2027-01-15T17:04:05.123Z", ...
static bool set_clock(const std::string& answer) {
  const size_t at = answer.find("\"time\":\"");
  int y, mo, d, h, mi, s;
  if (at == std::string::npos || sscanf(answer.c_str() + at + 8, "%4d-%2d-%2dT%2d:%2d:%2d", &y, &mo, &d, &h, &mi, &s) != 6 || y < 2020) return false;
  // Days since 1970; newlib has no timegm.
  const int yy = y - (mo <= 2), era = yy / 400, yoe = yy - era * 400;
  const int doy = (153 * (mo + (mo > 2 ? -3 : 9)) + 2) / 5 + d - 1, doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  const int64_t t = (era * 146097LL + doe - 719468) * 86400 + h * 3600 + mi * 60 + s;
  const int64_t before = now();
  if (before) ESP_LOGI(TAG, "the clock was off by %lld s", static_cast<long long>(before - t));
  const timeval tv = {static_cast<time_t>(t), 0};
  return settimeofday(&tv, nullptr) == 0;
}

static const char* explain(int status) {
  switch (status) {
    case 0: return "no answer from GarageBoy (address, certificate or network)";
    case 401: return "GarageBoy does not know this key";
    case 404: return "there is no GarageBoy at that address";
    default: return "GarageBoy refused the report";
  }
}

const char* upload(const Settings& s, gb::Store& store, const std::string& vin, std::vector<gb::Command>& commands) {
  const char* fw = esp_app_get_description()->version;
  if (!url_allowed(s.url, s.plain)) return "the address is not https; `set plain on` allows http";
  std::string answer;
  // An empty report first: it proves the key and brings the right time, needed before dating anything.
  int status = post(s, std::string("{\"v\":1,\"fw\":\"") + fw + "\",\"vin\":\"" + vin + "\",\"records\":[]}", answer);
  if (status != 200) return explain(status);
  if (!set_clock(answer)) return "the answer had no time in it; is that GarageBoy?";
  commands = gb::parse_commands(answer);
  std::vector<std::string> ids;
  for (std::string body; !(body = store.batch(fw, ids, 20, now(), 48 * 1024, vin)).empty();) {
    status = post(s, body, answer);
    if (status != 200) return explain(status);
    const size_t n = store.settle(ids, answer);
    commands = gb::parse_commands(answer);
    if (answer.find("\"rejected\"") != std::string::npos) ESP_LOGW(TAG, "some were rejected: %s", answer.c_str());
    ESP_LOGI(TAG, "%u of %u records delivered", static_cast<unsigned>(n), static_cast<unsigned>(ids.size()));
    if (!n) return "GarageBoy answered without confirming anything";
  }
  return nullptr;
}

}  // namespace net
