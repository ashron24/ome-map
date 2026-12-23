import type { Map as MlMap } from "maplibre-gl";
import { BASEMAPS, DEFAULT_BASEMAP } from "../map/basemaps.ts";
import type { BasemapId } from "../map/basemaps.ts";
import { dataUrl } from "../util/url.ts";
import { DISTRICTS } from "../map/districts.ts";
import type { DistrictDef } from "../map/districts.ts";
import {
  ensureDistrictSource,
  setDistrictVisible,
} from "../map/layers.ts";
import { POIS } from "../map/pois.ts";
import type { POIDef } from "../map/pois.ts";
import { ensurePOISource, setPOIVisible } from "../map/pois.ts";
import { HEATMAPS } from "../map/heatmaps.ts";
import type { HeatmapDef } from "../map/heatmaps.ts";
import { ensureHeatmapSource, setHeatmapVisible } from "../map/heatmaps.ts";
import { METRICS } from "../map/demographics.ts";
import type { DemographicMetric } from "../map/demographics.ts";
import {
  ensureDemographicsSource,
  setDemographicMetric,
} from "../map/demographics.ts";
import { ETHNICITY_LAYERS } from "../map/ethnicityLayers.ts";
import type { EthnicityLayer } from "../map/ethnicityLayers.ts";
import {
  ensureEthnicityCentroidsSource,
  setEthnicityLayerVisible,
} from "../map/ethnicityLayers.ts";

type PanelDeps = {
  map: MlMap;
  onBasemapChange: (id: BasemapId) => void;
  initialBasemap?: BasemapId;
  activeDistricts: Set<string>;
  activePOIs: Set<string>;
  activeHeatmaps: Set<string>;
  activeEthnicities: Set<string>;
  onChange?: () => void;
  initialMetric?: string;
  initialEthnicities?: Set<string>;
  /** Start with the menu rolled up under the title */
  startRolled?: boolean;
};

let onChangeCallback: (() => void) | undefined;

function notifyChange(): void {
  onChangeCallback?.();
}

export function mountLayerPanel(root: HTMLElement, deps: PanelDeps): void {
  const initialBasemap = deps.initialBasemap ?? DEFAULT_BASEMAP;
  const activeDistricts = deps.activeDistricts;
  const activePOIs = deps.activePOIs;
  const activeHeatmaps = deps.activeHeatmaps;
  const activeEthnicities = deps.activeEthnicities;
  onChangeCallback = deps.onChange;

  root.innerHTML = "";

  // Title is Pintazo lettering exported from Canva as SVG (the font itself
  // isn't licensed for web use). Previous text title used Union Gothic.
  const title = document.createElement("h1");
  const titleBtn = document.createElement("button");
  titleBtn.type = "button";
  titleBtn.className = "panel-title-btn";
  titleBtn.title = "Show or hide the layer menu";
  titleBtn.setAttribute("aria-controls", "panel-body");
  titleBtn.setAttribute("aria-expanded", "true");
  const titleImg = document.createElement("img");
  titleImg.src = dataUrl("ome-map-title.svg");
  titleImg.alt = "OME MAP";
  titleBtn.appendChild(titleImg);
  title.appendChild(titleBtn);
  root.appendChild(title);

  // Everything below the title rolls up when the title is clicked
  const body = document.createElement("div");
  body.id = "panel-body";
  body.className = "panel-body";
  const content = document.createElement("div");
  content.className = "panel-body-inner";
  body.appendChild(content);
  root.appendChild(body);
  const setRolled = (rolled: boolean) => {
    root.classList.toggle("panel-rolled", rolled);
    titleBtn.setAttribute("aria-expanded", String(!rolled));
  };
  setRolled(deps.startRolled ?? false);
  titleBtn.addEventListener("click", () => setRolled(!root.classList.contains("panel-rolled")));

  const subtitle = document.createElement("p");
  subtitle.className = "subtitle";
  subtitle.innerHTML =
    "Open-source rebuild of the CAU Outreach Map &mdash; public data only";
  content.appendChild(subtitle);

  content.appendChild(
    buildGroup({
      title: "Districts",
      collapsed: true,
      body: buildDistrictList(
        DISTRICTS,
        deps.map,
        activeDistricts,
      ),
    }),
  );

  const eventsBody = buildPOIList(
    POIS.filter((p) => p.group === "events"),
    deps.map,
    activePOIs,
  );
  eventsBody.appendChild(
    buildPOISubgroup("OME Canvass Results", POIS.filter((p) => p.group === "canvass"), deps.map, activePOIs),
  );
  content.appendChild(
    buildGroup({
      title: "Public Events & Outreach",
      collapsed: true,
      body: eventsBody,
    }),
  );

  content.appendChild(
    buildGroup({
      title: "Program Sites & Services",
      collapsed: true,
      body: buildPOIList(
        POIS.filter((p) => p.group === "sites"),
        deps.map,
        activePOIs,
      ),
    }),
  );

  content.appendChild(
    buildGroup({
      title: "Agency Code Enforcement",
      collapsed: true,
      body: buildHeatmapList(HEATMAPS, deps.map, activeHeatmaps),
    }),
  );

  content.appendChild(
    buildGroup({
      title: "Facilities & Infrastructure",
      collapsed: true,
      body: buildPOIList(
        POIS.filter((p) => p.group === "facilities"),
        deps.map,
        activePOIs,
      ),
    }),
  );

  const hasInitialEthnicity = (deps.initialEthnicities?.size ?? 0) > 0;
  content.appendChild(
    buildGroup({
      title: "Demographics",
      collapsed: !deps.initialMetric && !hasInitialEthnicity,
      body: buildDemographicsBody(deps.map, deps.initialMetric, activeEthnicities),
    }),
  );

  content.appendChild(
    buildGroup({
      title: "Basemap",
      collapsed: true,
      body: buildBasemapList(initialBasemap, deps.onBasemapChange),
    }),
  );
}

