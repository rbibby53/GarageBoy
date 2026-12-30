#pragma once
#include "esp_twai.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "gb/obd.h"

// The ESP32's own CAN controller. Only answers to diagnostic questions are let through.
class TwaiBus : public gb::CanBus {
 public:
  ~TwaiBus() override { close(); }
  // Listens first and only transmits once the speed is known to be right: a node talking at the wrong
  // speed disturbs the car's own traffic.
  bool open();
  void close();
  uint32_t bitrate() const { return bitrate_; }

  bool send(const gb::Frame& f) override;
  bool recv(gb::Frame& f, uint32_t timeout_ms) override;
  uint32_t now_ms() override;

 private:
  enum class Heard { kNothing, kFrames, kErrors };
  bool start(uint32_t bitrate, bool listen_only);
  Heard listen(uint32_t bitrate);
  bool filter(bool ext);
  static bool on_rx(twai_node_handle_t n, const twai_rx_done_event_data_t* e, void* ctx);
  static bool on_tx(twai_node_handle_t n, const twai_tx_done_event_data_t* e, void* ctx);

  twai_node_handle_t node_ = nullptr;
  QueueHandle_t rx_ = nullptr;
  uint32_t bitrate_ = 0;
  bool ext_ = false;
  volatile bool sent_ = false;
};
