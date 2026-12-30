# GarageBoy

A self-hosted vehicle maintenance tracker that looks and feels like a handheld game from 1998.
Gus, the resident mechanic, keeps your service history, tells you what is due, and nags you
for odometer readings.

![GarageBoy home screen](docs/screenshot.png)

## Run it

```sh
docker compose up -d --build
```

Open <http://localhost:7284>. Data lives in the `garageboy-data` volume as a single SQLite file.

Without Docker (Node 22.13 or newer, no dependencies to install):

```sh
npm start
```

## What it does

- **Quests**: every scheduled item with a status (OVERDUE, DUE SOON, OK, ???), by meter reading and by date, whichever comes first.
- **Gus**: asks for a reading when the last one goes stale (with a guess based on how much you drive), asks whether overdue jobs got done, and asks about items he has no record of. "NO CLUE" starts the clock from today.
- **Service log**: one record per visit covering any number of schedule items, with cost, shop and notes. Editable, exportable as CSV.
- **Schedule**: new vehicles start with a standard list of intervals. All of it is editable.
- **Garage**: as many vehicles as you like, each with its own schedule, history and paint colour. Switch with the `<` `>` buttons on the home screen or under GARAGE.
- **Sign-in and sharing** (optional): log in through Authentik or any OIDC provider. Each person has their own garage and can share a vehicle with someone else by email.
- **DLC packs**: switch on BOAT PACK and OFF-ROAD PACK under OPTIONS to add boats, ATVs, UTVs and dirt bikes, tracked by engine hours.
- **Stats**: spend per year, cost per mile or hour, usage per day.
- **HP and XP**: the vehicle loses HP for overdue work; you earn XP for what you log yourself.
- **Backup**: download every vehicle you can see as one JSON file. Restoring a file adds its vehicles as new entries and does not touch existing ones.
- Three screen palettes, sound effects (with a mute button), keyboard control (arrows, Enter, Esc).

The default intervals are general starting points, not factory schedules. **Check them against
the owner's manual and edit them under SCHEDULE.**

## DLC packs

Each person switches packs on for themselves under OPTIONS.

| Pack | Adds | Meter |
|------|------|-------|
| BOAT PACK | Boats, with a marine schedule (gearcase oil, impeller, anodes, trailer bearings, winterizing...) and a dock scene | Engine hours, to one decimal |
| OFF-ROAD PACK | ATVs, UTVs and dirt bikes, with an off-road schedule (air filter, grease, CV boots, belt or chain...) and a trail scene | Engine hours or miles, your choice per machine |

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
- Sessions last 30 days. SIGN OUT (under OPTIONS) ends the GarageBoy session, not the Authentik one.
- It is a standard authorization-code flow with PKCE. ID tokens signed with RS256, ES256 or HS256 are accepted.

### Sharing a vehicle

The owner opens GARAGE > EDIT / SHARE and enters the other person's email address.

- If they have signed in before, they get the vehicle immediately. Otherwise it is waiting for them at first sign-in.
- Matching is by the email address your identity provider reports, so the provider is trusted to get that right.
- Members can log services, update the meter and edit the schedule. Only the owner can rename, share or delete.
- Members can leave a shared vehicle from GARAGE. History shows who logged each record.

## Configuration

| Variable             | Default | Purpose                                                        |
|----------------------|---------|----------------------------------------------------------------|
| `PORT`               | `7284`  | Listen port (R-A-V-4 on a phone keypad)                        |
| `DATA_DIR`           | `/data` | Where `garageboy.db` is stored                                 |
| `TZ`                 | (UTC)   | Time zone used for "today" and due dates, set in `compose.yaml` |
| `BASE_URL`           |         | Public URL. Required with sign-in                              |
| `OIDC_ISSUER`        |         | Issuer URL. Setting it turns sign-in on                        |
| `OIDC_CLIENT_ID`     |         | From the provider                                              |
| `OIDC_CLIENT_SECRET` |         | From the provider                                              |
| `OIDC_SCOPES`        | `openid profile email` | Scopes to request                               |

## Security

Without sign-in there is no access control at all: run it on a trusted network. With sign-in,
serve it over HTTPS (session cookies are marked `Secure` when `BASE_URL` is https). The container
runs as a non-root user with a read-only filesystem.

## Development

```sh
npm test
```

The backend is `server.js` plus `lib/` (Node's built-in `http` and `sqlite` modules). `dev/mock-idp.js`
is a stand-in identity provider used by the tests. The front end
is plain HTML, CSS and JavaScript in `public/`. Sprites are drawn in code in `public/sprites.js`.

The font is [Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P), bundled under the
SIL Open Font License (`public/fonts/OFL.txt`).
