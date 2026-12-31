#pragma once
#include <cstdint>
#include <functional>

#include "gb/store.h"
#include "settings.h"

namespace net {
void init();
// Home Wi-Fi. Gives up early when go, asked about once a second, says false.
bool join(const Settings& s, uint32_t timeout_ms, const std::function<bool()>& go = nullptr);
void leave();
// Checks the key, sets the clock from the server's answer, then sends everything queued.
// Says in words what went wrong; nullptr if all is well.
// vin: the car it is in. commands: what the owner has asked for in that car, as of the last answer.
const char* upload(const Settings& s, gb::Store& store, const std::string& vin, std::vector<gb::Command>& commands);
int64_t now();  // unix time, 0 if the clock was never set
}
