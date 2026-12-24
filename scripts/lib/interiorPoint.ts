/** A point that's always inside a polygon, for the data scripts. */
import polylabel from "polylabel";

export type Geometry = { type: string; coordinates: unknown };
type Ring = number[][];

/** A point inside the shape: polylabel of its largest part, rounded to ~1 m. */
export function interiorPoint(g: Geometry): [number, number] {
  const polys = (g.type === "MultiPolygon" ? g.coordinates : [g.coordinates]) as Ring[][];
  const area = (ring: Ring) =>
    Math.abs(ring.reduce((s, [x, y], i) => {
      const [x2, y2] = ring[(i + 1) % ring.length];
      return s + x * y2 - x2 * y;
    }, 0));
  const largest = polys.reduce((a, b) => (area(b[0]) > area(a[0]) ? b : a));
  const [x, y] = polylabel(largest, 0.000005);
  return [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5];
}
