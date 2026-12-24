/**
 * Viewport-aware polygon labels.
 *
 * MapLibre labels a polygon source once per clipped tile piece, which repeats
 * labels at high zoom, and drops a label entirely once its anchor leaves the
 * screen. Instead, each label layer here reads from a Point source that is
 * recomputed after every move: one point per named area, placed at the pole
 * of inaccessibility of the area's on-screen part. Areas cut off by the
 * screen edge are labelled only if an estimate of the label's box fits
 * inside the visible part.
 *
 * All geometry is held in Web Mercator units (0..1 world), so one pixel is
 * 1 / (512 * 2^zoom) in both axes. Rotation and pitch are approximated by the
 * viewport's enclosing bounds.
 */
import type { Map as MlMap, GeoJSONSource, ExpressionSpecification } from "maplibre-gl";
import polylabel from "polylabel";
import { clipPolygon } from "lineclip";

type Pt = [number, number];
type Ring = Pt[];
type BBox = [number, number, number, number];

type Part = {
  rings: Ring[];
  bbox: BBox;
  /** Area of the outer ring, in Mercator units² */
  size: number;
  // Pole of the whole part, computed lazily
  pole?: { pt: Pt; dist: number };
};

type Area = { props: GeoJSON.GeoJsonProperties; text: string; parts: Part[] };

export type ZoomStops = [number, number][];

export type DynamicLabelOptions = {
  /** Point source the label layer reads from */
  sourceId: string;
  /** Symbol layer whose visibility and minzoom gate updates */
  layerId: string;
  /** Polygon GeoJSON to label */
  url: string;
  /** Property that names an area; parts sharing a name get one label */
  nameKey: string;
  /** Extra properties that, with nameKey, identify one area when names repeat */
  groupBy?: string[];
  /** Which areas get a label at a given zoom (default: all) */
  include?: (props: GeoJSON.GeoJsonProperties, zoom: number) => boolean;
  /** The label string, matching the layer's text-field */
  text: (props: GeoJSON.GeoJsonProperties) => string;
  /** text-size stops, matching the layer's text-size */
  textSize: ZoomStops;
  /** text-max-width in ems, matching the layer */
  maxWidthEms: number;
  /**
   * Label every part of an area that the label fits inside (at least one, as
   * usual), and break a label that would spill over the area's edge into one
   * word per line when that fits. The text goes in each point's `labelText`
   * property, for the layer's text-field.
   */
  everyPart?: boolean;
};

type LabelSet = DynamicLabelOptions & { areas: Area[] };

// Average glyph advance and line height for Noto Sans Bold, in ems
const CHAR_EM = 0.6;
const LINE_EM = 1.2;
// Room left around the text box for the halo
const BOX_PAD_PX = 2;
// text-radial-offset of the label layers: how far a variable anchor shifts text off its point
const ANCHOR_OFFSET_EM = 0.6;

const TILE_SIZE = 512;

// ── public API ────────────────────────────────────────────────────────────────

/** Build a `text-size` expression from stops, for use with `textSize`. */
export function zoomStopsExpression(stops: ZoomStops): ExpressionSpecification {
  return ["interpolate", ["linear"], ["zoom"], ...stops.flat()] as ExpressionSpecification;
}

/**
 * Start keeping `opts.sourceId` filled with viewport-fitted label points.
 * Safe to call again after a style swap; the polygons are only parsed once.
 */
export async function registerDynamicLabels(
  map: MlMap,
  opts: DynamicLabelOptions,
): Promise<void> {
  const areas = await loadAreas(opts);
  setsFor(map).set(opts.layerId, { ...opts, areas });
  refreshDynamicLabels(map, opts.layerId);
}

/**
 * Keep labels out from under an element overlaid on the map (the layer menu).
 * Labels re-place themselves when the element resizes, e.g. rolls up.
 */
export function setLabelOccluder(map: MlMap, el: HTMLElement): void {
  occluders.set(map, el);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Debounced so an animated resize settles before labels move
  new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => refreshDynamicLabels(map), 120);
  }).observe(el);
}