function buildGroup(opts: {
  title: string;
  collapsed: boolean;
  body: HTMLElement;
}): HTMLElement {
  const group = document.createElement("section");
  group.className = "group" + (opts.collapsed ? " collapsed" : "");

  const header = document.createElement("div");
  header.className = "group-header";
  header.innerHTML = `<h2>${opts.title}</h2><span class="caret">&#x25BC;</span>`;
  header.addEventListener("click", () => group.classList.toggle("collapsed"));

  const body = document.createElement("div");
  body.className = "group-body";
  body.appendChild(opts.body);

  group.appendChild(header);
  group.appendChild(body);
  return group;
}

function buildBasemapList(
  initial: BasemapId,
  onChange: (id: BasemapId) => void,
): HTMLElement {
  const list = document.createElement("div");
  // Default basemap first, the rest in definition order
  const ordered = [
    ...BASEMAPS.filter((b) => b.id === DEFAULT_BASEMAP),
    ...BASEMAPS.filter((b) => b.id !== DEFAULT_BASEMAP),
  ];
  for (const b of ordered) {
    const row = document.createElement("label");
    row.className = "layer-row";

    const input = document.createElement("input");
    input.type = "radio";
    input.name = "basemap";
    input.value = b.id;
    input.checked = b.id === initial;
    input.addEventListener("change", () => {
      if (input.checked) {
        onChange(b.id);
        notifyChange();
      }
    });

    const label = document.createElement("span");
    label.className = "layer-label";
    label.textContent = b.label;

    row.appendChild(input);
    row.appendChild(label);
    list.appendChild(row);
  }
  return list;
}

function buildDistrictList(
  defs: DistrictDef[],
  map: MlMap,
  active: Set<string>,
): HTMLElement {
  const list = document.createElement("div");
  for (const d of defs) {
    list.appendChild(buildDistrictRow(d, map, active));
  }
  return list;
}

function buildDistrictRow(
  def: DistrictDef,
  map: MlMap,
  active: Set<string>,
): HTMLElement {
  const row = document.createElement("label");
  row.className = "layer-row";

  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = active.has(def.id);

  const swatch = document.createElement("span");
  swatch.className = "swatch line" + (def.dash ? " dashed" : "");
  if (!def.dash) swatch.style.background = def.color;
  swatch.style.color = def.color;
  swatch.style.borderColor = def.color;

  const label = document.createElement("span");
  label.className = "layer-label";
  label.textContent = def.label;

  input.addEventListener("change", async () => {
    if (input.checked) {
      active.add(def.id);
      await ensureDistrictSource(map, def);
      setDistrictVisible(map, def, true);
    } else {
      active.delete(def.id);
      setDistrictVisible(map, def, false);
    }
    notifyChange();
  });

  row.appendChild(input);
  row.appendChild(swatch);
  row.appendChild(label);
  return row;
}

