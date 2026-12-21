# MapMe

Paste a list of addresses and MapMe finds a quick order to visit them all. It shows the route on a map with a
numbered list, arrival times and the total, and hands the route to Google Maps.

**Use it: https://rdonegan5.github.io/MapMe/**

It is a static site with no build step, no server, no sign-up, no cookies and no tracking.
Licensed under the GNU GPL v3 or later (see `LICENSE`).

## Features

- Full-screen map with a floating card (computer) or a bottom sheet you can drag (phone).
- Paste a map link as a destination (Google Maps, Apple Maps, Waze, Bing, OpenStreetMap or `geo:`): MapMe uses the place's name and exact pin. Short links like maps.app.goo.gl can't be read by a website; open them and copy the full link instead.
- Search for places with suggestions as you type (Photon by komoot, nearby places first), or paste addresses, map links or a whole list.
- Trips start from your location (you can turn this off in Settings).
- Tap a destination to star it: one star is the Start, a second is the End. Swipe a starred stop to swap Start and End, or to turn a single Start into a Round trip. Hold a stop to edit it, drag to reorder.
- iPhone: an Apple Shortcut (steps in Settings) puts "Map It" in the Share menu; the Paste button adds whatever you copied. TikTok links: the caption is read when it names the place (TikTok and Instagram don't share locations).
- Simple map by default: OpenFreeMap "liberty" vector tiles repainted with a dim, easy-on-the-eyes stone palette (and a dark palette in dark mode), or the detailed map with one tap. Switching crossfades and keeps the route. Smooth zooming (MapLibre GL).
- Pins that land on top of each other fan out, so no stop looks skipped. On phones the sheet slides all the way down to show the map.
- Installable web app. On Android, once installed, MapMe appears in the Share menu of Google Maps and other apps: sharing a place adds it as a stop (Google/Apple Maps links, `geo:` links, OpenStreetMap links, or text with an address). iPhones don't support receiving shares from websites.
- Routing results are cached in the browser for 3 hours (travel times in a stop-order-independent form), so revisiting or reordering a route is instant.
- Car, bike or walking routes.
- Departure time and time spent at each stop (one value for all, or per stop), giving arrival and finish times.
- Share link: the whole trip (stops, pins, options) is kept in the URL `#fragment`, so you can bookmark or send it.
  The fragment is never sent to any server.
- Fix locations: drag a pin, or pick another match when an address is ambiguous. MapMe prefers the match nearest the
  rest of the trip, and says so when it does.
- "Open in Google Maps" links (split into parts above 10 stops) and copy buttons.
- Miles or kilometres (miles by default), 12- or 24-hour clock from your browser's locale, light and dark themes,
  phone layout.

## Run locally

```
npm start      # http://localhost:8080 (any static server works; file:// does not, because of ES modules)
npm test       # unit tests (node --test, no dependencies)
```

## How it works

1. **Geocoding**: [Nominatim](https://nominatim.openstreetmap.org/), up to 5 matches per address, no more than one request
   per second ([usage policy](https://operations.osmfoundation.org/policies/nominatim/)), cached in `localStorage`.
   `lat, lon` lines skip geocoding. If a stop lands more than 150 km from all the others, it is looked up once more
   inside the trip's area.
2. **Travel times**: one `table` request gives times and distances between all stops. Car uses the
   [OSRM demo server](https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server); bike and walking use the
   [FOSSGIS servers](https://routing.openstreetmap.de/about.html). Both allow light, non-commercial use at 1 request per
   second, which MapMe respects. With a visitor's own free [OpenRouteService](https://openrouteservice.org/) key
   (Settings; stored only in their browser) ORS is tried first, at `api.heigit.org/openrouteservice` (the old
   `api.openrouteservice.org` was retired on 2026-11-24). Fall-back order: ORS → free server → straight-line
   distance × 1.3 at a typical speed for the mode. MapMe says which one it used.
3. **Order** (`src/solver.js`): nearest-neighbour (from every allowed start), then local search with 2-opt reversals and
   single-stop moves until nothing improves. Works on asymmetric matrices (one-way streets).
4. **Output**: [MapLibre GL](https://maplibre.org/) map; simple style from [OpenFreeMap](https://openfreemap.org/) (`src/mapstyle.js` repaints it), detailed style from OpenStreetMap raster tiles; road geometry from the same routing service.

Limits: up to 40 stops. The free services are shared and best-effort; if MapMe gets popular, the next step is the ORS
key for everyone or a self-hosted router.

## Files

| File | What |
|---|---|
| `index.html`, `style.css`, `favicon.svg` | page |
| `manifest.webmanifest`, `sw.js`, `icons/` | installable app and share target (icons drawn by `scripts/make-icons.mjs`) |
| `src/sharein.js` | turns a shared link, text or caption into a stop |
| `src/stars.js` | starred stops → start, end or round trip |
| `src/app.js` | UI, map, state, share links |
| `src/api.js` | Nominatim, OSRM/FOSSGIS and OpenRouteService calls, per-service rate limit |
| `src/geo.js` | distances, fallback matrix, ambiguity handling, Google Maps links, formatting |
| `src/schedule.js` | arrival/leave times |
| `src/share.js` | URL fragment encode/decode |
| `src/cache.js` | short-lived routing cache |
| `src/mapstyle.js` | map palettes and styles |
| `src/solver.js` | route-order solver |
| `test/*.test.js` | unit tests |
| `scripts/serve.mjs` | local static server |