/** Recompute labels now — call after changing a label layer's visibility. */
export function refreshDynamicLabels(map: MlMap, layerId?: string): void {
  const sets = setsFor(map);
  if (layerId) {
    const set = sets.get(layerId);
    if (set) update(map, set);
  } else {
    for (const set of sets.values()) update(map, set);
  }
}

// ── registry ──────────────────────────────────────────────────────────────────

const registries = new WeakMap<MlMap, Map<string, LabelSet>>();
const occluders = new WeakMap<MlMap, HTMLElement>();

function setsFor(map: MlMap): Map<string, LabelSet> {
  let sets = registries.get(map);
  if (!sets) {
    sets = new Map();
    registries.set(map, sets);
    map.on("moveend", () => refreshDynamicLabels(map));
    map.on("resize", () => refreshDynamicLabels(map));
  }
  return sets;
}

const areaCache = new Map<string, Promise<Area[]>>();

function loadAreas(opts: DynamicLabelOptions): Promise<Area[]> {
  const key = `${opts.url}|${[opts.nameKey, ...(opts.groupBy ?? [])].join(",")}`;
  let p = areaCache.get(key);
  if (!p) {
    p = fetch(opts.url)
      .then((r) => r.json() as Promise<GeoJSON.FeatureCollection>)
      .then((fc) => buildAreas(fc, opts));
    p.catch(() => areaCache.delete(key));
    areaCache.set(key, p);
  }
  return p;
}

function buildAreas(fc: GeoJSON.FeatureCollection, opts: DynamicLabelOptions): Area[] {
  const byName = new Map<string, Area>();
  for (const f of fc.features) {
    const geom = f.geometry as GeoJSON.Geometry | null;
    const name = f.properties?.[opts.nameKey] as string | null | undefined;
    if (!geom || !name) continue;
    const key = [name, ...(opts.groupBy ?? []).map((k) => f.properties?.[k] ?? "")].join("|");

    const polys =
      geom.type === "Polygon" ? [geom.coordinates] :
      geom.type === "MultiPolygon" ? geom.coordinates :
      [];
    if (!polys.length) continue;

    let area = byName.get(key);
    if (!area) {
      area = { props: f.properties, text: opts.text(f.properties), parts: [] };
      byName.set(key, area);
    }
    for (const poly of polys) {
      const rings = poly
        .map((ring) => ring.map(([lng, lat]) => toMercator(lng, lat)))
        .filter((ring) => ring.length >= 4);
      area.parts.push(...splitParts(rings));
    }
  }
  return [...byName.values()].filter((a) => a.parts.length);
}

/**
 * Sort a polygon's rings into separate parts by nesting. The ArcGIS GeoJSON
 * export sometimes returns a multi-part district as one Polygon with every
 * island as an extra ring, which would otherwise read as holes in the first.
 * A ring inside an odd number of others is a hole; the rest are outer rings.
 */
function splitParts(rings: Ring[]): Part[] {
  const sorted = rings
    .map((ring) => ({ ring, bbox: ringBBox(ring), size: Math.abs(signedArea(ring)) }))
    .sort((a, b) => b.size - a.size);
  const placed: { bbox: BBox; ring: Ring; depth: number; part?: Part }[] = [];
  const parts: Part[] = [];
  for (const r of sorted) {
    // Smallest ring already placed (so the innermost) that contains this one
    let parent: (typeof placed)[number] | undefined;
    for (let i = placed.length - 1; i >= 0; i--) {
      const p = placed[i];
      if (contains(p.bbox, r.bbox) && insidePolygon(r.ring[0], [p.ring])) {
        parent = p;
        break;
      }
    }
    const depth = parent ? parent.depth + 1 : 0;
    if (depth % 2 === 0) {
      const part: Part = { rings: [r.ring], bbox: r.bbox, size: r.size };
      parts.push(part);
      placed.push({ ...r, depth, part });
    } else {
      parent!.part!.rings.push(r.ring);
      placed.push({ ...r, depth });
    }
  }
  return parts;
}

function signedArea(ring: Ring): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    s += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  }
  return s / 2;
}

