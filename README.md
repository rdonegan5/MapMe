# MapMe

Paste a list of addresses and MapMe finds a quick order to visit them all, shows it on a map
with a numbered list and total driving time, and hands the route to Google Maps.

It is a static site with no build step, no server and no API keys, hosted on GitHub Pages:
**https://rdonegan5.github.io/MapMe/**

Licensed under the GNU GPL v3 (see `LICENSE`).

## Run locally

```
npm start      # http://localhost:8080 (any static server works; file:// does not, because of ES modules)
npm test       # solver and helper unit tests (node --test, no dependencies)
```

## How it works

1. **Geocoding**: each line goes to [Nominatim](https://nominatim.openstreetmap.org/), no more than one request per second
   (its [usage policy](https://operations.osmfoundation.org/policies/nominatim/)), and results are cached in `localStorage`.
   A line like `51.50, -0.12` is used as coordinates directly.
2. **Travel times**: one call to the [OSRM demo server](https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server)
   `table` service gives driving durations and distances between all stops. If that fails, MapMe falls back to
   straight-line distance × 1.3 at 50 km/h and says so.
3. **Order** (`src/solver.js`): nearest-neighbour (from every allowed start), then local search with 2-opt
   reversals and single-stop moves until nothing improves. Works on asymmetric matrices.
   Options: fixed start, fixed start and end, round trip, or free.
4. **Output**: Leaflet + OpenStreetMap map (road geometry from OSRM `route`), numbered list with leg times,
   total, and "Open in Google Maps" links (split into parts, because Google allows at most 9 waypoints per link).

Limits: up to 50 stops; driving only (the OSRM demo server only serves the car profile). The free services are
shared and best-effort: for heavy use, run your own Nominatim/OSRM or switch to a hosted provider.

## Files

- `index.html`, `style.css`: page
- `src/app.js`: UI and map
- `src/api.js`: Nominatim and OSRM calls
- `src/geo.js`: distance, fallback matrix, Google Maps links, formatting
- `src/solver.js`: route-order solver
- `test/solver.test.js`: unit tests
- `scripts/serve.mjs`: local static server
