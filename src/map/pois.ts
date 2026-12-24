import type { Map as MlMap, MapGeoJSONFeature, ExpressionSpecification, FilterSpecification } from "maplibre-gl";
import { Popup } from "maplibre-gl";
import { dataUrl } from "../util/url.ts";
import { clicksTaken } from "./interaction.ts";
import { registerDynamicLabels, refreshDynamicLabels, zoomStopsExpression } from "./dynamicLabels.ts";
import type { ZoomStops } from "./dynamicLabels.ts";

export type POIId =
  | "schools-public"
  | "libraries"
  | "hospitals"
  | "nycha"
  | "cultural"
  | "daycare-prek"
  | "parks"
  | "community-gardens"
  | "bike-routes"
  | "bus-shelters"
  | "linknyc"
  | "restrooms"
  | "subway-lines"
  | "subway-stations"
  | "bus-routes"
  | "outreach-events"
  | "ome-events"
  | "canvass-snap"
  | "canvass-rgb-turnout"
  | "canvass-talk-to-tenants"
  | "canvass-tax-the-rich"
  | "nhac-sites"
  | "community-orgs"
  | "dycd-sites"
  | "sbs-sites"
  | "cbo-sites"
  | "food-sites"
  | "universities";

export type POIGeomType = "point" | "polygon" | "line";

type Attribution = { name: string; href: string };

export type POIDef = {
  id: POIId;
  label: string;
  group: "facilities" | "events" | "canvass" | "sites";
  source: string;
  geomType: POIGeomType;
  color: string;
  colorExpr?: unknown;
  /** size: a sized circle (px across) for graduated symbol keys */
  legend?: { label: string; color: string; icon?: string; size?: number }[];
  /** Point layers: circle area proportional to this number property (graduated symbols) */
  graduated?: { prop: string };
  hollow?: boolean;
  /** Polygon layers: fill opacity (default 0.35; 0 for an outline only) */
  fillOpacity?: number;
  /** Polygon layers: outline width in px (default 1.2) */
  lineWidth?: number | ExpressionSpecification;
  /** PNG under public/ drawn instead of a dot, on the map and in the menu */
  icon?: string;
  /** Recolor the icon's shape per category, like colorExpr: property value → color */
  iconTint?: { prop: string; colors: [string, string][]; fallback: string };
  /** A different icon per category instead of `icon`: property value → PNG under public/ */
  iconByCategory?: { prop: string; icons: [string, string][] };
  /** Which part of the icon sits on the point, e.g. "bottom" for map pins; defaults to center */
  iconAnchor?: "center" | "bottom";
  /** `icon-size` override; defaults to ICON_SIZE */
  iconSize?: ExpressionSpecification;
  /** Icon draw order: features with higher values are drawn on top */
  iconSortKey?: ExpressionSpecification;
  /** Polygon layers: name labels from `minZoom` up (groupBy: extra props that tell same-named areas apart; include: which areas to label at a zoom) */
  labels?: {
    prop: string;
    groupBy?: string[];
    minZoom: number;
    /** Text color (default dark green) */
    color?: string;
    include?: (props: GeoJSON.GeoJsonProperties, zoom: number) => boolean;
  };
  minZoom?: number;
  popupFields: { key: string; label: string }[];
  attribution: Attribution;
};

// Point symbols grow as you zoom in, all the way to max zoom (18)
const ICON_SIZE: ExpressionSpecification =
  ["interpolate", ["linear"], ["zoom"], 10, 0.7, 13, 1, 15, 1.5, 18, 2.25]; // ≈11 → 36 px
// For dense icon layers: much smaller zoomed out, same size zoomed in
const SMALL_START_ICON_SIZE: ExpressionSpecification =
  ["interpolate", ["linear"], ["zoom"], 10, 0.35, 12, 0.55, 14, 1, 16, 1.6, 18, 2.25]; // ≈6 → 36 px
// Map pins (SBS sites, Health Action Centers): about twice the size of other icons
const PIN_ICON_SIZE: ExpressionSpecification =
  ["interpolate", ["linear"], ["zoom"], 10, 1.5, 13, 2, 15, 2.6, 18, 3.75];
const DOT_RADIUS: ExpressionSpecification =
  ["interpolate", ["linear"], ["zoom"], 10, 3, 13, 5, 15, 8, 18, 13];
const HOLLOW_DOT_RADIUS: ExpressionSpecification =
  ["interpolate", ["linear"], ["zoom"], 10, 3, 13, 5, 15, 7, 18, 11];

const FACDB: Attribution = {
  name: "NYC DCP FacDB",
  href: "https://data.cityofnewyork.us/City-Government/Facilities-Database-Active-Facilities/ji82-xba5",
};
const NYC_OPEN_DATA: Attribution = {
  name: "NYC Open Data",
  href: "https://opendata.cityofnewyork.us/",
};

// DYCD program area color map (ordered by site count desc)
const DYCD_AREA_COLORS: [string, string][] = [
  ["Discretionary", "#757575"],
  ["Compass", "#1565C0"],
  ["SYEP", "#F57C00"],
  ["Literacy and Immigrant Services", "#7B1FA2"],
  ["CSBG", "#00695C"],
  ["Cornerstone", "#2E7D32"],
  ["Beacon", "#F9A825"],
  ["Office of Neighborhood Safety", "#C62828"],
  ["RHY", "#AD1457"],
  ["WIOA", "#4527A0"],
  ["Strategic Partnerships", "#0277BD"],
  ["Advance and Earn", "#558B2F"],
  ["CSBG-HRA", "#00838F"],
  ["CRED", "#BF360C"],
  ["Unity Works", "#283593"],
];

