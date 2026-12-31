# OBD dongle: parts

One board covers the bench and the car: the **Autosport Labs ESP32-CAN-X2**. A custom board only makes sense once this one has proven the firmware.

## Buy now

| Part | Why this one |
|---|---|
| [Autosport Labs ESP32-CAN-X2](https://www.autosportlabs.com/product/esp32-can-x2-dual-can-bus-automotive-grade-development-board/), $54.95 on 30 December 2026 | ESP32-S3-WROOM-1-N8R8 (8 MB flash, which the firmware needs), CAN transceiver, and a supply made for cars: 6 to 20 V, 40 V peak. The firmware's default pins are this board's CAN1 |
| OBD-II (J1962) **male** plug to bare wires, with pins 5, 6, 14 and 16 populated | To the car |
| Inline fuse holder and 1 A fuse | In the pin 16 wire, close to the plug. The board peaks at 500 mA |
| 1 MΩ and 220 kΩ resistors (1 %), 100 nF ceramic capacitor | Lets the board read the car's 12 V. Draws about 10 µA |
| USB-C data cable | Flashing and setup |

You also need a multimeter that reads milliamps.

A plain ESP32-S3 devkit with an SN65HVD230 breakout is cheaper and works on the bench (set the pins with `idf.py menuconfig`). It has no car-safe power supply, and those breakouts carry a fixed 120 Ω resistor that has to come off, so it would be bought to be replaced.

## Step 1: bench, powered over USB

1. **Check the plug's wires with the multimeter.** Do not trust the colour chart: buyers of these cables report charts that are wrong, with pin 16 (12 V) swapped with pin 14.
2. **Cut the CAN1 termination** on the back of the board (`TERM1` / `TERM2`, both closed when new). The car's bus already has its two resistors. Check: with nothing connected, CAN1 H to L must no longer read about 120 Ω.
3. Connect three wires and leave 16 unconnected and insulated:

| OBD-II pin | Board |
|---|---|
| 5, signal ground | GND |
| 6, CAN high | CAN1 H |
| 14, CAN low | CAN1 L |

4. Flash and run `scan` with the ignition on: [firmware/README.md](../firmware/README.md). If it says nothing was heard on the bus, check the three wires first. Only then `set gateway on`: some cars keep the plug silent until asked, and the dongle does not transmit on a silent bus unless told to.

## Step 2: in the car, powered by the car

1. OBD-II pin 16 → fuse → `12 Vin`.
2. Divider: fused 12 V → 1 MΩ → **GPIO1** → 220 kΩ → GND, with the 100 nF from GPIO1 to GND. 14.4 V becomes 2.6 V; the pin must never see more than 3.3 V.
3. Unplug the car before connecting USB, and the other way round. The board's documentation does not say that both supplies at once are safe.
4. `volts 12.61` (what the multimeter says), then `set sense on`.
5. **Measure the current in the pin 16 wire** with the car off and USB unplugged, more than two minutes after plugging in.

Step 5 decides whether the dongle can live in the car. Autosport Labs publishes no sleep current. It lists 5 mA typical per active transceiver, there are two, and nothing in its documentation shows a way to put them to sleep, so expect 10 mA or more. 10 mA is 1.7 Ah a week: harmless in a car driven every few days, not in one that sits for a month.

## Step 3: custom board

Not designed yet; the measurements from step 2 set its requirements. Known so far:

- ESP32-S3-WROOM-1 with at least 8 MB flash.
- One CAN transceiver **with its standby pin wired** (`CONFIG_GB_CAN_STANDBY`) and no termination.
- A 3.3 V buck converter rated for 40 V load dump that idles at microamps and delivers the 500 mA Wi-Fi peaks. Candidates from datasheets: MAX20079 (36 V, 40 V load dump, 3.5 µA standby), LT3976 (3.3 µA).
- Fuse, reverse-polarity protection and a TVS diode at the input.
- A battery-backed clock chip.

The TVS, fuse and clock chip are not chosen, and no part here has been tested.

## Sources

[ESP32-CAN-X2 documentation](https://wiki.autosportlabs.com/ESP32-CAN-X2) · [SN65HVD230 datasheet](https://www.ti.com/lit/ds/symlink/sn65hvd230.pdf) · [OBD-II pins](https://learn.sparkfun.com/tutorials/getting-started-with-obd-ii/obd-ii-protocols)
