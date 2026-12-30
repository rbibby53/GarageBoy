# OBD dongle protocol, version 1

What the firmware sends to GarageBoy. `dev/sim-dongle.js` is a working client to compare against.

## Request

```
POST /api/obd/report
Authorization: Bearer gbd_...
Content-Type: application/json
```

```json
{ "v": 1, "fw": "1.0.0", "records": [ ... ] }
```

At most 200 records and 5 MB per request. The simulator sends 20 at a time, oldest first.

Every record has:

| Field | |
|---|---|
| `id` | 8 to 64 letters, digits, `-` or `_`. Make it random, once, when the record is created, and keep it across retries |
| `kind` | `check`, `trip` or `event` |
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
- `battery_rest_v` is measured by the dongle before the engine starts.
- `monitors` lists only the ones the car has: `true` is finished.
- `codes` is the complete list. **A code that is missing counts as gone, so send `null`, not `[]`, if reading them failed.**

**`trip`**: `at` is the end of the drive. Dropped unless the owner turned trips on.

```json
{ "duration_s": 1500, "distance_km": 22.4, "idle_s": 180, "max_kmh": 65, "fuel_l": 1.48, "coolant_max_c": 90 }
```

**`event`**: a recording around a fault. `at` is the moment of the fault, and `t` counts seconds from it.

```json
{ "reason": "code", "detail": "P0301", "fields": ["t", "speed_kmh", "rpm"], "rows": [[-120, 65, 2010], [-119, 65, 2010]] }
```

`reason` is `code`, `overheat` or `voltage`. `t` comes first; the other fields are `speed_kmh`, `rpm`, `load`, `throttle`, `maf`, `coolant_c`, `intake_c`, `stft`, `ltft`, `volts` and `fuel_level`. At most 300 rows.

## Answer

```json
{ "time": "2027-01-15T17:30:00.000Z", "results": [ { "id": "...", "status": "ok" } ] }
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

## Not verified yet

The PID decoding in the simulator follows the published J1979 formulas and has only been run against the simulated car. Check it against a real one before trusting it in firmware.