function buildPOIList(
  defs: POIDef[],
  map: MlMap,
  active: Set<string>,
): HTMLElement {
  const list = document.createElement("div");
  const stationsDef = defs.find((d) => d.id === "subway-stations");
  const linesDef = defs.find((d) => d.id === "subway-lines");
  for (const d of defs) {
    if (d.id === "subway-lines") continue; // rendered inside combined Subways row
    if (d.id === "subway-stations" && stationsDef && linesDef) {
      list.appendChild(buildSubwaysRow(map, active, stationsDef, linesDef));
      continue;
    }
    list.appendChild(buildPOIRow(d, map, active));
  }
  return list;
}

/**
 * A nested set of layers with one toggle for the whole set: checking it turns
 * every layer on, unchecking turns them all off. Each layer keeps its own toggle;
 * the set's toggle shows checked when all are on and a dash when only some are.
 */
function buildPOISubgroup(
  title: string,
  defs: POIDef[],
  map: MlMap,
  active: Set<string>,
): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = "layer-subgroup";

  const row = document.createElement("label");
  row.className = "layer-row";
  const input = document.createElement("input");
  input.type = "checkbox";
  const label = document.createElement("span");
  label.className = "layer-label";
  label.textContent = title;
  row.appendChild(input);
  row.appendChild(label);

  const children = document.createElement("div");
  children.className = "layer-subgroup-items";
  for (const d of defs) children.appendChild(buildPOIRow(d, map, active));

  // One checkbox per layer row (legends have none)
  const childInputs = () => [...children.querySelectorAll<HTMLInputElement>("input[type=checkbox]")];
  const sync = () => {
    const on = childInputs().filter((el) => el.checked).length;
    input.checked = on > 0 && on === defs.length;
    input.indeterminate = on > 0 && on < defs.length;
  };
  sync();

  // Turn every layer on or off through its own toggle, so its legend and the link follow
  input.addEventListener("change", () => {
    for (const el of childInputs()) {
      if (el.checked === input.checked) continue;
      el.checked = input.checked;
      el.dispatchEvent(new Event("change"));
    }
    sync();
  });
  children.addEventListener("change", (e) => {
    if (e.target !== input) sync();
  });

  wrapper.appendChild(row);
  wrapper.appendChild(children);
  return wrapper;
}

function buildPOIRow(
  def: POIDef,
  map: MlMap,
  active: Set<string>,
): HTMLElement {
  const row = document.createElement("label");
  row.className = "layer-row";

  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = active.has(def.id);

  const label = document.createElement("span");
  label.className = "layer-label";
  label.textContent = def.label;

  if (def.legend) {
    const legend = buildPOILegend(def.legend, def.iconTint && def.icon ? dataUrl(def.icon) : undefined);
    legend.style.display = input.checked ? "block" : "none";

    input.addEventListener("change", async () => {
      if (input.checked) {
        active.add(def.id);
        await ensurePOISource(map, def);
        setPOIVisible(map, def, true);
        legend.style.display = "block";
      } else {
        active.delete(def.id);
        setPOIVisible(map, def, false);
        legend.style.display = "none";
      }
      notifyChange();
    });

    row.appendChild(input);
    row.appendChild(label);
    const wrapper = document.createElement("div");
    wrapper.appendChild(row);
    wrapper.appendChild(legend);
    return wrapper;
  }

  let swatch: HTMLElement;
  if (def.icon) {
    const img = document.createElement("img");
    img.src = dataUrl(def.icon);
    img.alt = "";
    img.className = "swatch icon";
    swatch = img;
  } else {
    swatch = document.createElement("span");
    swatch.className = "swatch " + swatchClass(def);
    swatch.style.background = def.color;
    swatch.style.color = def.color;
    swatch.style.borderColor = def.color;
    if (def.fillOpacity === 0) swatch.classList.add("outline");
  }
  swatch.style.display = input.checked ? "" : "none";

  input.addEventListener("change", async () => {
    if (input.checked) {
      active.add(def.id);
      await ensurePOISource(map, def);
      setPOIVisible(map, def, true);
      swatch.style.display = "";
    } else {
      active.delete(def.id);
      setPOIVisible(map, def, false);
      swatch.style.display = "none";
    }
    notifyChange();
  });

  row.appendChild(input);
  row.appendChild(swatch);
  row.appendChild(label);
  return row;
}

