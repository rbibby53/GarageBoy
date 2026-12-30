#pragma once
namespace board {
float volts(float ratio);            // the car's 12 V; NAN if the reading failed
void can_awake(bool on);             // the transceiver's standby pin, if wired
[[noreturn]] void sleep(float s);    // everything off; starts again from app_main
}
