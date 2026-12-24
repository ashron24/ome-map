#!/usr/bin/env tsx
/**
 * The table behind the area report's District Overlap: every populated 2020
 * census block in NYC, with a point inside it, its 2020 census population and
 * the district of each type it's in.
 * Usage: CENSUS_API_KEY=… npm run data:block-districts (after data:boundaries)
 * Output: public/data/census/block-districts.json —
 *   { year, types, names: { type: [district names] },
 *     x, y: [block point × 1e5], pop: [people], d: { type: [index into names, -1 if none] } }
 *
 * Block shapes: NYC Open Data's 2020 census blocks (geoid matches the Census
 * Bureau's). Population: the 2020 Census redistricting data (P1_001N). Each
 * block goes to the district its inside point falls in; legislative districts
 * are drawn from whole blocks, so a block sits in one district of each type.
 */
import "./lib/retryFetch.ts";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { interiorPoint } from "./lib/interiorPoint.ts";
import type { Geometry } from "./lib/interiorPoint.ts";

const TARGET = join(process.cwd(), "public/data/census");
const BOUNDARIES = join(process.cwd(), "public/data/boundaries");
const BLOCKS_URL = "https://data.cityofnewyork.us/resource/wmsu-5muw.geojson";
const PL_URL = "https://api.census.gov/data/2020/dec/pl";
const NYC_COUNTIES = ["005", "047", "061", "081", "085"];
// Keep in step with OVERLAP_TYPES in src/report/compute.ts
const TYPES = ["sa", "ss", "cc", "nycongress", "nta", "cd", "pp", "sd"];
const PAGE = 5000;

type Pt = [number, number];
type BBox = [number, number, number, number];
type District = { name: string; polys: Pt[][][]; bbox: BBox };

function polysOf(g: Geometry): Pt[][][] {
  return (g.type === "MultiPolygon" ? g.coordinates : [g.coordinates]) as Pt[][][];
}

function bboxOf(polys: Pt[][][]): BBox {
  const b: BBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of polys) for (const [x, y] of p[0]) {
    b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y);
    b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
  }
  return b;
}

function inRing([x, y]: Pt, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function contains(d: District, pt: Pt): boolean {
  const [x, y] = pt;
  if (x < d.bbox[0] || x > d.bbox[2] || y < d.bbox[1] || y > d.bbox[3]) return false;
  return d.polys.some((p) => inRing(pt, p[0]) && !p.slice(1).some((h) => inRing(pt, h)));
}

function loadDistricts(type: string): District[] {
  const path = join(BOUNDARIES, `${type}.geojson`);
  if (!existsSync(path)) throw new Error(`${path} is missing: run npm run data:boundaries first`);
  const fc = JSON.parse(readFileSync(path, "utf8")) as { features: { properties: { nameCol?: unknown }; geometry: Geometry | null }[] };
  return fc.features
    .filter((f) => f.geometry && (f.geometry.type === "Polygon" || f.geometry.type === "MultiPolygon"))
    .map((f) => {
      const polys = polysOf(f.geometry!);
      return { name: String(f.properties.nameCol ?? ""), polys, bbox: bboxOf(polys) };
    });
}

/** 2020 census population of every NYC block, by 15-digit geoid */
async function fetchPopulation(key: string): Promise<Map<string, number>> {
  const pop = new Map<string, number>();
  for (const county of NYC_COUNTIES) {
    const url = `${PL_URL}?get=P1_001N&for=block:*&in=state:36&in=county:${county}&in=tract:*&key=${key}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Census API ${res.status} (county ${county}): ${(await res.text()).slice(0, 200)}`);
    const [head, ...rows] = (await res.json()) as string[][];
    const at = (n: string) => head.indexOf(n);
    for (const r of rows) {
      pop.set(`${r[at("state")]}${r[at("county")]}${r[at("tract")]}${r[at("block")]}`, Number(r[at("P1_001N")]) || 0);
    }
    console.log(`  county ${county}: ${rows.length} blocks`);
  }
  return pop;
}

/** Every 2020 block's shape, page by page */
async function fetchBlocks(): Promise<{ geoid: string; geometry: Geometry }[]> {
  const out: { geoid: string; geometry: Geometry }[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const params = new URLSearchParams({ $select: "geoid,the_geom", $order: "geoid", $limit: String(PAGE), $offset: String(offset) });
    const res = await fetch(`${BLOCKS_URL}?${params}`);
    if (!res.ok) throw new Error(`census blocks HTTP ${res.status}`);
    const fc = (await res.json()) as { features: { properties: { geoid: string }; geometry: Geometry | null }[] };
    for (const f of fc.features) if (f.geometry) out.push({ geoid: f.properties.geoid, geometry: f.geometry });
    if (fc.features.length < PAGE) break;
  }
  console.log(`  ${out.length} block shapes`);
  return out;
}

async function main() {
  const key = process.env.CENSUS_API_KEY;
  if (!key) {
    console.error("Error: CENSUS_API_KEY is required. Run: CENSUS_API_KEY=your_key npm run data:block-districts");
    process.exit(1);
  }
  const districts = Object.fromEntries(TYPES.map((t) => [t, loadDistricts(t)]));
  const [pop, blocks] = await Promise.all([fetchPopulation(key), fetchBlocks()]);

  const x: number[] = [];
  const y: number[] = [];
  const people: number[] = [];
  const d: Record<string, number[]> = Object.fromEntries(TYPES.map((t) => [t, []]));
  const outside: Record<string, number> = Object.fromEntries(TYPES.map((t) => [t, 0]));
  let unmatched = 0;
  for (const b of blocks) {
    const n = pop.get(b.geoid);
    if (n === undefined) unmatched++;
    if (!n) continue;
    const pt = interiorPoint(b.geometry);
    x.push(Math.round(pt[0] * 1e5));
    y.push(Math.round(pt[1] * 1e5));
    people.push(n);
    for (const t of TYPES) {
      const i = districts[t].findIndex((dist) => contains(dist, pt));
      if (i < 0) outside[t] += n;
      d[t].push(i);
    }
  }

  const total = people.reduce((a, b) => a + b, 0);
  mkdirSync(TARGET, { recursive: true });
  const names = Object.fromEntries(TYPES.map((t) => [t, districts[t].map((dist) => dist.name)]));
  const text = JSON.stringify({ year: 2020, types: TYPES, names, x, y, pop: people, d });
  writeFileSync(join(TARGET, "block-districts.json"), text);
  console.log(
    `wrote block-districts.json: ${people.length} populated blocks, ${total.toLocaleString("en-US")} people, ` +
    `${unmatched} block shapes with no census count, ${(text.length / 1024).toFixed(0)} KiB`,
  );
  for (const t of TYPES) if (outside[t]) console.log(`  ${t}: ${outside[t].toLocaleString("en-US")} people in no district`);
}

main();
