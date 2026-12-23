/** Minimal shapefile readers for the convert_* scripts: points, polygons and .dbf records. */

export type Row = Record<string, string>;
type Ring = [number, number][];

/** Records from a .dbf file. Field names are truncated to 10 characters by the format. */
export function readDbf(buf: Buffer): Row[] {
  const count = buf.readUInt32LE(4);
  const headerLen = buf.readUInt16LE(8);
  const recordLen = buf.readUInt16LE(10);
  const fields: { name: string; len: number }[] = [];
  for (let p = 32; buf[p] !== 0x0d; p += 32) {
    fields.push({ name: buf.toString("latin1", p, p + 11).replace(/\0.*$/, ""), len: buf[p + 16] });
  }
  const rows: Row[] = [];
  for (let i = 0; i < count; i++) {
    let p = headerLen + i * recordLen;
    if (buf[p] === 0x2a) continue; // deleted record
    p += 1;
    const row: Row = {};
    for (const f of fields) {
      row[f.name] = buf.toString("utf8", p, p + f.len).trim();
      p += f.len;
    }
    rows.push(row);
  }
  return rows;
}

/** Point geometries from a .shp file, in record order (null for empty shapes). */
export function readPoints(buf: Buffer): ([number, number] | null)[] {
  const shapeType = buf.readInt32LE(32);
  if (shapeType !== 1) throw new Error(`Expected a point shapefile, got shape type ${shapeType}`);
  const points: ([number, number] | null)[] = [];
  for (let o = 100; o < buf.length; ) {
    const len = buf.readInt32BE(o + 4) * 2;
    const type = buf.readInt32LE(o + 8);
    points.push(type === 1 ? [buf.readDoubleLE(o + 12), buf.readDoubleLE(o + 20)] : null);
    o += 8 + len;
  }
  return points;
}

/** Signed ring area: negative for clockwise rings, which the format uses for outer rings. */
function signedArea(ring: Ring): number {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    s += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  }
  return -s / 2;
}

function inRing([x, y]: [number, number], ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Polygon geometries from a .shp file, in record order (null for empty shapes),
 * as GeoJSON Polygon or MultiPolygon. Clockwise rings are outer rings and
 * counter-clockwise rings are holes, each put in the outer ring that contains it.
 * `project` converts each coordinate, e.g. from Web Mercator to longitude/latitude.
 */
export function readPolygons(
  buf: Buffer,
  project: (xy: [number, number]) => [number, number] = (xy) => xy,
): (GeoJSON.Polygon | GeoJSON.MultiPolygon | null)[] {
  const shapeType = buf.readInt32LE(32);
  if (shapeType !== 5) throw new Error(`Expected a polygon shapefile, got shape type ${shapeType}`);
  const shapes: (GeoJSON.Polygon | GeoJSON.MultiPolygon | null)[] = [];
  for (let o = 100; o < buf.length; ) {
    const len = buf.readInt32BE(o + 4) * 2;
    const c = o + 8;
    o += 8 + len;
    if (buf.readInt32LE(c) !== 5) {
      shapes.push(null);
      continue;
    }
    const numParts = buf.readInt32LE(c + 36);
    const numPoints = buf.readInt32LE(c + 40);
    const starts = Array.from({ length: numParts }, (_, i) => buf.readInt32LE(c + 44 + 4 * i));
    const pts = c + 44 + 4 * numParts;
    const rings: Ring[] = starts.map((start, i) => {
      const end = i + 1 < numParts ? starts[i + 1] : numPoints;
      const ring: Ring = [];
      for (let k = start; k < end; k++) ring.push([buf.readDoubleLE(pts + 16 * k), buf.readDoubleLE(pts + 16 * k + 8)]);
      return ring;
    });
    // Orientation is decided in the file's own coordinates, before projecting
    const outers: { ring: Ring; holes: Ring[] }[] = [];
    const holes: Ring[] = [];
    for (const r of rings) (signedArea(r) < 0 ? outers.push({ ring: r, holes: [] }) : holes.push(r));
    for (const h of holes) {
      const owner = outers.find((p) => inRing(h[0], p.ring));
      if (owner) owner.holes.push(h);
      else outers.push({ ring: h, holes: [] }); // a stray hole: draw it as its own part
    }
    // GeoJSON winds the other way: outer rings counter-clockwise, holes clockwise
    const polys = outers.map((p) => [p.ring, ...p.holes].map((r) => r.map(project).reverse()));
    shapes.push(
      polys.length === 0 ? null
        : polys.length === 1 ? { type: "Polygon", coordinates: polys[0] }
        : { type: "MultiPolygon", coordinates: polys },
    );
  }
  return shapes;
}
