/**
 * Area report: pick an area on the map (click a district or other polygon, or
 * draw one), then a side panel lists what the layers that are on have in it,
 * with a CSV download. Two buttons next to the zoom controls start it.
 */
import type { GeoJSONSource, IControl, Map as MlMap, MapMouseEvent } from "maplibre-gl";
import { DISTRICTS } from "../map/districts.ts";
import { fillLayerId } from "../map/layers.ts";
import { POIS, poiFillLayerId } from "../map/pois.ts";
import { takeClicks } from "../map/interaction.ts";
import { dataUrl } from "../util/url.ts";
import type { Area, AreaGeom, BBox, Pt, ReportGroup } from "./compute.ts";

type Lib = typeof import("./compute.ts");
let libPromise: Promise<Lib> | null = null;
const lib = () => (libPromise ??= import("./compute.ts"));

export type ReportDeps = {
  map: MlMap;
  districts: Set<string>;
  pois: Set<string>;
  heatmaps: Set<string>;
  filterFor: (poiId: string) => ((p: Record<string, unknown>) => boolean) | undefined;
};

export type ReportHandle = {
  /** Recompute the open report, e.g. after a layer is turned on or off */
  refresh(): void;
  /** The map buttons, for the caller to place with the other controls */
  control: IControl;
};

/** name: the feature's (for file names); title: layer and feature, e.g. "Community Board BK 14" */
type Selection = { name: string; title: string; kind: string; geom: AreaGeom; area: Area; skipLayer?: string };

const AREA_SRC = "report-area";
const DRAW_SRC = "report-draw";
// Dark gray, so the outline doesn't blend with any layer's color
const AREA_COLOR = "#374151";
// Rows listed per layer in the panel; the CSV has them all
const MAX_ROWS = 300;

const SELECT_ICON =
  `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 5l7-2 8 4-1 9-7 5-6-6z" fill="${AREA_COLOR}" fill-opacity=".18" stroke="${AREA_COLOR}" stroke-width="1.6" stroke-linejoin="round"/><path d="M11 9l7.5 3.2-3.3 1.2 2.4 3.6-1.6 1-2.4-3.6-2.3 2.4z" fill="#222"/></svg>`;
const DRAW_ICON =
  `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 18L6 6l9-2 5 9-8 7z" fill="none" stroke="${AREA_COLOR}" stroke-width="1.6" stroke-dasharray="3 2" stroke-linejoin="round"/><g fill="#222"><circle cx="4" cy="18" r="2"/><circle cx="6" cy="6" r="2"/><circle cx="15" cy="4" r="2"/><circle cx="20" cy="13" r="2"/></g></svg>`;

