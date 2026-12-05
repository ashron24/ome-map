#!/usr/bin/env tsx
// Block-group median household income for the Demographics panel.
// Kept separate from fetch_census.ts so a failure here never takes down the tract layers.
import "./lib/retryFetch.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Feature = {
  type: "Feature";
  properties: Record<string, unknown>;
  geometry: unknown;
};

type FeatureCollection = {
  type: "FeatureCollection";
  features: Feature[];
};

const TARGET = join(process.cwd(), "public/data/census");

// Keep in step with ACS_YEAR in fetch_census.ts
const ACS_YEAR = 2023;
const ACS_BASE = `https://api.census.gov/data/${ACS_YEAR}/acs/acs5`;

// Cartographic (1:500k) block groups: clipped to the shoreline, unlike full TIGER polygons,
// which run out into the harbor.
const BG_LAYER =
  `https://tigerweb.geo.census.gov/arcgis/rest/services/Generalized_ACS${ACS_YEAR}/Tracts_Blocks/MapServer/6`;

const NYC_COUNTIES = ["005", "047", "061", "081", "085"]; // Bronx, Kings, NY, Queens, Richmond
const NY_STATE = "36";
const BOROUGHS: Record<string, string> = {
  "005": "Bronx",
  "047": "Brooklyn",
  "061": "Manhattan",
  "081": "Queens",
  "085": "Staten Island",
};

// Census Bureau uses large negative sentinels for suppressed/unavailable cells
const SUPPRESSED = new Set([-666666666, -999999999, -888888888, -222222222]);

function parseCensusValue(raw: string | null | undefined): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || SUPPRESSED.has(n) || n < 0) return null;
  return n;
}

// "012301" -> "123.01", "004500" -> "45"
function tractLabel(tract: string): string {
  const base = String(Number(tract.slice(0, 4)));
  const suffix = tract.slice(4);
  return suffix === "00" ? base : `${base}.${suffix}`;
}

async function fetchBlockGroupGeometry(): Promise<FeatureCollection> {
  console.log("fetching NYC block group polygons from Census TIGERweb...");
  const where = `STATE='${NY_STATE}' AND COUNTY IN (${NYC_COUNTIES.map((c) => `'${c}'`).join(",")})`;
  const params = new URLSearchParams({
    where,
    outFields: "GEOID,AREALAND",
    outSR: "4326",
    geometryPrecision: "5",
    f: "geojson",
  });
  const res = await fetch(`${BG_LAYER}/query?${params}`);
  if (!res.ok) throw new Error(`block groups HTTP ${res.status}`);
  const fc = (await res.json()) as FeatureCollection & { error?: unknown; exceededTransferLimit?: boolean };
  if (fc.error || !Array.isArray(fc.features)) {
    throw new Error(`block groups query failed: ${JSON.stringify(fc.error ?? fc).slice(0, 200)}`);
  }
  if (fc.exceededTransferLimit) throw new Error("block groups query hit the server's record limit");
  console.log(`  got ${fc.features.length} block groups`);
  return fc;
}

async function fetchIncomeByCounty(county: string, apiKey: string): Promise<Map<string, number | null>> {
  const url =
    `${ACS_BASE}?get=B19013_001E` +
    `&for=block%20group:*&in=state:${NY_STATE}&in=county:${county}&in=tract:*` +
    `&key=${apiKey}`;
  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Census API ${res.status} (county ${county}): ${body.slice(0, 200)}`);
  }
  const [headers, ...rows] = (await res.json()) as string[][];
  const col = (name: string) => headers.indexOf(name);
  const result = new Map<string, number | null>();
  for (const row of rows) {
    const geoid = `${row[col("state")]}${row[col("county")]}${row[col("tract")]}${row[col("block group")]}`;
    result.set(geoid, parseCensusValue(row[col("B19013_001E")]));
  }
  return result;
}

async function main() {
  const apiKey = process.env.CENSUS_API_KEY;
  if (!apiKey) {
    console.error(
      "Error: CENSUS_API_KEY environment variable is required.\n" +
      "Then run: CENSUS_API_KEY=your_key npm run data:census-bg",
    );
    process.exit(1);
  }

  mkdirSync(TARGET, { recursive: true });

  const [bgs, incomeMaps] = await Promise.all([
    fetchBlockGroupGeometry(),
    Promise.all(NYC_COUNTIES.map((c) => fetchIncomeByCounty(c, apiKey))),
  ]);
  const income = new Map<string, number | null>();
  for (const m of incomeMaps) for (const [k, v] of m) income.set(k, v);
  console.log(`  ACS ${ACS_YEAR}: ${income.size} block groups`);

  const features: Feature[] = [];
  let withIncome = 0;
  for (const f of bgs.features) {
    const geoid = String(f.properties.GEOID ?? "");
    // Water-only block groups have nothing to show
    if (Number(f.properties.AREALAND) === 0) continue;
    const value = income.get(geoid) ?? null;
    if (value !== null) withIncome++;
    features.push({
      type: "Feature",
      geometry: f.geometry,
      properties: {
        geoid,
        borough: BOROUGHS[geoid.slice(2, 5)] ?? "",
        tract: tractLabel(geoid.slice(5, 11)),
        blockgroup: geoid.slice(11),
        median_hh_income: value,
      },
    });
  }

  if (withIncome === 0) throw new Error("no block group matched ACS income data");

  const outPath = join(TARGET, "blockgroups.geojson");
  const text = JSON.stringify({ type: "FeatureCollection", features });
  writeFileSync(outPath, text);
  console.log(
    `wrote ${outPath}: ${features.length} block groups, ${withIncome} with income, ${(text.length / 1024 / 1024).toFixed(2)} MiB`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