// ── per-move update ───────────────────────────────────────────────────────────

function update(map: MlMap, set: LabelSet): void {
  const src = map.getSource(set.sourceId) as GeoJSONSource | undefined;
  const layer = map.getLayer(set.layerId);
  if (!src || !layer) return;
  if (map.getLayoutProperty(set.layerId, "visibility") === "none") return;

  const zoom = map.getZoom();
  const features: GeoJSON.Feature[] = [];

  if (zoom >= (layer.minzoom ?? 0)) {
    const pxPerUnit = TILE_SIZE * 2 ** zoom;
    const b = map.getBounds();
    const [x0, y0] = toMercator(b.getWest(), b.getNorth());
    const [x1, y1] = toMercator(b.getEast(), b.getSouth());
    const view: BBox = [x0, y0, x1, y1];
    const occluder = occluderBBox(map, view, pxPerUnit);

    const fontPx = interpolateStops(set.textSize, zoom);
    const shift = (ANCHOR_OFFSET_EM * fontPx) / pxPerUnit;
    for (const area of set.areas) {
      if (set.include && !set.include(area.props, zoom)) continue;
      const [wPx, hPx] = labelBoxPx(area.text, fontPx, set.maxWidthEms);
      const w = wPx / pxPerUnit, h = hPx / pxPerUnit;
      // Keep the point far enough from the menu that a label shifted off it
      // by a variable anchor (e.g. text left of its point) still clears it
      const blocked = occluder && [occluder[0], occluder[1], occluder[2] + w + shift, occluder[3] + h + shift] as BBox;
      const regions = blocked ? subtractRect(view, blocked) : [view];
      const placed = set.everyPart
        ? placeEachPart(area, view, regions, blocked, pxPerUnit, fontPx, set.maxWidthEms)
        : [{ pt: placeLabel(area, view, regions, blocked, pxPerUnit, w, h), text: area.text }];
      for (const { pt, text } of placed) {
        if (!pt) continue;
        features.push({
          type: "Feature",
          properties: { ...area.props, labelText: text },
          geometry: { type: "Point", coordinates: fromMercator(pt) },
        });
      }
    }
  }

  src.setData({ type: "FeatureCollection", features });
}

/**
 * Best label point for one area in the current view, or null.
 *
 * A part entirely on screen is always labelled at its pole, as MapLibre would
 * (the label may overhang its edges). A part cut off by the screen edge is
 * labelled inside its visible piece if the label fits there; otherwise at the
 * part's own pole if that is on screen. Never fewer labels than MapLibre's
 * default placement, apart from collisions.
 */
function placeLabel(
  area: Area,
  view: BBox,
  regions: BBox[],
  occluder: BBox | null,
  pxPerUnit: number,
  w: number,
  h: number,
): Pt | null {
  let bestWhole: { pt: Pt; dist: number } | null = null;
  let bestClipped: { pt: Pt; dist: number; rings: Ring[]; part: Part } | null = null;

  for (const part of area.parts) {
    if (!intersects(part.bbox, view)) continue;

    if (regions.some((r) => contains(r, part.bbox))) {
      const pole = partPole(part);
      if (!bestWhole || pole.dist > bestWhole.dist) bestWhole = pole;
      continue;
    }
    // Cut off by the screen edge or the menu: try each uncovered region
    for (const region of regions) {
      if (!intersects(part.bbox, region)) continue;
      const rings = clipRings(part.rings, region);
      if (!rings.length) continue;
      const pole = poleOf(rings, 1 / pxPerUnit);
      if (!bestClipped || pole.dist > bestClipped.dist) bestClipped = { ...pole, rings, part };
    }
  }

  if (bestClipped && (!bestWhole || bestClipped.dist > bestWhole.dist)) {
    const fits = bestClipped.dist >= h / 2 && boxFits(bestClipped.pt, w, h, bestClipped.rings);
    if (fits) return bestClipped.pt;
    const own = partPole(bestClipped.part).pt;
    if (inBBox(own, view) && !(occluder && boxOverlaps(own, w, h, occluder))) return own;
  }
  return bestWhole?.pt ?? null;
}

