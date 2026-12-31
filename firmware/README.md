# GarageBoy dongle firmware

For the ESP32-S3 with 8 MB flash. Parts and wiring: [docs/obd-hardware.md](../docs/obd-hardware.md). What it sends: [docs/obd-protocol.md](../docs/obd-protocol.md).

**Not yet run on real hardware or a real car.** The logic is tested on a PC against a simulated car and the real server; see [Testing](#testing).

## Flash

Without a toolchain: open the latest **Firmware** run under the repository's Actions tab and download `garageboy-dongle`. Then:

```sh
pip install esptool
esptool --chip esp32s3 write-flash 0x0 garageboy-dongle-full.bin
```

If the board is not found, hold BOOT, tap RESET, release BOOT and try again. Tap RESET afterwards.

To update later without losing settings or waiting records, write only the program:

```sh
esptool --chip esp32s3 write-flash 0x20000 garageboy-dongle.bin
```

With [ESP-IDF 6.1](https://docs.espressif.com/projects/esp-idf/en/v6.1.1/esp32s3/get-started/) installed, `idf.py flash monitor` in this folder does the same.

## Set up

Open the board's USB serial port (`/dev/ttyACM0` on Linux):

```sh
python3 -m serial.tools.miniterm /dev/ttyACM0 115200
```

Then, with the key from **OPTIONS > OBD DONGLES > ADD DONGLE**:

```
set ssid "My Network"
set pass "my password"
set url https://garage.example.com
set key gbd_...
upload
```

`upload` checks the whole path and sets the clock. With the ignition on, `scan` lists what the car answers, including whether it reports its odometer.

| Command | |
|---|---|
| `status` | Settings (never the password or key), records waiting, clock, battery |
| `scan` | What the car supports, its VIN, codes, misfire counts and permanent codes |
| `sweep` | For the cars below: print the raw answer to every known maker-specific request |
| `upload` | Join Wi-Fi, check the key, send what is waiting |
| `set vin <vin>` | For a car that does not report its VIN |
| `volts <reading>` | Calibrate the 12 V reading against a multimeter |
| `set sense on` | The 12 V divider is fitted: sleep when parked |

`https` needs a certificate from a public authority. A self-signed one is refused. Plain `http` works, but then the key crosses the network readable.

The Wi-Fi password and key are stored unencrypted on the chip. Anyone who takes the dongle can read them, so put it on an IoT network, and revoke the key under OPTIONS if it is lost.

## What it does

- **It only reads, with one exception**: clearing trouble codes when the owner asks for it in GarageBoy. Nothing else that could change the car can be sent. It listens for the bus speed before it transmits.
- **Does what you ask on the website.** GarageBoy cannot call the dongle, so the dongle checks in every few seconds while the car stands with its engine running and home Wi-Fi in reach, and once after every drive. A sleeping dongle cannot be reached.
- **Clearing codes** happens only with the ignition on and the engine off, within three minutes of switching the engine off, and only after the codes have been read and saved. Driving off first calls it off.
- **Asleep when parked** (`sense on`). It looks at the battery voltage every 10 seconds and leaves the car's bus alone until that says the engine is running, 13.2 V. If the voltage is up but the car is not running, a battery charger for instance, it asks less and less often, down to once an hour.
- **While driving**: speed, rpm, load, throttle and airflow every second; temperatures and fuel trims every 10; odometer, codes, readiness and fuel level every minute.
- **More from some cars**, such as tire pressures, fuel in the tank, transmission fluid temperature or the odometer, where the car answers: Toyota RAV4 2013 to 2018, Hyundai Sonata 2015 to 2017, Infiniti QX60 2014 to 2020, Buick Enclave 2010 to 2017 and the 2006 and 2007 Silverado HD diesel. See [the tables](../docs/obd-protocol.md#readings-beyond-the-standard).
- **Saved every 10 seconds**, so pulling the plug costs at most that. A recording of a fault in progress is lost.
- **When the engine stops** it looks for home Wi-Fi for three minutes, uploads and sleeps. If it is not home, the records wait for the next drive. A record is deleted only once GarageBoy has confirmed it.
- **4 MB queue, at most 1000 records or 3 MB.** When full, the oldest fault recording goes first.
- The clock is set from GarageBoy at every upload. After a power cut, records go out undated until the next one.

Without `sense` it never sleeps and asks the car every 10 seconds. That is for the bench: do not leave it in a parked car like that.

Not kept: the second-by-second readings of an ordinary drive. GarageBoy has no place for them; only the three minutes around a fault are sent.

## First time in one of those cars

Parked, ignition on:

1. `scan`. **Compare the odometer with the dash**, and the tank with the gauge. If either is wrong, do not leave the dongle in yet.
2. `sweep`, and keep the output. It prints everything the car offers, so more readings can be added from it.
3. Drive a few minutes and `scan` again: tire sensors only report once the wheels have turned.

Update GarageBoy before the dongle. An older GarageBoy refuses recordings with the two extra temperatures in them, and has no requests to fetch.

## Testing

```sh
firmware/host/run.sh
```

It needs a C++17 compiler and Node. It builds `components/core` for the PC, tests it against a simulated car frame by frame, then posts what it queued to the real server.

`components/core` has no ESP32 code in it. `main` has everything else: CAN controller, Wi-Fi, console, sleep.
