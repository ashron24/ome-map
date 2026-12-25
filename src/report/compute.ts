/**
 * Builds an area report: for every layer that's on, the features in the area.
 * Districts list their share of the area, point layers the points inside it,
 * lines those that cross it, polygons those that overlap it, and heatmaps a
 * count by category. Loaded on first use, with polygon-clipping.
 */
import { DISTRICTS } from "../map/districts.ts";
import type { DistrictDef } from "../map/districts.ts";
import { POIS } from "../map/pois.ts";
import type { POIDef } from "../map/pois.ts";
import { HEATMAPS } from "../map/heatmaps.ts";
import type { HeatmapDef } from "../map/heatmaps.ts";
import { dataUrl } from "../util/url.ts";
import { MEDIAN_INCOME_VAR, STAT_SECTIONS, TOTAL_POP_VAR } from "./demographicVars.ts";
import {
  bboxOf, bboxesTouch, geomArea, intersection, lineInArea, overlapArea, pointInArea, shareInside,
} from "./geometry.ts";
import type { Area, AreaGeom, BBox, Pt } from "./geometry.ts";

export { areaFromRing, makeArea, pointInGeom } from "./geometry.ts";
export type { Area, AreaGeom, BBox, Pt } from "./geometry.ts";

export type ReportRow = {
  /** [label, value] pairs, as in the layer's popup (values may be empty); the first is the row's title */
  cells: [string, string][];
  /** Where to zoom when the row is clicked */
  point?: Pt;
  bbox?: BBox;
};

export type ReportGroup = {
  key: string;
  title: string;
  color: string;
  /** The layer's icon (path under public/), shown instead of a color dot */
  icon?: string;
  kind: "district" | "poi" | "heatmap";
  /** One-line summary under the title, e.g. total door knocks */
  summary?: string;
  /** One row of totals for the whole area, not a list of features */
  totals?: boolean;
  /** What the count badge shows, when not the number of rows */
  badge?: string;
  /** Who publishes the layer's data */
  source: string;
  rows: ReportRow[];
};

export type ReportInput = {
  area: Area;
  districts: Set<string>;
  pois: Set<string>;
  heatmaps: Set<string>;
  /** The layer the area was picked from, left out of the report */
  skipLayer?: string;
  /** Event filters: features a filter hides stay out of the report */
  filterFor: (poiId: string) => ((p: Record<string, unknown>) => boolean) | undefined;
};

// Districts count when they cover ≥ 1% of the area or have ≥ 5% of their own
// area in it, so neighbors that only share a boundary are left out
const DISTRICT_MIN_AREA_SHARE = 0.01;
const DISTRICT_MIN_OWN_SHARE = 0.05;
// Polygons (parks, NYCHA…) count when ≥ 1% of them is in the area
const POLYGON_MIN_OWN_SHARE = 0.01;

const cache = new Map<string, Promise<GeoJSON.FeatureCollection>>();

/** A layer's GeoJSON, fetched once (usually from the browser cache, as the map loaded it) */
export function loadGeoJSON(url: string): Promise<GeoJSON.FeatureCollection> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
      return r.json() as Promise<GeoJSON.FeatureCollection>;
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

const bboxes = new WeakMap<GeoJSON.Feature, BBox>();
function featureBBox(f: GeoJSON.Feature): BBox {
  let b = bboxes.get(f);
  if (!b) bboxes.set(f, (b = bboxOf(f.geometry)));
  return b;
}

const isPolygon = (g: GeoJSON.Geometry | null): g is AreaGeom =>
  !!g && (g.type === "Polygon" || g.type === "MultiPolygon");

export const districtKey = (id: string) => `district:${id}`;
export const poiKey = (id: string) => `poi:${id}`;

