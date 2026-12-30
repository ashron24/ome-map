# ome-map

An open-source rebuild of the legacy **CAU Outreach Map** (NYC Mayor's Community Affairs Unit, 2015–2018) using only **public** data and **open-source** tools — no authentication, no internal-only layers.

**Live:** https://ashron24.github.io/ome-map/

The original map ran on Leaflet + CartoDB. CartoDB has been sunset and the original layers (clergy contacts, internal program targeting, staff geographies) were intentionally never republished. This project recreates the **public-data subset** of that map on a modern stack so the spatial-analysis value of the original is preserved without exposing anything that was private.

## What's included

| Panel section | Layers | Source |
|---|---|---|
| **Districts** (14) | Community Board · City Council · NY State Senate · NY State Assembly · US Congress · Police Precinct · School District · Sanitation District · Fire Battalion · Health Center District · BIDs · Historic District · Zipcode · Neighborhood (NTA) | [`MODA-NYC/nyc-geography-crosswalks`](https://github.com/MODA-NYC/nyc-geography-crosswalks) (fallback: NYC Planning ArcGIS); DSNY districts from NYC Open Data |
| **Public Events & Outreach** (2) | Agency Events & Outreach · OME Events & Canvasses | Mayor's Office of Mass Engagement event submissions (shapefile) and event sessions export (CSV) |
| **Program Sites & Services** (5) | Community Based Orgs · DYCD Program Sites · SBS Program Sites · DOHMH Neighborhood Health Action Centers · NYC Service CBOs | NYC Open Data, NYC DCP FacDB, NYC Health Department (CSV) |
| **Agency Code Enforcement** (3 heatmaps) | HPD Open Violations · DOB Active Safety Violations · DEP ECB Open Violations | NYC Open Data, geocoded via MapPLUTO BBL centroids |
| **Facilities & Infrastructure** (16) | Public Schools (K-12) · Colleges & Universities · Day Care & Pre-K · Libraries · Hospitals & Clinics · NYCHA · Soup Kitchens & Food Pantries · Cultural Institutions · Parks · Community Gardens · Bike Routes · Subways (stations + lines) · Bus Routes · Bus Shelters · LinkNYC Kiosks · Public Restrooms | NYC DCP FacDB, NYC Open Data, NYCHA developments (shapefile) |
| **Demographics — choropleths** (7) | % Hispanic · % White (non-Hispanic) · % Black (non-Hispanic) · % Asian (non-Hispanic) · % Foreign-Born · % Non-Citizen · Median HH Income | US Census Bureau API, ACS 5-Year (2019–2023), census tracts |
| **Demographics — ethnicity** (15 graduated symbols) | *Hispanic / Latino:* Puerto Rican, Dominican, Mexican, Central American, South American, Colombian, Ecuadorian · *Asian:* Chinese, Korean, Filipino, Asian Indian, Bangladeshi, Pakistani · *Arab / Turkish / Albanian:* Arab, Turkish, Albanian | ACS tables B03001, B02015, B04006 via the Census Bureau API |
| **Basemap** (4) | Light (NYC Labels Only, default) · NYC Basemap (OTI v3) · OSM Streets · Satellite | NYC OTI / Esri vector tiles, OpenFreeMap, OpenStreetMap, Esri |

Other features:

- **Layer menu** — click the **OME MAP** title to roll the menu up to a title bar and click again to roll it back down. On phones (≤ 640 px wide) the menu starts rolled up.
- **Point icons** — several layers use icons instead of dots:
  - Libraries (book) and LinkNYC Kiosks (Wi-Fi)
  - Public Schools and Colleges & Universities, recolored per category (e.g. Public vs. Charter School)
  - Hospitals (indigo **H**) and Clinics (dark-red **C**); hospitals are larger and drawn on top
  - SBS Program Sites: a large map pin in each location type's color, with the pin's tip on the site
  - DOHMH Neighborhood Health Action Centers: the same pin in teal, at the same size
  - Agency Events & Outreach: a star in each event type's color
  - OME Events & Canvasses: blue map pins in the Organize NYC style, a blue building for canvasses and a red apple for events and NYC 101, with the pin's tip on the location
  - Soup Kitchens (red ladle, larger and drawn on top) and Food Pantries (blue shopping cart)

  All icons and dots keep growing as you zoom in, and dense layers (schools, clinics, LinkNYC) start extra small when zoomed out.
- **Event filter bars** — while an event layer is on, a bar at the top of the map filters it; with both layers on, the bars stack. Within one attribute any checked value matches; across attributes all must match. Each bar shows how many features match (e.g. "3 of 12 events"), **Clear** resets it, and the green download button exports what it shows (all of it when nothing is filtered) to an Excel spreadsheet (`.xlsx`), sorted by date; the file is built in the browser by `src/util/xlsx.ts`, which needs no library. Filters are kept when a layer is turned off and on, or the basemap changes, and are part of the shareable link (see Permalinks). On phones the bars sit just above the search box. Each bar is a `FilterConfig` in `src/ui/eventFilter.ts`:
  - **Agency Events & Outreach**: **event type**, **date** (from/to, or Upcoming / Next 30 days / Past), **agency** and **approximate audience** (at least / at most, or 50+ … 1,000+)
  - **OME Events & Canvasses**: **event type** (Canvass, Event, NYC 101), **date**, **campaign** and **neighborhood**
- **Area report** — two buttons above the zoom controls report on an area. **Select an area** (cursor on a shape): click any district or polygon layer that's on (Neighborhood, City Council, NYCHA, Parks…). **Draw an area** (dotted shape): click to add corners, then double-click, click the first corner, press Enter or **Finish**; Backspace removes the last corner and Esc or **Cancel** stops. A panel on the right (a sheet at the bottom on phones), titled with the layer and feature picked and then "Data Summary" (e.g. "Community Board BK 14: Data Summary", "City Council District 8: Data Summary", "Drawn area: Data Summary"; a neighborhood is titled by its name alone, and a borough manager's area "OME Borough Manager Turf: [name]"), lists, for every layer that's on: districts that cover ≥ 1% of the area or have ≥ 5% of their own area in it, with both shares; points inside it; lines crossing it, each route or street segment once; polygons with ≥ 1% of their area in it; OME Canvass Results as one row of totals per campaign (door knocks and doors knocked summed, first to last canvass date, neighborhoods and boroughs, number of census blocks), not block by block; and heatmaps as counts by their first popup field (HPD class, DOB category, DEP status). The layer the area came from is left out, and event layers follow their filter bar. Each layer's section starts collapsed, showing its count; open it for the list, and click a row to zoom to it. The report updates when layers or filters change, The **Download PDF**, **Download CSV** and **Zoom to area** buttons sit at the bottom of the panel. The PDF has the title (without "Data Summary") with the NYC Mayor's Office of Mass Engagement logo from the map's corner on its right, the neighborhoods in the area (the ones in the overlap table below), its total population (ACS) and its total area under the title, a picture of the area with everything outside it faded, a "Data Summary for Selected Map Layers" table with each layer's total, and a link back to the map on page 1; then a one-page Demographics summary from the ACS 5-year tract estimates, in two columns of small tables with no section headings, the countries of birth of the foreign born and the detailed Hispanic and Asian groups on the right, each largest first under its own header (Foreign Born Country, Latino Subgroup, Asian Subgroup; a table whose groups are all too small says so), with the three tables taking turns at the rows that fit beside the left column so both columns end level, and everything else on the left, under the header Population, Socio-Economic, & Housing (2020–2024; total population; non-Hispanic White, Black and Asian, then Hispanic or Latino; detailed Hispanic origins and detailed Asian groups only, without regional subtotals and leaving out groups with fewer than 700 people in the area, as counts and shares; under age 18 and age 65 and over; foreign born, with naturalized citizens and non-citizens under it, and limited English proficiency; median household income, as the median of the tract medians for tracts at least half in the area; population below the poverty level (ACS table B17001); and housing units, occupied units, and owner and renter shares), with a note on what each percent is a share of, and under it a District & Neighborhood Overlap section: a small table for each of Assembly, Council, Senate and Congress (with each district's elected official), and in the row below Neighborhood (2020 NTAs), Community Board, Police Precinct and School district (names centered), giving each district's share of the area's population (the total is in the line above the tables), from the 2020 Census block counts: each populated block whose inside point is in the area counts toward the districts it's in (districts under 0.5% left out; without the block table, or for a drawn area holding no block's point, tract pieces are split among districts by area instead); it moves to the next page if it doesn't fit, where a tract partly in the area counts by the share of its area inside; then each layer's rows as a table with its source on a page of its own (long tables run onto more pages, repeating their header row); the canvass campaigns share one "OME Canvass Results" page and the heatmaps one "Agency Code Enforcement" page, where each layer's table is kept whole. Every page's footer is one centered line: OME MAP • the title • when the PDF was made • the page number. **Download CSV** saves every row (one column per field, plus latitude/longitude for points). The PDF uses the built-in Helvetica font, so characters outside Western European alphabets (e.g. Chinese or Bengali names) print as "?"; the CSV keeps them. While picking or drawing, the layers' own popups stay closed. The code is in `src/report/`; the geometry work loads on first use, with [polygon-clipping](https://github.com/mfogel/polygon-clipping) for overlap areas, and the PDF with [jsPDF](https://github.com/parallax/jsPDF) and [jsPDF-AutoTable](https://github.com/simonbengtsson/jsPDF-AutoTable) when first used.
- **Polygon labels follow the view** — each district and neighborhood is labelled once, and when only part of an area is on screen its label moves into the visible part if it fits there. Labels also stay out from under the layer menu (see `src/map/dynamicLabels.ts`). District labels carry a short prefix where the name is just a number (CC, SS, AD, CG, PP, SD, FB); BIDs, Historic Districts, neighborhoods and ZIP codes use smaller labels.
- **Park labels** — parks of 5+ acres are labelled from zoom 13 and all parks from zoom 14.5; parcels named just "Park" (mostly road medians) are never labelled.
- **Subway station names** appear from zoom 13.5.
- **District popups** show elected officials for council / state / congressional districts, and Community Board contact info, meeting details and a website link (from `scripts/data/officials.csv` plus NYC Open Data).
- **Search** (top right) matches neighborhoods, boroughs and ZIP codes locally; full address search uses NYC Geoclient when a key is configured.
- **Permalinks** — the URL hash encodes the view (center, zoom, basemap, and every active layer), so any map state can be shared by copying the URL. Layers turned on by a link show as checked in the menu. While an event layer is on, its filter is in the link too, under two-letter keys. Agency Events & Outreach: `et` (event types) and `ea` (agencies), comma-separated, `ed` (dates, `from..to`) and `eu` (audience, `min..max`). OME Events & Canvasses: `ot` (event types), `od` (dates), `oc` (campaigns) and `on` (neighborhoods). Either end of a range may be empty, e.g. `eu=100..`; values a link names that aren't in the data are ignored. Without a hash, the map opens on all five boroughs (`NYC_CENTER` / `NYC_ZOOM` in `src/main.ts`).
- **Legends** — category legends (with the icon or color dot) under active POI layers, and a legend for the active choropleth.
- **Logo and browser tab** — the logo (top right) links to the Mayor's Office of Mass Engagement site (`index.html`), and is also the browser-tab icon (`public/favicon.png`, `public/apple-touch-icon.png`) next to the "OME Map" page title.