// NYCHA developments: outline and labels in maroon
const NYCHA_COLOR = "#8B0000";

// OME canvass results: one graduated symbol layer per campaign (slug, CAMPAIGN_RECODE, color),
// circles at each census block sized by door knocks on one shared scale
const CANVASS_CAMPAIGNS = [
  ["snap", "SNAP", "#2E7D32"],
  ["rgb-turnout", "RGB Turnout", "#EF6C00"],
  ["talk-to-tenants", "Talk to Tenants", "#8E24AA"],
  ["tax-the-rich", "Tax the Rich", "#0288D1"],
] as const;

// Circle radius from door knocks: area ∝ count, growing as you zoom in. [zoom, base px, px per √knock]
const GRADUATED_STOPS: [number, number, number][] = [[10, 2, 0.3], [13, 3, 0.6], [15, 4, 1], [18, 6, 1.8]];
const graduatedRadius = (prop: string): ExpressionSpecification => {
  const sqrt = ["sqrt", ["max", 0, ["to-number", ["get", prop], 0]]];
  return [
    "interpolate", ["linear"], ["zoom"],
    ...GRADUATED_STOPS.flatMap(([z, base, k]) => [z, ["+", base, ["*", k, sqrt]]]),
  ] as unknown as ExpressionSpecification;
};
/** Circle diameter in the menu key for a count, as drawn at zoom 13 */
const keyDiameter = (n: number) => Math.round(2 * (3 + 0.6 * Math.sqrt(n)));

const DYCD_COLOR_EXPR = [
  "match",
  ["get", "program_area"],
  ...DYCD_AREA_COLORS.flat(),
  "#888888",
];

// Agency Events & Outreach: event type colors (data values for match expression)
const EVENT_TYPE_COLORS: [string, string][] = [
  ["Resource Fair", "#D81B60"],
  ["Community Educational Event", "#1E88E5"],
  ["Public Meeting", "#43A047"],
  ["Cultural Event", "#FB8C00"],
  ["Street Canvassing", "#8E24AA"],
];
const EVENT_TYPE_COLOR_EXPR = ["match", ["get", "event_type"], ...EVENT_TYPE_COLORS.flat(), "#888888"];

// SBS location type colors (data values for match expression)
const SBS_TYPE_COLORS: [string, string][] = [
  ["Workforce1 Career Center", "#C62828"],
  ["NYC Business Solutions Center", "#2E7D32"],
  ["NYC Business Solutions Industrial and Transportation", "#F9A825"],
  ["Employment Works", "#6A1B9A"],
];

// Shortened display labels for the legend
const SBS_LEGEND = [
  { label: "Workforce1 Career Center", color: "#C62828" },
  { label: "NYC Business Solutions Center", color: "#2E7D32" },
  { label: "NYC Business Solutions I & T", color: "#F9A825" },
  { label: "Employment Works", color: "#6A1B9A" },
];

const SCHOOL_KIND_COLORS: [string, string][] = [
  ["Charter School", "#F57F17"],
  ["Public School", "#1565C0"],
];
const SCHOOL_COLOR_EXPR = ["match", ["get", "kind"], ...SCHOOL_KIND_COLORS.flat(), "#888888"];

const HOSPITAL_KIND_COLORS: [string, string][] = [
  ["Hospital", "#B71C1C"],
  ["Clinic", "#B71C1C"],
];
const HOSPITAL_COLOR_EXPR = ["match", ["get", "kind"], ...HOSPITAL_KIND_COLORS.flat(), "#888888"];
// clinic.png is drawn to match hospital.png (same square, a C instead of an H) in the Clinic
// color (dark red, to contrast with the indigo hospital icon). Both letters are solid white, not cut out, so stacked icons on hospital campuses stay legible.
const HOSPITAL_KIND_ICONS: [string, string][] = [
  ["Hospital", "icons/hospital.png"],
  ["Clinic", "icons/clinic.png"],
];

const DAYCARE_KIND_COLORS: [string, string][] = [
  ["Day Care", "#F9A825"],
  ["Pre-K", "#2E7D32"],
];
const DAYCARE_COLOR_EXPR = ["match", ["get", "kind"], ...DAYCARE_KIND_COLORS.flat(), "#888888"];

const UNIVERSITY_KIND_COLORS: [string, string][] = [
  ["CUNY/SUNY", "#C62828"],
  ["Community College", "#558B2F"],
  ["Private / Other", "#6A1B9A"],
];

const UNIVERSITY_COLOR_EXPR = [
  "match",
  ["get", "kind"],
  ...UNIVERSITY_KIND_COLORS.flat(),
  "#888888",
];

const FOOD_TYPE_COLORS: [string, string][] = [
  ["Soup Kitchen", "#E53935"],
  ["Food Pantry", "#0058D3"],
];

const FOOD_COLOR_EXPR = [
  "match",
  ["get", "type"],
  ...FOOD_TYPE_COLORS.flat(),
  "#888888",
];

const FOOD_TYPE_ICONS: [string, string][] = [
  ["Soup Kitchen", "icons/soup-kitchen.png"],
  ["Food Pantry", "icons/food-pantry.png"],
];

const SBS_COLOR_EXPR = [
  "match",
  ["get", "location_type"],
  ...SBS_TYPE_COLORS.flat(),
  "#888888",
];