export async function buildReport(input: ReportInput): Promise<ReportGroup[]> {
  const jobs: Promise<ReportGroup | null>[] = [];
  for (const def of DISTRICTS) {
    if (input.districts.has(def.id) && districtKey(def.id) !== input.skipLayer) jobs.push(districtGroup(def, input.area));
  }
  for (const def of POIS) {
    if (input.pois.has(def.id) && poiKey(def.id) !== input.skipLayer) {
      jobs.push(poiGroup(def, input.area, input.filterFor(def.id)));
    }
  }
  for (const def of HEATMAPS) if (input.heatmaps.has(def.id)) jobs.push(heatmapGroup(def, input.area));
  const groups = await Promise.all(jobs.map((j) => j.catch((err) => {
    console.error("[report]", err);
    return null;
  })));
  return groups.filter((g): g is ReportGroup => g !== null);
}

const pct = (x: number) => (x >= 0.995 ? "100%" : x < 0.01 ? "<1%" : `${Math.round(x * 100)}%`);

async function districtGroup(def: DistrictDef, area: Area): Promise<ReportGroup> {
  const fc = await loadGeoJSON(def.source);
  const found: { name: string; share: number; own: number; bbox: BBox }[] = [];
  for (const f of fc.features) {
    if (!isPolygon(f.geometry) || !bboxesTouch(featureBBox(f), area.bbox)) continue;
    const overlap = overlapArea(f.geometry, area);
    if (!overlap) continue;
    const share = overlap / area.area;
    const own = overlap / geomArea(f.geometry);
    if (share < DISTRICT_MIN_AREA_SHARE && own < DISTRICT_MIN_OWN_SHARE) continue;
    const name = String(f.properties?.["nameCol"] ?? "");
    found.push({ name: (def.labelPrefix ?? "") + name, share, own, bbox: featureBBox(f) });
  }
  found.sort((a, b) => b.share - a.share);
  return {
    key: districtKey(def.id),
    title: def.label,
    color: def.color,
    kind: "district",
    source: def.attribution.name,
    rows: found.map((d) => ({
      cells: [
        ["Name", d.name],
        ["Share of Area", pct(d.share)],
        ["Share of District Inside", pct(d.own)],
      ],
      bbox: d.bbox,
    })),
  };
}

