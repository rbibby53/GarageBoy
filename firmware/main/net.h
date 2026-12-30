#pragma once
#include <cstdint>

#include "gb/store.h"
#include "settings.h"

namespace net {
void init();
bool join(const Settings& s, uint32_t timeout_ms);  // home Wi-Fi
void leave();
// Checks the key, sets the clock from the server's answer, then sends everything queued.
// Says in words what went wrong; nullptr if all is well.
const char* upload(const Settings& s, gb::Store& store);
int64_t now();  // unix time, 0 if the clock was never set
}
