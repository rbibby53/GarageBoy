#include "board.h"

#include <cmath>

#include "driver/gpio.h"
#include "esp_adc/adc_cali.h"
#include "esp_adc/adc_cali_scheme.h"
#include "esp_adc/adc_oneshot.h"
#include "esp_sleep.h"
#include "sdkconfig.h"

namespace board {

float volts(float ratio) {
  static adc_oneshot_unit_handle_t adc;
  static adc_cali_handle_t cali;
  constexpr auto channel = static_cast<adc_channel_t>(CONFIG_GB_SENSE_GPIO - 1);  // ADC1 is GPIO 1 to 10
  if (!cali) {
    adc_oneshot_unit_init_cfg_t u = {};
    u.unit_id = ADC_UNIT_1;
    if (!adc && adc_oneshot_new_unit(&u, &adc) != ESP_OK) return NAN;
    adc_oneshot_chan_cfg_t c = {};
    c.atten = ADC_ATTEN_DB_12;
    c.bitwidth = ADC_BITWIDTH_DEFAULT;
    if (adc_oneshot_config_channel(adc, channel, &c) != ESP_OK) return NAN;
    adc_cali_curve_fitting_config_t f = {};
    f.unit_id = ADC_UNIT_1;
    f.chan = channel;
    f.atten = ADC_ATTEN_DB_12;
    f.bitwidth = ADC_BITWIDTH_DEFAULT;
    if (adc_cali_create_scheme_curve_fitting(&f, &cali) != ESP_OK) return NAN;
  }
  int sum = 0, n = 0;
  for (int i = 0; i < 16; i++) {
    int mv;
    if (adc_oneshot_get_calibrated_result(adc, cali, channel, &mv) == ESP_OK) { sum += mv; n++; }
  }
  return n ? static_cast<float>(sum) / static_cast<float>(n) / 1000.0f * ratio : NAN;
}

void can_awake(bool on) {
  if constexpr (CONFIG_GB_CAN_STANDBY >= 0) {
    const auto pin = static_cast<gpio_num_t>(CONFIG_GB_CAN_STANDBY);
    gpio_hold_dis(pin);
    gpio_set_direction(pin, GPIO_MODE_OUTPUT);
    gpio_set_level(pin, on ? 0 : 1);
    gpio_hold_en(pin);  // stays put through deep sleep
  }
}

void sleep(float s) {
  can_awake(false);
  esp_deep_sleep(static_cast<uint64_t>(s * 1e6f));
}

}  // namespace board
