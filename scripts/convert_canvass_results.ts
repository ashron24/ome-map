#!/usr/bin/env tsx
/**
 * Converts a canvass results export (one row per census block per campaign) to
 * one GeoJSON file of points per campaign, one point inside each census block
 * canvassed, for the graduated symbol layers in OME Canvass Results.
 * Usage: npm run data:canvass -- /path/to/canvass_results_by_cb_all.csv
 * Output: public/canvass/<campaign>.geojson (committed — the export isn't
 * available to the deploy build)
 *
 * CENSUS_BLOCK_ID is NYC's 11-digit borough-tract-block code (BCTCB2020);
 * shapes come from NYC Planning's 2020 Census Blocks on NYC Open Data, and
 * each point is the block's pole of inaccessibility (polylabel), so it always
 * falls inside the block. Rows with no block ID can't be mapped and are only counted.
 * Only block-level totals and canvass dates are kept.
 */
import "./lib/retryFetch.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import polylabel from "polylabel";
import { clean, parseCsv, stripBom } from "./lib/csv.ts";

const TARGET = join(process.cwd(), "public/canvass");
const BLOCKS_URL = "https://data.cityofnewyork.us/resource/wmsu-5muw.geojson";

// CAMPAIGN_RECODE → output file (public/canvass/<slug>.geojson); keep in step with pois.ts
const CAMPAIGNS: Record<string, string> = {
  "SNAP": "snap",
  "RGB Turnout": "rgb-turnout",
  "Talk to Tenants": "talk-to-tenants",
  "Tax the Rich": "tax-the-rich",
};

type Geometry = { type: string; coordinates: unknown };
type Ring = number[][];

/** A point inside the block: polylabel of its largest part, rounded to ~1 m. */
function interiorPoint(g: Geometry): [number, number] {
  const polys = (g.type === "MultiPolygon" ? g.coordinates : [g.coordinates]) as Ring[][];
  const area = (ring: Ring) =>
    Math.abs(ring.reduce((s, [x, y], i) => {
      const [x2, y2] = ring[(i + 1) % ring.length];
      return s + x * y2 - x2 * y;
    }, 0));
  const largest = polys.reduce((a, b) => (area(b[0]) > area(a[0]) ? b : a));
  const [x, y] = polylabel(largest, 0.000005);
  return [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5];
}

async function fetchBlocks(ids: string[]): Promise<Map<string, Geometry>> {
  const shapes = new Map<string, Geometry>();
  // Small batches keep the query URL short
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const params = new URLSearchParams({
      $select: "bctcb2020,the_geom",
      $where: `bctcb2020 in (${batch.map((id) => `'${id}'`).join(",")})`,
      $limit: "1000",
    });
    const res = await fetch(`${BLOCKS_URL}?${params}`);
    if (!res.ok) throw new Error(`census blocks HTTP ${res.status}`);
    const fc = (await res.json()) as { features: { properties: { bctcb2020: string }; geometry: Geometry }[] };
    for (const f of fc.features) shapes.set(f.properties.bctcb2020, f.geometry);
  }
  return shapes;
}

const num = (s: string | undefined): number => Number(clean(s)) || 0;

/** "2026-06-10" → "Jun 10, 2026" */
function displayDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
}

async function main() {
  const csv = process.argv[2];
  if (!csv) throw new Error("Usage: npm run data:canvass -- /path/to/canvass_results_by_cb_all.csv");
  const rows = parseCsv(stripBom(readFileSync(csv, "utf8")));

  const unknown = [...new Set(rows.map((r) => clean(r["CAMPAIGN_RECODE"])))].filter((c) => !(c in CAMPAIGNS));
  if (unknown.length) console.warn(`  ignoring campaigns not in CAMPAIGNS: ${unknown.join(", ")}`);

  const ids = [...new Set(rows.map((r) => clean(r["CENSUS_BLOCK_ID"])).filter(Boolean))];
  const shapes = await fetchBlocks(ids);
  console.log(`  ${shapes.size} of ${ids.length} census blocks found`);

  mkdirSync(TARGET, { recursive: true });
  for (const [campaign, slug] of Object.entries(CAMPAIGNS)) {
    const mine = rows.filter((r) => clean(r["CAMPAIGN_RECODE"]) === campaign);
    let unmapped = 0;
    const features = [];
    for (const r of mine) {
      const id = clean(r["CENSUS_BLOCK_ID"]);
      const geometry = shapes.get(id);
      if (!geometry) {
        unmapped += num(r["DOOR_KNOCKS"]);
        if (id) console.warn(`  ${campaign}: block ${id} not found`);
        continue;
      }
      const first = clean(r["FIRST_CANVASS_DATE"]);
      const last = clean(r["LAST_CANVASS_DATE"]);
      features.push({
        type: "Feature" as const,
        properties: {
          block: id,
          neighborhood: clean(r["NTANAME"]),
          borough: clean(r["BOROUGH"]),
          door_knocks: num(r["DOOR_KNOCKS"]),
          doors_knocked: num(r["DOORS_KNOCKED"]),
          dates: first === last ? displayDate(first) : `${displayDate(first)} – ${displayDate(last)}`,
        },
        geometry: { type: "Point" as const, coordinates: interiorPoint(geometry) },
      });
    }
    const text = JSON.stringify({ type: "FeatureCollection", features });
    writeFileSync(join(TARGET, `${slug}.geojson`), text);
    const mapped = features.reduce((s, f) => s + f.properties.door_knocks, 0);
    console.log(
      `  ${campaign}: ${features.length} blocks, ${mapped.toLocaleString("en-US")} door knocks mapped` +
      (unmapped ? `, ${unmapped.toLocaleString("en-US")} without a block` : "") +
      ` — ${(text.length / 1024).toFixed(1)} KiB`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