// A part this share of the area's largest part, or this big, is labelled even when the label overhangs it
const MAJOR_PART = 0.15;
// 2.5 km² at NYC's latitude, in Mercator units² (1 km ≈ 1 / 30,370 units there)
const MAJOR_PART_UNITS2 = 2.5 / 30370 ** 2;

/**
 * A label point for each part of the area, in view, that the label fits
 * inside: on one line if it fits, else one word per line. Major parts are
 * labelled (wrapped) even when neither fits; small islands only when it fits.
 * If no part is labelled, the area still gets its one usual label, wrapped.
 */
function placeEachPart(
  area: Area,
  view: BBox,
  regions: BBox[],
  occluder: BBox | null,
  pxPerUnit: number,
  fontPx: number,
  maxWidthEms: number,
): { pt: Pt | null; text: string }[] {
  const texts = [area.text];
  const wrapped = area.text.split(/\s+/).filter(Boolean).join("\n");
  if (wrapped !== area.text) texts.push(wrapped);
  const boxes = texts.map((t) => labelBoxPx(t, fontPx, maxWidthEms).map((v) => v / pxPerUnit) as [number, number]);
  const minW = Math.min(...boxes.map((b) => b[0]));
  const minH = Math.min(...boxes.map((b) => b[1]));

  const largest = Math.max(...area.parts.map((p) => p.size));
  const out: { pt: Pt; text: string }[] = [];
  for (const part of area.parts) {
    if (!intersects(part.bbox, view)) continue;
    const major = part.size >= MAJOR_PART * largest || part.size >= MAJOR_PART_UNITS2;
    // Too small for any version of the label
    if (!major && (part.bbox[2] - part.bbox[0] < minW || part.bbox[3] - part.bbox[1] < minH)) continue;

    let best: { pt: Pt; dist: number; rings: Ring[] } | null = null;
    if (regions.some((r) => contains(r, part.bbox))) {
      best = { ...partPole(part), rings: part.rings };
    } else {
      for (const region of regions) {
        if (!intersects(part.bbox, region)) continue;
        const rings = clipRings(part.rings, region);
        if (!rings.length) continue;
        const pole = poleOf(rings, 1 / pxPerUnit);
        if (!best || pole.dist > best.dist) best = { ...pole, rings };
      }
    }
    if (!best) continue;
    const i = boxes.findIndex(([w, h]) => best.dist >= Math.min(w, h) / 2 && boxFits(best.pt, w, h, best.rings));
    if (i >= 0) out.push({ pt: best.pt, text: texts[i] });
    else if (major && !(occluder && boxOverlaps(best.pt, ...boxes[boxes.length - 1], occluder))) {
      out.push({ pt: best.pt, text: texts[texts.length - 1] });
    }
  }
  if (out.length) return out;
  const [w, h] = boxes[boxes.length - 1];
  return [{ pt: placeLabel(area, view, regions, occluder, pxPerUnit, w, h), text: texts[texts.length - 1] }];
}

/** The occluding element's screen rect in Mercator units, clamped to the view. */
function occluderBBox(map: MlMap, view: BBox, pxPerUnit: number): BBox | null {
  const el = occluders.get(map);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const c = map.getCanvas().getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  const box: BBox = [
    Math.max(view[0], view[0] + (r.left - c.left) / pxPerUnit),
    Math.max(view[1], view[1] + (r.top - c.top) / pxPerUnit),
    Math.min(view[2], view[0] + (r.right - c.left) / pxPerUnit),
    Math.min(view[3], view[1] + (r.bottom - c.top) / pxPerUnit),
  ];
  return box[0] < box[2] && box[1] < box[3] ? box : null;
}

/**
 * The view minus a rectangle, as up to four rectangles. The full-height strip
 * right of the rectangle stays whole, since the menu sits at the left.
 */
function subtractRect(view: BBox, o: BBox): BBox[] {
  const [vx0, vy0, vx1, vy1] = view;
  const [ox0, oy0, ox1, oy1] = o;
  const rects: BBox[] = [
    [ox1, vy0, vx1, vy1], // right of it, full height
    [vx0, oy1, ox1, vy1], // below it
    [vx0, vy0, ox1, oy0], // above it
    [vx0, oy0, ox0, oy1], // left of it
  ];
  return rects.filter(([x0, y0, x1, y1]) => x1 > x0 && y1 > y0);
}

