#!/usr/bin/env tsx
/**
 * Converts the OME Borough Manager Turfs polygon shapefile (NY State Plane
 * Long Island, US feet — EPSG:2263) to GeoJSON in longitude/latitude, and lists
 * the community boards and neighborhoods (2020 NTAs) each turf takes in.
 * Usage: npm run data:bm-turfs -- /path/to/OME_Borough_Manager_Turfs.shp
 *   (run after data:boundaries, which provides cd.geojson and nta.geojson)
 * Output: public/borough-manager-turfs.geojson (committed — the shapefile
 * isn't available to the deploy build)
 *
 * A community board or residential neighborhood is listed under a turf when
 * at least half of its area lies inside the turf.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import polygonClipping from "polygon-clipping";
import type { MultiPolygon as ClipMulti } from "polygon-clipping";
import { readDbf, readPolygons } from "./lib/shapefile.ts";

const TARGET = join(process.cwd(), "public/borough-manager-turfs.geojson");
const BOUNDARIES = join(process.cwd(), "public/data/boundaries");
const MIN_SHARE = 0.5;

// EPSG:2263 — Lambert Conformal Conic (2SP) on GRS 1980, US survey feet
const FT = 0.3048006096012192;
const a = 6378137;
const f = 1 / 298.257222101;
const e = Math.sqrt(2 * f - f * f);
const rad = (d: number) => (d * Math.PI) / 180;
const phi1 = rad(41.03333333333333);
const phi2 = rad(40.66666666666667);
const phi0 = rad(40.16666666666666);
const lam0 = rad(-74);
const E0 = 984250 * FT;
const N0 = 0;
const m = (p: number) => Math.cos(p) / Math.sqrt(1 - e * e * Math.sin(p) ** 2);
const t = (p: number) =>
  Math.tan(Math.PI / 4 - p / 2) / ((1 - e * Math.sin(p)) / (1 + e * Math.sin(p))) ** (e / 2);
const n = (Math.log(m(phi1)) - Math.log(m(phi2))) / (Math.log(t(phi1)) - Math.log(t(phi2)));
const F = m(phi1) / (n * t(phi1) ** n);
const r0 = a * F * t(phi0) ** n;

/** State Plane feet → [lng, lat], rounded to ~1 m */
function unproject([xf, yf]: [number, number]): [number, number] {
  const x = xf * FT - E0;
  const y = r0 - (yf * FT - N0);
  const r = Math.sign(n) * Math.hypot(x, y);
  const tt = (r / (a * F)) ** (1 / n);
  const theta = Math.atan2(x, y);
  let phi = Math.PI / 2 - 2 * Math.atan(tt);
  for (let i = 0; i < 10; i++) {
    const s = e * Math.sin(phi);
    phi = Math.PI / 2 - 2 * Math.atan(tt * ((1 - s) / (1 + s)) ** (e / 2));
  }
  const lam = theta / n + lam0;
  return [Math.round(((lam * 180) / Math.PI) * 1e5) / 1e5, Math.round(((phi * 180) / Math.PI) * 1e5) / 1e5];
}

type Poly = GeoJSON.Polygon | GeoJSON.MultiPolygon;
/** Longitude scale at NYC's latitude, for distances and areas in degrees */
const K = Math.cos(rad(40.7));