function buildSubwaysRow(
  map: MlMap,
  active: Set<string>,
  stationsDef: POIDef,
  linesDef: POIDef,
): HTMLElement {
  const isActive = active.has("subway-stations") || active.has("subway-lines");

  const row = document.createElement("label");
  row.className = "layer-row";

  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = isActive;

  const label = document.createElement("span");
  label.className = "layer-label";
  label.textContent = "Subways";

  row.appendChild(input);
  row.appendChild(label);

  // Sub-legend: line swatch + dot swatch
  const subLegend = document.createElement("div");
  subLegend.className = "poi-legend";
  subLegend.style.display = isActive ? "block" : "none";

  const lineRow = document.createElement("div");
  lineRow.className = "poi-legend-row";
  const lineSwatch = document.createElement("span");
  lineSwatch.className = "swatch line";
  lineSwatch.style.background = "#0039A6";
  lineSwatch.style.color = "#0039A6";
  const lineLabel = document.createElement("span");
  lineLabel.className = "poi-legend-label";
  lineLabel.textContent = "Lines";
  lineRow.appendChild(lineSwatch);
  lineRow.appendChild(lineLabel);

  const stationRow = document.createElement("div");
  stationRow.className = "poi-legend-row";
  const stationSwatch = document.createElement("span");
  stationSwatch.className = "swatch dot";
  stationSwatch.style.background = "#888888";
  stationSwatch.style.borderColor = "#0039A6";
  const stationLabel = document.createElement("span");
  stationLabel.className = "poi-legend-label";
  stationLabel.textContent = "Stations";
  stationRow.appendChild(stationSwatch);
  stationRow.appendChild(stationLabel);

  subLegend.appendChild(lineRow);
  subLegend.appendChild(stationRow);

  input.addEventListener("change", async () => {
    if (input.checked) {
      active.add("subway-stations");
      active.add("subway-lines");
      await ensurePOISource(map, stationsDef);
      await ensurePOISource(map, linesDef);
      // Ensure station dots and labels render above the lines layer
      try { map.moveLayer("poi-subway-stations-point"); } catch (_) {}
      try { map.moveLayer("poi-subway-stations-station-label"); } catch (_) {}
      setPOIVisible(map, stationsDef, true);
      setPOIVisible(map, linesDef, true);
      subLegend.style.display = "block";
    } else {
      active.delete("subway-stations");
      active.delete("subway-lines");
      setPOIVisible(map, stationsDef, false);
      setPOIVisible(map, linesDef, false);
      subLegend.style.display = "none";
    }
    notifyChange();
  });

  const wrapper = document.createElement("div");
  wrapper.appendChild(row);
  wrapper.appendChild(subLegend);
  return wrapper;
}

/** Category legend; with `iconUrl`, each entry shows the icon in its category color. */
function buildPOILegend(items: { label: string; color: string; icon?: string; size?: number }[], iconUrl?: string): HTMLElement {
  const container = document.createElement("div");
  container.className = "poi-legend";
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "poi-legend-row";
    let dot: HTMLElement = document.createElement("span");
    if (item.icon) {
      const img = document.createElement("img");
      img.src = dataUrl(item.icon);
      img.alt = "";
      img.className = "swatch icon";
      dot = img;
    } else if (item.size) {
      // Graduated symbol key: the circle at its map size, centered in a column as wide as the largest
      const box = document.createElement("span");
      box.className = "swatch-size-box";
      box.style.width = `${Math.max(...items.map((i) => i.size ?? 0))}px`;
      const circle = document.createElement("span");
      circle.className = "swatch-size";
      circle.style.width = circle.style.height = `${item.size}px`;
      circle.style.background = item.color;
      box.appendChild(circle);
      dot = box;
    } else if (iconUrl) {
      dot.className = "swatch icon-tinted";
      dot.style.setProperty("--icon", `url("${iconUrl}")`);
      dot.style.background = item.color;
    } else {
      dot.className = "swatch dot";
      dot.style.background = item.color;
      dot.style.borderColor = item.color;
    }
    const lbl = document.createElement("span");
    lbl.className = "poi-legend-label";
    lbl.textContent = item.label;
    row.appendChild(dot);
    row.appendChild(lbl);
    container.appendChild(row);
  }
  return container;
}

