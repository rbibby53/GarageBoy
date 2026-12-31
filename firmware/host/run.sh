#!/bin/sh
# Builds the firmware on this computer, tests it, then runs it against the real server.
# First the portable half (components/core) against a simulated car, frame by frame. Then the dongle's own
# main program (main/main.cpp) with that car, a pretend GarageBoy and simulated time: see main_sim.cpp.
# Needs a C++17 compiler and Node. No ESP-IDF.
set -e
cd "$(dirname "$0")"
out="${OUT:-build}"
mkdir -p "$out"
flags="-std=c++17 -Wall -Wextra -Wshadow -O1 -g -fsanitize=address,undefined -fno-sanitize-recover"
${CXX:-g++} $flags -I. -I../components/core/include test.cpp ../components/core/src/*.cpp -o "$out/core-test"
"$out/core-test"

# Every ESP-IDF header main.cpp and can.h include becomes idf_stub.h.
mkdir -p "$out/idf/driver" "$out/idf/freertos"
for h in driver/usb_serial_jtag.h esp_app_desc.h esp_console.h esp_littlefs.h esp_log.h esp_random.h esp_sleep.h esp_system.h \
         esp_task_wdt.h esp_timer.h nvs_flash.h esp_twai.h freertos/FreeRTOS.h freertos/queue.h; do
  echo '#include "idf_stub.h"' > "$out/idf/$h"
done
${CXX:-g++} $flags -pthread -I. -I"$out/idf" -I../main -I../components/core/include main_sim.cpp ../components/core/src/*.cpp -o "$out/main-test"
for scenario in $("$out/main-test" list); do "$out/main-test" "$scenario"; done

node --disable-warning=ExperimentalWarning e2e.js "$out/core-test"