/** Douglas–Peucker: keeps the points more than `tol` degrees off the simplified line */
const TOL = 2e-5; // ≈ 2 m
function simplify(r: GeoJSON.Position[]): GeoJSON.Position[] {
  if (r.length < 5) return r;
  const keep = new Uint8Array(r.length);
  keep[0] = keep[r.length - 1] = 1;
  const stack: [number, number][] = [[0, r.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const [x1, y1] = r[i];
    const [x2, y2] = r[j];
    const dx = (x2 - x1) * K, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    let best = -1, far = 0;
    for (let k = i + 1; k < j; k++) {
      const px = (r[k][0] - x1) * K, py = r[k][1] - y1;
      const d = len === 0 ? Math.hypot(px, py) : Math.abs(px * dy - py * dx) / len;
      if (d > far) { far = d; best = k; }
    }
    if (best > 0 && far > TOL) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  return r.filter((_, k) => keep[k]);
}

/** Simplifies, drops points repeated after rounding, and rings left with under 4 points */
function dedupe(g: Poly): Poly {
  const ring = (r: GeoJSON.Position[]) =>
    simplify(r.filter((pt, i) => i === 0 || pt[0] !== r[i - 1][0] || pt[1] !== r[i - 1][1]));
  const poly = (rings: GeoJSON.Position[][]) => rings.map(ring).filter((r) => r.length >= 4);
  return g.type === "Polygon"
    ? { type: "Polygon", coordinates: poly(g.coordinates) }
    : { type: "MultiPolygon", coordinates: g.coordinates.map(poly).filter((p) => p.length > 0) };
}
const asMulti = (g: Poly): ClipMulti =>
  (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as ClipMulti;

/** Area in degrees², with longitude scaled for NYC's latitude: only ratios are used */
function area(mp: ClipMulti): number {
  let s = 0;
  for (const poly of mp) {
    poly.forEach((ring, i) => {
      let r = 0;
      for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
        r += (ring[j][0] - ring[k][0]) * K * (ring[j][1] + ring[k][1]);
      }
      s += (i === 0 ? 1 : -1) * Math.abs(r / 2);
    });
  }
  return s;
}

type Area = { name: string; geom: ClipMulti; area: number; box: [number, number, number, number] };
function bbox(mp: ClipMulti): [number, number, number, number] {
  const b: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of mp) for (const [x, y] of poly[0]) {
    b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
  }
  return b;
}
function loadAreas(file: string, keep: (p: Record<string, unknown>) => boolean): Area[] {
  const fc = JSON.parse(readFileSync(join(BOUNDARIES, file), "utf8")) as GeoJSON.FeatureCollection;
  const name = (p: Record<string, unknown>) => String(p["nameCol"] ?? "");
  return fc.features
    .filter((x) => x.geometry && (x.geometry.type === "Polygon" || x.geometry.type === "MultiPolygon"))
    .filter((x) => keep(x.properties ?? {}))
    .map((x) => {
      const geom = asMulti(x.geometry as Poly);
      return { name: name(x.properties ?? {}), geom, area: area(geom), box: bbox(geom) };
    });
}
const overlaps = (p: number[], q: number[]) => p[0] <= q[2] && q[0] <= p[2] && p[1] <= q[3] && q[1] <= p[3];

/** Names of the areas with at least half their area inside `turf` */
function within(turf: ClipMulti, areas: Area[]): string[] {
  const box = bbox(turf);
  const out: string[] = [];
  for (const x of areas) {
    if (!overlaps(box, x.box) || x.area <= 0) continue;
    const share = area(polygonClipping.intersection(turf, x.geom)) / x.area;
    if (share >= MIN_SHARE) out.push(x.name);
  }
  return out;
}

/** "BK 7" < "BK 14": by borough, then number */
const byNumber = (p: string, q: string) => p.localeCompare(q, undefined, { numeric: true });

function main() {
  const shp = process.argv[2];
  if (!shp) throw new Error("Usage: npm run data:bm-turfs -- /path/to/OME_Borough_Manager_Turfs.shp");
  const base = shp.replace(/\.shp$/i, "");
  const prj = readFileSync(`${base}.prj`, "utf8");
  if (!/Long_Island/i.test(prj) || !/Foot|Feet/i.test(prj)) {
    throw new Error(`Expected NY State Plane Long Island (feet); .prj says: ${prj.slice(0, 80)}…`);
  }
  const shapes = readPolygons(readFileSync(`${base}.shp`), unproject);
  const rows = readDbf(readFileSync(`${base}.dbf`));
  if (shapes.length !== rows.length) throw new Error(`${shapes.length} shapes but ${rows.length} records`);

  // Community boards only: districts 26–28, 55, 56, 64, 80–84 and 95 are
  // Joint Interest Areas (large parks, airports) with no board
  const boards = loadAreas("cd.geojson", (p) => Number(String(p["nameCol"] ?? "").split(" ")[1]) <= 18);
  // Residential neighborhoods only: NTA codes ending 51 and up are parks,
  // cemeteries, airports, rail yards and the like
  const ntas = loadAreas("nta.geojson", (p) => Number(String(p["nameAlt"] ?? "").slice(-2)) < 50);

  const features = [];
  for (let i = 0; i < rows.length; i++) {
    const shape = shapes[i];
    if (!shape) continue;
    const geometry = dedupe(shape);
    const manager = rows[i]["Boro_Mngr"] ?? "";
    const turf = asMulti(geometry);
    const cbs = within(turf, boards).sort(byNumber);
    const hoods = within(turf, ntas).sort((p, q) => p.localeCompare(q));
    console.log(`  ${manager}: ${cbs.join(", ")} — ${hoods.length} neighborhoods`);
    features.push({
      type: "Feature" as const,
      properties: {
        nameCol: manager,
        community_boards: cbs.join(", "),
        neighborhoods: hoods.join(", "),
      },
      geometry,
    });
  }
  features.sort((p, q) => byNumber(p.properties.community_boards, q.properties.community_boards));

  const text = JSON.stringify({ type: "FeatureCollection", features });
  writeFileSync(TARGET, text);
  console.log(`  OK: ${features.length} turfs, ${(text.length / 1024).toFixed(1)} KiB`);
}

main();
