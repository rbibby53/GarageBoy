#include "can.h"

#include <algorithm>
#include <cstring>

#include "board.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "esp_twai_onchip.h"

static const char* TAG = "can";

bool TwaiBus::on_rx(twai_node_handle_t n, const twai_rx_done_event_data_t*, void* ctx) {
  auto* self = static_cast<TwaiBus*>(ctx);
  uint8_t data[8] = {};
  twai_frame_t in = {};
  in.buffer = data;
  in.buffer_len = sizeof data;
  if (twai_node_receive_from_isr(n, &in) != ESP_OK || in.header.rtr) return false;
  gb::Frame f;
  f.id = in.header.id;
  f.ext = in.header.ide;
  f.len = static_cast<uint8_t>(std::min<int>(in.header.dlc, 8));
  memcpy(f.data, data, sizeof data);
  BaseType_t woken = pdFALSE;
  xQueueSendFromISR(self->rx_, &f, &woken);
  return woken == pdTRUE;
}

bool TwaiBus::on_tx(twai_node_handle_t, const twai_tx_done_event_data_t* e, void* ctx) {
  static_cast<TwaiBus*>(ctx)->sent_ = e->is_tx_success;
  return false;
}

bool TwaiBus::start(uint32_t bitrate, bool listen_only) {
  close();
  rx_ = xQueueCreate(64, sizeof(gb::Frame));
  if (!rx_) return false;
  twai_onchip_node_config_t c = {};
  c.io_cfg.tx = static_cast<gpio_num_t>(CONFIG_GB_CAN_TX);
  c.io_cfg.rx = static_cast<gpio_num_t>(CONFIG_GB_CAN_RX);
  c.io_cfg.quanta_clk_out = GPIO_NUM_NC;
  c.io_cfg.bus_off_indicator = GPIO_NUM_NC;
  c.bit_timing.bitrate = bitrate;
  c.fail_retry_cnt = 0;  // send() retries itself, a limited number of times
  c.tx_queue_depth = 1;
  c.flags.enable_listen_only = listen_only;
  if (const esp_err_t e = twai_new_node_onchip(&c, &node_); e != ESP_OK) {
    ESP_LOGE(TAG, "cannot start: %s", esp_err_to_name(e));
    node_ = nullptr;
    close();
    return false;
  }
  twai_event_callbacks_t cb = {};
  cb.on_rx_done = on_rx;
  cb.on_tx_done = on_tx;
  if (twai_node_register_event_callbacks(node_, &cb, this) != ESP_OK) { close(); return false; }
  if (listen_only) {
    if (twai_node_enable(node_) != ESP_OK) { close(); return false; }
  } else if (!filter(false)) {
    close();
    return false;
  }
  bitrate_ = bitrate;
  return true;
}

// The controller has a single filter, for either short or long ids, that can only be set while it is stopped.
bool TwaiBus::filter(bool ext) {
  twai_node_disable(node_);
  twai_mask_filter_config_t f = {};
  // Short ids: 600 to 7FF, where every control unit we know answers. ObdClient picks out the right one.
  f.id = ext ? 0x18DAF100 : 0x600;
  f.mask = ext ? 0x1FFFFF00 : 0x600;
  f.is_ext = ext;
  ext_ = ext;
  return twai_node_config_mask_filter(node_, 0, &f) == ESP_OK && twai_node_enable(node_) == ESP_OK;
}

TwaiBus::Heard TwaiBus::listen(uint32_t bitrate) {
  if (!start(bitrate, true)) return Heard::kErrors;
  gb::Frame f;
  int frames = 0;
  const uint32_t until = now_ms() + 300;
  while (frames < 3 && static_cast<int32_t>(until - now_ms()) > 0) if (recv(f, 50)) frames++;
  twai_node_status_t s = {};
  twai_node_record_t r = {};
  twai_node_get_info(node_, &s, &r);
  close();
  return frames >= 3 ? Heard::kFrames : r.bus_err_num ? Heard::kErrors : Heard::kNothing;
}

bool TwaiBus::open(bool ask_unheard) {
  quiet_ = false;
  board::can_awake(true);
  uint32_t rate = 0;
  bool errors = false;
  for (uint32_t r : {500000u, 250000u}) {
    const Heard h = listen(r);
    if (h == Heard::kFrames) { rate = r; break; }
    errors |= h == Heard::kErrors;
  }
  // Cars with a gateway keep the diagnostic pins silent until asked. 500k is what nearly all of them use,
  // but it is a guess, and a wrong one puts error frames on a 250k bus: only if the owner has said so.
  if (!rate && !errors) {
    if (ask_unheard) {
      rate = 500000;
    } else {
      quiet_ = true;
      board::can_awake(false);
      return false;
    }
  }
  if (!rate) {
    ESP_LOGW(TAG, "there is traffic, but not at 500 or 250 kbit/s; or the wiring is bad");
    board::can_awake(false);
    return false;
  }
  if (start(rate, false)) return true;
  board::can_awake(false);
  return false;
}

void TwaiBus::close() {
  if (node_) {
    twai_node_disable(node_);
    twai_node_delete(node_);
    node_ = nullptr;
  }
  if (rx_) {
    vQueueDelete(rx_);
    rx_ = nullptr;
  }
  bitrate_ = 0;
}

bool TwaiBus::send(const gb::Frame& f) {
  if (!node_ || (f.ext != ext_ && !filter(f.ext))) return false;
  uint8_t data[8];  // the driver reads these until the frame has gone, hence the wait below
  memcpy(data, f.data, sizeof data);
  twai_frame_t out = {};
  out.header.id = f.id;
  out.header.ide = f.ext;
  out.header.dlc = f.len;
  out.buffer = data;
  out.buffer_len = f.len;
  for (int i = 0; i < 5; i++) {
    sent_ = false;
    const esp_err_t e = twai_node_transmit(node_, &out, 50);
    const esp_err_t w = e == ESP_OK ? twai_node_transmit_wait_all_done(node_, 50) : e;
    if (w == ESP_OK && sent_) return true;
    if (w != ESP_OK) {  // stuck or off the bus: start over, which also lets go of `data`
      filter(ext_);
      return false;
    }
    vTaskDelay(pdMS_TO_TICKS(10));
  }
  return false;
}

bool TwaiBus::recv(gb::Frame& f, uint32_t timeout_ms) {
  return rx_ && xQueueReceive(rx_, &f, timeout_ms ? pdMS_TO_TICKS(timeout_ms) + 1 : 0) == pdTRUE;
}

uint32_t TwaiBus::now_ms() { return static_cast<uint32_t>(esp_timer_get_time() / 1000); }
