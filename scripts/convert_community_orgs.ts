#!/usr/bin/env tsx
/**
 * Converts the geocoded city vendor list (PASSPort, one row per vendor) to the
 * Community Based Orgs layer.
 * Usage: npm run data:community-orgs -- /path/to/cbos_gcd.csv
 * Output: public/community-orgs.geojson (committed — the export isn't
 * available to the deploy build)
 *
 * Keeps nonprofits (Corporate Structure "Nonprofit Corporation") and vendors
 * with no structure listed that have coordinates, Filed or Draft: businesses
 * and sole proprietors (often a person at a home address) are left out. Only the name, DBA,
 * address, corporate structure, contracts in queue and total contract value go
 * on the map: EINs, PASSPort/FMS ids, geocoder fields and district codes are
 * dropped.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { clean, parseCsv, stripBom } from "./lib/csv.ts";

const TARGET = join(process.cwd(), "public/community-orgs.geojson");

// Generous NYC bounding box: [west, south, east, north]
const NYC_BBOX = [-74.3, 40.45, -73.65, 40.95];

/** "300 East 175th Street, Bronx, New York  10457, UNITED STATES" → "300 East 175th Street, Bronx, New York 10457" */
function tidyAddress(s: string): string {
  return s.replace(/,?\s*UNITED STATES\s*$/i, "").replace(/\s{2,}/g, " ").trim();
}

/** "4,197,992,464.57" → "$4,197,992,465"; empty if not a number */
function dollars(s: string): string {
  const n = Number(s.replace(/[$,\s]/g, ""));
  return s && Number.isFinite(n) ? `$${Math.round(n).toLocaleString("en-US")}` : "";
}

function main() {
  const csv = process.argv[2];
  if (!csv) throw new Error("Usage: npm run data:community-orgs -- /path/to/cbos_gcd.csv");
  const rows = parseCsv(stripBom(readFileSync(csv, "utf8")));

  let notNonprofit = 0;
  let noCoords = 0;
  let outside = 0;
  const features = [];
  for (const r of rows) {
    const structure = clean(r["Corporate Structure"]);
    if (structure && structure !== "Nonprofit Corporation") {
      notNonprofit++;
      continue;
    }
    const lat = Number(clean(r["latitude"]));
    const lng = Number(clean(r["longitude"]));
    if (!clean(r["latitude"]) || !clean(r["longitude"]) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      noCoords++;
      continue;
    }
    if (lng < NYC_BBOX[0] || lat < NYC_BBOX[1] || lng > NYC_BBOX[2] || lat > NYC_BBOX[3]) {
      outside++;
      continue;
    }
    const name = clean(r["Vendor Name"]);
    const dba = clean(r["Vendor DBA"]);
    const street = [clean(r["housenumber"]), clean(r["street"])].filter(Boolean).join(" ");
    const address = tidyAddress(clean(r["Vendor Address"])) ||
      [street, clean(r["borough"]), clean(r["zip"])].filter(Boolean).join(", ");
    const contracts = Number(clean(r["Number of Contracts in Queue"]).replace(/,/g, ""));
    features.push({
      type: "Feature" as const,
      properties: {
        name,
        // Only when it says something the name doesn't
        dba: dba && dba.toLowerCase() !== name.toLowerCase() ? dba : "",
        address,
        structure: clean(r["Corporate Structure"]),
        contracts: Number.isFinite(contracts) && clean(r["Number of Contracts in Queue"]) ? contracts : "",
        contract_value: dollars(clean(r["Total Contract Value"])),
      },
      geometry: { type: "Point" as const, coordinates: [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6] },
    });
  }

  const text = JSON.stringify({ type: "FeatureCollection", features });
  writeFileSync(TARGET, text);
  console.log(
    `  OK: ${features.length} organizations of ${rows.length} ` +
    `(${notNonprofit} businesses or sole proprietors, ${noCoords} others without coordinates, ${outside} outside NYC), ${(text.length / 1024).toFixed(1)} KiB`,
  );
}

main();
