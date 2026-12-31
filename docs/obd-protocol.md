# OBD dongle protocol, version 1

What the firmware sends to GarageBoy. The [firmware](../firmware/README.md) is one client, `dev/sim-dongle.js` a simulated one.

## Request

```
POST /api/obd/report
Authorization: Bearer gbd_...
Content-Type: application/json
```

```json
{ "v": 1, "fw": "1.0.0", "vin": "...", "records": [ ... ] }
```

`vin` is the car the dongle is in now. It is optional; without it the answer carries no [requests](#requests-from-the-website). `records` may be empty.

At most 200 records and 5 MB per request. The simulator sends 20 at a time, oldest first.

Every record has:

| Field | |
|---|---|
| `id` | 8 to 64 letters, digits, `-` or `_`. Make it random, once, when the record is created, and keep it across retries |
| `kind` | `check`, `trip`, `event` or `result` |
| `vin` | From mode `09` PID `02`, read again at every engine start |
| `at` | UTC, `2027-01-15T17:04:05Z`. **`null` if the clock was lost**; GarageBoy then uses the arrival time and marks it approximate |

Units are always metric. Use `null` for anything the car does not report.

## Records

**`check`**: once per drive. The car may stop answering as soon as the engine is off, so keep reading these every minute or so and send the last good values. (The simulator takes a shortcut and reads them just before switching off.)

```json
{ "odometer_km": 93845.2, "since_clear_km": 4245, "battery_rest_v": 12.6, "battery_run_v": 14.2,
  "readiness": { "mil": false, "monitors": { "misfire": true, "evap": false } },
  "codes": [ { "code": "P0301", "state": "stored", "freeze": { "rpm": 750, "coolant_c": 90 } } ] }
```

- `odometer_km` is PID `A6`, `since_clear_km` is PID `31`. Send both when you have both.
- GarageBoy refuses the whole record for one value out of range, so send `null` (or leave an `extra` out) instead: `odometer_km` takes 0 to 5 000 000, `outside_c` -60 to 100. A sensor that is not fitted often reads all ones, `FF`.
- `battery_rest_v` is measured by the dongle before the engine starts.
- `monitors` lists only the ones the car has: `true` is finished.
- `odometer_km` may also come from the maker's own reading, see below.
- `codes` is the complete list. **A code that is missing counts as gone, so send `null`, not `[]`, if reading them failed.**

A check may carry `extra`, for what only some cars offer. Every key is optional:

```json
{ "extra": { "tank_l": 53.5, "tires_bar": [2.48, 2.45, null, 2.52], "tires_c": [21, 22, null, 21],
  "misfires": [0, 0, 40, 0], "misfires_ten": [0, 0, 20, 0], "permanent": ["P0303"], "light_km": 120,
  "outside_c": 8.6, "cabin_c": 22.5, "ac_kpa": 529, "since_oil_reset_km": 644 } }
```

- `tires_bar` is gauge pressure in the order the car lists its sensors, which is not wheel order. `null` for one that has not reported.
- `tires_c` is in the same order as `tires_bar`.
- `misfires` is the count per cylinder for this drive, `misfires_ten` the car's own average of the last ten drives.
- `permanent` is the complete list of permanent codes. Send `[]` only if the car said there are none, and leave it out if it does not report them.
- `light_km` is the distance driven with the check engine light on.
- `ac_kpa` is the refrigerant pressure.
- GarageBoy dates each value by itself, so one that is left out keeps its last reading.

**`trip`**: `at` is the end of the drive. Dropped unless the owner turned trips on.

```json
{ "duration_s": 1500, "distance_km": 22.4, "idle_s": 180, "max_kmh": 65, "fuel_l": 1.48, "coolant_max_c": 90 }
```

`gearbox_max_c`, `oil_max_c` and `catalyst_max_c` may be added.

**`event`**: a recording around a fault. `at` is the moment of the fault, and `t` counts seconds from it.

```json
{ "reason": "code", "detail": "P0301", "fields": ["t", "speed_kmh", "rpm"], "rows": [[-120, 65, 2010], [-119, 65, 2010]] }
```

`reason` is `code`, `overheat` or `voltage`. `t` comes first; the other fields are `speed_kmh`, `rpm`, `load`, `throttle`, `maf`, `coolant_c`, `intake_c`, `stft`, `ltft`, `volts`, `fuel_level`, `gearbox_c`, `oil_c`, `catalyst_c` and `gear`. At most 300 rows.

## Answer

```json
{ "time": "2027-01-15T17:30:00.000Z", "results": [ { "id": "...", "status": "ok" } ], "commands": [] }
```

| Status | Meaning |
|---|---|
| `ok` | Saved |
| `duplicate` | Already had it, an earlier answer got lost |
| `ignored` | Trips are off for this vehicle |
| `unclaimed` | Unknown VIN. GarageBoy keeps the record until someone claims the car |
| `rejected` | Invalid, with an `error`. Sending it again will not help |

Rules for the dongle:

1. Forget a record only when its `id` comes back in `results`, whatever the status.
2. On no answer, or any status other than 200, keep everything and try again later. `401` means the key was revoked.
3. `time` can set the clock if NTP is not available.

## Requests from the website

GarageBoy cannot reach the dongle, so the dongle fetches what is asked of it. `commands` in the answer lists what is open for the car named in `vin`:

```json
{ "commands": [ { "id": "12", "do": "read" }, { "id": "13", "do": "clear" } ] }
```

A command stays in every answer until it is carried out, cancelled or too old. One that is no longer listed must not be carried out. The answer does not say how old a command is, so an answer is only good for a short while: see the rules for clearing.

- **`read`**, open for 7 days: send a fresh `check`. No reference to the command is needed, since any check dated after the request answers it. Leave `battery_rest_v` out, or the same morning's voltage counts twice.
- **`clear`**, open for an hour, owner only: erase the codes with service `04`. Send, in this order, a `check` from just before, the `result`, and a `check` from after.

```json
{ "id": "...", "kind": "result", "vin": "...", "at": "...", "command": "13", "result": "cleared", "since_clear_km": 0 }
```

`result` is `cleared` or `refused`. With `since_clear_km` as read afterwards, GarageBoy carries the meter on for cars that report distance instead of their odometer.

Rules for clearing:

1. Only with the ignition on, the engine off (rpm 0) and the car standing (speed 0), read right before. That is the state in which J1979 has every car accept it.
2. Rpm 0 and speed 0 are not proof of that state: a car with auto start-stop reports them in gear at a junction, and so does a hybrid that is ready to drive. Clear only after an ignition cycle: the car stopped answering (the firmware wants 10 seconds of silence), then answers again with rpm 0 and speed 0. If the dongle can measure the battery, it must also not be charging (the firmware: under 13.0 V).
3. Only on a `clear` listed in an answer that is fresh. Ask again right before clearing, and go ahead only if the command is in an answer less than 30 seconds old. On no answer, drop the command: it may have been cancelled, or be over its hour.
4. Only in the car the command is for, by the VIN the car reports at that moment. A car that reports no VIN is not cleared.
5. Only after the codes and their freeze frame have been read and the `check` holding them has been stored where a power cut cannot reach it. If storing fails, do not clear. A car that answers that it holds no freeze frame (`42 02 00 00 00`) may be cleared; one that does not answer the freeze-frame request may not. The firmware asks for the freeze frame of stored codes only, not of pending ones.
6. With no stored and no pending code, do not send `04`: it would only erase the finished self-tests. Send the `check` and no `result`; the command then runs out by itself.
7. If the car drives off first, drop the command.
8. Never drop a `result` to make room for other records.

## Health readings by the standard

Any car may be asked for these. Each is used only if the car answers.

| Reading | Ask | Value |
|---|---|---|
| Misfires per cylinder | service `06`, monitors `A2` (cylinder 1) to `AD`, tests `0C` (this drive) and `0B` (ten-drive average) | plain count, only with unit `24` |
| Permanent codes | service `0A` | as `03` |
| Distance with the light on | PID `21` | `d0 d1`, km |
| Catalyst, bank 1 and 2 | PID `3C`, `3D` | `(d0 d1) / 10 - 40` C, the hotter one |
| Outside air | PID `46` | `d0 - 40` C, left out beyond -60 to 100 |
| Engine oil | PID `5C` | `d0 - 40` C, where the maker's own is not known |

## Readings beyond the standard

For the cars below the dongle asks more than the standard offers, with services `21` and `22`, which can only read. It recognises the car by VIN, tries each request and uses only those that give a believable answer. **Other cars are never asked**, and brake, steering, airbag and driver-assistance units are left alone in all of them.

Requests and scalings come from the community database [OBDb](https://github.com/OBDb): [Toyota-RAV4](https://github.com/OBDb/Toyota-RAV4), [Hyundai-Sonata](https://github.com/OBDb/Hyundai-Sonata), [Infiniti-QX60](https://github.com/OBDb/Infiniti-QX60) and [Buick-Enclave](https://github.com/OBDb/Buick-Enclave) (CC BY-SA 4.0). `d` is the answer after the service and identifier. "Captured from" is the model year of the cars whose answers are in the database.

### Toyota RAV4, 2013 to 2018

| Reading | Ask | Answers | Request | Value | Captured from |
|---|---|---|---|---|---|
| Odometer | `7E0` | `7E8` | `21 28` | `d0 d1 d2`, km | 2014, 2015, 2017 |
| Fuel in tank | `7C0` | `7C8` | `21 29` | `d0 / 2` l | 2014, 2015, 2017 |
| Transmission fluid, pan | `7E0` | `7E8` | `21 82` | `(d0 d1) / 256 - 40` C | 2014, 2015, 2017 |
| Engine oil | `7E0` | `7E8` | `21 51` | `d9 - 40` C | 2014, 2015, 2017 |
| Tire pressures | `750`, address `2A` | `758` | `21 30` | `d0`..`d3`, each `/ 58 - 0.5` bar | 2014, 2015, 2017 |
| Misfires, cylinder 1 to 4 | `7E0` | `7E8` | `21 45` | `d3`..`d6` | 2014, 2015, 2017, always 0 |
| Gear | `7E0` | `7E8` | `21 85` | `d0`, 0 to 6 | 2014, 2015, 2017 |
| Outside air | `7C4` | `7CC` | `21 22` | `d0 * 0.35 - 23.3` C | 2014, 2015, 2017 |
| Cabin | `7C4` | `7CC` | `21 21` | `d0 * 0.25 - 6.5` C | 2014, 2015, 2017 |
| A/C refrigerant | `7C4` | `7CC` | `21 53` | `d0 * 14.71 - 456.68` kPa | 2014, 2015, 2017 |
| Since oil reminder reset | `7C0` | `7C8` | `21 41` | `d0 * 100` miles | 2017 only |

Nobody has published these for a 2013. Tire temperatures (`21 16`) are left out: the 2014 gives values like 150 C next to -40 C, so the published scaling cannot be right for it.

### Hyundai Sonata, 2015 to 2017, not the hybrid

| Reading | Ask | Answers | Request | Value | Captured from |
|---|---|---|---|---|---|
| Fuel in tank | `7C6` | `7CE` | `22 B002` | `d4 / 2` l | 2015, 2016, 2017 |
| Transmission fluid | `7E1` | `7E9` | `21 A0` | `d13 - 40` C | 2015, 2016 |
| Engine oil | `7E0` | `7E8` | `22 E001` | `d34 * 0.75 - 48` C | 2015, 2016, 2017 |
| Tire pressures | `7D6` | `7DE` | `21 06` | `d4 d12 d20 d28`, each `/ 5` psi | 2015, 2016, 2017 |
| Tire temperatures | `7D6` | `7DE` | `21 06` | `d5 d13 d21 d29`, each `- 50` C | 2015, 2016, 2017 |
| Gear | `7E1` | `7E9` | `21 A0` | `d21` | 2015, 2016 |

Left out because the captured answers do not make sense with the published scaling: knock per cylinder (`22 E00A`, jumps between -24 and +21 degrees), injector time (`22 E002`, a thousandth of what an injector does) and boost (`22 E021`).

The odometer field in `22 B002` stays empty on these years, so GarageBoy asks for the dash reading once and counts from there.

### Infiniti QX60, 2014 to 2020

| Reading | Ask | Answers | Request | Value | Captured from |
|---|---|---|---|---|---|
| Odometer | `743` | `763` | `21 01` | `d7 d8 d9`, km | 2014 |
| Tire pressures | `743` | `763` | `22 0E25` to `0E28` | `d0 / 4` psi each | 2023 and later; a 2014 refused |

The CVT fluid temperature is known too, but only answers after switching the gearbox computer to another diagnostic mode. The dongle does not do that.

### Buick Enclave, 2010 to 2017, and Silverado 2500HD / 3500 diesel, 2006 and 2007 (old body)

| Reading | Ask | Answers | Request | Value | Captured from |
|---|---|---|---|---|---|
| Transmission fluid | `7E2`, `7E1` or `7E0` | 8 higher | `22 1940` | `d0 - 40` C | nobody |
| Engine oil, Enclave only | `7E0` | `7E8` | `22 1154` | `d0 - 40` C | nobody |

These are listed for General Motors in general. The diesel's fuel use per trip is left out: the estimate from airflow is only right for petrol engines.

The 2006 truck has two diagnostic networks, CAN and the older J1850 VPW. The dongle speaks only CAN. Owners say the LBZ engine (8th VIN character `D`) answers scan tools on CAN; that is not confirmed for the LLY (`2`).

## Not verified yet

The PID decoding in the simulator and the firmware follows the published J1979 formulas and has only been run against simulated cars.
