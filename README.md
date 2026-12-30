# GarageBoy

A self-hosted car maintenance tracker that looks and feels like a handheld game from 1998.
Gus, the resident mechanic, keeps your service history, tells you what is due, and nags you
for odometer readings.

![GarageBoy home screen](docs/screenshot.png)

## Run it

```sh
docker compose up -d --build
```

Open <http://localhost:8080>. Data lives in the `garageboy-data` volume as a single SQLite file.

Without Docker (Node 22.13 or newer, no dependencies to install):

```sh
npm start
```

## What it does

- **Quests**: every scheduled item with a status (OVERDUE, DUE SOON, OK, ???), by miles and by date, whichever comes first.
- **Gus**: asks for the odometer when the reading goes stale (with a guess based on how much you drive), asks whether overdue jobs got done, and asks about items he has no record of. "NO CLUE" starts the clock from today.
- **Service log**: one record per visit covering any number of schedule items, with cost, shop and notes. Editable, exportable as CSV.
- **Schedule**: new vehicles start with a standard list of intervals. All of it is editable.
- **Garage**: multiple vehicles, each with its own schedule, history and paint colour.
- **Stats**: spend per year, cost per mile, miles per day.
- **HP and XP**: the car loses HP for overdue work; you earn XP for logging services and readings.
- **Backup**: download or restore everything as one JSON file under OPTIONS.
- Three screen palettes, sound effects (with a mute button), keyboard control (arrows, Enter, Esc).

The default intervals are a general starting point, not a factory schedule. **Check them against
the owner's manual for your model year and edit them under SCHEDULE.**

## Configuration

| Variable   | Default    | Purpose                                                    |
|------------|------------|------------------------------------------------------------|
| `PORT`     | `8080`     | Listen port                                                |
| `DATA_DIR` | `/data`    | Where `garageboy.db` is stored                             |
| `TZ`       | (UTC)      | Time zone used for "today" and due dates, set in `compose.yaml` |

## Security

There is no login. Run it on a trusted network, or put it behind a reverse proxy that handles
authentication. The container runs as a non-root user with a read-only filesystem.

## Development

```sh
npm test
```

The backend is `server.js` plus `lib/` (Node's built-in `http` and `sqlite` modules). The front end
is plain HTML, CSS and JavaScript in `public/`. Sprites are drawn in code in `public/sprites.js`.

The font is [Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P), bundled under the
SIL Open Font License (`public/fonts/OFL.txt`).