export const POIS: POIDef[] = [
  {
    id: "schools-public",
    label: "Public Schools (K-12)",
    group: "facilities",
    source: dataUrl("data/pois/schools-public.geojson"),
    geomType: "point",
    color: "#888888",
    colorExpr: SCHOOL_COLOR_EXPR,
    legend: SCHOOL_KIND_COLORS.map(([label, color]) => ({ label, color })),
    icon: "icons/school.png",
    iconSize: SMALL_START_ICON_SIZE,
    iconTint: { prop: "kind", colors: SCHOOL_KIND_COLORS, fallback: "#888888" },
    popupFields: [
      { key: "name", label: "School" },
      { key: "addr", label: "Address" },
      { key: "opname", label: "Operator" },
      { key: "capacity", label: "Capacity" },
    ],
    attribution: FACDB,
  },
  {
    id: "universities",
    label: "Colleges & Universities",
    group: "facilities",
    source: dataUrl("data/pois/universities.geojson"),
    geomType: "point",
    color: "#888888",
    colorExpr: UNIVERSITY_COLOR_EXPR,
    legend: UNIVERSITY_KIND_COLORS.map(([label, color]) => ({ label, color })),
    icon: "icons/university.png",
    iconTint: { prop: "kind", colors: UNIVERSITY_KIND_COLORS, fallback: "#888888" },
    popupFields: [
      { key: "name", label: "Institution" },
      { key: "type", label: "Type" },
      { key: "address", label: "Address" },
      { key: "borough", label: "Borough" },
      { key: "operator", label: "Operator" },
    ],
    attribution: FACDB,
  },
  {
    id: "daycare-prek",
    label: "Day Care & Pre-K",
    group: "facilities",
    source: dataUrl("data/pois/daycare-prek.geojson"),
    geomType: "point",
    color: "#888888",
    colorExpr: DAYCARE_COLOR_EXPR,
    legend: DAYCARE_KIND_COLORS.map(([label, color]) => ({ label, color })),
    popupFields: [
      { key: "name", label: "Site" },
      { key: "type", label: "Type" },
      { key: "addr", label: "Address" },
      { key: "opname", label: "Operator" },
      { key: "capacity", label: "Capacity" },
    ],
    attribution: FACDB,
  },
  {
    id: "libraries",
    label: "Libraries",
    group: "facilities",
    source: dataUrl("data/pois/libraries.geojson"),
    geomType: "point",
    color: "#F57C00",
    icon: "icons/library.png",
    popupFields: [
      { key: "name", label: "Library" },
      { key: "addr", label: "Address" },
      { key: "opname", label: "System" },
    ],
    attribution: FACDB,
  },
  {
    id: "hospitals",
    label: "Hospitals & Clinics",
    group: "facilities",
    source: dataUrl("data/pois/hospitals.geojson"),
    geomType: "point",
    color: "#888888",
    colorExpr: HOSPITAL_COLOR_EXPR,
    legend: HOSPITAL_KIND_COLORS.map(([label, color]) => ({
      label,
      color,
      icon: HOSPITAL_KIND_ICONS.find(([kind]) => kind === label)?.[1],
    })),
    iconByCategory: { prop: "kind", icons: HOSPITAL_KIND_ICONS },
    // ~3,000 clinics start small when zoomed out; the 73 hospitals are ~25% larger, on top
    iconSize: [
      "interpolate", ["linear"], ["zoom"],
      10, ["match", ["get", "kind"], "Hospital", 0.85, 0.35],
      13, ["match", ["get", "kind"], "Hospital", 1.25, 0.75],
      15, ["match", ["get", "kind"], "Hospital", 1.85, 1.5],
      18, ["match", ["get", "kind"], "Hospital", 2.75, 2.25],
    ] as unknown as ExpressionSpecification,
    iconSortKey: ["match", ["get", "kind"], "Hospital", 1, 0] as unknown as ExpressionSpecification,
    popupFields: [
      { key: "name", label: "Facility" },
      { key: "type", label: "Type" },
      { key: "addr", label: "Address" },
      { key: "opname", label: "Operator" },
      { key: "capacity", label: "Capacity" },
    ],
    attribution: FACDB,
  },
  {
    id: "nycha",
    label: "NYCHA",
    group: "facilities",
    // Converted from NYCHA's developments shapefile by `npm run data:nycha`
    source: dataUrl("nycha.geojson"),
    geomType: "polygon",
    color: NYCHA_COLOR,
    fillOpacity: 0, // a thick outline only
    lineWidth: ["interpolate", ["linear"], ["zoom"], 10, 1.5, 13, 2.5, 16, 4] as unknown as ExpressionSpecification,
    labels: { prop: "development", minZoom: 13, color: NYCHA_COLOR },
    popupFields: [
      { key: "development", label: "Development" },
      { key: "borough", label: "Borough" },
      { key: "tds_num", label: "TDS #" },
    ],
    attribution: { name: "NYCHA", href: "https://www.nyc.gov/site/nycha/index.page" },
  },
  {
    id: "food-sites",
    label: "Soup Kitchens & Food Pantries",
    group: "facilities",
    source: dataUrl("data/pois/food-sites.geojson"),
    geomType: "point",
    color: "#888888",
    colorExpr: FOOD_COLOR_EXPR,
    legend: FOOD_TYPE_COLORS.map(([label, color]) => ({
      label,
      color,
      icon: FOOD_TYPE_ICONS.find(([type]) => type === label)?.[1],
    })),
    iconByCategory: { prop: "type", icons: FOOD_TYPE_ICONS },
    // The thin ladle is ~40% larger than the cart and drawn on top, so the 88 soup
    // kitchens stand out among ~500 pantries
    iconSize: [
      "interpolate", ["linear"], ["zoom"],
      10, ["match", ["get", "type"], "Soup Kitchen", 1, 0.7],
      13, ["match", ["get", "type"], "Soup Kitchen", 1.4, 1],
      15, ["match", ["get", "type"], "Soup Kitchen", 2.1, 1.5],
      18, ["match", ["get", "type"], "Soup Kitchen", 3.15, 2.25],
    ] as unknown as ExpressionSpecification,
    iconSortKey: ["match", ["get", "type"], "Soup Kitchen", 1, 0] as unknown as ExpressionSpecification,
    popupFields: [
      { key: "name", label: "Site" },
      { key: "type", label: "Type" },
      { key: "address", label: "Address" },
      { key: "borough", label: "Borough" },
      { key: "operator", label: "Operator" },
    ],
    attribution: FACDB,
  },
  {
    id: "cultural",
    label: "Cultural Institutions",
    group: "facilities",
    source: dataUrl("data/pois/cultural.geojson"),
    geomType: "point",
    color: "#7B1FA2",
    popupFields: [
      { key: "name", label: "Name" },
      { key: "type", label: "Type" },
      { key: "addr", label: "Address" },
      { key: "opname", label: "Operator" },
    ],
    attribution: FACDB,
  },
  {
    id: "parks",
    label: "Parks",
    group: "facilities",
    source: dataUrl("data/pois/parks.geojson"),
    geomType: "polygon",
    color: "#388E3C",
    labels: {
      prop: "name",
      groupBy: ["location"], // some parks share a name across separate sites
      minZoom: 13,
      // Biggest parks (≥ 5 acres) from zoom 13, all from 14.5; never the 123
      // parcels named just "Park", which are mostly road medians
      include: (p, zoom) =>
        String(p?.name ?? "").trim() !== "Park" && (zoom >= 14.5 || Number(p?.acres) >= 5),
    },
    popupFields: [
      { key: "name", label: "Park" },
      { key: "type", label: "Type" },
      { key: "acres", label: "Acres" },
      { key: "location", label: "Location" },
    ],
    attribution: NYC_OPEN_DATA,
  },
  {
    id: "community-gardens",
    label: "Community Gardens",
    group: "facilities",
    source: dataUrl("data/pois/community-gardens.geojson"),
    geomType: "polygon",
    color: "#689F38",
    popupFields: [
      { key: "name", label: "Garden" },
      { key: "addr", label: "Address" },
      { key: "neighborhoodname", label: "Neighborhood" },
      { key: "jurisdiction", label: "Jurisdiction" },
    ],
    attribution: NYC_OPEN_DATA,
  },
  {
    id: "bike-routes",
    label: "Bike Routes",
    group: "facilities",
    source: dataUrl("data/pois/bike-routes.geojson"),
    geomType: "line",
    color: "#0a8a3a",
    popupFields: [
      { key: "street", label: "Street" },
      { key: "fromstreet", label: "From" },
      { key: "tostreet", label: "To" },
      { key: "facilitycl", label: "Class" },
    ],
    attribution: NYC_OPEN_DATA,
  },
  {
    id: "subway-stations",
    label: "Subway Stations",
    group: "facilities",
    source: dataUrl("data/pois/subway-stations.geojson"),
    geomType: "point",
    color: "#0039A6",
    hollow: true,
    minZoom: 11,
    popupFields: [
      { key: "name", label: "Station" },
      { key: "daytime_routes", label: "Routes" },
      { key: "line", label: "Line" },
      { key: "structure", label: "Structure" },
    ],
    attribution: { name: "MTA / NY Open Data", href: "https://data.ny.gov/Transportation/MTA-Subway-Stations/39hk-dx4f" },
  },
  {
    id: "subway-lines",
    label: "Subway Lines",
    group: "facilities",
    source: dataUrl("data/pois/subway-lines.geojson"),
    geomType: "line",
    color: "#0039A6",
    popupFields: [
      { key: "name", label: "Line" },
      { key: "route", label: "Route" },
    ],
    attribution: { name: "MTA / NY Open Data", href: "https://data.ny.gov/Transportation/MTA-Subway-Service-Lines/s692-irgq" },
  },
  {
    id: "bus-routes",
    label: "Bus Routes",
    group: "facilities",
    source: dataUrl("data/pois/bus-routes.geojson"),
    geomType: "line",
    color: "#BF3030",
    popupFields: [
      { key: "name", label: "Route" },
      { key: "fullname", label: "Name" },
      { key: "type", label: "Type" },
    ],
    attribution: { name: "MTA / NY Open Data", href: "https://data.ny.gov/Transportation/MTA-Bus-Routes/bzwk-3hb4" },
  },
  {
    id: "bus-shelters",
    label: "Bus Shelters",
    group: "facilities",
    source: dataUrl("data/pois/bus-shelters.geojson"),
    geomType: "point",
    color: "#455A64",
    minZoom: 13,
    popupFields: [
      { key: "street", label: "On" },
      { key: "cross_street", label: "Cross" },
      { key: "corner", label: "Corner" },
      { key: "boro", label: "Borough" },
    ],
    attribution: NYC_OPEN_DATA,
  },
  {
    id: "linknyc",
    label: "LinkNYC Kiosks",
    group: "facilities",
    source: dataUrl("data/pois/linknyc.geojson"),
    geomType: "point",
    color: "#00ACC1",
    icon: "icons/linknyc.png",
    iconSize: SMALL_START_ICON_SIZE,
    popupFields: [
      { key: "site_id", label: "Site ID" },
      { key: "addr", label: "Address" },
      { key: "nta", label: "Neighborhood" },
      { key: "kiosk_type", label: "Type" },
      { key: "wifi_status", label: "Wifi" },
    ],
    attribution: NYC_OPEN_DATA,
  },
  {
    id: "restrooms",
    label: "Public Restrooms",
    group: "facilities",
    source: dataUrl("data/pois/restrooms.geojson"),
    geomType: "point",
    color: "#5D4037",
    minZoom: 13,
    popupFields: [
      { key: "name", label: "Name" },
      { key: "type", label: "Type" },
      { key: "hours", label: "Hours" },
      { key: "operator", label: "Operator" },
      { key: "accessibility", label: "Accessibility" },
    ],
    attribution: NYC_OPEN_DATA,
  },
  {
    id: "outreach-events",
    label: "Agency Events & Outreach",
    group: "events",
    // Converted from a shapefile by `npm run data:outreach`
    source: dataUrl("outreach-events.geojson"),
    geomType: "point",
    color: "#888888",
    colorExpr: EVENT_TYPE_COLOR_EXPR,
    legend: EVENT_TYPE_COLORS.map(([label, color]) => ({ label, color })),
    // One star, tinted per event type
    icon: "icons/star.png",
    iconTint: { prop: "event_type", colors: EVENT_TYPE_COLORS, fallback: "#888888" },
    popupFields: [
      { key: "name", label: "Event" },
      { key: "date", label: "Date" },
      { key: "event_type", label: "Type" },
      { key: "agency", label: "Agency" },
      { key: "location", label: "Location" },
      { key: "audience", label: "Approx. Audience" },
      { key: "details", label: "Details" },
      { key: "link", label: "Link" },
    ],
    attribution: { name: "NYC Mayor's Office of Mass Engagement", href: "https://www.nyc.gov/content/organize" },
  },
  {
    id: "ome-events",
    label: "OME Events & Canvasses",
    group: "events",
    // Converted from an event sessions export by `npm run data:ome-events`
    source: dataUrl("ome-events.geojson"),
    geomType: "point",
    color: "#1D4ED8",
    // Blue pins in the Organize NYC style: a building for canvasses, an apple for events and NYC 101
    legend: [
      { label: "Canvass", color: "#1D4ED8", icon: "icons/ome-canvass.png" },
      { label: "Event / NYC 101", color: "#1D4ED8", icon: "icons/ome-event.png" },
    ],
    iconByCategory: {
      prop: "icon_group",
      icons: [["canvass", "icons/ome-canvass.png"], ["event", "icons/ome-event.png"]],
    },
    // Map pins: the tip sits on the location (SVG sources are next to the PNGs).
    // Grows as you zoom in (≈22 → 90 px wide)
    iconAnchor: "bottom",
    iconSize: ["interpolate", ["linear"], ["zoom"], 10, 1.4, 12, 1.75, 14, 2.75, 16, 4, 18, 5.6],
    popupFields: [
      { key: "name", label: "Event" },
      { key: "date", label: "Date" },
      { key: "time", label: "Time" },
      { key: "event_type", label: "Type" },
      { key: "campaign", label: "Campaign" },
      { key: "location", label: "Location" },
      { key: "address", label: "Address" },
      { key: "neighborhood", label: "Neighborhood" },
    ],
    attribution: { name: "NYC Mayor's Office of Mass Engagement", href: "https://www.nyc.gov/content/organize/pages/events" },
  },
  ...CANVASS_CAMPAIGNS.map(([slug, campaign, color]): POIDef => ({
    id: `canvass-${slug}`,
    label: campaign,
    group: "canvass",
    // Converted from a canvass results export by `npm run data:canvass`
    source: dataUrl(`canvass/${slug}.geojson`),
    geomType: "point",
    color,
    graduated: { prop: "door_knocks" },
    legend: [25, 100, 500].map((n) => ({ label: `${n} door knocks`, color, size: keyDiameter(n) })),
    popupFields: [
      { key: "door_knocks", label: "Door Knocks" },
      { key: "doors_knocked", label: "Doors Knocked" },
      { key: "dates", label: "Canvassed" },
      { key: "neighborhood", label: "Neighborhood" },
      { key: "borough", label: "Borough" },
    ],
    attribution: { name: "NYC Mayor's Office of Mass Engagement", href: "https://www.nyc.gov/content/organize" },
  })),
  {
    id: "community-orgs",
    label: "Community Based Organizations",
    group: "sites",
    // City vendors from PASSPort, converted by `npm run data:community-orgs`
    source: dataUrl("community-orgs.geojson"),
    geomType: "point",
    color: "#222222",
    icon: "icons/cbo.png",
    // ~6,200 sites: small when zoomed out, like the other dense icon layers
    iconSize: SMALL_START_ICON_SIZE,
    popupFields: [
      { key: "name", label: "Organization" },
      { key: "dba", label: "Doing Business As" },
      { key: "address", label: "Address" },
      { key: "structure", label: "Corporate Structure" },
      { key: "contracts", label: "Contracts in Queue" },
      { key: "contract_value", label: "Total Contract Value" },
    ],
    attribution: { name: "NYC Mayor's Office of Contract Services (PASSPort)", href: "https://passport.cityofnewyork.us/" },
  },
  {
    id: "dycd-sites",
    label: "DYCD Program Sites",
    group: "sites",
    source: dataUrl("data/pois/dycd-sites.geojson"),
    geomType: "point",
    color: "#888888",
    colorExpr: DYCD_COLOR_EXPR,
    legend: DYCD_AREA_COLORS.map(([label, color]) => ({ label, color })),
    popupFields: [
      { key: "name", label: "Site" },
      { key: "program_area", label: "Program Area" },
      { key: "program_type", label: "Type" },
      { key: "provider", label: "Provider" },
      { key: "address", label: "Address" },
      { key: "borough", label: "Borough" },
      { key: "age_range", label: "Ages" },
    ],
    attribution: {
      name: "NYC DYCD / NYC Open Data",
      href: "https://data.cityofnewyork.us/Social-Services/DYCD-Program-Sites/ebkm-iyma",
    },
  },
  {
    id: "sbs-sites",
    label: "SBS Program Sites",
    group: "sites",
    source: dataUrl("data/pois/sbs-sites.geojson"),
    geomType: "point",
    color: "#888888",
    colorExpr: SBS_COLOR_EXPR,
    legend: SBS_LEGEND,
    // One map pin, tinted per location type
    icon: "icons/pin.png",
    iconTint: { prop: "location_type", colors: SBS_TYPE_COLORS, fallback: "#888888" },
    iconAnchor: "bottom",
    iconSize: PIN_ICON_SIZE,
    popupFields: [
      { key: "name", label: "Site" },
      { key: "location_type", label: "Type" },
      { key: "hours", label: "Hours" },
      { key: "address", label: "Address" },
      { key: "city", label: "City" },
      { key: "borough", label: "Borough" },
      { key: "details", label: "Details" },
    ],
    attribution: {
      name: "NYC SBS / NYC Open Data",
      href: "https://data.cityofnewyork.us/dataset/Center-Service-Locations/6smc-7mk6",
    },
  },
  {
    id: "nhac-sites",
    label: "DOHMH Neighborhood Health Action Centers",
    group: "sites",
    source: dataUrl("nhac-sites.geojson"),
    geomType: "point",
    color: "#00838F",
    // The SBS pin in teal (a color no SBS location type uses), at the same size
    icon: "icons/pin-teal.png",
    iconAnchor: "bottom",
    iconSize: PIN_ICON_SIZE,
    popupFields: [
      { key: "name", label: "Center" },
      { key: "address", label: "Address" },
      { key: "website", label: "Website" },
    ],
    attribution: {
      name: "NYC Health Department",
      href: "https://www.nyc.gov/site/doh/index.page",
    },
  },
  {
    id: "cbo-sites",
    label: "NYC Service CBOs",
    group: "sites",
    source: dataUrl("data/pois/cbo-sites.geojson"),
    geomType: "point",
    color: "#F57C00",
    popupFields: [
      { key: "name", label: "Organization" },
      { key: "mission", label: "Mission" },
      { key: "address", label: "Address" },
      { key: "borough", label: "Borough" },
      { key: "nta", label: "Neighborhood" },
      { key: "website", label: "Website" },
    ],
    attribution: {
      name: "NYC Open Data",
      href: "https://data.cityofnewyork.us/Social-Services/NYC-Community-Based-Organizations/i4kb-6ab6",
    },
  },
];

