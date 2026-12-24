#!/usr/bin/env tsx
/**
 * Fetches the ACS 5-year counts the area report's Demographics page adds up,
 * for every NYC census tract.
 * Usage: CENSUS_API_KEY=… npm run data:census-stats
 * Output: public/data/census/tract-stats.json —
 *   { acs_year, vars: [census codes], tracts: { geoid: [value per var, null if suppressed] } }
 * The tract shapes come from tracts.geojson (npm run data:census), matched by geoid.
 * Needs CENSUS_API_KEY (free at https://api.census.gov/data/key_signup.html);
 * the deploy has it as a repository secret.
 */
import "./lib/retryFetch.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STAT_VARS } from "../src/report/demographicVars.ts";

const TARGET = join(process.cwd(), "public/data/census");
// 2020–2024 5-year estimates. The map's layers (fetch_census.ts) may use an
// older release; B02015's numbering changed in 2024, so check demographicVars.ts
// against the new release's variables before bumping this.
const ACS_YEAR = 2024;
const ACS_BASE = `https://api.census.gov/data/${ACS_YEAR}/acs/acs5`;
const NYC_COUNTIES = ["005", "047", "061", "081", "085"];
// The API takes at most 50 variables a request
const CHUNK = 45;

const SUPPRESSED = new Set([-666666666, -999999999, -888888888, -222222222]);

function parse(raw: string | null | undefined): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return !Number.isFinite(n) || SUPPRESSED.has(n) || n < 0 ? null : n;
}

async function fetchChunk(vars: string[], county: string, key: string): Promise<Map<string, (number | null)[]>> {
  const url = `${ACS_BASE}?get=${vars.join(",")}&for=tract:*&in=state:36%20county:${county}` + `&key=${key}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Census API ${res.status} (county ${county}): ${(await res.text()).slice(0, 200)}`);
  const [head, ...rows] = (await res.json()) as string[][];
  const at = (name: string) => head.indexOf(name);
  const out = new Map<string, (number | null)[]>();
  for (const r of rows) {
    const geoid = `${r[at("state")]}${r[at("county")]}${r[at("tract")]}`;
    out.set(geoid, vars.map((v) => parse(r[at(v)])));
  }
  return out;
}

async function main() {
  const key = process.env.CENSUS_API_KEY;
  if (!key) {
    console.error("Error: CENSUS_API_KEY is required. Run: CENSUS_API_KEY=your_key npm run data:census-stats");
    process.exit(1);
  }
  const vars = STAT_VARS;
  const chunks: string[][] = [];
  for (let i = 0; i < vars.length; i += CHUNK) chunks.push(vars.slice(i, i + CHUNK));

  const tracts: Record<string, (number | null)[]> = {};
  for (const county of NYC_COUNTIES) {
    const parts = await Promise.all(chunks.map((c) => fetchChunk(c, county, key)));
    for (const geoid of parts[0].keys()) tracts[geoid] = parts.flatMap((p) => p.get(geoid) ?? []);
    console.log(`  county ${county}: ${parts[0].size} tracts`);
  }

  mkdirSync(TARGET, { recursive: true });
  const text = JSON.stringify({ acs_year: ACS_YEAR, vars, tracts });
  writeFileSync(join(TARGET, "tract-stats.json"), text);
  console.log(`wrote tract-stats.json: ${Object.keys(tracts).length} tracts × ${vars.length} variables, ${(text.length / 1024).toFixed(0)} KiB`);
}

main();