function swatchClass(def: POIDef): string {
  if (def.geomType === "line") return "line";
  if (def.geomType === "point") return "dot";
  return "poly";
}

function buildHeatmapList(defs: HeatmapDef[], map: MlMap, active: Set<string>): HTMLElement {
  const container = document.createElement("div");
  for (const def of defs) {
    const row = document.createElement("label");
    row.className = "layer-row";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = active.has(def.id);

    const swatch = document.createElement("span");
    swatch.className = "swatch ramp";
    swatch.style.background =
      "linear-gradient(to right, rgba(255,235,59,0.4), rgba(255,152,0,0.65), rgba(244,67,54,0.85), rgb(130,0,0))";

    const labelWrap = document.createElement("span");
    labelWrap.className = "layer-label";
    labelWrap.textContent = def.label;

    input.addEventListener("change", async () => {
      if (input.checked) {
        active.add(def.id);
        await ensureHeatmapSource(map, def);
        setHeatmapVisible(map, def, true);
      } else {
        active.delete(def.id);
        setHeatmapVisible(map, def, false);
      }
      notifyHeatmaps(active);
      notifyChange();
    });

    const note = document.createElement("p");
    note.className = "layer-note";
    note.innerHTML = def.description;

    row.appendChild(input);
    row.appendChild(swatch);
    row.appendChild(labelWrap);
    container.appendChild(row);
    container.appendChild(note);
  }
  return container;
}

function notifyHeatmaps(active: Set<string>): void {
  const w = window as unknown as { __state?: { heatmaps?: Set<string> } };
  if (w.__state) w.__state.heatmaps = active;
}

function buildEthnicitySection(map: MlMap, active: Set<string>): HTMLElement {
  const container = document.createElement("div");

  const note = document.createElement("p");
  note.className = "layer-note";
  note.textContent = "Circle area is proportional to population count per census tract. Arab, Turkish, and Albanian reflect self-reported ancestry (Census B04006).";
  container.appendChild(note);

  const sections: { label: string; group: EthnicityLayer["group"] }[] = [
    { label: "Hispanic / Latino", group: "hispanic" },
    { label: "Asian", group: "asian" },
    { label: "Arab / Turkish / Albanian", group: "other" },
  ];

  for (const section of sections) {
    const heading = document.createElement("div");
    heading.className = "ethnicity-subheading";
    heading.textContent = section.label;
    container.appendChild(heading);

    for (const d of ETHNICITY_LAYERS.filter((l) => l.group === section.group)) {
      container.appendChild(buildEthnicityRow(d, map, active));
    }
  }

  return container;
}

function buildEthnicityRow(
  def: EthnicityLayer,
  map: MlMap,
  active: Set<string>,
): HTMLElement {
  const row = document.createElement("label");
  row.className = "layer-row";

  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = active.has(def.id);

  const swatch = document.createElement("span");
  swatch.className = "swatch dot";
  swatch.style.background = def.color;
  swatch.style.borderColor = def.color;

  const label = document.createElement("span");
  label.className = "layer-label";
  label.textContent = def.label;

  input.addEventListener("change", async () => {
    if (input.checked) {
      active.add(def.id);
      await ensureEthnicityCentroidsSource(map);
      setEthnicityLayerVisible(map, def, true);
    } else {
      active.delete(def.id);
      setEthnicityLayerVisible(map, def, false);
    }
    notifyEthnicities(active);
    notifyChange();
  });

  row.appendChild(input);
  row.appendChild(swatch);
  row.appendChild(label);
  return row;
}

function notifyEthnicities(active: Set<string>): void {
  const w = window as unknown as { __state?: { ethnicities?: Set<string> } };
  if (w.__state) w.__state.ethnicities = active;
}

