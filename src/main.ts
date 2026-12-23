import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";

import { Map as MlMap, NavigationControl, setWorkerUrl } from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import {
  BASEMAPS,
  DEFAULT_BASEMAP,
  loadBasemapStyle,
  registerBasemapLabels,
} from "./map/basemaps.ts";
import type { BasemapId } from "./map/basemaps.ts";
import { DISTRICTS } from "./map/districts.ts";
import {
  ensureDistrictSource,
  setDistrictVisible,
} from "./map/layers.ts";
import { POIS } from "./map/pois.ts";
import { ensurePOISource, setPOIVisible } from "./map/pois.ts";
import {
  METRICS,
  ensureDemographicsSource,
  setDemographicMetric,
} from "./map/demographics.ts";
import {
  ETHNICITY_LAYERS,
  ensureEthnicityCentroidsSource,
  setEthnicityLayerVisible,
} from "./map/ethnicityLayers.ts";
import {
  HEATMAPS,
  ensureHeatmapSource,
  setHeatmapVisible,
} from "./map/heatmaps.ts";
import { mountLayerPanel } from "./ui/layerPanel.ts";
import { mountSearch } from "./ui/search.ts";
import { FILTERS, mountEventFilter } from "./ui/eventFilter.ts";
import type { EventFilterHandle } from "./ui/eventFilter.ts";
import {
  debounce,
  parseHash,
  writeHash,
  emptyState,
} from "./state/urlState.ts";
import type { AppState } from "./state/urlState.ts";
import { STATION_ICON, stationIcon } from "./map/basemap-style.ts";
import { setLabelOccluder } from "./map/dynamicLabels.ts";
import { mountReport } from "./report/report.ts";
import type { ReportHandle } from "./report/report.ts";

// MapLibre 6 locates its worker next to its own module, which Vite moves when
// bundling; point it at the worker file Vite emits instead.
setWorkerUrl(maplibreWorkerUrl);

// Opening view: all five boroughs
const NYC_CENTER: [number, number] = [-73.9796, 40.7033];
const NYC_ZOOM = 10.17;

const initialState = parseHash(window.location.hash);
const initialBasemapDef =
  BASEMAPS.find((b) => b.id === initialState.basemap) ??
  BASEMAPS.find((b) => b.id === DEFAULT_BASEMAP)!;

const initialStyle = await loadBasemapStyle(initialBasemapDef);

const map = new MlMap({
  container: "map",
  style: initialStyle,
  center: initialState.center ?? NYC_CENTER,
  zoom: initialState.zoom ?? NYC_ZOOM,
  minZoom: 9,
  maxZoom: 18,
});

const navControl = new NavigationControl({ visualizePitch: false });

// Register the subway station icon whenever the style (re)loads.
map.on("style.load", () => {
  if (!map.hasImage(STATION_ICON)) {
    map.addImage(STATION_ICON, stationIcon(), { pixelRatio: 2 });
  }
  registerBasemapLabels(map);
});

// Seed active layers from the URL before the panel mounts, so their
// checkboxes and swatches render checked; applyInitialLayers loads them.
const state: AppState = {
  ...emptyState(),
  basemap: initialBasemapDef.id,
  districts: new Set([...initialState.districts].filter((id) => DISTRICTS.some((d) => d.id === id))),
  pois: new Set([...initialState.pois].filter((id) => POIS.some((p) => p.id === id))),
  ethnicities: new Set(initialState.ethnicities),
  heatmaps: new Set(initialState.heatmaps),
};

function snapshotState(): AppState {
  const c = map.getCenter();
  return {
    zoom: map.getZoom(),
    center: [c.lng, c.lat],
    basemap: state.basemap,
    districts: state.districts,
    pois: state.pois,
    heatmaps: state.heatmaps,
    metric: state.metric,
    ethnicities: state.ethnicities,
    // Only for layers that are on, so a link never carries a filter for a hidden layer
    filters: Object.assign({}, ...eventFilters.filter((f) => state.pois.has(f.layer)).map((f) => f.params())),
  };
}

const persist = debounce(() => writeHash(snapshotState()), 250);

let eventFilters: EventFilterHandle[] = [];
let report: ReportHandle | null = null;

// A layer or filter changed: update the link, and the area report if one is open
const onLayersChange = () => {
  persist();
  report?.refresh();
};

map.on("moveend", persist);

// Re-add all active overlay layers after a style swap.
async function restoreOverlays() {
  for (const id of state.districts) {
    const def = DISTRICTS.find((d) => d.id === id);
    if (!def) continue;
    await ensureDistrictSource(map, def);
    setDistrictVisible(map, def, true);
  }
  for (const id of state.pois) {
    const def = POIS.find((p) => p.id === id);
    if (!def) continue;
    await ensurePOISource(map, def);
    setPOIVisible(map, def, true);
  }
  if (state.metric) {
    const m = METRICS.find((x) => x.id === state.metric);
    if (m) {
      await ensureDemographicsSource(map, m);
      setDemographicMetric(map, m);
    }
  }
  if (state.ethnicities.size > 0) {
    await ensureEthnicityCentroidsSource(map);
    for (const id of state.ethnicities) {
      const def = ETHNICITY_LAYERS.find((l) => l.id === id);
      if (!def) continue;
      setEthnicityLayerVisible(map, def, true);
    }
  }
  for (const id of state.heatmaps) {
    const def = HEATMAPS.find((h) => h.id === id);
    if (!def) continue;
    await ensureHeatmapSource(map, def);
    setHeatmapVisible(map, def, true);
  }
}