const poiSourceId = (id: string) => `poi-${id}`;
const fillLayer = (id: string) => `poi-${id}-fill`;
/** A polygon layer's fill, which takes its clicks */
export const poiFillLayerId = fillLayer;
const outlineLayer = (id: string) => `poi-${id}-outline`;
const lineLayer = (id: string) => `poi-${id}-line`;
const lineLabelLayer = (id: string) => `poi-${id}-line-label`;
const pointLayer = (id: string) => `poi-${id}-point`;
const stationLabelLayer = (id: string) => `poi-${id}-station-label`;
const polyLabelLayer = (id: string) => `poi-${id}-label`;
const polyLabelSource = (id: string) => `poi-${id}-labels`;

// Point-layer filters, kept so they survive the layer being re-created after a basemap swap
const pointFilters = new Map<POIId, FilterSpecification>();
const visibilityListeners: ((id: POIId, visible: boolean) => void)[] = [];

/** Show only matching features of a point layer; null shows them all. */
export function setPOIFilter(map: MlMap, id: POIId, filter: FilterSpecification | null): void {
  if (filter) pointFilters.set(id, filter);
  else pointFilters.delete(id);
  if (map.getLayer(pointLayer(id))) map.setFilter(pointLayer(id), filter);
}

/** Be told whenever a POI layer is shown or hidden (menu, shared link or basemap swap). */
export function onPOIVisibilityChange(fn: (id: POIId, visible: boolean) => void): void {
  visibilityListeners.push(fn);
}