function buildDemographicsBody(
  map: MlMap,
  initialMetric: string | undefined,
  activeEthnicities: Set<string>,
): HTMLElement {
  const container = document.createElement("div");
  container.appendChild(buildDemographicsControls(map, initialMetric));
  const divider = document.createElement("div");
  divider.className = "ethnicity-heading";
  divider.textContent = "Ethnicity";
  divider.style.marginTop = "12px";
  container.appendChild(divider);
  container.appendChild(buildEthnicitySection(map, activeEthnicities));
  return container;
}

function buildDemographicsControls(
  map: MlMap,
  initialMetric: string | undefined,
): HTMLElement {
  const container = document.createElement("div");

  const noneRow = document.createElement("label");
  noneRow.className = "layer-row";
  const noneInput = document.createElement("input");
  noneInput.type = "radio";
  noneInput.name = "demographic-metric";
  noneInput.value = "";
  noneInput.checked = !initialMetric;
  const noneLabel = document.createElement("span");
  noneLabel.className = "layer-label";
  noneLabel.textContent = "None";
  noneRow.appendChild(noneInput);
  noneRow.appendChild(noneLabel);
  container.appendChild(noneRow);

  for (const metric of METRICS) {
    container.appendChild(buildMetricRow(metric, map, initialMetric === metric.id));
  }

  const legend = document.createElement("div");
  legend.id = "demographics-legend";
  legend.className = "demographics-legend";
  legend.style.display = "none";
  container.appendChild(legend);

  noneInput.addEventListener("change", () => {
    if (!noneInput.checked) return;
    setDemographicMetric(map, null);
    renderLegend(null);
    notifyMetric(null);
  });

  // If initialMetric is set, render its legend (the radio is already checked above)
  if (initialMetric) {
    const m = METRICS.find((mm) => mm.id === initialMetric);
    if (m) renderLegend(m);
  }

  return container;
}

function notifyMetric(metricId: string | null): void {
  // hook into urlState via window.__state mutation if available
  const w = window as unknown as { __state?: { metric?: string } };
  if (w.__state) {
    w.__state.metric = metricId ?? undefined;
  }
  notifyChange();
}

function buildMetricRow(
  metric: DemographicMetric,
  map: MlMap,
  initiallyChecked: boolean,
): HTMLElement {
  const row = document.createElement("label");
  row.className = "layer-row";

  const input = document.createElement("input");
  input.type = "radio";
  input.name = "demographic-metric";
  input.value = metric.id;
  input.checked = initiallyChecked;

  const ramp = document.createElement("span");
  ramp.className = "swatch ramp";
  ramp.style.background = `linear-gradient(to right, ${metric.colors.slice(1).join(", ")})`;

  const label = document.createElement("span");
  label.className = "layer-label";
  label.textContent = metric.label;

  input.addEventListener("change", async () => {
    if (!input.checked) return;
    await ensureDemographicsSource(map, metric);
    setDemographicMetric(map, metric);
    renderLegend(metric);
    notifyMetric(metric.id);
  });

  row.appendChild(input);
  row.appendChild(ramp);
  row.appendChild(label);
  return row;
}

function renderLegend(metric: DemographicMetric | null): void {
  const el = document.getElementById("demographics-legend");
  if (!el) return;
  if (!metric) {
    el.style.display = "none";
    el.innerHTML = "";
    return;
  }
  el.style.display = "block";
  const swatches = metric.colors
    .map((c, i) => {
      const lo = i === 0 ? null : metric.breaks[i - 1];
      const hi = i < metric.breaks.length ? metric.breaks[i] : null;
      const fmt = (v: number) =>
        metric.type === "currency"
          ? `$${(v / 1000).toFixed(0)}k`
          : `${v}%`;
      let labelText: string;
      if (lo === null) labelText = `< ${fmt(hi as number)}`;
      else if (hi === null) labelText = `≥ ${fmt(lo)}`;
      else labelText = `${fmt(lo)}–${fmt(hi)}`;
      const swatchStyle = c === "rgba(0,0,0,0)"
        ? "background: repeating-linear-gradient(45deg, #ddd 0 3px, #fff 3px 6px);"
        : `background: ${c};`;
      return `<div class="legend-row"><span class="legend-sw" style="${swatchStyle}"></span><span class="legend-label">${labelText}</span></div>`;
    })
    .join("");
  el.innerHTML = `<div class="legend-title">${metric.label}</div>${swatches}`;
}
