// Stand-ins for the ESP-IDF and FreeRTOS calls main/main.cpp and main/can.h use, so that the dongle's real
// main program runs on a PC (main_sim.cpp). run.sh makes every header main.cpp asks for point here.
#pragma once
#include <cstdint>
#include <cstdio>
#include <cstdlib>

#define CONFIG_GB_ON_CENTIVOLTS 1320
#define CONFIG_GB_OFF_CENTIVOLTS 1300

typedef int esp_err_t;
#define ESP_OK 0
#define ESP_ERR_NVS_NO_FREE_PAGES 0x110d
#define ESP_ERR_NVS_NEW_VERSION_FOUND 0x1110
#define ESP_ERROR_CHECK(x) do { if ((x) != ESP_OK) abort(); } while (0)
extern bool stub_log;  // print what the firmware logs
#define ESP_LOGI(tag, fmt, ...) do { if (stub_log) printf("    [%s] " fmt "\n", tag, ##__VA_ARGS__); } while (0)
#define ESP_LOGW(tag, fmt, ...) ESP_LOGI(tag, fmt, ##__VA_ARGS__)
#define ESP_LOGE(tag, fmt, ...) printf("    [%s] ERROR " fmt "\n", tag, ##__VA_ARGS__)
#define RTC_DATA_ATTR  // the test keeps these across a simulated deep sleep and wipes the rest

// FreeRTOS: a task is a thread, and time is simulated.
typedef int BaseType_t;
typedef void* TaskHandle_t;
typedef void* QueueHandle_t;
#define pdPASS 1
#define pdMS_TO_TICKS(ms) (ms)
void vTaskDelay(uint32_t ms);
BaseType_t xTaskCreate(void (*fn)(void*), const char* name, uint32_t stack, void* arg, int priority, TaskHandle_t* out);
void vTaskDelete(TaskHandle_t);

bool usb_serial_jtag_is_connected();
struct esp_app_desc_t { const char* version; };
const esp_app_desc_t* esp_app_get_description();
uint32_t esp_random();
enum esp_reset_reason_t { ESP_RST_POWERON, ESP_RST_DEEPSLEEP };
esp_reset_reason_t esp_reset_reason();
inline esp_err_t esp_task_wdt_add(TaskHandle_t) { return ESP_OK; }
inline esp_err_t esp_task_wdt_reset() { return ESP_OK; }
inline esp_err_t esp_task_wdt_delete(TaskHandle_t) { return ESP_OK; }
int64_t esp_timer_get_time();
inline esp_err_t nvs_flash_init() { return ESP_OK; }
inline esp_err_t nvs_flash_erase() { return ESP_OK; }
struct esp_vfs_littlefs_conf_t { const char* base_path; const char* partition_label; bool format_if_mount_failed; };
inline esp_err_t esp_vfs_littlefs_register(const esp_vfs_littlefs_conf_t*) { return ESP_OK; }

// The console is registered and never run.
struct esp_console_repl_t {};
struct esp_console_repl_config_t { const char* prompt; uint32_t task_stack_size; int max_history_len; };
#define ESP_CONSOLE_REPL_CONFIG_DEFAULT() {}
struct esp_console_dev_usb_serial_jtag_config_t {};
#define ESP_CONSOLE_DEV_USB_SERIAL_JTAG_CONFIG_DEFAULT() {}
typedef int (*esp_console_cmd_func_t)(int, char**);
struct esp_console_cmd_t { const char* command; const char* help; esp_console_cmd_func_t func; };
inline esp_err_t esp_console_new_repl_usb_serial_jtag(const esp_console_dev_usb_serial_jtag_config_t*, const esp_console_repl_config_t*, esp_console_repl_t**) { return ESP_OK; }
inline esp_err_t esp_console_cmd_register(const esp_console_cmd_t*) { return ESP_OK; }
inline esp_err_t esp_console_register_help_command() { return ESP_OK; }
inline esp_err_t esp_console_start_repl(esp_console_repl_t*) { return ESP_OK; }

// The CAN controller: main/can.h only names these.
typedef void* twai_node_handle_t;
struct twai_rx_done_event_data_t;
struct twai_tx_done_event_data_t;
