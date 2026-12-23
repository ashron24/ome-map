#!/usr/bin/env tsx
/**
 * Converts the NYCHA Developments polygon shapefile (Web Mercator) to GeoJSON
 * in longitude/latitude.
 * Usage: npm run data:nycha -- /path/to/NYCHA_Developments.shp
 * Output: public/nycha.geojson (committed — the shapefile isn't available to
 * the deploy build)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readDbf, readPolygons } from "./lib/shapefile.ts";

const TARGET = join(process.cwd(), "public/nycha.geojson");

const R = 6378137; // Web Mercator sphere radius, m
/** Web Mercator meters → [lng, lat], rounded to ~10 cm */
const unproject = ([x, y]: [number, number]): [number, number] => [
  Math.round(((x / R) * 180) / Math.PI * 1e6) / 1e6,
  Math.round(((2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180) / Math.PI * 1e6) / 1e6,
];

/** "STATEN ISLAND" → "Staten Island" */
const titleCase = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

function main() {
  const shp = process.argv[2];
  if (!shp) throw new Error("Usage: npm run data:nycha -- /path/to/NYCHA_Developments.shp");
  const base = shp.replace(/\.shp$/i, "");
  const prj = readFileSync(`${base}.prj`, "utf8");
  if (!/Mercator_Auxiliary_Sphere|Pseudo-Mercator|3857/.test(prj)) {
    throw new Error(`Expected a Web Mercator shapefile; .prj says: ${prj.slice(0, 80)}…`);
  }
  const shapes = readPolygons(readFileSync(`${base}.shp`), unproject);
  const rows = readDbf(readFileSync(`${base}.dbf`));
  if (shapes.length !== rows.length) throw new Error(`${shapes.length} shapes but ${rows.length} records`);

  let skipped = 0;
  const features = [];
  for (let i = 0; i < rows.length; i++) {
    const geometry = shapes[i];
    if (!geometry) {
      skipped++;
      continue;
    }
    const r = rows[i];
    features.push({
      type: "Feature" as const,
      properties: {
        development: r["developmen"], // "development", truncated by the .dbf format
        borough: titleCase(r["borough"] ?? ""),
        tds_num: r["tds_num"],
      },
      geometry,
    });
  }

  const text = JSON.stringify({ type: "FeatureCollection", features });
  writeFileSync(TARGET, text);
  console.log(`  OK: ${features.length} developments (${skipped} empty shapes skipped), ${(text.length / 1024).toFixed(1)} KiB`);
}

main();