const POLY_LABEL_SIZE: ZoomStops = [[13, 11], [15, 13], [18, 16]];
const POLY_LABEL_MAX_WIDTH = 8;

// MTA subway line colors by route identifier
const MTA_LINE_COLOR = [
  "match", ["get", "route"],
  ["1", "2", "3"], "#EE352E",
  ["4", "5", "6", "6X"], "#00933C",
  ["7", "7X"], "#B933AD",
  ["A", "C", "E"], "#0039A6",
  ["B", "D", "F", "M"], "#FF6319",
  ["N", "Q", "R", "W"], "#FCCC0A",
  ["J", "Z"], "#996633",
  "L", "#A7A9AC",
  "G", "#6CBE45",
  ["S", "FS", "GS", "H", "SI"], "#808183",
  "#555555",
] as unknown as string;

const iconImageId = (id: string) => `poi-icon-${id}`;

// Icons draw at 16 CSS px whatever their source size, so higher-res PNGs stay sharp on retina
const ICON_CSS_PX = 16;

/**
 * Register a POI layer's icon image(s) and return the `icon-image` value: one
 * image, or with `iconTint` one recolored copy per category plus a fallback.
 */
async function addPOIIcons(map: MlMap, def: POIDef): Promise<string | ExpressionSpecification> {
  const base = iconImageId(def.id);

  if (def.iconByCategory) {
    const { prop, icons } = def.iconByCategory;
    await Promise.all(icons.map(async ([, path], i) => {
      const id = `${base}-${i}`;
      if (map.hasImage(id)) return;
      try {
        const { data } = await map.loadImage(dataUrl(path));
        if (!map.hasImage(id)) map.addImage(id, data, { pixelRatio: data.width / ICON_CSS_PX });
      } catch (err) {
        console.error(`[pois] icon load failed for ${def.id} (${path}):`, err);
      }
    }));
    // Unlisted categories fall back to the first icon
    return ["match", ["get", prop], ...icons.flatMap(([value], i) => [value, `${base}-${i}`]), `${base}-0`] as unknown as ExpressionSpecification;
  }

  const icon = def.icon!;
  const tint = def.iconTint;
  const variants: [string, string | null][] = tint
    ? [...tint.colors.map(([, color], i): [string, string] => [`${base}-${i}`, color]), [`${base}-default`, tint.fallback]]
    : [[base, null]];

  if (!variants.every(([id]) => map.hasImage(id))) {
    try {
      const { data } = await map.loadImage(dataUrl(icon));
      for (const [id, color] of variants) {
        if (map.hasImage(id)) continue;
        map.addImage(id, color ? tintImage(data, color) : data, { pixelRatio: data.width / ICON_CSS_PX });
      }
    } catch (err) {
      console.error(`[pois] icon load failed for ${def.id}:`, err);
    }
  }

  if (!tint) return base;
  return [
    "match",
    ["get", tint.prop],
    ...tint.colors.flatMap(([value], i) => [value, `${base}-${i}`]),
    `${base}-default`,
  ] as unknown as ExpressionSpecification;
}

