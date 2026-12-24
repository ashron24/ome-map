/**
 * Geometry tests for the area report: which points, lines and polygons fall in
 * an area, in longitude/latitude. Overlap areas use polygon-clipping, loaded
 * with the report.
 */
import polygonClipping from "polygon-clipping";
import type { MultiPolygon as PcMultiPolygon } from "polygon-clipping";

export type Pt = [number, number];
export type BBox = [number, number, number, number]; // west, south, east, north
export type AreaGeom = GeoJSON.Polygon | GeoJSON.MultiPolygon;

/** An area to report on, with what the tests need precomputed */
export type Area = {
  geom: AreaGeom;
  /** Polygons as rings, outer ring first */
  polys: Pt[][][];
  bbox: BBox;
  /** Square meters, roughly */
  area: number;
};

export function makeArea(geom: AreaGeom): Area {
  const polys = polygonsOf(geom);
  return { geom, polys, bbox: bboxOfPolys(polys), area: polysArea(polys) };
}

export function polygonsOf(g: AreaGeom): Pt[][][] {
  return (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as Pt[][][];
}

function bboxOfPolys(polys: Pt[][][]): BBox {
  const b: BBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of polys) for (const [x, y] of p[0]) extend(b, x, y);
  return b;
}

function extend(b: BBox, x: number, y: number): void {
  if (x < b[0]) b[0] = x;
  if (y < b[1]) b[1] = y;
  if (x > b[2]) b[2] = x;
  if (y > b[3]) b[3] = y;
}

/** Bounding box of any geometry */
export function bboxOf(g: GeoJSON.Geometry): BBox {
  const b: BBox = [Infinity, Infinity, -Infinity, -Infinity];
  const walk = (c: unknown): void => {
    if (typeof (c as number[])[0] === "number") extend(b, (c as Pt)[0], (c as Pt)[1]);
    else for (const x of c as unknown[]) walk(x);
  };
  if (g.type === "GeometryCollection") for (const x of g.geometries) {
    const gb = bboxOf(x);
    extend(b, gb[0], gb[1]);
    extend(b, gb[2], gb[3]);
  }
  else walk(g.coordinates);
  return b;
}

export const bboxesTouch = (a: BBox, b: BBox) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const inBBox = (b: BBox, [x, y]: Pt) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];

function inRing([x, y]: Pt, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inPolys(pt: Pt, polys: Pt[][][]): boolean {
  return polys.some((p) => inRing(pt, p[0]) && !p.slice(1).some((h) => inRing(pt, h)));
}

export function pointInArea(pt: Pt, a: Area): boolean {
  return inBBox(a.bbox, pt) && inPolys(pt, a.polys);
}

export function pointInGeom(pt: Pt, g: AreaGeom): boolean {
  return inPolys(pt, polygonsOf(g));
}

/** Whether segments p1–p2 and p3–p4 cross */
function segmentsCross(p1: Pt, p2: Pt, p3: Pt, p4: Pt): boolean {
  const d = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}

/** Whether a line (or multi-line) has any part inside the area */
export function lineInArea(g: GeoJSON.LineString | GeoJSON.MultiLineString, a: Area): boolean {
  const lines = (g.type === "LineString" ? [g.coordinates] : g.coordinates) as Pt[][];
  for (const line of lines) {
    if (line.some((pt) => pointInArea(pt, a))) return true;
    // A line can cross the area with no vertex inside it
    for (let i = 1; i < line.length; i++) {
      const s0 = line[i - 1], s1 = line[i];
      const sb: BBox = [Math.min(s0[0], s1[0]), Math.min(s0[1], s1[1]), Math.max(s0[0], s1[0]), Math.max(s0[1], s1[1])];
      if (!bboxesTouch(sb, a.bbox)) continue;
      for (const p of a.polys) for (const ring of p) {
        for (let k = 1; k < ring.length; k++) if (segmentsCross(s0, s1, ring[k - 1], ring[k])) return true;
      }
    }
  }
  return false;
}

// Square meters per square degree near NYC (latitude ~40.7°)
const M_PER_DEG_LAT = 111_132;
const M_PER_DEG_LNG = 111_320 * Math.cos((40.7 * Math.PI) / 180);

function ringArea(ring: Pt[]): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return Math.abs(s / 2) * M_PER_DEG_LAT * M_PER_DEG_LNG;
}

function polysArea(polys: Pt[][][]): number {
  return polys.reduce((t, p) => t + ringArea(p[0]) - p.slice(1).reduce((h, r) => h + ringArea(r), 0), 0);
}

export function geomArea(g: AreaGeom): number {
  return polysArea(polygonsOf(g));
}

/**
 * Area (m²) a polygon shares with the area; null if the clipping library
 * fails on the shapes, which it can for broken geometry.
 */
export function overlapArea(g: AreaGeom, a: Area): number | null {
  try {
    const out = polygonClipping.intersection(
      polygonsOf(g) as unknown as PcMultiPolygon,
      a.polys as unknown as PcMultiPolygon,
    );
    return polysArea(out as unknown as Pt[][][]);
  } catch (err) {
    console.warn("[report] polygon overlap failed:", err);
    return null;
  }
}

/**
 * The part of a polygon inside the area, as an area of its own; null when
 * they don't overlap or the clipping library fails on the shapes.
 */
export function intersection(g: AreaGeom, a: Area): Area | null {
  try {
    const out = polygonClipping.intersection(
      polygonsOf(g) as unknown as PcMultiPolygon,
      a.polys as unknown as PcMultiPolygon,
    ) as unknown as Pt[][][];
    if (!out.length) return null;
    return makeArea({ type: "MultiPolygon", coordinates: out });
  } catch (err) {
    console.warn("[report] polygon intersection failed:", err);
    return null;
  }
}

/**
 * Share (0–1) of a small area that lies in a polygon. When all of the small
 * area's corners are inside, or none are, that's taken as all or nothing,
 * which spares clipping the many pieces that sit wholly on one side.
 */
export function shareInside(piece: Area, g: AreaGeom, gBox: BBox): number {
  if (!bboxesTouch(piece.bbox, gBox) || piece.area <= 0) return 0;
  const polys = polygonsOf(g);
  let inside = 0;
  let total = 0;
  for (const p of piece.polys) for (const pt of p[0]) {
    total++;
    if (inBBox(gBox, pt) && inPolys(pt, polys)) inside++;
  }
  if (inside === total) return 1;
  if (inside === 0) return 0;
  return Math.min(1, (overlapArea(g, piece) ?? 0) / piece.area);
}

/** A drawn ring as a valid area: self-crossings are untangled into parts */
export function areaFromRing(ring: Pt[]): AreaGeom | null {
  const closed = [...ring, ring[0]];
  try {
    const out = polygonClipping.union([closed] as unknown as PcMultiPolygon) as unknown as Pt[][][];
    if (!out.length) return null;
    return out.length === 1 ? { type: "Polygon", coordinates: out[0] } : { type: "MultiPolygon", coordinates: out };
  } catch {
    return { type: "Polygon", coordinates: [closed] };
  }
}
