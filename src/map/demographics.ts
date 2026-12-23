import type { Map as MlMap, MapGeoJSONFeature, ExpressionSpecification } from "maplibre-gl";
import { Popup } from "maplibre-gl";
import { dataUrl } from "../util/url.ts";
import { clicksTaken } from "./interaction.ts";

export type DemographicMetric = {
  id: string;
  label: string;
  prop: string;
  type: "percent" | "currency";
  breaks: number[];
  colors: string[];
  /** Geography the metric is mapped on; defaults to census tracts. */
  geo?: Geo;
};

type Geo = "tract" | "blockgroup";

type GeoLayers = { source: string; fill: string; outline: string; url: string };

const GEO_LAYERS: Record<Geo, GeoLayers> = {
  tract: {
    source: "demographics",
    fill: "demographics-fill",
    outline: "demographics-outline",
    url: dataUrl("data/census/tracts.geojson"),
  },
  blockgroup: {
    source: "demographics-bg",
    fill: "demographics-bg-fill",
    outline: "demographics-bg-outline",
    url: dataUrl("data/census/blockgroups.geojson"),
  },
};

const geoOf = (m: DemographicMetric): Geo => m.geo ?? "tract";

// 7-class YlOrRd for percentage choropleths (matches old map)
const PCT_BREAKS = [10, 20, 35, 50, 65, 80, 90];
const PCT_COLORS = [
  "rgba(0,0,0,0)",
  "#FFFFB2",
  "#FED976",
  "#FEB24C",
  "#FD8D3C",
  "#FC4E2A",
  "#E31A1C",
  "#B10026",
];

// Households with young children and bus commuting run far lower than the other percentages,
// so they get their own breaks on a YlOrRd ramp whose lowest class is still colored
const CHILDREN_BREAKS = [4, 7, 10, 13, 16, 20, 25];
const LOW_PCT_COLORS = [
  "#FFFFCC",
  "#FFEDA0",
  "#FED976",
  "#FEB24C",
  "#FD8D3C",
  "#FC4E2A",
  "#E31A1C",
  "#B10026",
];

// Bus commuting: about one NYC commuter in ten, a few tracts much higher
const BUS_BREAKS = [3, 6, 10, 15, 20, 30, 40];

// 7-class diverging for income (low=red, mid=neutral, high=green)
const INCOME_BREAKS = [30000, 45000, 60000, 80000, 100000, 125000, 175000];
const INCOME_COLORS = [
  "#d73027",
  "#fc8d59",
  "#fee08b",
  "#ffffbf",
  "#d9ef8b",
  "#91cf60",
  "#1a9850",
  "#006837",
];

export const METRICS: DemographicMetric[] = [
  {
    id: "pct_hispanic",
    label: "% Hispanic",
    prop: "pct_hispanic",
    type: "percent",
    breaks: PCT_BREAKS,
    colors: PCT_COLORS,
  },
  {
    id: "pct_nh_white",
    label: "% White (non-Hispanic)",
    prop: "pct_nh_white",
    type: "percent",
    breaks: PCT_BREAKS,
    colors: PCT_COLORS,
  },
  {
    id: "pct_black",
    label: "% Black (non-Hispanic)",
    prop: "pct_black",
    type: "percent",
    breaks: PCT_BREAKS,
    colors: PCT_COLORS,
  },
  {
    id: "pct_asian",
    label: "% Asian (non-Hispanic)",
    prop: "pct_asian",
    type: "percent",
    breaks: PCT_BREAKS,
    colors: PCT_COLORS,
  },
  {
    id: "pct_foreign_born",
    label: "% Foreign-Born",
    prop: "pct_foreign_born",
    type: "percent",
    breaks: PCT_BREAKS,
    colors: PCT_COLORS,
  },
  {
    id: "pct_non_citizen",
    label: "% Non-Citizen",
    prop: "pct_non_citizen",
    type: "percent",
    breaks: PCT_BREAKS,
    colors: PCT_COLORS,
  },
  {
    id: "pct_lep",
    label: "% Limited English Proficiency",
    prop: "pct_lep",
    type: "percent",
    breaks: PCT_BREAKS,
    colors: PCT_COLORS,
  },
  {
    id: "pct_hh_children_u6",
    label: "% Households w/ Children Under 6",
    prop: "pct_hh_children_u6",
    type: "percent",
    breaks: CHILDREN_BREAKS,
    colors: LOW_PCT_COLORS,
  },
  {
    id: "pct_commute_bus",
    label: "% Commuters Who Take the Bus",
    prop: "pct_commute_bus",
    type: "percent",
    breaks: BUS_BREAKS,
    colors: LOW_PCT_COLORS,
  },
  {
    id: "median_hh_income",
    label: "Median HH Income (Tract)",
    prop: "median_hh_income",
    type: "currency",
    breaks: INCOME_BREAKS,
    colors: INCOME_COLORS,
  },
  {
    id: "median_hh_income_bg",
    label: "Median HH Income (Block Group)",
    prop: "median_hh_income",
    type: "currency",
    breaks: INCOME_BREAKS,
    colors: INCOME_COLORS,
    geo: "blockgroup",
  },
];