/** Fill an icon's opaque shape with one color, keeping its alpha (anti-aliased edges, holes). */
function tintImage(img: HTMLImageElement | ImageBitmap, color: string): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function poiLayerIds(def: POIDef): string[] {
  switch (def.geomType) {
    case "polygon":
      return def.labels
        ? [fillLayer(def.id), outlineLayer(def.id), polyLabelLayer(def.id)]
        : [fillLayer(def.id), outlineLayer(def.id)];
    case "line":
      return def.id === "subway-lines"
        ? [lineLayer(def.id), lineLabelLayer(def.id)]
        : [lineLayer(def.id)];
    case "point":
      if (def.id === "subway-stations") return [pointLayer(def.id), stationLabelLayer(def.id)];
      return [pointLayer(def.id)];
  }
}

export async function ensurePOISource(
  map: MlMap,
  def: POIDef,
): Promise<void> {
  const src = poiSourceId(def.id);
  if (map.getSource(src)) return;

  try {
    map.addSource(src, {
      type: "geojson",
      data: def.source,
      generateId: true,
    });
  } catch (err) {
    console.error(`[pois] addSource failed for ${def.id}:`, err);
    return;
  }

  const tryAddLayer = (spec: Parameters<MlMap["addLayer"]>[0], beforeId?: string) => {
    try {
      map.addLayer(spec, beforeId);
    } catch (err) {
      console.error(`[pois] addLayer failed for ${(spec as { id: string }).id}:`, err);
    }
  };

  if (def.geomType === "polygon") {
    tryAddLayer({
      id: fillLayer(def.id),
      type: "fill",
      source: src,
      paint: {
        "fill-color": def.color,
        "fill-opacity": def.fillOpacity ?? 0.35,
      },
      layout: { visibility: "none" },
    });
    tryAddLayer({
      id: outlineLayer(def.id),
      type: "line",
      source: src,
      paint: {
        "line-color": def.color,
        "line-width": def.lineWidth ?? 1.2,
        "line-opacity": 0.9,
      },
      layout: { visibility: "none" },
    });
    if (def.labels) {
      const labels = def.labels;
      map.addSource(polyLabelSource(def.id), { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      tryAddLayer({
        id: polyLabelLayer(def.id),
        type: "symbol",
        source: polyLabelSource(def.id),
        minzoom: labels.minZoom,
        layout: {
          "text-field": ["coalesce", ["get", labels.prop], ""],
          "text-font": ["Noto Sans Bold"],
          "text-size": zoomStopsExpression(POLY_LABEL_SIZE),
          "text-max-width": POLY_LABEL_MAX_WIDTH,
          "text-padding": 3,
          "text-variable-anchor": ["center", "top", "bottom", "left", "right"],
          "text-radial-offset": 0.6,
          visibility: "none",
        },
        paint: {
          "text-color": labels.color ?? "#1B5E20",
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.5,
        },
      });
      // One label per park, placed in its visible part — see dynamicLabels.ts
      await registerDynamicLabels(map, {
        sourceId: polyLabelSource(def.id),
        layerId: polyLabelLayer(def.id),
        url: def.source,
        nameKey: labels.prop,
        groupBy: labels.groupBy,
        include: labels.include,
        text: (p) => String(p?.[labels.prop] ?? ""),
        textSize: POLY_LABEL_SIZE,
        maxWidthEms: POLY_LABEL_MAX_WIDTH,
      });
    }
  } else if (def.geomType === "line") {
    const isSubway = def.id === "subway-lines";
    tryAddLayer({
      id: lineLayer(def.id),
      type: "line",
      source: src,
      paint: {
        "line-color": isSubway ? MTA_LINE_COLOR : def.color,
        "line-width": [
          "interpolate", ["linear"], ["zoom"],
          10, isSubway ? 1.5 : 1,
          14, isSubway ? 3 : 2.5,
          16, isSubway ? 5 : 4,
        ],
        "line-opacity": 0.9,
      },
      layout: {
        "line-cap": "round",
        "line-join": "round",
        visibility: "none",
      },
      ...(def.minZoom ? { minzoom: def.minZoom } : {}),
    });
    if (isSubway) {
      tryAddLayer({
        id: lineLabelLayer(def.id),
        type: "symbol",
        source: src,
        layout: {
          "symbol-placement": "line",
          "symbol-spacing": 350,
          "text-field": ["get", "route"],
          "text-font": ["Noto Sans Bold"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 10, 11, 14, 15],
          "text-allow-overlap": false,
          "text-ignore-placement": false,
          visibility: "none",
        },
        paint: {
          "text-color": MTA_LINE_COLOR,
          "text-halo-color": "#ffffff",
          "text-halo-width": 2,
        },
      });
    }
  } else if (def.geomType === "point" && (def.icon || def.iconByCategory)) {
    const image = await addPOIIcons(map, def);
    tryAddLayer({
      id: pointLayer(def.id),
      type: "symbol",
      source: src,
      layout: {
        "icon-image": image,
        "icon-size": def.iconSize ?? ICON_SIZE,
        ...(def.iconAnchor ? { "icon-anchor": def.iconAnchor } : {}),
        ...(def.iconSortKey ? { "symbol-sort-key": def.iconSortKey } : {}),
        // Behave like the dot layers: never hidden by, or hiding, labels
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        visibility: "none",
      },
      ...(def.minZoom ? { minzoom: def.minZoom } : {}),
      ...(pointFilters.has(def.id) ? { filter: pointFilters.get(def.id) } : {}),
    });
  } else if (def.geomType === "point" && def.graduated) {
    const prop = def.graduated.prop;
    // Big circles shouldn't hide pins: slot in under any icon layer already on the map
    const below = map.getStyle().layers.find((l) => l.id.startsWith("poi-") && l.type === "symbol")?.id;
    tryAddLayer({
      id: pointLayer(def.id),
      type: "circle",
      source: src,
      paint: {
        "circle-color": def.color,
        "circle-radius": graduatedRadius(prop),
        "circle-opacity": 0.72,
        "circle-stroke-width": 0.75,
        "circle-stroke-color": "#ffffff",
      },
      layout: {
        // Small circles on top of big ones, so every block stays clickable
        "circle-sort-key": ["-", ["to-number", ["get", prop], 0]],
        visibility: "none",
      },
    }, below);
  } else if (def.geomType === "point") {
    tryAddLayer({
      id: pointLayer(def.id),
      type: "circle",
      source: src,
      paint: {
        "circle-color": def.colorExpr !== undefined
          ? def.colorExpr as unknown as string
          : def.hollow ? "#888888" : def.color,
        "circle-radius": def.hollow ? HOLLOW_DOT_RADIUS : DOT_RADIUS,
        "circle-opacity": def.hollow ? 0.5 : 0.9,
        "circle-stroke-width": def.hollow ? 1.5 : 1,
        "circle-stroke-color": def.hollow ? def.color : "#ffffff",
        "circle-stroke-opacity": 0.9,
      },
      layout: { visibility: "none" },
      ...(def.minZoom ? { minzoom: def.minZoom } : {}),
      ...(pointFilters.has(def.id) ? { filter: pointFilters.get(def.id) } : {}),
    });
    if (def.hollow) {
      try { map.moveLayer(pointLayer(def.id)); } catch (_) {}
    }
    if (def.id === "subway-stations") {
      tryAddLayer({
        id: stationLabelLayer(def.id),
        type: "symbol",
        source: src,
        minzoom: 13.5,
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Bold"],
          "text-size": 15,
          "text-offset": [0, 1.2],
          "text-anchor": "top",
          "text-allow-overlap": false,
          "text-padding": 3,
          visibility: "none",
        },
        paint: {
          "text-color": "#003087",
          "text-halo-color": "#ffffff",
          "text-halo-width": 2,
        },
      });
    }
  }

  wirePOIInteractivity(map, def);
}

function wirePOIInteractivity(map: MlMap, def: POIDef): void {
  let popup: Popup | null = null;
  const interactive = def.geomType === "polygon"
    ? fillLayer(def.id)
    : def.geomType === "line"
      ? lineLayer(def.id)
      : pointLayer(def.id);

  map.on("mouseenter", interactive, () => {
    map.getCanvas().style.cursor = "pointer";
  });
  map.on("mouseleave", interactive, () => {
    map.getCanvas().style.cursor = "";
  });

  map.on("click", interactive, (e) => {
    if (clicksTaken() || !e.features?.length) return;
    const f = e.features[0] as MapGeoJSONFeature;
    const props = (f.properties ?? {}) as Record<string, unknown>;

    const rows = def.popupFields
      .map(({ key, label }) => {
        const v = props[key];
        if (v === undefined || v === null || v === "") return "";
        const str = String(v);
        const cell = isUrl(str)
          ? `<a class="popup-link" href="${escapeHtml(str)}" target="_blank" rel="noopener">${escapeHtml(str)}</a>`
          : escapeHtml(str);
        return `<dt>${escapeHtml(label)}</dt><dd>${cell}</dd>`;
      })
      .filter(Boolean)
      .join("");

    const attribution = `<a class="attribution-link" href="${def.attribution.href}" target="_blank" rel="noopener">${escapeHtml(def.attribution.name)}</a>`;

    popup?.remove();
    popup = new Popup({ closeOnClick: true, maxWidth: "320px" })
      .setLngLat(e.lngLat)
      .setHTML(
        `<div><strong>${escapeHtml(def.label)}</strong></div>` +
          `<dl>${rows}</dl>` +
          `<div style="margin-top:6px;font-size:11px;color:#999;">Source: ${attribution}</div>`,
      )
      .addTo(map);
  });
}

export function setPOIVisible(
  map: MlMap,
  def: POIDef,
  visible: boolean,
): void {
  const v = visible ? "visible" : "none";
  for (const id of poiLayerIds(def)) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", v);
  }
  if (visible && def.labels) refreshDynamicLabels(map, polyLabelLayer(def.id));
  for (const fn of visibilityListeners) fn(def.id, visible);
}

function isUrl(s: string): boolean {
  return s.startsWith("http://") || s.startsWith("https://");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
