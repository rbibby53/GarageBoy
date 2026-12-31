# GarageBoy dongle firmware

For the ESP32-S3 with 8 MB flash. Parts and wiring: [docs/obd-hardware.md](../docs/obd-hardware.md). What it sends: [docs/obd-protocol.md](../docs/obd-protocol.md).

**Not yet run on real hardware or a real car.** The logic is tested on a PC against a simulated car and the real server; see [Testing](#testing). The CAN controller, Wi-Fi, HTTPS, sleep and the voltage reading have only been compiled.

## Flash

Without a toolchain: under the repository's Actions tab, open the latest **Firmware** run on the `main` branch and download `garageboy-dongle`. Only builds of `main` carry it; a pull request's run has nothing to download. Unpack it, check the files, and flash:

```sh
sha256sum -c SHA256SUMS
pip install esptool
esptool --chip esp32s3 write-flash 0x0 garageboy-dongle-full.bin
```

`SHA256SUMS` only shows that the download arrived whole. It comes from the same run as the files.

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
| `set gateway on` | The car keeps its plug silent until asked: ask at 500 kbit/s without having heard the bus |
| `set plain on` | Allow an `http://` address |

`https` needs a certificate from a public authority. A self-signed one is refused. The certificate's dates are not checked: the dongle has no clock until GarageBoy has answered.

An `http://` address is refused unless you `set plain on` first. Over `http` anyone on the network can read the key, and can put a request to clear the codes into GarageBoy's answer.

The Wi-Fi password and key are stored unencrypted on the chip. Anyone who takes the dongle can read them, so put it on an IoT network, and revoke the key under OPTIONS if it is lost.

## What it does

- **It only reads, with one exception**: clearing trouble codes when the owner asks for it in GarageBoy. Nothing else that could change the car can be sent.
- **It listens before it transmits.** It sends only at a bus speed it has heard, 500 or 250 kbit/s, and nothing at all on a bus where it hears nothing. Some cars keep the plug silent until asked. For those, `set gateway on` makes it ask at 500 kbit/s unheard; on a car whose bus runs at 250 that disturbs the bus, so only set it when `scan` says nothing was heard with the ignition on.
- **One question takes 10 seconds at most**, whatever the car answers.
- **Does what you ask on the website.** GarageBoy cannot call the dongle, so the dongle checks in every few seconds while the car stands with its engine running and home Wi-Fi in reach, and once after every drive. A sleeping dongle cannot be reached.
- **Clearing codes** takes an ignition cycle, see [below](#clearing-codes). A stopped engine alone is not enough.
- **Asleep when parked** (`sense on`). It looks at the battery voltage every 10 seconds and leaves the car's bus alone until that says the engine is running, 13.2 V. If the voltage is up but the car is not running, a battery charger for instance, it asks less and less often, down to once an hour. That starts over only when the battery reads under 13.0 V, so a charger floating right at 13.2 V does not have the car asked every time it crosses.
- **While driving**: speed, rpm, load, throttle and airflow every second; temperatures and fuel trims every 10; odometer, codes, readiness and fuel level every minute.
- **More from some cars**, such as tire pressures, fuel in the tank, transmission fluid temperature or the odometer, where the car answers: Toyota RAV4 2013 to 2018, Hyundai Sonata 2015 to 2017, Infiniti QX60 2014 to 2020, Buick Enclave 2010 to 2017 and the 2006 and 2007 Silverado HD diesel. See [the tables](../docs/obd-protocol.md#readings-beyond-the-standard).
- **Saved every 10 seconds**, so pulling the plug costs at most that. A recording of a fault in progress is lost.
- **The drive is over** when the car has not answered for 10 seconds. A car that goes on answering with the engine stopped is given longer, because a start-stop car at a red light looks the same: 2 minutes if the battery is not being charged, 5 minutes otherwise or without `sense`. A light longer than that splits the trip in two.
- **Then** it looks for home Wi-Fi for three minutes, uploads and sleeps. If the engine starts again meanwhile (`sense on`: the voltage is back up), it stops looking and goes back to reading the car. If it is not home, the records wait for the next drive. A record is deleted only once GarageBoy has confirmed it.
- **4 MB queue, at most 1000 records or 3 MB.** When full, the oldest fault recording goes first, then the oldest check or trip. The result of clearing the codes goes last.
- **A reading outside what GarageBoy accepts is left out**, so that the rest of the check still arrives: outside air beyond -60 to 100 C, an odometer beyond 5 000 000 km. That is what a missing sensor looks like.
- The clock is set from GarageBoy at every upload. After a power cut, records go out undated until the next one.

Without `sense` it never sleeps. Every 10 seconds it listens, and asks the car if there is traffic on the bus (or always, with `gateway on`). A car that does not answer, or answers without its engine running, is asked less and less often, down to once an hour, until the bus has gone silent again; with `gateway on` the dongle cannot hear that, and a drive that starts while it is waiting is picked up late or missed. With a computer on the USB port it does not back off: every 10 seconds, for the bench. On a USB charger or power bank it does, so use `scan`. Without `sense` the dongle also draws its full current all the time. Do not leave it in a parked car like that.

## Clearing codes

Ask for it in GarageBoy, start the engine at home and wait until the page says it is your turn. Then:

1. Switch the car off completely.
2. Wait about 15 seconds.
3. Switch the ignition back on without starting the engine, within three minutes.

What the dongle insists on before it sends the one command that changes the car:

- **It has seen the ignition go off and on.** The car stopped answering for 10 seconds and then answered again with rpm 0 and speed 0. A stopped engine alone is what a start-stop car in gear at a junction reports, and a hybrid that is switched on. If nothing happens, leave the ignition off for longer: some cars' computers stay awake for a while. A car whose engine computer never stops answering cannot be cleared by the dongle.
- **The battery is not being charged** (`sense on`): under 13.0 V. Without `sense` the dongle cannot tell a hybrid that is ready to drive from one with only the ignition on, after an ignition cycle.
- **GarageBoy still wants it.** The dongle asks again right before clearing and goes ahead only on an answer less than 30 seconds old. If GarageBoy cannot be reached, or the request was cancelled or is over an hour old, nothing is cleared. So CANCEL works up to that moment, as long as the car is in reach of home Wi-Fi.
- **It is the same car, by the VIN the car itself reports.** A car that reports no VIN is never cleared, `set vin` or not.
- **The codes and their freeze frame have been read and saved on the dongle**, where a power cut cannot reach them. If saving fails, or the engine computer does not answer when asked for the freeze frame, nothing is cleared. A car that answers that it holds no freeze frame is cleared.
- **There is something to clear.** With no stored or pending code the command is not sent, since it would only wipe the finished emissions self-tests. GarageBoy gets the fresh reading and no result.

Driving off first calls it off. After three minutes the dongle gives up, and the request waits for the next drive or runs out.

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

It needs a C++17 compiler and Node. It does three things:

1. Builds `components/core` for the PC and tests it against a simulated car, frame by frame (`host/test.cpp`).
2. Runs the dongle's own main program, `main/main.cpp`, against that car and a pretend GarageBoy with simulated time (`host/main_sim.cpp`): clearing codes with and without an ignition cycle, a start-stop car, a hybrid, a cancelled request, GarageBoy out of reach, red lights, a battery maintainer, the bench. `build/main-test <scenario> verbose` shows one of them step by step.
3. Posts what the first step queued to the real server (`host/e2e.js`).

`components/core` has no ESP32 code in it. `main` has everything else. Of that, step 2 runs `main.cpp` only: the CAN controller (`can.cpp`), Wi-Fi and HTTPS (`net.cpp`), the voltage reading and sleep (`board.cpp`) and the stored settings (`settings.cpp`) are replaced by stand-ins, and are only known to compile.