export function mountReport(deps: ReportDeps): ReportHandle {
  const { map } = deps;
  let mode: "select" | "draw" | null = null;
  let selection: Selection | null = null;
  let groups: ReportGroup[] = [];
  let run = 0; // drops results of a report that was superseded
  const vertices: Pt[] = [];
  let cursor: Pt | null = null;

  // ── map controls ──────────────────────────────────────────────────────────

  const selectBtn = button(SELECT_ICON, "Report on an area: click a neighborhood, district or other area");
  const drawBtn = button(DRAW_ICON, "Report on an area you draw");
  selectBtn.addEventListener("click", () => setMode(mode === "select" ? null : "select"));
  drawBtn.addEventListener("click", () => setMode(mode === "draw" ? null : "draw"));

  let ctrlEl: HTMLElement | null = null;
  const control: IControl = {
    onAdd() {
      ctrlEl = document.createElement("div");
      ctrlEl.className = "maplibregl-ctrl maplibregl-ctrl-group report-ctrl";
      ctrlEl.append(selectBtn, drawBtn);
      return ctrlEl;
    },
    // Moved between corners when the screen crosses phone width
    onRemove() {
      ctrlEl?.remove();
      ctrlEl = null;
    },
  };

  // ── hint bar (what to do in the current mode) ─────────────────────────────

  const hint = document.createElement("div");
  hint.id = "report-hint";
  hint.hidden = true;
  hint.setAttribute("role", "status");
  const hintText = document.createElement("span");
  const finishBtn = textButton("Finish", () => void finishDrawing());
  const cancelBtn = textButton("Cancel", () => setMode(null));
  hint.append(hintText, finishBtn, cancelBtn);
  document.body.appendChild(hint);

  function showHint(text: string) {
    hintText.textContent = text;
    finishBtn.hidden = mode !== "draw";
    finishBtn.disabled = vertices.length < 3;
    hint.hidden = false;
  }

  // ── panel ─────────────────────────────────────────────────────────────────

  const panel = document.createElement("aside");
  panel.id = "report-panel";
  panel.setAttribute("aria-label", "Area report");
  panel.hidden = true;
  const head = document.createElement("div");
  head.className = "rp-head";
  const titleEl = document.createElement("div");
  titleEl.className = "rp-title";
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "rp-close";
  closeBtn.setAttribute("aria-label", "Close report");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", () => clearSelection());
  head.append(titleEl, closeBtn);
  const subEl = document.createElement("div");
  subEl.className = "rp-sub";
  const tools = document.createElement("div");
  tools.className = "rp-tools";
  const pdfBtn = textButton("Download PDF", () => void downloadPdf());
  const csvBtn = textButton("Download CSV", () => downloadCsv());
  const zoomBtn = textButton("Zoom to area", () => selection && fit(bboxOfGeom(selection.geom)));
  tools.append(pdfBtn, csvBtn, zoomBtn);
  const body = document.createElement("div");
  body.className = "rp-body";
  // Downloads and zoom sit under the list, at the bottom of the panel
  panel.append(head, subEl, body, tools);
  document.body.appendChild(panel);

  // ── map layers for the selected area and the drawing ──────────────────────

  function ensureLayers() {
    if (!map.getSource(AREA_SRC)) {
      map.addSource(AREA_SRC, { type: "geojson", data: emptyFc() });
      map.addLayer({ id: "report-area-fill", type: "fill", source: AREA_SRC, paint: { "fill-color": AREA_COLOR, "fill-opacity": 0.08 } });
      map.addLayer({
        id: "report-area-line", type: "line", source: AREA_SRC,
        paint: { "line-color": AREA_COLOR, "line-width": 3, "line-dasharray": [2, 1.5] },
        layout: { "line-join": "round" },
      });
    }
    if (!map.getSource(DRAW_SRC)) {
      map.addSource(DRAW_SRC, { type: "geojson", data: emptyFc() });
      map.addLayer({
        id: "report-draw-fill", type: "fill", source: DRAW_SRC, filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": AREA_COLOR, "fill-opacity": 0.1 },
      });
      map.addLayer({
        id: "report-draw-line", type: "line", source: DRAW_SRC, filter: ["==", ["geometry-type"], "LineString"],
        paint: { "line-color": AREA_COLOR, "line-width": 2.5 },
        layout: { "line-join": "round", "line-cap": "round" },
      });
      map.addLayer({
        id: "report-draw-points", type: "circle", source: DRAW_SRC, filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-radius": 5, "circle-color": "#fff", "circle-stroke-color": AREA_COLOR, "circle-stroke-width": 2 },
      });
    }
    drawArea();
    drawSketch();
  }
  if (map.isStyleLoaded()) ensureLayers();
  // A basemap change replaces the style and with it these layers; the other
  // overlays come back after this, so lift these above them once they have
  map.on("style.load", () => {
    ensureLayers();
    map.once("idle", () => raise([
      "report-area-fill", "report-area-line", "report-draw-fill", "report-draw-line", "report-draw-points",
    ]));
  });

  /** Keep the area and the sketch above layers turned on after them */
  function raise(ids: string[]) {
    for (const id of ids) if (map.getLayer(id)) map.moveLayer(id);
  }

  function drawArea() {
    raise(["report-area-fill", "report-area-line"]);
    (map.getSource(AREA_SRC) as GeoJSONSource | undefined)?.setData(
      selection ? { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: selection.geom }] } : emptyFc(),
    );
  }

  function drawSketch() {
    const pts = cursor && mode === "draw" ? [...vertices, cursor] : vertices;
    const features: GeoJSON.Feature[] = vertices.map((v) => ({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: v } }));
    if (pts.length >= 2) features.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: pts.length >= 3 ? [...pts, pts[0]] : pts } });
    if (pts.length >= 3) features.push({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...pts, pts[0]]] } });
    if (vertices.length <= 1) raise(["report-draw-fill", "report-draw-line", "report-draw-points"]);
    (map.getSource(DRAW_SRC) as GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features });
  }

  // ── modes ─────────────────────────────────────────────────────────────────

  /** `byMapClick`: a click on the map ended the mode (see takeClicks) */
  function setMode(next: "select" | "draw" | null, byMapClick = false) {
    if (mode === "draw") {
      vertices.length = 0;
      cursor = null;
      drawSketch();
      map.doubleClickZoom.enable();
    }
    mode = next;
    takeClicks(next !== null, byMapClick);
    selectBtn.classList.toggle("active", next === "select");
    drawBtn.classList.toggle("active", next === "draw");
    selectBtn.setAttribute("aria-pressed", String(next === "select"));
    drawBtn.setAttribute("aria-pressed", String(next === "draw"));
    map.getCanvas().style.cursor = next ? "crosshair" : "";
    if (next === "select") {
      showHint("Click a neighborhood, district or other area that's turned on");
    } else if (next === "draw") {
      map.doubleClickZoom.disable();
      showHint("Click to add corners; double-click or click the first corner to finish");
    } else {
      hint.hidden = true;
    }
  }

  document.addEventListener("keydown", (e) => {
    if (!mode) return;
    if (e.key === "Escape") setMode(null);
    else if (e.key === "Enter" && mode === "draw") void finishDrawing();
    else if (e.key === "Backspace" && mode === "draw" && vertices.length && !isTyping(e)) {
      vertices.pop();
      drawSketch();
      showHint(hintText.textContent ?? "");
    }
  });

  map.on("click", (e) => {
    if (mode === "select") void pickArea(e);
    else if (mode === "draw") addVertex(e);
  });

  map.on("mousemove", (e) => {
    if (mode === "select") {
      map.getCanvas().style.cursor = hitAreaLayer(e) ? "pointer" : "crosshair";
    } else if (mode === "draw") {
      map.getCanvas().style.cursor = "crosshair";
      cursor = [e.lngLat.lng, e.lngLat.lat];
      drawSketch();
    }
  });

  map.on("dblclick", (e) => {
    if (mode !== "draw") return;
    e.preventDefault();
    void finishDrawing();
  });

  // ── picking an area that's on the map ─────────────────────────────────────

  function areaLayers(): { layer: string; key: string }[] {
    const out: { layer: string; key: string }[] = [];
    for (const d of DISTRICTS) if (deps.districts.has(d.id)) out.push({ layer: fillLayerId(d.id), key: `district:${d.id}` });
    for (const p of POIS) if (p.geomType === "polygon" && deps.pois.has(p.id)) out.push({ layer: poiFillLayerId(p.id), key: `poi:${p.id}` });
    return out.filter((l) => map.getLayer(l.layer));
  }

  function hitAreaLayer(e: MapMouseEvent) {
    const layers = areaLayers();
    if (!layers.length) return null;
    const hit = map.queryRenderedFeatures(e.point, { layers: layers.map((l) => l.layer) })[0];
    return hit ? { feature: hit, key: layers.find((l) => l.layer === hit.layer.id)!.key } : null;
  }

  async function pickArea(e: MapMouseEvent) {
    const hit = hitAreaLayer(e);
    if (!hit) {
      showHint(areaLayers().length
        ? "No area there. Click inside one, or press Esc to cancel"
        : "Turn on an area layer first (e.g. Districts › Neighborhood), or draw an area");
      return;
    }
    setMode(null, true);
    const [kind, id] = hit.key.split(":");
    const district = kind === "district" ? DISTRICTS.find((d) => d.id === id) : undefined;
    const poi = kind === "poi" ? POIS.find((p) => p.id === id) : undefined;
    const url = district?.source ?? poi!.source;
    const props = (hit.feature.properties ?? {}) as Record<string, unknown>;
    const nameKey = district ? "nameCol" : poi!.popupFields[0]?.key;
    const name = String(props[nameKey] ?? "");
    const at: Pt = [e.lngLat.lng, e.lngLat.lat];

    // The map's copy of a feature is cut into tiles, so find the whole shape in its file
    const { loadGeoJSON, pointInGeom, makeArea } = await lib();
    const fc = await loadGeoJSON(url);
    const containing = fc.features.filter((f) =>
      (f.geometry?.type === "Polygon" || f.geometry?.type === "MultiPolygon") && pointInGeom(at, f.geometry));
    const f = containing.find((x) => String(x.properties?.[nameKey] ?? "") === name) ?? containing[0];
    if (!f) return;
    const geom = f.geometry as AreaGeom;
    const layerName = singular((district?.label ?? poi!.label).replace(/\s*\(.*\)$/, ""));
    select({
      name: district ? (district.labelPrefix ?? "") + name : name || poi!.label,
      title: areaTitle(district?.id, layerName, name),
      kind: district?.label ?? poi!.label,
      geom,
      area: makeArea(geom),
      skipLayer: hit.key,
    });
  }

  // ── drawing an area ───────────────────────────────────────────────────────

  function addVertex(e: MapMouseEvent) {
    const pt: Pt = [e.lngLat.lng, e.lngLat.lat];
    // Clicking the first corner closes the shape
    if (vertices.length >= 3) {
      const first = map.project(vertices[0]);
      if (Math.hypot(first.x - e.point.x, first.y - e.point.y) < 10) {
        void finishDrawing();
        return;
      }
    }
    // A double-click's two clicks land in the same spot: keep one corner
    const last = vertices.length ? map.project(vertices[vertices.length - 1]) : null;
    if (last && Math.hypot(last.x - e.point.x, last.y - e.point.y) < 4) return;
    vertices.push(pt);
    drawSketch();
    finishBtn.disabled = vertices.length < 3;
  }

  async function finishDrawing() {
    if (mode !== "draw" || vertices.length < 3) return;
    const ring = [...vertices];
    setMode(null, true);
    const { areaFromRing, makeArea } = await lib();
    const geom = areaFromRing(ring);
    if (!geom) return;
    select({ name: "Drawn area", title: "Drawn area", kind: "Drawn on the map", geom, area: makeArea(geom) });
  }

  // ── the report ────────────────────────────────────────────────────────────

  function select(s: Selection) {
    selection = s;
    drawArea();
    titleEl.textContent = `${s.title}: Data Summary`;
    // The title already names the layer; a drawn area says so here
    subEl.textContent = s.skipLayer ? formatArea(s.area.area) : `${s.kind} · ${formatArea(s.area.area)}`;
    panel.hidden = false;
    void compute();
  }

  function clearSelection() {
    selection = null;
    groups = [];
    run++;
    drawArea();
    panel.hidden = true;
  }

  async function compute() {
    if (!selection) return;
    const mine = ++run;
    const nothingOn = !deps.pois.size && !deps.heatmaps.size &&
      ![...deps.districts].some((id) => `district:${id}` !== selection!.skipLayer);
    if (nothingOn) {
      groups = [];
      body.replaceChildren(note("Turn on layers in the menu to list what's in this area. The report follows the layers that are on."));
      csvBtn.disabled = true;
      pdfBtn.disabled = true;
      return;
    }
    body.replaceChildren(note("Working…"));
    csvBtn.disabled = true;
    pdfBtn.disabled = true;
    const { buildReport } = await lib();
    const result = await buildReport({
      area: selection.area,
      districts: deps.districts,
      pois: deps.pois,
      heatmaps: deps.heatmaps,
      skipLayer: selection.skipLayer,
      filterFor: deps.filterFor,
    });
    if (mine !== run) return;
    groups = result;
    render();
  }

  function render() {
    body.replaceChildren();
    csvBtn.disabled = !groups.some((g) => g.rows.length);
    // A PDF of all-zero counts still says something about the area
    pdfBtn.disabled = groups.length === 0;
    for (const g of groups) {
      const det = document.createElement("details");
      det.className = "rp-group";
      // Every layer starts closed, so the report opens as a summary of counts
      det.open = false;
      const sum = document.createElement("summary");
      let sw: HTMLElement;
      if (g.icon) {
        sw = document.createElement("img");
        (sw as HTMLImageElement).src = dataUrl(g.icon);
        (sw as HTMLImageElement).alt = "";
        sw.className = "rp-swatch rp-swatch-icon";
      } else {
        sw = document.createElement("span");
        sw.className = `rp-swatch rp-swatch-${g.kind}`;
        sw.style.background = g.color;
      }
      const label = document.createElement("span");
      label.className = "rp-group-title";
      label.textContent = g.title;
      const count = document.createElement("span");
      count.className = "rp-count";
      count.textContent = g.badge ?? g.rows.length.toLocaleString("en-US");
      sum.append(sw, label, count);
      det.appendChild(sum);
      if (g.summary) det.appendChild(note(g.summary, "rp-summary"));
      if (!g.rows.length) det.appendChild(note("None in this area", "rp-none"));

      const list = document.createElement("ul");
      list.className = "rp-rows";
      for (const r of g.rows.slice(0, MAX_ROWS)) list.appendChild(rowEl(g, r));
      det.appendChild(list);
      if (g.rows.length > MAX_ROWS) {
        det.appendChild(note(`…and ${(g.rows.length - MAX_ROWS).toLocaleString("en-US")} more. The CSV has them all.`, "rp-more"));
      }
      body.appendChild(det);
    }
  }

  function rowEl(g: ReportGroup, r: ReportGroup["rows"][number]): HTMLElement {
    const li = document.createElement("li");
    li.className = "rp-row";
    const zoomable = !!(r.point || r.bbox);
    if (g.kind === "heatmap" || g.kind === "district") {
      // One line: name and its number(s)
      const name = document.createElement("span");
      name.className = "rp-row-title";
      name.textContent = r.cells[0]?.[1] ?? "";
      const val = document.createElement("span");
      val.className = "rp-row-value";
      val.textContent = r.cells.slice(1).map(([l, v]) => (g.kind === "district" ? `${v} ${l === "Share of Area" ? "of area" : "of district"}` : v)).join(" · ");
      li.classList.add("rp-row-inline");
      li.append(name, val);
    } else {
      // A totals row is all fields; a feature's first field is its title
      if (!g.totals) {
        const t = document.createElement("div");
        t.className = "rp-row-title";
        t.textContent = r.cells[0]?.[1] || "(unnamed)";
        li.appendChild(t);
      }
      for (const [l, v] of g.totals ? r.cells : r.cells.slice(1)) {
        if (!v) continue;
        const d = document.createElement("div");
        d.className = "rp-row-field";
        const b = document.createElement("span");
        b.className = "rp-field-label";
        b.textContent = `${l}: `;
        d.append(b, document.createTextNode(v));
        li.appendChild(d);
      }
    }
    if (zoomable) {
      li.classList.add("rp-zoomable");
      li.tabIndex = 0;
      li.title = g.totals ? "Zoom to these blocks" : "Zoom to it";
      const go = () => {
        if (r.point) map.flyTo({ center: r.point, zoom: Math.max(map.getZoom(), 16) });
        else if (r.bbox) fit(r.bbox);
      };
      li.addEventListener("click", go);
      li.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    }
    return li;
  }

  // ── CSV ───────────────────────────────────────────────────────────────────

  function downloadCsv() {
    if (!selection) return;
    const labels: string[] = [];
    for (const g of groups) for (const r of g.rows) for (const [l] of r.cells) if (!labels.includes(l)) labels.push(l);
    const header = ["Layer", ...labels, "Latitude", "Longitude"];
    const lines = [header];
    for (const g of groups) {
      for (const r of g.rows) {
        const m = new Map(r.cells);
        lines.push([
          g.title,
          ...labels.map((l) => m.get(l) ?? ""),
          r.point ? String(r.point[1]) : "",
          r.point ? String(r.point[0]) : "",
        ]);
      }
    }
    const csv = "﻿" + lines.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `ome-map-report-${slug(selection.name)}-${today()}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ── PDF ───────────────────────────────────────────────────────────────────

  async function downloadPdf() {
    if (!selection || !groups.length) return;
    const s = selection;
    pdfBtn.disabled = true;
    pdfBtn.textContent = "Making PDF…";
    try {
      const demographics = lib().then((l) => l.buildDemographics(s.area)).catch((err) => {
        console.warn("[report] no demographics:", err);
        return null;
      });
      const [{ buildPdf }, mapImage, logo, demo] = await Promise.all([import("./pdf.ts"), snapshotArea(s), loadLogo(), demographics]);
      const blob = buildPdf({
        logo: logo ?? undefined,
        demographics: demo ?? undefined,
        title: s.title,
        size: formatArea(s.area.area),
        map: mapImage ?? undefined,
        groups,
        link: window.location.href,
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `ome-map-report-${slug(s.name)}-${today()}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (err) {
      console.error("[report] PDF failed:", err);
      alert("Sorry, the PDF couldn't be made. The CSV download still works.");
    } finally {
      pdfBtn.textContent = "Download PDF";
      pdfBtn.disabled = !groups.length;
    }
  }

  /** The NYC Mayor's Office of Mass Engagement logo from the map's corner, as a data URL; null if it won't load */
  async function loadLogo(): Promise<string | null> {
    try {
      const res = await fetch(dataUrl("logo.jpeg"));
      if (!res.ok) return null;
      const blob = await res.blob();
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }

  /**
   * A picture of the map framing the area: move there, wait for the map to
   * finish drawing, copy the canvas, then go back to where the view was.
   */
  async function snapshotArea(s: Selection): Promise<{ dataUrl: string; width: number; height: number } | null> {
    const view = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
    const b = bboxOfGeom(s.geom);
    // Fade everything outside the area for the picture, so the area stands out
    const MASK = "report-snapshot-mask";
    const holes = (s.geom.type === "Polygon" ? [s.geom.coordinates] : s.geom.coordinates).map((p) => p[0]);
    map.addSource(MASK, {
      type: "geojson",
      data: { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], ...holes] } },
    });
    map.addLayer({ id: MASK, type: "fill", source: MASK, paint: { "fill-color": "#ffffff", "fill-opacity": 0.6 } }, "report-area-fill");
    try {
      map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 40, maxZoom: 17, animate: false });
      await new Promise<void>((resolve) => {
        const t = window.setTimeout(resolve, 8000); // don't wait forever on a slow tile
        map.once("idle", () => { window.clearTimeout(t); resolve(); });
      });
      // The canvas is only readable during a frame, so copy it in the next render
      const canvas = map.getCanvas();
      const dataUrl = await new Promise<string>((resolve) => {
        map.once("render", () => resolve(canvas.toDataURL("image/jpeg", 0.88)));
        map.triggerRepaint();
      });
      return { dataUrl, width: canvas.width, height: canvas.height };
    } catch (err) {
      console.warn("[report] map picture failed:", err);
      return null;
    } finally {
      if (map.getLayer(MASK)) map.removeLayer(MASK);
      if (map.getSource(MASK)) map.removeSource(MASK);
      map.jumpTo(view);
    }
  }

  function fit(b: BBox) {
    const pad = Math.min(80, window.innerWidth / 8);
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: pad, maxZoom: 17 });
  }

  let timer: number | undefined;
  return {
    control,
    refresh() {
      if (!selection) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void compute(), 300);
    },
  };
}