async function setBasemap(id: BasemapId) {
  const def = BASEMAPS.find((b) => b.id === id);
  if (!def) return;
  state.basemap = id;

  const newStyle = await loadBasemapStyle(def);
  // A full reload, not a diff: a diff removes the overlay layers without firing
  // "style.load", so they would never be restored
  map.setStyle(newStyle, { diff: false });

  // Wait for the new style to be fully applied before restoring overlays.
  map.once("style.load", () => {
    void restoreOverlays();
    persist();
  });
}

function mountPanel() {
  const panel = document.getElementById("panel");
  if (!panel) return;
  mountLayerPanel(panel, {
    map,
    onBasemapChange: (id) => void setBasemap(id),
    initialBasemap: state.basemap ?? DEFAULT_BASEMAP,
    activeDistricts: state.districts,
    activePOIs: state.pois,
    activeHeatmaps: state.heatmaps,
    activeEthnicities: state.ethnicities,
    onChange: onLayersChange,
    initialMetric: initialState.metric,
    initialEthnicities: initialState.ethnicities,
    // Phones start with the menu rolled up to its title bar
    startRolled: window.matchMedia("(max-width: 640px)").matches,
  });
}

async function applyInitialLayers() {
  // Districts
  for (const id of initialState.districts) {
    const def = DISTRICTS.find((d) => d.id === id);
    if (!def) continue;
    state.districts.add(id);
    await ensureDistrictSource(map, def);
    setDistrictVisible(map, def, true);
  }
  // POIs
  for (const id of initialState.pois) {
    const def = POIS.find((p) => p.id === id);
    if (!def) continue;
    state.pois.add(id);
    await ensurePOISource(map, def);
    setPOIVisible(map, def, true);
  }
  // Demographic metric
  if (initialState.metric) {
    const m = METRICS.find((x) => x.id === initialState.metric);
    if (m) {
      state.metric = m.id;
      await ensureDemographicsSource(map, m);
      setDemographicMetric(map, m);
    }
  }
  // Ethnicity layers
  if (initialState.ethnicities.size > 0) {
    await ensureEthnicityCentroidsSource(map);
    for (const id of initialState.ethnicities) {
      const def = ETHNICITY_LAYERS.find((l) => l.id === id);
      if (!def) continue;
      state.ethnicities.add(id);
      setEthnicityLayerVisible(map, def, true);
    }
  }
  // Heatmap layers
  for (const id of initialState.heatmaps) {
    const def = HEATMAPS.find((h) => h.id === id);
    if (!def) continue;
    state.heatmaps.add(id);
    await ensureHeatmapSource(map, def);
    setHeatmapVisible(map, def, true);
  }
}

mountPanel();
const panelEl = document.getElementById("panel");
if (panelEl) setLabelOccluder(map, panelEl);

const searchRoot = document.getElementById("search-root");
if (searchRoot) mountSearch(map, searchRoot);

// Before applyInitialLayers, so a shared link that turns a layer on shows its bar
const eventFilterRoot = document.getElementById("event-filter-root");
eventFilters = eventFilterRoot
  ? FILTERS.map((config) =>
    mountEventFilter(map, eventFilterRoot, config, { initial: initialState.filters, onChange: onLayersChange }))
  : [];

const reportHandle = mountReport({
  map,
  districts: state.districts,
  pois: state.pois,
  heatmaps: state.heatmaps,
  filterFor: (id) => eventFilters.find((f) => f.layer === id)?.matches,
});
report = reportHandle;

// Zoom and report buttons: bottom right, but on phones top right under the
// logo, as the event filter bars and search box fill the bottom of the screen
const phone = window.matchMedia("(max-width: 640px)");
function placeControls() {
  const corner = phone.matches ? "top-right" : "bottom-right";
  for (const c of [navControl, reportHandle.control]) if (map.hasControl(c)) map.removeControl(c);
  // MapLibre stacks a corner's controls outward from its edge: zoom buttons
  // nearest the edge, report buttons next
  map.addControl(navControl, corner);
  map.addControl(reportHandle.control, corner);
}
placeControls();
phone.addEventListener("change", placeControls);

// applyInitialLayers needs the style to be ready first.
map.once("style.load", () => void applyInitialLayers());

(window as unknown as { __map: MlMap; __state: AppState }).__map = map;
(window as unknown as { __map: MlMap; __state: AppState }).__state = state;
