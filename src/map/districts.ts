import { dataUrl } from "../util/url.ts";

export type DistrictId =
  | "nta"
  | "cd"
  | "cc"
  | "ss"
  | "sa"
  | "nycongress"
  | "pp"
  | "zipcode"
  | "sd"
  | "dsny"
  | "fb"
  | "hc"
  | "bid"
  | "hd"
  | "bmt";

export type DistrictDef = {
  id: DistrictId;
  label: string;
  color: string;
  labelColor?: string;
  labelMaxWidth?: number;
  lineWidth: number;
  dash?: [number, number];
  labelPrefix?: string;
  /** Smaller labels, for layers with many small areas */
  smallLabels?: boolean;
  /** Label each part of an area, breaking a label onto one word per line when it would spill over the edge */
  labelEveryPart?: boolean;
  group: "core" | "extra";
  source: string;
  attribution: { name: string; href: string };
};

const NYC_DCP_BBL = {
  name: "NYC DCP, Bytes of the Big Apple",
  href: "https://www.nyc.gov/site/planning/data-maps/open-data.page",
};
const NYC_OPEN_DATA = {
  name: "NYC Open Data",
  href: "https://opendata.cityofnewyork.us/",
};

export const DISTRICTS: DistrictDef[] = [
  {
    id: "cd",
    label: "Community Board",
    color: "#000000",
    lineWidth: 3,
    group: "core",
    source: dataUrl("data/boundaries/cd.geojson"),
    attribution: NYC_DCP_BBL,
  },
  {
    id: "cc",
    label: "City Council",
    color: "#FF2900",
    lineWidth: 3,
    labelPrefix: "CC ",
    group: "core",
    source: dataUrl("data/boundaries/cc.geojson"),
    attribution: NYC_DCP_BBL,
  },
  {
    id: "ss",
    label: "NY State Senate",
    color: "#800080",
    lineWidth: 3,
    labelPrefix: "SS ",
    group: "core",
    source: dataUrl("data/boundaries/ss.geojson"),
    attribution: NYC_DCP_BBL,
  },
  {
    id: "sa",
    label: "NY State Assembly",
    color: "#191970",
    lineWidth: 3,
    labelPrefix: "AD ",
    group: "core",
    source: dataUrl("data/boundaries/sa.geojson"),
    attribution: NYC_DCP_BBL,
  },
  {
    id: "nycongress",
    label: "US Congress",
    color: "#B22222",
    lineWidth: 3,
    labelPrefix: "CG ",
    group: "core",
    source: dataUrl("data/boundaries/nycongress.geojson"),
    attribution: NYC_DCP_BBL,
  },
  {
    id: "pp",
    label: "Police Precinct",
    color: "#1f3b8b",
    lineWidth: 3,
    labelPrefix: "PP ",
    group: "core",
    source: dataUrl("data/boundaries/pp.geojson"),
    attribution: NYC_DCP_BBL,
  },
  {
    id: "sd",
    label: "School District",
    color: "#d95f0e",
    lineWidth: 3.5,
    labelPrefix: "SD ",
    group: "core",
    source: dataUrl("data/boundaries/sd.geojson"),
    attribution: NYC_DCP_BBL,
  },
  {
    id: "dsny",
    label: "Sanitation District",
    color: "#2ca02c",
    lineWidth: 2.5,
    group: "core",
    source: dataUrl("data/boundaries/dsny.geojson"),
    attribution: NYC_OPEN_DATA,
  },
  {
    id: "fb",
    label: "Fire Battalion",
    color: "#e6550d",
    labelPrefix: "FB ",
    lineWidth: 2.5,
    group: "core",
    source: dataUrl("data/boundaries/fb.geojson"),
    attribution: NYC_DCP_BBL,
  },
  {
    id: "hc",
    label: "Health Center District",
    color: "#17a2b8",
    lineWidth: 2.5,
    group: "core",
    source: dataUrl("data/boundaries/hc.geojson"),
    attribution: NYC_DCP_BBL,
  },
  {
    id: "bid",
    label: "BIDs",
    color: "#9467bd",
    lineWidth: 2.5,
    smallLabels: true,
    group: "core",
    source: dataUrl("data/boundaries/bid.geojson"),
    attribution: NYC_OPEN_DATA,
  },
  {
    id: "hd",
    label: "Historic District",
    color: "#bcbd22",
    lineWidth: 2.5,
    smallLabels: true,
    group: "core",
    source: dataUrl("data/boundaries/hd.geojson"),
    attribution: NYC_OPEN_DATA,
  },
  {
    id: "zipcode",
    label: "Zipcode",
    color: "#636363",
    labelColor: "#2a2a2a",
    lineWidth: 1.5,
    dash: [4, 3],
    group: "core",
    source: dataUrl("data/boundaries/zipcode.geojson"),
    attribution: NYC_OPEN_DATA,
  },
  {
    id: "nta",
    label: "Neighborhood (NTA)",
    color: "#b8b3b3",
    labelColor: "#383838",
    labelMaxWidth: 7,
    lineWidth: 1.5,
    group: "core",
    source: dataUrl("data/boundaries/nta.geojson"),
    attribution: NYC_DCP_BBL,
  },
  {
    id: "bmt",
    label: "OME Borough Manager",
    color: "#C2185B",
    lineWidth: 3,
    labelEveryPart: true,
    // Wide enough for any manager's name on one line; labels wrap only when they'd spill over
    labelMaxWidth: 30,
    group: "core",
    // Converted from OME's turf shapefile by `npm run data:bm-turfs`; labeled by manager
    source: dataUrl("borough-manager-turfs.geojson"),
    attribution: { name: "NYC Mayor's Office of Mass Engagement", href: "https://www.nyc.gov/content/organize" },
  },
];
