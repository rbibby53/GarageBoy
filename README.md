# GarageBoy

A self-hosted vehicle maintenance tracker that looks and feels like a handheld game from 1998.
Gus, the resident mechanic, keeps your service history, tells you what is due, and nags you
for odometer readings.

![GarageBoy home screen](docs/screenshot.png)

## Run it

```sh
docker compose up -d --build
```

Open <http://localhost:7284>. Data lives in the `garageboy-data` volume: one SQLite file plus a `files/` folder of attached receipts.

BACKUP (JSON) under OPTIONS covers records, fuel, specs and dates but not attached files. To keep those, back up the volume.

Without Docker (Node 22.13 or newer, no dependencies to install unless you turn on [READ A RECEIPT](#read-a-receipt) or [WHAT DO THESE CODES MEAN?](#what-do-these-codes-mean), which need `npm install`):

```sh
npm start
```

## What it does

- **Quests**: every scheduled item with a status (OVERDUE, DUE SOON, OK, ???), by meter reading and by date, whichever comes first.
- **Gus**: asks for a reading when the last one goes stale (with a guess based on how much you drive), asks whether overdue jobs got done, and asks about items he has no record of (on a new vehicle with several, he asks once for all of them). "NO CLUE" starts the clock from today. Before saving a meter reading, on its own or with a service record or fill-up, that does not fit the readings around it, he asks whether it is a typo.
- **Service log**: one record per visit covering any number of schedule items, with cost, shop and notes. Editable, exportable as CSV, and past history can be imported from a spreadsheet (see below).
- **Your mechanic**: the first time you open it you build a little sprite of yourself (skin, hair, shirt, glasses, cap and so on). It stands in the garage next to Gus, high-fives him when you log a job, and its face marks your records and the vehicles you share. Change it any time under OPTIONS.
- **Schedule**: new vehicles start with a standard list of intervals. All of it is editable.
- **Garage**: as many vehicles as you like, each with its own schedule, history and paint colour. Switch with the `<` `>` buttons on the home screen or under GARAGE.
- **Sign-in and sharing** (optional): log in through Authentik or any OIDC provider. Each person has their own garage and can share a vehicle with someone else by email.
- **DLC packs**: switch on BOAT PACK and OFF-ROAD PACK under OPTIONS to add boats, ATVs, UTVs and dirt bikes, tracked by engine hours.
- **Stats**: spend per year, cost per mile or hour, usage per day. GARAGE COSTS adds up service and fuel for every vehicle, year by year.
- **HP and XP**: the vehicle loses HP for overdue work; you earn XP for what you log yourself.
- **Backup**: download every vehicle you can see as one JSON file. Restoring a file adds its vehicles as new entries and does not touch existing ones.
- Three screen palettes, sound effects (with a mute button), keyboard control (arrows, Enter, Esc).

The default intervals are general starting points, not factory schedules. **Check them against
the owner's manual and edit them under SCHEDULE.**

## More than the service log

- **FUEL.** Log fill-ups and get MPG (L/100 km for a vehicle in kilometres, gal/hr for one in hours), cost per gallon and total spend. Each fill-up doubles as a meter reading, and EDIT fixes one typed wrong. Partial fills are folded into the next full tank.
- **GLOVEBOX.**
  - *Renewals + dates*: tag, emissions, insurance, registration. Repeating ones roll forward when you mark them done, keeping their day of the month (the 31st stays the 31st where the month has one). Gus brings them up 30 days out.
  - *Spec sheet*: oil type, filter numbers, tire size, torque. "ADD COMMON ROWS" adds blank rows for the usual items; GarageBoy never fills in a value for you. Rows you fill in show up where they are needed: an oil change quest lists your oil type, capacity and filter number under YOU WILL NEED, and so does its calendar event.
  - *Recalls*: looks up open safety recalls at NHTSA for cars and trucks (see below).
- **Receipts and photos.** Attach JPEG, PNG, WebP, HEIC or PDF files (10 MB each, 12 per record, 500 MB per vehicle) to any service record. They live in `DATA_DIR/files`.
- **Kilometres.** Cars can be tracked in miles or kilometres, off-road machines in hours, miles or kilometres. The standard schedule is converted when the vehicle is created.
- **Sprites for what you actually own.** Cars: SUV, sedan, hatchback, coupe, wagon, minivan, pickup, 4x4, RV, motorcycle. Boats: runabout, pontoon, sailboat, jet ski. Off-road: ATV, UTV, dirt bike. Pick one per vehicle, with a live preview.
- **A shop that changes.** The window and sky follow the time of day and season. The pegboard, shelf and a neon sign fill in as you level up, trophies show up on the shelf, the calendar shows today's date, and the shop cat drops by some days.
- **Gus dresses for the job.** Overalls in the garage, captain's cap and life vest at the dock, helmet on the trail, a beanie in winter and a straw hat in summer.
- **Holidays.** New Year, Valentine's Day, St. Patrick's Day, Easter, the Fourth of July, Halloween (from Oct 15), US Thanksgiving and Christmas (Dec 1-26) each redecorate the scene, change Gus's hat and get their own greeting.
- **TROPHIES.** Fourteen achievements, worked out from your records.
- **Gus has a lot to say.** A daily hello with where things stand, different wording each day, reactions to what you log (odometer milestones, a best-ever tank, a DIY job), tips for your kind of vehicle and season, and the occasional shop joke. Tap his portrait.
- **Gus notices things.** Spending against last year, an item you habitually run past its interval, a long gap with nothing logged, a tank that came in under your usual economy.
- **Music.** A short chiptune loop, off by default (OPTIONS).

### NHTSA lookups

Both use NHTSA's free public APIs. No key or account is needed, and nothing is sent until you press the button.

- **DECODE** on the vehicle form sends the VIN to `vpic.nhtsa.dot.gov` and fills in year, make, model and trim.
- **CHECK NHTSA** in the glovebox sends the year, make and model (not the VIN) to `api.nhtsa.gov` and lists the recall campaigns. NHTSA's recall API works by model, so a listed recall may not apply to your exact vehicle; a dealer can confirm by VIN. Once a vehicle has been checked, and reminders are on, it is re-checked every 30 days so a new recall becomes a push.

The container needs outbound HTTPS to those two hosts for these buttons. Everything else works offline.

### Push reminders (ntfy)

GarageBoy can push through your own [ntfy](https://ntfy.sh) server when something becomes due soon or overdue: schedule items, renewal dates and new recalls.

1. Set `NTFY_URL` (and `NTFY_TOKEN` if your server requires auth) in `compose.yaml`.
2. In GarageBoy, go to **OPTIONS → PUSH REMINDERS**, enter a topic name, press **TURN ON**, then **SEND TEST**.
3. Subscribe to that topic in the ntfy app.

It checks once a day, from `NOTIFY_HOUR` onward, and sends one message per person listing only what changed since the last one. If you use ntfy access control, the token needs write access to the topics people choose. Set `NTFY_TOPIC_PREFIX` (for example `garage-`) to accept only topics that start with it, so nobody can aim reminders at another topic the token can write to.

### OBD dongle

A small dongle in the car's OBD-II port can keep GarageBoy up to date by itself. **The server side is finished. The [firmware](firmware/README.md) is written but has not been in a real car yet**; the [parts list](docs/obd-hardware.md) says what to buy. `dev/sim-dongle.js` plays the part of a car and a dongle until then.

What it brings in:

- **Meter readings.** One a day, with no XP. A reading that does not fit the ones around it is held in the glovebox for you to accept or ignore.
- **Trouble codes**, with the conditions when they were set. Gus speaks up, and a stored code goes out as a push right away if reminders are on.
- **Battery**: a warning after two checks in a row under 12.2 V with the engine off.
- **Health readings, from cars that have them** (mostly 2008 and later): misfires per cylinder, counted by the car itself, for this drive and as a ten-drive average; permanent codes, which nobody can clear and which go away only when the car has proved the fault fixed; how far it was driven with the check engine light on; and how hot the catalyst got.
- **More from some cars**: tire pressures with a warning when one is low, tire temperatures (Sonata), cabin temperature and A/C pressure (RAV4), the gear in recordings (both), gallons in the tank, transmission fluid and engine oil temperature, misfires per cylinder, and the odometer where it is not reported the standard way. Which of these depends on the car: Toyota RAV4 2013 to 2018, Hyundai Sonata 2015 to 2017, Infiniti QX60 2014 to 2020, and a little from the Buick Enclave 2010 to 2017 and the 2006 and 2007 Silverado HD diesel. [The tables](docs/obd-protocol.md#readings-beyond-the-standard) say how sure each one is. Requests from [OBDb](https://github.com/OBDb) (CC BY-SA 4.0).
- **Emissions test**: whether the car's self-tests have finished. "LIKELY READY" follows EPA guidance (one unfinished test allowed, two for 1996-2000 cars). States differ, so check yours.
- **Recordings**: second-by-second readings from two minutes before to one minute after a new code, overheating or a voltage drop, as CSV.
- **Trips** (off until the vehicle's owner turns them on under GLOVEBOX > TRIPS): time, distance, idling, top speed and estimated fuel. Never location. Everyone the vehicle is shared with can see them. While trips are off, speeds are left out of recordings too.

What you can ask of it, under GLOVEBOX:

- **READ THE CAR NOW**: start the engine at home and leave the car standing. The dongle checks in over home Wi-Fi and sends fresh readings. It cannot be reached while the car is parked and off, because then both it and the car's computers sleep; the request waits up to 7 days, and any drive answers it too.
- **CLEAR CODES** (owner only): turns the check engine light off. Ask, start the engine at home, and when the page says so switch the car off completely, wait about 15 seconds, and switch the ignition back on without starting it. A stopped engine alone is not enough: the dongle wants to see the ignition go off and on, so a start-stop car at a junction is never cleared. It needs home Wi-Fi at that moment, because it asks GarageBoy once more right before clearing. The codes are saved first and stay under PAST CODES. It fixes nothing, and it restarts the emissions self-tests, so do not do it shortly before a test. An unused request is dropped after an hour. CANCEL works until that last check, seconds before the codes go. If the car has no stored or pending code, nothing is cleared and the request runs out.

Setup:

1. **OPTIONS > OBD DONGLES > ADD DONGLE** and copy the key into the dongle. The key can post reports, fetch what you asked of the dongle, and nothing else.
2. Put the VIN on the vehicle. Reports from an unknown VIN wait under OPTIONS until you say which car it is.
3. If the car does not report its odometer, the glovebox asks for the number on the dash once and counts from there. Clearing codes with another tool resets that count, so it asks again.

A dongle reaches only vehicles its owner has or shares. On a shared vehicle its owner needs the METER permission, and that permission then covers everything a dongle reports: the odometer, and also trouble codes, readiness and recordings, which alert the vehicle's owner. Give METER only to people whose dongle you would trust in that car. Trips, codes and recordings are in the daily database snapshots but not in the JSON backup.

Try it without hardware:

```sh
node dev/sim-dongle.js --token gbd_... --trips 3 --odometer 58300 --fault misfire
```

Add `--rav4 --low-tire` for the Toyota readings, or `--obey` to have it carry out what you asked for in the glovebox. The other switches are listed at the top of that file. The wire format is in [docs/obd-protocol.md](docs/obd-protocol.md).

### Home Assistant and other dashboards

`GET /api/summary` returns one small JSON document: per vehicle, the meter, HP, counts of overdue / due-soon items, renewals due, open recalls, stored trouble codes and battery voltage (with an OBD dongle), fuel economy and the next item due.

Create a read-only token under **OPTIONS → DASHBOARD TOKEN**. It works for `/api/summary` and nothing else, and it is shown once. A RESTful sensor in Home Assistant's `configuration.yaml`:

```yaml
rest:
  - resource: http://garageboy.lan:7284/api/summary
    headers:
      Authorization: !secret garageboy_auth   # secrets.yaml: garageboy_auth: "Bearer gb_..."
    scan_interval: 1800
    sensor:
      - name: "RAV4 overdue items"
        value_template: "{{ value_json.vehicles[0].overdue }}"
      - name: "RAV4 next service"
        value_template: "{{ value_json.vehicles[0].next_due.name }}"
```

This example has not been run against a live Home Assistant install.

### Calendar feed

OPTIONS > CALENDAR > CREATE LINK gives you a private address ending in `.ics`. Subscribe to it in Apple Calendar,
Google Calendar, Thunderbird or anything else that reads iCalendar, and upcoming work shows up as all-day events:

- **Services** with a time interval land on their due date. Services due by meter reading get a date worked out from
  how much you drive, so that date moves as you log readings. Whichever comes first is used. A job Gus has no record
  of has no date and is left out.
- **Renewals** (tag, insurance, inspection) land on their date.
- Anything overdue sits on today, marked `OVERDUE`.
- Each event's notes give the numbers behind it and the spec sheet rows the job needs.

The feed covers every vehicle you can see, yours and shared. Calendar apps cannot sign in, so the address itself is
the key: anyone who has it can read what is due, though nothing else and nothing can be changed. REPLACE LINK makes
a new address and kills the old one; REVOKE turns it off. Only a hash of the key is stored. How often events refresh
is up to the calendar app (Apple Calendar lets you choose under the subscription's settings).

### Importing past history

HISTORY > IMPORT reads a CSV file, the format any spreadsheet and most trackers can save. You are shown what was
found before anything is saved.

- The file needs a heading line with a **date**, an **odometer** (also read: mileage, miles, km, hours) and a column
  saying what was done (**service**, description, title, type). Cost, shop (vendor, location) and notes are read when
  present. Other columns are ignored.
- Dates can be `2021-03-14`, `3/14/2021`, `14.3.2021` or `Mar 14, 2021`. `3/4/2021` is read month first unless some
  row in the file can only be day first (`25/12/2020`), in which case the whole file is read day first; the preview
  says so.
- Numbers can be `1,234.50` or, in a file split by semicolons, `1.234,50`. The preview shows the first rows as
  they were read; check the odometer and cost there before importing.
- A row with **gallons** or **liters** (volume, fuel) and no description becomes a fill-up.
- When a row's description is the name of a job on the schedule (or several joined with `+`), the record counts
  toward that job, so the schedule knows when it was last done.
- Rows already in the history are left out, so importing the same file twice adds nothing. Rows with no readable
  date or no odometer reading are left out and listed. Rows that look like a slipped digit (a reading far below the
  ones before it, or a very high cost) are listed under CHECK THESE before you import.
- A file exported with the CSV button imports cleanly into another vehicle. Attachments are not part of a CSV.

Only the column names above are recognised; a file that uses other names needs its heading line edited first.
Up to 5,000 rows per file.

### Without a signal

Once it has been opened with a connection, GarageBoy opens without one (a garage, a gas pump with one bar). You see
your garage as it was last loaded, with a notice saying so. A **meter reading, service record or fill-up** entered
with no signal is kept on the device and sent when the server can be reached again; WAITING TO SEND lists them, and
an entry the server refuses stays there with the reason until you discard it. Each entry is saved once, even if
the answer to the first try was lost or two tabs send the same list. Everything else (editing, deleting,
attaching photos, sharing) needs a connection and says so.

This uses a service worker, which browsers only allow over HTTPS or on `localhost`. On a plain `http://` address
the app works as before, without the offline part. The saved copy of your garage is removed when you sign out.

### Home screen icon and link preview

Add GarageBoy to a phone's home screen and it gets its own icon and opens without the browser bars. Send someone the
link and the message shows a card: the title over Gus and a car in the garage.

- The card needs the page to be reachable without signing in. GarageBoy's own sign-in leaves the page itself public
  (the data behind it is not), so the card works. If your reverse proxy puts its own login in front of the whole
  site, such as authentik's forward auth, the preview fetch is turned away and no card appears.
- The card image is addressed in full, from `BASE_URL` when it is set and otherwise from the address the request
  came to. Behind a proxy without `BASE_URL`, the proxy must pass `X-Forwarded-Proto`.
- Phones and chat apps keep these images for a long time. After changing them, expect the old ones for a while.

The images are drawn from the app's own sprites by `node dev/make-icons.js` (needs Playwright, which the app itself
does not) and committed to `public/`.

### Read a receipt

Optional, and off unless `ANTHROPIC_API_KEY` is set. LOG SERVICE then has **READ A RECEIPT**: pick a photo or PDF
of the shop's receipt and the form fills in with the date, the meter reading if one is printed, which of your
schedule items were done, other work, the total, the shop and a line of notes (oil grade, part numbers). You
check it and press SAVE RECORD; nothing is saved before that. The receipt is also added to RECEIPTS / PHOTOS, so
it is kept with the record.

- The receipt is read by Claude, an AI service run by Anthropic. **What is sent:** the receipt (a photo is scaled
  down in your browser first, which also removes its location data), the names of that vehicle's schedule items,
  whether it counts miles, km or hours, and today's date. Not the vehicle's name, VIN or owner.
- Whatever comes back is checked like typed input. A date in the future, a meter reading that is not a number or a
  schedule item that is not this vehicle's is left blank, never guessed.
- If the receipt cannot be read, or Claude cannot be reached or its budget is spent, you get one sentence and fill
  the form in by hand as before. A receipt costs well under a cent on the default model.
- This is the app's only dependency (the Anthropic SDK) and it is loaded only when the key is set. The Docker
  image includes it. Without Docker, run `npm install` once before setting the key.

### What do these codes mean?

Optional, and on with the same `ANTHROPIC_API_KEY`. The GLOVEBOX then has **WHAT DO THESE CODES MEAN?**: trouble
codes (P0420 and friends) explained in plain words for that vehicle. Codes the [OBD dongle](docs/obd-hardware.md)
found are filled in, and each code card gets a WHAT DOES IT MEAN? button; without a dongle, type the codes from any
code reader or from the printout a parts store gives you, up to 8 at a time, and say what the car is doing if you
like. You get:

- what is going on, taking the codes together, and how urgent it is: STOP DRIVING, LOOK AT IT SOON or KEEP AN EYE
  ON IT, with the reason;
- cheap things to check first (a loose gas cap, a fluid level, a hose);
- for each code, what it means and its likely causes on this vehicle, most likely first, each with the usual fix
  and whether it is a DIY or a SHOP job.

Things to know:

- The explanation is written by Claude, an AI service run by Anthropic, and **it can be wrong**. A code says what
  the car noticed, not which part failed. Use it to know what to ask and where to look first, not as a diagnosis.
  Codes that makers define themselves (P1xxx and many B, C and U codes) are marked MAKER-SPECIFIC and get no
  guessed causes.
- **What is sent:** the codes, what you typed about the symptoms, the vehicle's year, make, model, trim and kind,
  its meter reading, for the dongle's codes whether each is active or pending and the engine readings from the
  moment of the fault, and what your last 8 service records were for with how long ago. Not the vehicle's name,
  VIN, plate or owner, and no shop, cost or notes.
- Nothing is saved. The same question asked again within a day is answered from memory and costs nothing; a
  question costs well under a cent on the default model.
- Anyone who can open the vehicle's GLOVEBOX can ask. Boats have no such codes, so they have no such section.
- If Claude cannot be reached or its budget is spent you get one sentence, and the built-in short meanings on the
  dongle's code cards are still there.

### Read the manual

Optional, and on with the same `ANTHROPIC_API_KEY`. SCHEDULE then has **READ THE MANUAL**: choose a photo or a PDF
of the maintenance schedule in the owner's manual and you get a list, FROM THE MANUAL, of the services it found
with their intervals. Each line says whether it is a NEW ITEM, whether it CHANGES one you already track (and what
that one is set to now), or whether it is the SAME. Tick what you want and press SAVE TICKED; nothing changes before
that. A changed item keeps its name and its history, only the intervals (and the note, if the manual gave one)
change.

Things to know:

- The page is read by Claude, an AI service run by Anthropic, and **it can misread a table**. Check each line
  against the manual before you save. It is told to copy only intervals that are printed, to use the normal
  schedule when there is also a severe one (the severe interval goes in the note), and to leave out one-time
  services.
- **What is sent:** the page (a photo is scaled down and re-encoded in your browser first, which drops its
  location and device data; a PDF goes as it is, up to 8 MB, so send the schedule pages and not the whole manual),
  the names and intervals of this vehicle's schedule items, and whether it counts miles, km or hours. Not the
  vehicle's name, VIN or owner.
- Miles and km are converted to the vehicle's unit. An hours interval on a miles vehicle (or the other way round)
  is not guessed at: that line keeps only its months, or is left out.
- Anyone who may change the vehicle's schedule can use it. If Claude cannot be reached or its budget is spent you
  get one sentence and add the items by hand as before. A page costs well under a cent on the default model.

### Pick your mechanic

Three mechanics work the shop, and each person picks who keeps their books: **Gus** (dad jokes and a load-bearing hat),
**Rosie** (ex race shop, straight answers) or **Abayomi** (big smile, hears the rattle nobody else can). A new player is
asked once, before making their own sprite; change it any time under OPTIONS → MECHANIC. Each has their own sprite,
portrait and voice for greetings, praise and comebacks, and they share the rest of the shop talk. The choice is saved on
your account.

### A shop that changes

- **The car shows how it is doing.** The hood goes up for a moment after you log a job, a tire sits flat while tire work
  is overdue, a check-engine lamp blinks while the dongle has a stored code, and a neglected car collects road grime.
- **The shop fills in as you level up:** tools on the pegboard, a radio, an oil drum, a neon sign, a two-post lift, a
  chequered banner, painted bay lines and, at the top rank, a gold star.
- **Lugnut the shop cat** naps on the toolbox, sits on the tire stack, chases a lug nut across the floor or sleeps on a
  warm hood, depending on the day.
- **Weather in the window.** About one day in five is rainy. It is worked out from the date, so nothing is looked up.
- **More bodies:** convertible, sport bike, scooter, travel trailer, fishing boat and snowmobile.
- The mechanic has something to say about the family cars, the WRX included.
- **Famous cars.** Six sprites for cars you know from the screen: the '67 Chevy Impala, DeLorean DMC-12, '77 Trans Am,
  classic VW Beetle, Aston Martin DB5 and a '59 Cadillac ambulance. They are drawn as the plain cars (no liveries or
  logos), take any paint, and the mechanic has a line or two about each.
- **Antics.** Between jobs the mechanic gets up to something: Gus sips coffee, ticks his clipboard or finds the 10mm
  socket; Rosie spins a wrench, times herself or rolls a tire past; Abayomi listens for a rattle, polishes his glasses
  or hums. Anyone might juggle lug nuts, sweep up, or get a visit from Lugnut. Tap the car to honk it, or tap the
  mechanic's side of the scene to set one off. They are skipped when your device asks for reduced motion.

### The fun stuff

None of this earns XP: levels still mean you looked after the car.

- **The shop.** XP you have earned is also shop points. Spend them under SHOP on things for the garage: a plant, a wall
  clock, a race poster, a chequered floor, a shop dog, a vintage gas pump and an arcade cabinet. Spending never lowers
  your level, and anything you own can be put away again.
- **Bumper stickers.** Each vehicle earns stickers for how it has been kept: ten services, a clean sheet, high miles, a
  fuel logbook, papers in order, recalls clear. They show on the car and on its page in the shop.
- **Share card.** SHOP → SHARE CARD makes a picture of the car, its numbers and your mechanic, in whichever console you
  are using. It is made on your device and nothing is uploaded: save it, or hand it to your phone's share sheet.
- **Odometer roll.** Enter a reading that crosses a round number and the meter rolls over on screen.
- **Your plate.** A plate on file shows next to the vehicle's name and on the car. A vanity plate gets a comment.
- **Visitors.** Now and then somebody walks into the shop: a parts delivery, the neighbor returning tools, or one of the
  other two mechanics.
- **Wash bay.** A neglected car gets grimy. Tap it (or WASH BAY in the menu) and scrub the dirt off with your finger.
  It stays clean for a week. Looks only: HP is still about the maintenance.
- **Radio.** Three stations under OPTIONS → RADIO STATION, for when MUSIC is on.
- **A cheat code.** The one you already know, on a keyboard. On a phone, tap the GARAGEBOY badge seven times.

## GarageBoy Advance

OPTIONS has a CONSOLE choice: GARAGEBOY COLOR (the default), GARAGEBOY ADVANCE or GARAGEBOY CLASSIC. Advance keeps the same pixel art and
font, and draws the garage, the vehicles and the faces at twice the resolution with rounded-off edges and shading, on
bevelled panels in a silver handheld. It works with every SCREEN palette.

GARAGEBOY CLASSIC goes the other way: a grey brick with a green screen, and everything on it, sprites included, in
the four greens of the first handheld. It sets its own palette, so SCREEN is switched off while it is on.

The choice is saved on your account, so it follows you to every device you sign in on. Each person picks their own.

## DLC packs

Each person switches packs on for themselves under OPTIONS.

| Pack | Adds | Meter |
|------|------|-------|
| BOAT PACK | Boats, with a marine schedule (gearcase oil, impeller, anodes, trailer bearings, winterizing...) and a dock scene | Engine hours, to one decimal |
| OFF-ROAD PACK | ATVs, UTVs and dirt bikes, with an off-road schedule (air filter, grease, CV boots, belt or chain...) and a trail scene | Engine hours, miles or kilometres, your choice per machine |

Switching a pack off only hides the option to add that type. Vehicles you already have stay.
The meter (miles or hours) is fixed when a vehicle is created.

## Sign-in with Authentik

Without any `OIDC_*` settings GarageBoy has no login and everything belongs to one local user.
Set the four variables below and it requires sign-in through your identity provider.

In Authentik (menu names may differ slightly between versions):

1. **Providers > Create > OAuth2/OpenID Provider**
   - Client type: **Confidential**
   - Redirect URI (strict): `https://garage.example.com/auth/callback`
   - Signing key: pick a certificate, so ID tokens are signed with RS256
   - Scopes: `openid`, `email`, `profile`
2. **Applications > Create**, slug `garageboy`, using that provider. Bind users or groups to the
   application to control who may sign in.
3. Copy the **Client ID**, **Client Secret** and the **OpenID Configuration Issuer** from the provider page
   into `compose.yaml`:

```yaml
    environment:
      BASE_URL: https://garage.example.com
      OIDC_ISSUER: https://auth.example.com/application/o/garageboy/
      OIDC_CLIENT_ID: ...
      OIDC_CLIENT_SECRET: ...
```

`BASE_URL` is the address people type into the browser. The redirect URI is always `BASE_URL` + `/auth/callback`.
The container must be able to reach the issuer URL itself.

How accounts behave:

- An account is created the first time someone signs in. Authentik decides who is allowed in.
- **The first person to sign in inherits any vehicles created before sign-in was turned on.**
- Sessions last 30 days, or until you sign out of Authentik if you set up the logout URI below. SIGN OUT (under OPTIONS) ends the GarageBoy session, not the Authentik one.
- It is a standard authorization-code flow with PKCE. ID tokens signed with RS256, ES256 or HS256 are accepted.

### Signing out everywhere

GarageBoy supports OpenID Connect back-channel logout: when a session ends in Authentik, the GarageBoy session that was started from it ends too. On the provider in Authentik, set:

- **Logout URI**: `https://garage.example.com/auth/backchannel-logout`
- **Logout method**: **Back-channel**

The request goes from the Authentik server (its worker) straight to that address, so it has to be reachable from there.

- Signing out on one device leaves your other devices signed in. If Authentik ends all your sessions, all of them end here.
- A session that expires or is removed in Authentik counts as signed out, so GarageBoy sessions can end before `SESSION_DAYS`.
- Sessions started before version 1.0.1 are not tied to an Authentik session. All of yours end the first time you sign out anywhere.
- Dashboard tokens and dongle keys keep working. Losing access is what revokes them (see the people directory below).

### Names and nicknames

GarageBoy reads three things from the ID token:

- `name`: shown in sharing lists and on records ("BY RYAN BIBBY").
- `given_name` (or the first word of `name`): used for labels on shared vehicles, like "RYAN'S RAV4".
- `nickname`: what Gus calls you. If it is just a copy of `preferred_username` it is ignored and Gus uses your first name, because some providers fill `nickname` with the login name by default.

If your nickname lives in a different claim, set `OIDC_NICKNAME_CLAIM` to its name (that claim is then always used as given). Anyone can also override it for themselves under **OPTIONS → GUS CALLS YOU**, which works without sign-in too.

### Limiting who can sign in

Set `OIDC_ALLOWED_GROUP` to a group name and only people whose ID token carries that name in its `groups` claim get in; everyone else sees a 403. Authentik's default `profile` scope mapping includes `groups`. You can also (or instead) bind a group to the application in Authentik itself, which stops people before they ever reach GarageBoy.

**Nested groups.** Authentik's default `groups` claim lists only the groups someone is in directly, so a person who is in the allowed group (or the admin group) through a group nested inside it is not recognised from the token alone. There are two ways to handle that, and they can be combined:

- **Use the people directory (below).** When `AUTHENTIK_TOKEN` may view groups as well as users, GarageBoy reads the group tree itself. People in a nested group can sign in, people in a group nested inside `OIDC_ADMIN_GROUP` are admins, and nothing needs changing in authentik. This follows the directory's hourly read (or SYNC NOW), so a newly nested person gets in after the next read. Direct membership is still taken from the token at sign-in.
- **Send every group in the token.** In Authentik, create a scope mapping with scope name `profile` and this expression, and add it to the GarageBoy provider next to the default ones:

  ```python
  return {"all_groups": sorted({g.name for g in request.user.all_groups()})}
  ```

  Then set `OIDC_GROUPS_CLAIM=all_groups`. This works without the directory and takes effect at each sign-in.

If you use the directory with a token that can only view users, its hourly read sees direct members only and signs nested people out. Give the token permission to view groups.

### People from the authentik directory

Give GarageBoy an authentik API token and it reads the list of people from authentik itself, once an hour:

- **Share with a tap.** GARAGE > SHARE lists everyone who is allowed to sign in, including people who have never opened GarageBoy. Pick one and the vehicle is waiting for them at first sign-in.
- **Access ends when the account does.** When someone is deactivated or deleted in authentik, or leaves the `OIDC_ALLOWED_GROUP` group, GarageBoy signs them out and revokes their dashboard token, dongle keys and calendar address at the next read. If the directory ever lists nobody at all in the allowed group (the group was renamed, or the list came back without its group data), nothing is revoked and the log says so. Without the directory a session lasts until it expires (`SESSION_DAYS`).

Setup:

1. In authentik, create an API token for an account that is allowed to view users. For nested groups (above) it also needs to view groups. A service account that can do nothing else is the careful choice.
2. Set `AUTHENTIK_TOKEN` to that token. `AUTHENTIK_URL` defaults to the host in `OIDC_ISSUER`; set it only if the API is reached at a different address.
3. Restart. The log prints `Directory: N people` after the first read, or the reason it failed.

What to know:

- GarageBoy calls `GET /api/v3/core/users/` and, with `OIDC_ALLOWED_GROUP` set, `GET /api/v3/core/groups/`, with `Authorization: Bearer <token>`. It never writes to authentik.
- If the token may not view groups, only direct members of the group count, and the log says so.
- Service accounts are left out. With `OIDC_ALLOWED_GROUP` set, only members of that group, or of a group nested inside it, are listed.
- A person is matched to their GarageBoy account by the ID token subject, then by email address. Someone who cannot be matched is left alone, not signed out.
- If a read fails or comes back empty, nothing changes and the share screen says why.
- Everyone who is signed in can see the names and email addresses of the people on that list.
- Tested against authentik 2026.11.

### Admin view

Set `OIDC_ADMIN_GROUP` to an authentik group and its members get an ADMIN item on the main menu.

- It lists every person who has signed in, with the vehicles they own: odometer, HP, overdue and due-soon counts, last job, and who each is shared with.
- LOOK opens any vehicle with every screen visible and every control off.
- Admin status is read from the groups claim at sign-in, so adding or removing someone takes effect the next time they sign in. With the people directory connected and able to view groups, it also follows the directory: groups nested inside the admin group count, and a change takes effect at the next hourly read.
- Not available without SSO.

What an admin can do from there:

| Action | Where | What it does |
|---|---|---|
| GIVE TO | on a vehicle | Makes someone else the owner, for when the owner has left. The old owner stays on it as a member. |
| DELETE | on a vehicle | Deletes the vehicle, its records and its attachments. |
| SIGN OUT | on a person | Ends all their sessions and cancels their API token. They can sign in again unless authentik stops them. |
| DELETE PERSON | on a person | Removes the account. Refused while they still own a vehicle: give it away or delete it first. Records they logged on other vehicles stay, without a name. If authentik still lets them in, signing in creates a fresh, empty account. |
| EDIT | while looking at a vehicle | Edit mode, off until switched on. Lets the admin change readings, fuel, service records, the schedule and the glovebox on that vehicle. Not its details, sharing or ownership. |
| SYSTEM | bottom of the list | Version, sizes, last backup (BACKUP NOW), last directory sync (SYNC NOW), reminders, groups, the defaults below, and the admin log. |

Defaults for everyone, under SYSTEM:

- **New vehicles track in** miles or kilometres. Only the starting choice; each vehicle can still pick.
- **New shares start as** one of the sharing presets.
- **Offer the boat / off-road pack.** Switching one off hides it for everyone; vehicles already added stay.

The admin log records every action above and every change made in edit mode, with who and when (the newest 500 are kept, the newest 50 shown). The same lines go to the container log, along with each vehicle an admin opens. People marked LOCKED OUT are ones the authentik directory says can no longer sign in.

## Releases

Releases cut themselves. Change `"version"` in `package.json`, merge to `main`, and CI will, once tests pass, publish the image as that version (and `major.minor`), then create the `vX.Y.Z` tag and a GitHub release with generated notes. A merge that leaves the version alone only publishes `latest` and `sha-...`.

## Sharing a vehicle

The owner opens GARAGE > SHARE and picks a person from the directory list (with more than a few people, a search box narrows it). Without the directory (`AUTHENTIK_TOKEN` not set) there is no list, and they enter the person's email address instead. With the directory, an address cannot be typed: every invite is for one account. Nobody is sent a message: tell them to open the site and sign in.

- If they have signed in before, they get the vehicle immediately. Otherwise it is waiting for them at first sign-in.
- A person picked from the directory list is matched by their account, not just their address: another account in the directory cannot take the invite by reporting the same email. (This relies on authentik's default subject mode, where the token subject is the directory's user id; with another subject mode the address decides.) A typed email address (only possible without the directory) is matched by the address your identity provider reports, so the provider is trusted to get that right: if people may change their own email there (authentik: "Allow users to change email", off by default), anyone can claim an invite typed for someone else's address. When the directory is connected later, such invites are tied to the one person in it who has that address; any that match nobody stay listed as INVITED BY EMAIL until you withdraw them.
- Everyone a vehicle is shared with can see all of it. What they can change is set per person with six switches:

  | Switch | Lets them |
  |---|---|
  | METER | add and remove meter readings and fuel fill-ups |
  | LOG | add, edit and delete service records and their attachments |
  | SCHEDULE | add, edit and delete schedule items |
  | GLOVEBOX | change specs and renewal dates, check and mark recalls |
  | EDIT | change the vehicle's details |
  | RESHARE | add and remove people and set their switches |

- New people join with a preset: MECHANIC (meter, log, schedule, glovebox; what every member had before 1.0.2), VIEW ONLY, DRIVER (meter) or MANAGER (everything). Change the switches afterwards at any time; they apply immediately, and to invites that have not been taken up yet.
- Only the owner can delete the vehicle or hand it over. Someone with RESHARE cannot give out, take away or remove a person holding a permission they do not have themselves.
- Screens a person cannot change are shown with the controls switched off, and Gus does not ask them for things they cannot do.
- Upgrading: existing members and invites keep exactly what they could do before.
- Members can leave a shared vehicle from GARAGE. History shows who logged each record.
- The owner can hand the vehicle to a member with MAKE OWNER, and becomes a member themselves.

## Configuration

| Variable             | Default | Purpose                                                        |
|----------------------|---------|----------------------------------------------------------------|
| `PORT`               | `7284`  | Listen port (R-A-V-4 on a phone keypad)                        |
| `DATA_DIR`           | `/data` | Where `garageboy.db` and uploaded `files/` are stored          |
| `TZ`                 | (UTC)   | Time zone used for "today" and due dates, set in `compose.yaml` |
| `BASE_URL`           |         | Public URL. Required with sign-in                              |
| `OIDC_ISSUER`        |         | Issuer URL. Setting it turns sign-in on                        |
| `OIDC_CLIENT_ID`     |         | From the provider                                              |
| `OIDC_CLIENT_SECRET` |         | From the provider                                              |
| `OIDC_SCOPES`        | `openid profile email` | Scopes to request                               |
| `OIDC_ALLOWED_GROUP` |         | Only members of this group may sign in                         |
| `OIDC_ADMIN_GROUP` | *(unset)* | Members of this group get the ADMIN screen: every person's garage, look only. Read from the same groups claim at each sign-in. |
| `OIDC_GROUPS_CLAIM`  | `groups` | ID token claim holding the group names                          |
| `OIDC_NICKNAME_CLAIM` | `nickname` | ID token claim holding what Gus should call you             |
| `AUTHENTIK_TOKEN`    |         | authentik API token. Turns on the people directory (needs sign-in) |
| `AUTHENTIK_URL`      | host of `OIDC_ISSUER` | Where the authentik API is, if not on the issuer's host |
| `SESSION_DAYS`       | `30`    | How long a sign-in lasts. Removing someone from the group takes effect when their session ends |
| `BACKUP_KEEP`        | `14`    | Daily database snapshots to keep in `DATA_DIR/backups`. `0` turns them off |
| `NTFY_URL`           |         | Your ntfy server. Setting it turns push reminders on           |
| `NTFY_TOKEN`         |         | ntfy access token, if the server needs one                     |
| `NTFY_TOPIC_PREFIX`  |         | If set, a person's topic has to start with this                |
| `NOTIFY_HOUR`        | `8`     | Earliest hour of the day (0-23, in `TZ`) to send reminders     |
| `ANTHROPIC_API_KEY`  |         | Turns on [READ A RECEIPT](#read-a-receipt), [WHAT DO THESE CODES MEAN?](#what-do-these-codes-mean) and [READ THE MANUAL](#read-the-manual), all answered by Claude. Unset = off, nothing is sent |
| `ANTHROPIC_BASE_URL` |         | A gateway that holds the real key and a budget; the key above is then that gateway's token for this app |
| `CLAUDE_MODEL`       | `claude-haiku-5-5` | Model that reads receipts and explains codes       |
| `CLAUDE_TIMEOUT`     | `60`    | Seconds to wait for an answer                                  |
| `CLAUDE_DAILY_LIMIT` | `100`   | Receipts and code questions per day, together, for the whole server. `0` = no limit |

## Before you put real data in it

1. **Decide who can reach it.** Without sign-in there is no access control at all, so keep it on a network you trust. For anything wider, turn on sign-in, serve it over HTTPS from your reverse proxy and set `BASE_URL` to the `https://` address (that is what marks the session cookie `Secure` and tells browsers to use HTTPS only). `compose.yaml` publishes the port on `127.0.0.1` only, so the proxy on the same machine is the one way in; if your proxy is on another machine, change that line and firewall the port.
2. **Sign in first yourself.** The first person to sign in inherits everything created before sign-in was turned on. Set `OIDC_ALLOWED_GROUP`, or bind a group to the application in Authentik, so that person cannot be someone else.
3. **Copy the backups off the machine.** The daily snapshots (below) sit on the same disk as the database. Include the `garageboy-data` volume in whatever backs up the host.
4. **Pin the image.** Releases are published as `ghcr.io/rbibby53/garageboy:1.4.1` (and `1.4`), and every build on `main` as `sha-...`. Use one of those instead of `latest` so an update happens when you choose. Only move forward: `latest` can be ahead of the newest numbered release, and GarageBoy refuses to start on a database that a newer version has already upgraded (it names the snapshot to restore if you really want to go back).
5. **Outbound access is optional.** The container only calls out for the NHTSA buttons, your ntfy server and your identity provider.
6. **ntfy topics are guessable names.** If your ntfy server allows anonymous subscriptions, anyone who knows a topic can read its reminders. Use ntfy access control or hard-to-guess topic names.

## Backups and restore

- **Automatic.** Once a day GarageBoy writes a complete copy of the database to `DATA_DIR/backups/garageboy-YYYY-MM-DD.db` and keeps the newest 14 (`BACKUP_KEEP`; `0` turns it off). It also writes `garageboy-before-vN.db` before it upgrades an existing database to a new schema version.
- **Attached files** are ordinary files in `DATA_DIR/files`. They are not inside the snapshots, so back up the whole volume.
- **Restore only from `backups/*.db`.** Those snapshots are complete at one moment. A copy of the live `garageboy.db` taken while GarageBoy runs can silently miss recent entries, because they may still be in `garageboy.db-wal`.
- **Restore a snapshot.** Stop the container, then inside the volume replace `garageboy.db` with the snapshot and delete `garageboy.db-wal` and `garageboy.db-shm` if they exist. Start the container.

  ```sh
  docker compose stop
  docker run --rm -v garageboy_garageboy-data:/data alpine sh -c \
    'cd /data && cp backups/garageboy-2027-01-15.db garageboy.db && rm -f garageboy.db-wal garageboy.db-shm && chown 1000:1000 garageboy.db'
  docker compose start
  ```

  Compose prefixes the volume with the project name, which is the folder you ran it from (`garageboy_garageboy-data` here). `docker volume ls` shows the exact name.
- **BACKUP (JSON)** under OPTIONS is a per-person export for moving vehicles between installs. It is not a substitute for the above.
- **Bind mounts.** If you mount a host folder at `/data` instead of the named volume, it must be writable by UID 1000.

## Security

Without sign-in there is no access control at all: run it on a trusted network. With sign-in,
serve it over HTTPS (session cookies are marked `Secure` when `BASE_URL` is https). The container
runs as a non-root user with a read-only filesystem.

Three kinds of key work without a session, each for one thing only and each stored as a hash: a dashboard token
(reads `/api/summary`), a dongle token (posts OBD reports and fetches requests for the dongle) and a calendar address (reads the `.ics` feed).

## Development

```sh
npm test
```

The backend is `server.js` plus `lib/` (Node's built-in `http` and `sqlite` modules). `dev/mock-idp.js`
is a stand-in identity provider used by the tests, and `dev/sim-dongle.js` a stand-in car and OBD dongle. `firmware/` is the dongle itself (C++, ESP-IDF); `firmware/host/run.sh` tests it on a PC. The front end
is plain HTML, CSS and JavaScript in `public/`. Sprites are drawn in code in `public/sprites.js`.

The font is [Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P), bundled under the
SIL Open Font License (`public/fonts/OFL.txt`).