let popup: Popup | null = null;
let currentMetric: DemographicMetric | null = null;

/** Adds the source and layers the metric's geography needs (tracts or block groups). */
export async function ensureDemographicsSource(
  map: MlMap,
  metric: DemographicMetric,
): Promise<void> {
  const g = GEO_LAYERS[geoOf(metric)];
  if (map.getSource(g.source)) return;

  map.addSource(g.source, {
    type: "geojson",
    data: g.url,
    generateId: true,
  });

  map.addLayer({
    id: g.fill,
    type: "fill",
    source: g.source,
    paint: {
      "fill-color": "rgba(0,0,0,0)",
      "fill-opacity": 0.75,
    },
    layout: { visibility: "none" },
  });

  map.addLayer({
    id: g.outline,
    type: "line",
    source: g.source,
    paint: {
      "line-color": "#ffffff",
      "line-width": 0.3,
      "line-opacity": 0.6,
    },
    layout: { visibility: "none" },
  });

  wireDemographicsPopup(map, g.fill);
}

export function setDemographicMetric(
  map: MlMap,
  metric: DemographicMetric | null,
): void {
  currentMetric = metric;
  const active = metric ? geoOf(metric) : null;

  for (const [geo, g] of Object.entries(GEO_LAYERS) as [Geo, GeoLayers][]) {
    if (!map.getLayer(g.fill)) continue;
    const visibility = geo === active ? "visible" : "none";
    map.setLayoutProperty(g.fill, "visibility", visibility);
    map.setLayoutProperty(g.outline, "visibility", visibility);
    if (metric && geo === active) {
      map.setPaintProperty(g.fill, "fill-color", buildStepExpression(metric));
    }
  }
}

function buildStepExpression(metric: DemographicMetric): ExpressionSpecification {
  // step([prop value], colors[0], breaks[0], colors[1], breaks[1], colors[2], ...)
  const step: unknown[] = ["step", ["to-number", ["get", metric.prop]], metric.colors[0]];
  for (let i = 0; i < metric.breaks.length; i++) {
    step.push(metric.breaks[i], metric.colors[i + 1]);
  }
  // Areas with no estimate (suppressed, or nobody lives there) stay clear instead of
  // landing in the lowest class.
  return [
    "case",
    ["==", ["typeof", ["get", metric.prop]], "number"],
    step,
    "rgba(0,0,0,0)",
  ] as unknown as ExpressionSpecification;
}

function wireDemographicsPopup(map: MlMap, fillLayerId: string): void {
  map.on("mouseenter", fillLayerId, () => {
    map.getCanvas().style.cursor = "pointer";
  });
  map.on("mouseleave", fillLayerId, () => {
    map.getCanvas().style.cursor = "";
  });
  map.on("click", fillLayerId, (e) => {
    if (clicksTaken() || !e.features?.length || !currentMetric) return;
    const f = e.features[0] as MapGeoJSONFeature;
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const geo = geoOf(currentMetric);

    const totalpop = props.totalpop;

    const rows: string[] = [];
    if (geo === "blockgroup") {
      rows.push(
        `<dt>Block Group</dt><dd>${escapeHtml(String(props.blockgroup ?? ""))}, Tract ${escapeHtml(String(props.tract ?? ""))}${props.borough ? ` &mdash; ${escapeHtml(String(props.borough))}` : ""}</dd>`,
      );
    } else {
      const ctlabel = props.ctlabel ?? props.ct2020 ?? "(unknown tract)";
      const ntaname = props.ntaname ?? "";
      rows.push(
        `<dt>Tract</dt><dd>${escapeHtml(String(ctlabel))}${ntaname ? ` &mdash; ${escapeHtml(String(ntaname))}` : ""}</dd>`,
      );
    }
    if (totalpop !== null && totalpop !== undefined) {
      rows.push(
        `<dt>Population</dt><dd>${Number(totalpop).toLocaleString("en-US")}</dd>`,
      );
    }
    // Show all of this geography's metric values on click — context helps interpretation
    for (const m of METRICS) {
      if (geoOf(m) !== geo) continue;
      const v = props[m.prop];
      if (v === null || v === undefined) continue;
      const fmt = m.type === "currency"
        ? `$${Number(v).toLocaleString("en-US")}`
        : `${Number(v).toFixed(1)}%`;
      const cur = m.id === currentMetric.id ? " style=\"font-weight:700\"" : "";
      rows.push(`<dt${cur}>${escapeHtml(m.label)}</dt><dd${cur}>${fmt}</dd>`);
    }

    popup?.remove();
    popup = new Popup({ closeOnClick: true, maxWidth: "320px" })
      .setLngLat(e.lngLat)
      .setHTML(
        `<div><strong>${escapeHtml(currentMetric.label)}</strong></div>` +
          `<dl>${rows.join("")}</dl>` +
          `<div style="margin-top:6px;font-size:11px;color:#888;">Source: <a class="attribution-link" href="https://www.census.gov/programs-surveys/acs" target="_blank" rel="noopener">U.S. Census Bureau ACS 5-Year</a></div>`,
      )
      .addTo(map);
  });
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