function boxOverlaps([x, y]: Pt, w: number, h: number, b: BBox): boolean {
  return x - w / 2 < b[2] && x + w / 2 > b[0] && y - h / 2 < b[3] && y + h / 2 > b[1];
}

function partPole(part: Part): { pt: Pt; dist: number } {
  return part.pole ??= poleOf(part.rings, Math.min(part.bbox[2] - part.bbox[0], part.bbox[3] - part.bbox[1]) / 200);
}

function inBBox([x, y]: Pt, b: BBox): boolean {
  return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
}

// ── geometry helpers ──────────────────────────────────────────────────────────

function toMercator(lng: number, lat: number): Pt {
  const s = Math.sin((lat * Math.PI) / 180);
  return [(lng + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}

function fromMercator([x, y]: Pt): Pt {
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
  return [x * 360 - 180, lat];
}

function ringBBox(ring: Ring): BBox {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function intersects(a: BBox, b: BBox): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function contains(outer: BBox, inner: BBox): boolean {
  return inner[0] >= outer[0] && inner[2] <= outer[2] && inner[1] >= outer[1] && inner[3] <= outer[3];
}

/** Clip outer ring and holes to the view; empty if the outer ring vanishes. */
function clipRings(rings: Ring[], view: BBox): Ring[] {
  const out: Ring[] = [];
  for (let i = 0; i < rings.length; i++) {
    const clipped = clipPolygon(rings[i], view);
    if (clipped.length < 3) {
      if (i === 0) return [];
      continue;
    }
    out.push(clipped);
  }
  return out;
}

function poleOf(rings: Ring[], precision: number): { pt: Pt; dist: number } {
  const p = polylabel(rings, precision);
  return { pt: [p[0], p[1]], dist: p.distance };
}

/** Whether a w×h box centred on `c` lies inside the polygon (corners + edge midpoints). */
function boxFits(c: Pt, w: number, h: number, rings: Ring[]): boolean {
  const dx = w / 2, dy = h / 2;
  // Inscribed circle already covers the box
  if (Math.hypot(dx, dy) <= polyDist(c, rings)) return true;
  for (const [sx, sy] of [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]) {
    if (!insidePolygon([c[0] + sx * dx, c[1] + sy * dy], rings)) return false;
  }
  return true;
}

function insidePolygon([x, y]: Pt, rings: Ring[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

function polyDist([x, y]: Pt, rings: Ring[]): number {
  let min = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      min = Math.min(min, segDist(x, y, ring[j], ring[i]));
    }
  }
  return min;
}

function segDist(px: number, py: number, [ax, ay]: Pt, [bx, by]: Pt): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// ── label size estimate ───────────────────────────────────────────────────────

function interpolateStops(stops: ZoomStops, zoom: number): number {
  if (zoom <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [z1, v1] = stops[i];
    if (zoom <= z1) {
      const [z0, v0] = stops[i - 1];
      return v0 + ((v1 - v0) * (zoom - z0)) / (z1 - z0);
    }
  }
  return stops[stops.length - 1][1];
}

/** Approximate rendered [width, height] in px, word-wrapped like text-max-width; "\n" breaks a line. */
function labelBoxPx(text: string, fontPx: number, maxWidthEms: number): [number, number] {
  const maxChars = Math.max(1, Math.floor(maxWidthEms / CHAR_EM));
  const lines: number[] = [];
  for (const para of text.split("\n")) {
    let line = 0;
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? line + 1 + word.length : word.length;
      if (line && next > maxChars) {
        lines.push(line);
        line = word.length;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
  }
  const widest = Math.max(0, ...lines);
  return [
    widest * CHAR_EM * fontPx + 2 * BOX_PAD_PX,
    Math.max(1, lines.length) * LINE_EM * fontPx + 2 * BOX_PAD_PX,
  ];
}