async function poiGroup(
  def: POIDef,
  area: Area,
  keep: ((p: Record<string, unknown>) => boolean) | undefined,
): Promise<ReportGroup> {
  const fc = await loadGeoJSON(def.source);
  const hits: GeoJSON.Feature[] = [];
  for (const f of fc.features) {
    const g = f.geometry;
    if (!g) continue;
    const props = (f.properties ?? {}) as Record<string, unknown>;
    if (keep && !keep(props)) continue;
    let inside = false;
    if (g.type === "Point") inside = pointInArea(g.coordinates as Pt, area);
    else if (g.type === "MultiPoint") inside = (g.coordinates as Pt[]).some((pt) => pointInArea(pt, area));
    else if (!bboxesTouch(featureBBox(f), area.bbox)) inside = false;
    else if (g.type === "LineString" || g.type === "MultiLineString") inside = lineInArea(g, area);
    else if (isPolygon(g)) {
      const overlap = overlapArea(g, area);
      inside = overlap === null
        // The clipper failed: fall back to "a corner is inside"
        ? (g.type === "Polygon" ? g.coordinates[0] : g.coordinates[0][0]).some((pt) => pointInArea(pt as Pt, area))
        : overlap / Math.max(geomArea(g), 1e-9) >= POLYGON_MIN_OWN_SHARE;
    }
    if (inside) hits.push(f);
  }

  const props = (f: GeoJSON.Feature) => (f.properties ?? {}) as Record<string, unknown>;
  // The same icon the layer menu shows
  const icon = def.icon ?? def.iconByCategory?.icons[0]?.[1] ?? def.legend?.find((l) => l.icon)?.icon;
  const base = { key: poiKey(def.id), title: def.label, color: def.color, icon, kind: "poi" as const, source: def.attribution.name };

  // Canvass results are per census block: report the area's totals instead
  if (def.graduated) {
    const knocks = hits.reduce((t, f) => t + (Number(props(f)[def.graduated!.prop]) || 0), 0);
    return {
      ...base,
      title: `${def.label} Canvass`, // "SNAP Canvass"
      totals: true,
      badge: hits.length ? `${knocks.toLocaleString("en-US")} knocks` : "0",
      rows: hits.length ? [totalsRow(def, hits)] : [],
    };
  }

  // Events by date, everything else by name
  const firstKey = def.popupFields[0]?.key;
  const sortKey = (f: GeoJSON.Feature) => String(props(f)["date_iso"] ?? props(f)[firstKey] ?? "");
  hits.sort((a, b) => sortKey(a).localeCompare(sortKey(b), undefined, { numeric: true }));

  // Every field, empty ones too, so the CSV and PDF columns follow the popup's order
  let rows: ReportRow[] = hits.map((f) => ({
    cells: def.popupFields.map(({ key, label }): [string, string] => [label, display(props(f)[key])]),
    ...(f.geometry!.type === "Point" ? { point: f.geometry!.coordinates as Pt } : { bbox: featureBBox(f) }),
  }));

  // Lines come in many segments with the same attributes (one bus route, one
  // bike lane block by block): list each once, zooming to all its pieces
  if (def.geomType === "line") {
    const byText = new Map<string, ReportRow>();
    for (const r of rows) {
      const k = r.cells.map(([, v]) => v).join("\u0001");
      const seen = byText.get(k);
      if (!seen) byText.set(k, { ...r });
      else if (seen.bbox && r.bbox) {
        seen.bbox = [
          Math.min(seen.bbox[0], r.bbox[0]), Math.min(seen.bbox[1], r.bbox[1]),
          Math.max(seen.bbox[2], r.bbox[2]), Math.max(seen.bbox[3], r.bbox[3]),
        ];
      }
    }
    rows = [...byText.values()];
  }

  const summary = keep && fc.features.some((f) => !keep(props(f))) ? "Filtered as on the map" : undefined;
  return { ...base, summary, rows };
}

/**
 * The area's totals for a canvass results layer: number fields summed, the
 * canvass dates as one range, other fields (neighborhood, borough) listed once
 * each, busiest first, plus how many census blocks that is.
 */
function totalsRow(def: POIDef, hits: GeoJSON.Feature[]): ReportRow {
  const props = (f: GeoJSON.Feature) => (f.properties ?? {}) as Record<string, unknown>;
  const weight = (f: GeoJSON.Feature) => Number(props(f)[def.graduated!.prop]) || 0;
  const cells: [string, string][] = [];
  for (const { key, label } of def.popupFields) {
    const values = hits.map((f) => props(f)[key]).filter((v) => v !== undefined && v !== null && v !== "");
    if (!values.length) continue;
    if (values.every((v) => typeof v === "number")) {
      cells.push([label, (values as number[]).reduce((t, n) => t + n, 0).toLocaleString("en-US")]);
    } else if (key === "dates") {
      // "Sep 15, 2026" or "Dec 16, 2026 – Dec 20, 2026"
      const days = values.flatMap((v) => String(v).split("–").map((d) => Date.parse(d.trim()))).filter(Number.isFinite);
      if (!days.length) continue;
      const fmt = (t: number) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
      const lo = Math.min(...days), hi = Math.max(...days);
      cells.push([label, lo === hi ? fmt(lo) : `${fmt(lo)} – ${fmt(hi)}`]);
    } else {
      const byValue = new Map<string, number>();
      for (const f of hits) {
        const v = display(props(f)[key]);
        if (v) byValue.set(v, (byValue.get(v) ?? 0) + weight(f));
      }
      cells.push([label, [...byValue].sort((a, b) => b[1] - a[1]).map(([v]) => v).join(", ")]);
    }
  }
  cells.push(["Census Blocks", hits.length.toLocaleString("en-US")]);
  const b: BBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of hits) {
    const [w, s, e, n] = featureBBox(f);
    b[0] = Math.min(b[0], w); b[1] = Math.min(b[1], s); b[2] = Math.max(b[2], e); b[3] = Math.max(b[3], n);
  }
  return { cells, bbox: b };
}