## What's intentionally NOT included

Per the project scope, none of the following are in this repo or in any data file it ships:

- **Religious organization point layers** (the original "clergy" contact database)
- **CAU Borough Director Turfs** (internal staff geography)
- **Internal program targeting layers** — PEU targets, Benefits Access hot spots, IDNYC outreach events, OCDV / DCA outreach, SCRIE targets, paid-sick walks, nail-salon targets, mayoral / FLONYC events
- Anything requiring credentialed data sources

If you need the private-layer functionality from the legacy map, that work belongs in a separate, access-controlled deployment — not this public repo.

## Libraries, services and assets

The site is plain TypeScript with no UI framework, built by Vite into static files and deployed to GitHub Pages. Map data is fetched at build time by TypeScript scripts and written as static GeoJSON/JSON to `public/data/` (gitignored, reproducible from the scripts).

### npm packages

Shipped to the browser (`dependencies`):

| Package | Version | Used for |
|---|---|---|
| [`maplibre-gl`](https://maplibre.org/) | 6.16 | The map renderer (open-source fork of Mapbox GL JS): basemaps, boundaries, icons, labels, heatmaps, popups. MapLibre 6 is ESM-only and finds its web worker relative to its own module, which Vite relocates when bundling, so `src/main.ts` calls `setWorkerUrl()` with the worker file Vite emits. Without it the map renders blank (`Worker failed to load` in the console). |
| [`polylabel`](https://github.com/mapbox/polylabel) | 2.1 | Finds the point inside a polygon farthest from its edges, where each district label is placed (`src/map/dynamicLabels.ts`). |
| [`lineclip`](https://github.com/mapbox/lineclip) | 2.0 | Clips polygons to the visible screen, so labels of partly visible areas land in the visible part (`src/map/dynamicLabels.ts`). |

Development and build only (`devDependencies`):

| Package | Used for |
|---|---|
| [`vite`](https://vite.dev/) 8 | Dev server and production build |
| [`typescript`](https://www.typescriptlang.org/) 6 | Type checking |
| [`tsx`](https://tsx.is/) 4 | Runs the TypeScript data scripts in `scripts/` |
| `@types/polylabel`, `@types/lineclip` | Type definitions for the two label libraries |

The data scripts otherwise use only Node built-ins (`fs`, `path`, `fetch`); Node 22 is used in CI.

### Online services the map calls in the browser

| Service | Used for | Key |
|---|---|---|
| [NYC Basemap v3](https://www.arcgis.com/home/item.html?id=df7862bfd7984baab51ff9df8e214278) (NYC OTI, hosted on ArcGIS Online) | "NYC Basemap" and "Light (NYC Labels Only)" vector tiles; style loaded in `src/map/nyc-basemap.ts` | none |
| [OpenFreeMap](https://openfreemap.org/) (Positron style) | Alternative vector basemap | none |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) tile servers | "OSM Streets" raster basemap | none |
| [Esri World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9) | "Satellite" raster basemap | none |
| [Protomaps basemaps-assets](https://github.com/protomaps/basemaps-assets) | Label glyphs (Noto Sans) for every map label (`GLYPHS_URL` in `src/map/basemaps.ts`) | none |
| [NYC Geoclient v2](https://api-portal.nyc.gov/) (`api.nyc.gov/geoclient`) | Address and intersection search (`src/map/geocode.ts`, called with `fetch`, no client library) | `VITE_GEOCLIENT_KEY`, baked in at build time. Without it, search falls back to the bundled `places.json` (boroughs, neighborhoods, ZIP codes). |

### Data sources the build scripts download

| Source | Used for | Key |
|---|---|---|
| [`MODA-NYC/nyc-geography-crosswalks`](https://github.com/MODA-NYC/nyc-geography-crosswalks) release asset `all_boundaries.geojson` | District boundaries (`data:boundaries`) | none |
| NYC Planning ArcGIS REST services | District boundaries fallback (`data:boundaries:direct`) | none |
| [NYC Open Data](https://opendata.cityofnewyork.us/) (Socrata), incl. DCP's [Facilities Database](https://data.cityofnewyork.us/City-Government/Facilities-Database-Active-Facilities/ji82-xba5), MapPLUTO | Sanitation districts, POIs, program sites, food sites, colleges, violation heatmaps, Community Board websites | none |
| [data.ny.gov](https://data.ny.gov/) | MTA subway and bus layers | none |
| [US Census Bureau API](https://www.census.gov/data/developers.html), ACS 5-Year | Demographic choropleths and ethnicity layers (`data:census`), and the area report's Demographics page (`data:census-stats`) | `CENSUS_API_KEY` (free) |
| `scripts/data/officials.csv` (hand-maintained, in the repo) | Elected officials and Community Board contacts in district popups | none |

A data source isn't always well-formed: the ArcGIS GeoJSON export sometimes returns a multi-part district as one Polygon with its islands as extra rings. `splitParts()` in `src/map/dynamicLabels.ts` sorts rings back into parts by nesting, so labels still go on each district's largest piece.

### Assets bundled in the repo (`public/`)

| File | What it is |
|---|---|
| `icons/*.png` | Point-layer icons: `library` (book), `school` (schoolhouse), `university` (columned building), `linknyc` (Wi-Fi), `hospital` (H), `clinic` (C), `pin` (SBS sites), `pin-teal` (Health Action Centers), `star` (Agency Events & Outreach), `ome-canvass` and `ome-event` (OME Events & Canvasses pins; their SVG sources sit next to them), `cbo` (Community Based Orgs: people with protest signs), `soup-kitchen` (ladle), `food-pantry` (shopping cart). Most are single-color shapes recolored per category at runtime (`iconTint`). |
| `ome-map-title.svg` | Panel title lettering, exported from Canva in the Pintazo typeface (see [Title](#title)) |
| `fonts/union_gothic-variable.ttf` | Union Gothic, self-hosted from NYC.gov; the previous panel title font, still styled in `src/style.css` |
| `logo.jpeg` | Mayor's Office of Mass Engagement logo (top right, links to the office's site) |
| `favicon.png`, `apple-touch-icon.png` | Browser-tab and home-screen icons, made from the logo |
| `neighborhoods.geojson` | Neighborhood label areas for the "Light (NYC Labels Only)" basemap, converted from a custom neighborhoods shapefile (State Plane → WGS84, simplified) |
| `subway-stations.geojson`, `cemeteries.geojson` | Basemap overlays, ported from [`CityOfNewYork/nyc-map-kit`](https://github.com/CityOfNewYork/nyc-map-kit) |
| `places.json` | Local search index: 296 neighborhoods, 5 boroughs, 183 ZIP codes |
| `outreach-events.geojson` | Agency Events & Outreach layer, generated by `npm run data:outreach` from an event submissions shapefile |
| `ome-events.geojson` | OME Events & Canvasses layer, generated by `npm run data:ome-events` from an event sessions export |
| `nycha.geojson` | NYCHA layer, generated by `npm run data:nycha` from NYCHA's developments shapefile |
| `community-orgs.geojson` | Community Based Orgs layer, generated by `npm run data:community-orgs` from a geocoded PASSPort vendor list |
| `borough-manager-turfs.geojson` | OME Borough Manager layer (Districts), generated by `npm run data:bm-turfs` from OME's turf shapefile |
| `nhac-sites.geojson` | DOHMH Neighborhood Health Action Centers layer, generated by `npm run data:nhac` from a Health Department CSV |
| `data/` | Everything the build scripts generate (gitignored) |

### Code ported from other projects

- NYC Basemap loading and styling (`src/map/nyc-basemap.ts`, `src/map/basemap-style.ts`) and the Geoclient and local place search (`src/map/geocode.ts`, `src/map/places.ts`) are adapted from [`CityOfNewYork/nyc-map-kit`](https://github.com/CityOfNewYork/nyc-map-kit).

## Quickstart

```bash
git clone https://github.com/ashron24/ome-map.git
cd ome-map
npm install

# Census Bureau API key (free) — required for the Demographics layers
# https://api.census.gov/data/key_signup.html
export CENSUS_API_KEY=<your-key>

# Optional: NYC Geoclient key for full address search (https://api-portal.nyc.gov/)
# Put it in .env.local so Vite picks it up:
#   VITE_GEOCLIENT_KEY=<your-key>

# Fetch all data (see "Data refresh" below)
npm run data:all

# Run the dev server
npm run dev
# → http://localhost:5173/
```

If a layer looks empty or a popup is missing details locally, your `public/data/` is probably stale or incomplete — re-run the relevant `npm run data:*` command (`data:census` needs `CENSUS_API_KEY` set and exits with an error without it).

The boundaries ETL (`data:boundaries`) reads from a local checkout of `nyc-geography-crosswalks` at `./nyc-geography-crosswalks/outputs/` (or `$CROSSWALKS_OUTPUTS`). If you don't have one, use `npm run data:all:direct`, which pulls boundaries from NYC Planning's ArcGIS REST API instead.

## Data refresh

Each ETL is idempotent — running it overwrites the corresponding files under `public/data/`.

| Command | What it writes |
|---|---|
| `npm run data:boundaries` | `boundaries/{id}.geojson`, split from `nyc-geography-crosswalks`' `all_boundaries.geojson` |
| `npm run data:boundaries:direct` | Same, fetched from NYC Planning ArcGIS (no crosswalks repo needed). Pages through each service until it has every feature, since ArcGIS cuts off responses with large shapes (Police Precincts otherwise comes back without the 123rd), and rebuilds each shape's parts from how its rings nest, since ArcGIS sometimes returns a district with islands as one polygon whose extra rings read as holes (blocks on those parts then fell in no district in District Overlap) |
| `npm run data:dsny` | `boundaries/dsny.geojson` — Sanitation Districts (NYC Open Data `i6mn-amj2`) |
| `npm run data:pois` | `pois/*.geojson` — schools, day care, libraries, hospitals, cultural, parks, gardens, bike routes, subways, buses, LinkNYC, restrooms |
| `npm run data:dycd` | `pois/dycd-sites.geojson` (`ebkm-iyma`) |
| `npm run data:sbs` | `pois/sbs-sites.geojson` (`6smc-7mk6`) |
| `npm run data:cbos` | `pois/cbo-sites.geojson` (`i4kb-6ab6`) |
| `npm run data:food` | `pois/food-sites.geojson` (FacDB `ji82-xba5`) |
| `npm run data:universities` | `pois/universities.geojson` (FacDB `ji82-xba5`) |
| `npm run data:heatmaps` | `heatmaps/*.geojson` — HPD, DOB, DEP ECB violations, geocoded with MapPLUTO |
| `npm run data:census` | `census/` — ACS tract choropleth values and tract-centroid ethnicity counts (needs `CENSUS_API_KEY`) |
| `npm run data:block-districts` | `census/block-districts.json` — every populated 2020 census block (NYC Open Data's block shapes, the Census Bureau's 2020 redistricting counts) with a point inside it, its population and its Assembly, Senate, Council, Congress, neighborhood (2020 NTA), community board, police precinct and school district, for the area report's District & Neighborhood Overlap. Run after `data:boundaries`; needs `CENSUS_API_KEY`. |
| `npm run data:census-stats` | `census/tract-stats.json` — the ACS tract counts behind the area report's Demographics page (about 220 variables, listed in `src/report/demographicVars.ts` and, for countries of birth, `src/report/birthCountries.ts`; needs `CENSUS_API_KEY`) |
| `npm run data:cb-websites` | `cd-websites.json` — Community Board website lookup (`ruf7-3wgc`) |
| `npm run data:officials` | `district-officials.json` — built from `scripts/data/officials.csv` |
| `npm run data:outreach -- <file.shp>` | `public/outreach-events.geojson` (committed, not under `data/`) — the Agency Events & Outreach layer, converted from a WGS84 point shapefile of event submissions. Keeps only public event fields (name, date, type, agency, location, approx. audience, details, link); drops contact names and emails, attachments, Google Docs/Drive links, internal follow-up fields and geocoder metadata, and skips points outside NYC. Not part of `data:all`, since the shapefile isn't available to the deploy build. |
| `npm run data:ome-events -- <file.csv>` | `public/ome-events.geojson` (committed, not under `data/`) — the OME Events & Canvasses layer, from a `dim_st_event_sessions` CSV export. Keeps sessions whose `EVENT_TYPE` is canvassing, event or NYC101, and drops text banks ("text" in `SESSION_TITLE`), test sessions ("test" as a word in the session or event title) and virtual sessions (`ST_EVENT_TYPE`). Keeps only public fields: staff names, RSVP counts, reminder templates, internal ids and the RSVP dashboard link are dropped. Sessions without coordinates take them from another session at the same address, from a short table of street corners in the script, or from NYC Planning's [GeoSearch](https://geosearch.planninglabs.nyc/); sessions with no address are skipped. Times are shown in New York time. Not part of `data:all`. |
| `npm run data:canvass -- <file.csv>` | `public/canvass/<campaign>.geojson` (committed, not under `data/`) — the OME Canvass Results layers (SNAP, RGB Turnout, Talk to Tenants, Tax the Rich), from a canvass results CSV with one row per census block per campaign (`CENSUS_BLOCK_ID` is the 11-digit BCTCB2020 code, `CAMPAIGN_RECODE` the campaign). Writes one point per block, placed inside the block's shape from NYC Planning's [2020 Census Blocks](https://data.cityofnewyork.us/resource/wmsu-5muw) on NYC Open Data, for circles sized by door knocks. Keeps block totals (`DOOR_KNOCKS`, `DOORS_KNOCKED`), canvass dates, neighborhood and borough; rows without a block ID can't be mapped and are counted in the output. Not part of `data:all`. |
| `npm run data:nycha -- <file.shp>` | `public/nycha.geojson` (committed, not under `data/`) — the NYCHA layer, converted from the `NYCHA_Developments` polygon shapefile (Web Mercator) to longitude/latitude. Keeps the development name (`developmen` in the .dbf, written as `development`), borough and TDS number. Drawn as a thick maroon outline with no fill, labeled by development name in the same maroon with a white halo, from zoom 13. Not part of `data:all`. |
| `npm run data:community-orgs -- <file.csv>` | `public/community-orgs.geojson` (committed, not under `data/`) — the Community Based Orgs layer, from a geocoded city vendor list (`cbos_gcd` CSV from PASSPort, one row per vendor). Keeps only nonprofits (Corporate Structure "Nonprofit Corporation") with coordinates inside NYC, Filed or Draft; businesses, sole proprietors and vendors with no structure listed are left out, as are rows without coordinates (no street address, or no geocoder match), and each is counted. Keeps the vendor name, DBA (when it differs from the name), vendor address, corporate structure, contracts in queue and total contract value (rounded to dollars); EINs, PASSPort and FMS ids, geocoder fields and district codes are dropped. Drawn with `icons/cbo.png`. Not part of `data:all`. |
| `npm run data:bm-turfs -- <file.shp>` | `public/borough-manager-turfs.geojson` (committed, not under `data/`) — the OME Borough Manager layer at the bottom of Districts, converted from OME's turf polygon shapefile (NY State Plane Long Island, US feet) to longitude/latitude, rounded to ~1 m and simplified to ~2 m. Keeps the borough manager (`Boro_Mngr`, written as `nameCol`, which labels each turf) and adds `community_boards` and `neighborhoods`: the community boards (Joint Interest Areas left out) and residential 2020 NTAs with at least half their area inside the turf. The popup shows all three. Every sizable part of a turf gets its own label (a part of 2.5 km² or more, or at least 15% the size of the turf's largest, or any part the name fits inside), and a name that would spill over the turf's edge is broken onto one word per line. Run after `data:boundaries`. Not part of `data:all`. |
| `npm run data:nhac -- <file.csv>` | `public/nhac-sites.geojson` (committed, not under `data/`) — the DOHMH Neighborhood Health Action Centers layer, from a CSV with columns Name, Address, City, State, Zip, Website, Lat, Long. `<Null>` values are treated as blank. Not part of `data:all`. |
| `npm run data:all` | All of the above, sequentially (`data:all:direct` uses the ArcGIS boundaries path) |

To move to a newer ACS release, bump `ACS_YEAR` in `scripts/fetch_census.ts` (the map's layers, now 2023) and `scripts/fetch_census_stats.ts` (the report's Demographics page, now 2024); check the variable numbers in `src/report/demographicVars.ts` against the new release, as the detailed Asian table's changed in 2024.

Caveats worth knowing:

- The "Public Schools" layer is FacDB's `SCHOOLS (K-12)` facgroup, which includes private K-12 schools alongside public DOE schools. The original map filtered more aggressively; this version is broader.
- The legacy map's **Median Income-to-Rent ratio** choropleth is not yet reproduced (it would come from ACS B25071).
- Elected officials and CB info come from a hand-maintained CSV (`scripts/data/officials.csv`) — update it after elections or board changes.

## Customizing

### Point icons

Point layers are defined in `POIS` in `src/map/pois.ts`. To draw a layer with an icon instead of a dot:

1. Put a PNG in `public/icons/` (a single-color shape on a transparent background works best; any resolution — icons are drawn at 16 CSS px at zoom ~13 and scale with zoom).
2. On the layer's definition set `icon: "icons/<file>.png"`. The same image is used as the layer's swatch in the menu.
3. Optional: `iconTint: { prop, colors, fallback }` fills the icon's shape with a color per category (the same `[value, color]` pairs used for the layer's legend), so one PNG serves every category.
4. Optional: `iconByCategory: { prop, icons }` uses a different PNG per category instead of `icon` (as for Hospitals & Clinics and Soup Kitchens & Food Pantries); give each legend entry its `icon` too so the menu matches.
5. Optional: `iconSize: SMALL_START_ICON_SIZE` for dense layers, so icons start small when zoomed out, or a zoom expression that sizes categories differently; `iconSortKey` decides which category is drawn on top; `iconAnchor: "bottom"` puts the bottom of the icon (e.g. a pin's tip) on the point.

Icon and dot sizes per zoom level are the `ICON_SIZE`, `SMALL_START_ICON_SIZE`, `DOT_RADIUS` and `HOLLOW_DOT_RADIUS` constants near the top of `pois.ts`.

### District labels

District layers are defined in `DISTRICTS` in `src/map/districts.ts`. `labelPrefix` (e.g. `"FB "`) is put in front of each label and names the district in its popup; `smallLabels: true` uses the smaller label size.

### Title

The **OME MAP** title is an SVG (`public/ome-map-title.svg`) exported from Canva in the Pintazo typeface, which isn't licensed for web embedding as a font. To change it, export a new SVG and replace the file. The previous text title (Union Gothic, `public/fonts/union_gothic-variable.ttf`) is still styled by `#panel h1` in `src/style.css`; to switch back, set the title's text in `mountLayerPanel` (`src/ui/layerPanel.ts`) instead of inserting the image.

## Deploy to GitHub Pages

`.github/workflows/deploy.yml` builds and publishes the site on every push to `main`. It clones `nyc-geography-crosswalks` (and downloads its latest `all_boundaries.geojson` release asset), runs every ETL — each one is allowed to fail without blocking the deploy — then `vite build`, then deploys `dist/` to GitHub Pages. NYC Open Data often answers 503 for a while, so two things keep that from dropping layers:

- Every fetch script imports `scripts/lib/retryFetch.ts`, which retries server errors (5xx, 429) and network failures after 5, 15 and 30 seconds.
- `public/data/` is kept in the Actions cache between deploys. Each deploy starts from the last saved copy, and a script only overwrites its file when its download succeeds, so a dataset that still fails keeps its previous data instead of disappearing from the site.

Setup:

1. In **Settings → Secrets and variables → Actions**, add a repository secret `CENSUS_API_KEY`. Without it the census step is skipped and the Demographics panel has no data.
2. Optional: add a repository secret `VITE_GEOCLIENT_KEY` to enable full address search. Without it, search still matches boroughs, neighborhoods and ZIP codes.
3. In **Settings → Pages**, set **Source: GitHub Actions**.
4. Optional: set the repo variable `VITE_BASE_PATH=/` if deploying to a user/org site or custom domain at root (defaults to `/<repo>/`).

Open-data source URLs are stable but can move — if an ETL starts failing, check that the dataset still exists at the same Socrata 4×4 ID. Because ETL failures don't fail the build, check the workflow logs for `[deploy] … skipped` and `FAIL` lines to see which datasets are going stale; a layer only goes blank if its data has never been fetched successfully since the cache was last cleared.

## Repository layout

```
ome-map/
├── index.html                     # Vite entry
├── package.json
├── public/
│   ├── data/                      # gitignored — populated by ETL
│   ├── icons/                     # point-layer icons (PNG): book, school, university, Wi-Fi, H/C, pin, star, ladle, cart, OME pins
│   ├── fonts/                     # Union Gothic (previous title font)
│   ├── ome-map-title.svg          # panel title lettering
│   ├── neighborhoods.geojson      # custom neighborhood labels
│   ├── places.json                # local search index
│   ├── outreach-events.geojson    # Agency Events & Outreach layer (npm run data:outreach)
│   ├── ome-events.geojson         # OME Events & Canvasses (npm run data:ome-events)
│   ├── nycha.geojson              # NYCHA developments (npm run data:nycha)
│   ├── community-orgs.geojson     # Community Based Orgs (npm run data:community-orgs)
│   ├── borough-manager-turfs.geojson # OME Borough Manager Turfs (npm run data:bm-turfs)
│   ├── nhac-sites.geojson         # DOHMH Neighborhood Health Action Centers (npm run data:nhac)
│   ├── subway-stations.geojson    # basemap station overlay
│   ├── cemeteries.geojson
│   ├── logo.jpeg  favicon.png  apple-touch-icon.png
├── scripts/
│   ├── data/officials.csv         # elected officials + CB contacts (hand-maintained)
│   ├── build_boundaries.ts        # districts from nyc-geography-crosswalks
│   ├── fetch_boundaries.ts        # districts from NYC Planning ArcGIS (fallback)
│   ├── fetch_dsny.ts              # sanitation districts
│   ├── fetch_pois.ts              # core POI layers
│   ├── fetch_{dycd,sbs,cbos,food,universities}.ts
│   ├── fetch_heatmaps.ts          # agency violation heatmaps
│   ├── fetch_census.ts            # ACS via Census Bureau API
│   ├── fetch_census_stats.ts      # ACS tract counts for the report's Demographics page
│   ├── build_block_districts.ts   # 2020 block population by district, for District & Neighborhood Overlap
│   ├── fetch_cb_websites.ts       # Community Board websites
│   ├── process_officials.ts       # officials.csv → district-officials.json
│   ├── convert_outreach_events.ts # event submissions shapefile → outreach-events.geojson
│   ├── convert_ome_events.ts      # OME event sessions CSV → ome-events.geojson
│   ├── convert_nhac.ts            # Health Action Centers CSV → nhac-sites.geojson
│   ├── convert_nycha.ts           # NYCHA developments shapefile → nycha.geojson
│   ├── convert_community_orgs.ts  # PASSPort vendor CSV → community-orgs.geojson
│   └── lib/
│       ├── csv.ts                 # CSV reading shared by the convert scripts
│       ├── shapefile.ts           # .shp (points, polygons) and .dbf reading shared by the convert scripts
│       └── retryFetch.ts          # makes fetch retry 5xx/429 and network errors (imported by every fetch script)
└── src/
    ├── main.ts                    # entry, map init, opening view, URL state
    ├── style.css
    ├── map/
    │   ├── basemaps.ts            # basemap defs
    │   ├── nyc-basemap.ts         # OTI NYC Basemap v3 loader
    │   ├── basemap-style.ts       # shared basemap styling (labels, tint, city line)
    │   ├── districts.ts           # district overlay defs
    │   ├── layers.ts              # district layer add/show/popup
    │   ├── dynamicLabels.ts       # viewport-aware polygon labels (districts + basemap neighborhoods)
    │   ├── pois.ts                # POI defs + render (dots, icons, tinting, sizes)
    │   ├── heatmaps.ts            # enforcement heatmap defs + render
    │   ├── demographics.ts        # choropleth metric defs + render
    │   ├── ethnicityLayers.ts     # graduated-symbol ethnicity layers
    │   ├── geocode.ts             # NYC Geoclient client
    │   ├── interaction.ts         # lets the area report take map clicks from the layers' popups
    │   └── places.ts              # local place matcher for search
    ├── report/
    │   ├── report.ts              # area report: map buttons, picking/drawing, side panel, CSV
    │   ├── compute.ts             # what each active layer has in the area (loaded on first use)
    │   ├── geometry.ts            # point/line/polygon-in-area tests and overlap areas
    │   └── pdf.ts                 # the report as a formatted PDF (loaded on first use)
    ├── ui/
    │   ├── layerPanel.ts          # left-side layer menu (title roll-up, legends)
    │   ├── search.ts              # search box
    │   └── eventFilter.ts         # filter bars for the event layers (one FilterConfig per layer)
    ├── state/
    │   └── urlState.ts            # permalink (#-fragment) encoding/decoding
    └── util/
        ├── url.ts                 # base-path-aware data URLs
        └── xlsx.ts                # minimal Excel writer for the event export
```

## Acknowledgments

- Boundary data assembled by [`MODA-NYC/nyc-geography-crosswalks`](https://github.com/MODA-NYC/nyc-geography-crosswalks) (Nathan Storey, MODA), which itself extends [`BetaNYC/nyc-boundaries`](https://github.com/BetaNYC/nyc-boundaries).
- NYC Basemap loader and styling ported from [`CityOfNewYork/nyc-map-kit`](https://github.com/CityOfNewYork/nyc-map-kit).
- POI and enforcement data from [NYC Open Data](https://opendata.cityofnewyork.us/) and the NYC Department of City Planning [Facilities Database (FacDB)](https://data.cityofnewyork.us/City-Government/Facilities-Database-Active-Facilities/ji82-xba5).
- Demographic data from the [US Census Bureau ACS 5-Year](https://www.census.gov/programs-surveys/acs) via the [Census Bureau API](https://www.census.gov/data/developers.html).
- The legacy CAU Outreach Map (the spiritual ancestor of this project) was originally built on Leaflet + CartoDB by Asher Ross, Andrew Martini, et al. between 2015 and 2018.

## License

Code: MIT.
Data: each dataset is governed by its upstream license — most are NYC Open Data ([Terms of Use](https://opendata.cityofnewyork.us/overview/)) or US Census Bureau public-domain. See each layer's popup attribution for provenance.