// ── helpers ─────────────────────────────────────────────────────────────────

function button(svg: string, title: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "report-btn";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.setAttribute("aria-pressed", "false");
  b.innerHTML = svg;
  return b;
}

/** The report's title for a picked shape: layer and feature, worded to suit some district types */
export function areaTitle(districtId: string | undefined, layerName: string, name: string): string {
  if (!name) return layerName;
  switch (districtId) {
    case "bmt": return `OME Borough Manager Turf: ${name}`;
    case "nta": return name;
    case "cc": case "sa": case "ss": case "nycongress": return `${layerName} District ${name}`;
    default: return `${layerName} ${name}`;
  }
}

/** "Parks" → "Park", "BIDs" → "BID"; "NYCHA" and "Health Center District" stay */
function singular(label: string): string {
  return /[^s]s$/.test(label) ? label.slice(0, -1) : label;
}

function textButton(text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  b.addEventListener("click", onClick);
  return b;
}

function note(text: string, cls = "rp-note"): HTMLElement {
  const p = document.createElement("p");
  p.className = cls;
  p.textContent = text;
  return p;
}

const emptyFc = (): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features: [] });

function bboxOfGeom(g: AreaGeom): BBox {
  const polys = (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as Pt[][][];
  const b: BBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of polys) for (const [x, y] of p[0]) {
    b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
  }
  return b;
}

/** Acres under a square mile, square miles above */
function formatArea(m2: number): string {
  const sqmi = m2 / 2_589_988;
  if (sqmi >= 1) return `${sqmi.toFixed(sqmi >= 10 ? 0 : 2)} sq mi`;
  const acres = m2 / 4046.86;
  return `${acres.toFixed(acres >= 10 ? 0 : 1)} acres`;
}

function csvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "area";
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
}