async function heatmapGroup(def: HeatmapDef, area: Area): Promise<ReportGroup> {
  const fc = await loadGeoJSON(def.source);
  const field = def.popupFields?.[0];
  const counts = new Map<string, number>();
  let total = 0;
  for (const f of fc.features) {
    if (f.geometry?.type !== "Point" || !pointInArea(f.geometry.coordinates as Pt, area)) continue;
    total++;
    const v = field ? display(f.properties?.[field.key]) || "(none)" : "All";
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const rows: ReportRow[] = [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([v, n]) => ({ cells: [[field?.label ?? "Category", v], ["Count", n.toLocaleString("en-US")]] }));
  return {
    key: `heatmap:${def.id}`,
    title: def.label,
    color: "#E64A19",
    kind: "heatmap",
    source: def.attribution.name,
    summary: `${total.toLocaleString("en-US")} in the area`,
    badge: total.toLocaleString("en-US"),
    rows,
  };
}

function display(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
  return String(v).trim();
}

// ── Demographics ─────────────────────────────────────────────────────────────

export type DemoRow = { label: string; value: string; pct?: string; indent: number };
export type DemoSection = {
  title: string; ofLabel?: string; basis?: string; head?: string; column: 0 | 1; rows: DemoRow[];
  /** Rows below this many people were left out */
  minCount?: number;
};
export type Demographics = {
  acsYear: number;
  /** Tracts that overlap the area */
  tracts: number;
  sections: DemoSection[];
  /** Overlapping districts by type, with their share of the area's population */
  overlap: DistrictOverlap | null;
};

export type OverlapBox = { title: string; rows: { label: string; pct: string }[] };
export type DistrictOverlap = {
  /** Census blocks (2020 counts) or, without that table, ACS tracts */
  basis: "blocks" | "tracts";
  /** The census year of the block counts */
  year?: number;
  /** The area's people the shares are of, from the same source */
  total: number;
  boxes: OverlapBox[];
};

/** District types for District Overlap, in page order; the first four have elected officials */
const OVERLAP_TYPES: { id: string; title: string }[] = [
  { id: "sa", title: "Assembly" },
  { id: "cc", title: "Council" },
  { id: "ss", title: "Senate" },
  { id: "nycongress", title: "Congress" },
  { id: "nta", title: "Neighborhood" },
  { id: "cd", title: "Community Board" },
  { id: "pp", title: "Police Precinct" },
  { id: "sd", title: "School District" },
];
// Districts with less of the area's population are left out
const OVERLAP_MIN_SHARE = 0.005;

type Officials = Record<string, Record<string, { name?: string }>>;
let officialsPromise: Promise<Officials> | undefined;

type TractStats = { acs_year: number; vars: string[]; tracts: Record<string, (number | null)[]> };

// A tract counts toward the median income when at least half of it is in the area
const INCOME_MIN_OWN_SHARE = 0.5;

let statsPromise: Promise<TractStats> | undefined;

/**
 * ACS counts for the area: each tract's counts, weighted by the share of the
 * tract inside the area, are added up. Median household income is the median
 * of the tract medians (an area-wide median can't be made from them).
 * Null when the census data isn't there or no tract overlaps the area.
 */
export async function buildDemographics(area: Area): Promise<Demographics | null> {
  if (!statsPromise) {
    statsPromise = fetch(dataUrl("data/census/tract-stats.json")).then((r) => {
      if (!r.ok) throw new Error(`tract-stats.json: HTTP ${r.status}`);
      return r.json() as Promise<TractStats>;
    });
    statsPromise.catch(() => (statsPromise = undefined));
  }
  const [stats, tracts] = await Promise.all([statsPromise, loadGeoJSON(dataUrl("data/census/tracts.geojson"))]);
  const col = new Map(stats.vars.map((v, i) => [v, i]));

  const sums = new Map<string, number>();
  const incomes: { income: number; own: number }[] = [];
  // Each tract's part inside the area, with the people in it
  const pieces: { piece: Area; pop: number }[] = [];
  const popCol = col.get(TOTAL_POP_VAR) ?? -1;
  let count = 0;
  for (const f of tracts.features) {
    if (!isPolygon(f.geometry) || !bboxesTouch(featureBBox(f), area.bbox)) continue;
    const values = stats.tracts[String(f.properties?.["geoid"] ?? "")];
    if (!values) continue;
    const piece = intersection(f.geometry, area);
    if (!piece) continue;
    const own = Math.min(1, piece.area / geomArea(f.geometry));
    if (own < 0.001) continue;
    count++;
    pieces.push({ piece, pop: (values[popCol] ?? 0) * own });
    for (const [v, i] of col) sums.set(v, (sums.get(v) ?? 0) + (values[i] ?? 0) * own);
    const income = values[col.get(MEDIAN_INCOME_VAR) ?? -1];
    if (income != null) incomes.push({ income, own });
  }
  if (!count) return null;

  const total = (vars: string[]) => vars.reduce((t, v) => t + (sums.get(v) ?? 0), 0);
  const sections: DemoSection[] = STAT_SECTIONS.map((s) => {
    const base = s.of ? total(s.of) : 0;
    let rows: (DemoRow & { n: number })[] = [];
    for (const row of s.rows) {
      // Counts the stats file doesn't have (fetched before the row was added) aren't shown as 0
      if (!row.vars.every((v) => col.has(v))) continue;
      const n = Math.round(total(row.vars));
      if (s.minCount && n < s.minCount) continue;
      rows.push({
        label: row.label,
        value: n.toLocaleString("en-US"),
        pct: !s.of ? undefined : row.noPct ? "" : base > 0 ? percent(total(row.vars) / base) : "–",
        indent: row.indent ?? 0,
        n,
      });
    }
    if (s.sortDesc) rows.sort((a, b) => b.n - a.n);
    if (s.top) rows = rows.slice(0, s.top);
    return {
      title: s.title, ofLabel: s.ofLabel, basis: s.basis, head: s.head, column: s.column ?? 0, minCount: s.minCount,
      rows: rows.map(({ n: _n, ...r }) => r),
    };
  });

  // Median income: tracts mostly in the area, or the one most in it if none is
  const mostly = incomes.filter((t) => t.own >= INCOME_MIN_OWN_SHARE);
  const used = mostly.length ? mostly : [...incomes].sort((a, b) => b.own - a.own).slice(0, 1);
  const income = median(used.map((t) => t.income));
  // Above the poverty row (or housing, with no poverty data)
  let at = sections.findIndex((s) => s.title === "Poverty");
  if (at < 0) at = sections.findIndex((s) => s.title === "Housing");
  sections.splice(at < 0 ? sections.length : at, 0, {
    title: "Income",
    column: 0,
    rows: [{
      label: "Median household income",
      value: income == null ? "–" : `$${Math.round(income).toLocaleString("en-US")}`,
      indent: 0,
    }],
  });

  return { acsYear: stats.acs_year, tracts: count, sections, overlap: await districtOverlap(area, pieces) };
}

type BlockDistricts = {
  year: number;
  types: string[];
  names: Record<string, string[]>;
  /** Each block's inside point × 1e5, people, and index into names per type (-1: none) */
  x: number[];
  y: number[];
  pop: number[];
  d: Record<string, number[]>;
};
let blocksPromise: Promise<BlockDistricts | null> | undefined;

type Shares = Map<string, Map<string, number>>;
type PopShares = { total: number; shares: Shares };

/**
 * For each district type, the districts the area's people live in, with
 * their share of them. From the 2020 census blocks whose inside point is in
 * the area, when that table is there; otherwise from the tract pieces, each
 * one's people split among districts by the share of the piece inside each.
 */
async function districtOverlap(area: Area, pieces: { piece: Area; pop: number }[]): Promise<DistrictOverlap | null> {
  officialsPromise ??= fetch(dataUrl("data/district-officials.json"))
    .then((r) => (r.ok ? (r.json() as Promise<Officials>) : {}))
    .catch(() => ({}));
  blocksPromise ??= fetch(dataUrl("data/census/block-districts.json"))
    .then((r) => (r.ok ? (r.json() as Promise<BlockDistricts>) : null))
    .catch(() => null);
  const [officials, blocks] = await Promise.all([officialsPromise, blocksPromise]);

  let found = blocks ? sharesFromBlocks(area, blocks) : null;
  const basis = found ? "blocks" : "tracts";
  found ??= await sharesFromTracts(area, pieces);
  if (!found) return null;
  const { total, shares } = found;

  const boxes: OverlapBox[] = [];
  for (const { id, title } of OVERLAP_TYPES) {
    const districts = [...(shares.get(id) ?? [])]
      .filter(([, share]) => share >= OVERLAP_MIN_SHARE)
      .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
    if (!districts.length) continue;
    boxes.push({
      title,
      rows: districts.map(([name, share]) => {
        const who = officials[id]?.[name]?.name;
        return { label: who ? `${name}  ${who}` : name, pct: share >= 0.995 ? "100%" : `${Math.max(1, Math.round(share * 100))}%` };
      }),
    });
  }
  return boxes.length ? { basis, year: blocks?.year, total: Math.round(total), boxes } : null;
}

function sharesFromBlocks(area: Area, b: BlockDistricts): PopShares | null {
  const counts = new Map<string, Map<number, number>>(b.types.map((t) => [t, new Map()]));
  let total = 0;
  for (let i = 0; i < b.pop.length; i++) {
    const pt: Pt = [b.x[i] / 1e5, b.y[i] / 1e5];
    if (!pointInArea(pt, area)) continue;
    total += b.pop[i];
    for (const t of b.types) {
      const k = b.d[t][i];
      const m = counts.get(t)!;
      m.set(k, (m.get(k) ?? 0) + b.pop[i]);
    }
  }
  // A drawn area too small to hold a block's inside point: fall back to tracts
  if (total <= 0) return null;
  const shares: Shares = new Map();
  for (const [t, m] of counts) {
    shares.set(t, new Map([...m].filter(([k]) => k >= 0).map(([k, n]) => [b.names[t][k], n / total])));
  }
  return { total, shares };
}

async function sharesFromTracts(area: Area, pieces: { piece: Area; pop: number }[]): Promise<PopShares | null> {
  const total = pieces.reduce((t, p) => t + p.pop, 0);
  if (total <= 0) return null;
  const shares: Shares = new Map();
  await Promise.all(OVERLAP_TYPES.map(async ({ id }) => {
    const def = DISTRICTS.find((d) => d.id === id);
    const fc = def ? await loadGeoJSON(def.source).catch(() => null) : null;
    if (!fc) return;
    const m = new Map<string, number>();
    for (const f of fc.features) {
      if (!isPolygon(f.geometry)) continue;
      const box = featureBBox(f);
      if (!bboxesTouch(box, area.bbox)) continue;
      let pop = 0;
      for (const p of pieces) if (p.pop > 0) pop += p.pop * shareInside(p.piece, f.geometry, box);
      if (pop > 0) m.set(String(f.properties?.["nameCol"] ?? ""), pop / total);
    }
    shares.set(id, m);
  }));
  return { total, shares };
}

function percent(x: number): string {
  const p = x * 100;
  return p > 0 && p < 0.1 ? "<0.1%" : `${p.toFixed(1)}%`;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
