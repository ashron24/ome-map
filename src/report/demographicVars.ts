/**
 * The area report's Demographics page: which ACS 5-year tract counts it adds
 * up, and how it lays them out. Shared with scripts/fetch_census_stats.ts,
 * which fetches every variable named here into tract-stats.json.
 */

import { BIRTH_COUNTRIES } from "./birthCountries.ts";

export type StatRow = {
  label: string;
  /** Census variables summed for the estimate */
  vars: string[];
  /** 1 for a subgroup under the row above */
  indent?: number;
  /** No percent for this row, in a section that has them */
  noPct?: boolean;
};

export type StatSection = {
  title: string;
  /** Variables summed for the percent column's base; no percent column without one */
  of?: string[];
  /** What the percent column is a share of */
  ofLabel?: string;
  /** For the note under the page's tables, when the percents aren't of the whole population */
  basis?: string;
  rows: StatRow[];
  /** Rows with fewer people than this in the area are left out */
  minCount?: number;
  /** Rows by their total, largest first */
  sortDesc?: boolean;
  /** Only this many rows (after sorting) */
  top?: number;
  /** Label over the table's first column; such a table gets its own header row */
  head?: string;
  /** 1 for the right-hand column of the page (default left) */
  column?: 0 | 1;
};

const r = (label: string, v: string | string[], indent = 0): StatRow =>
  ({ label, vars: Array.isArray(v) ? v : [v], indent });

/** Detailed Hispanic and Asian groups with fewer people in the area are left out */
const SUBGROUP_MIN = 700;

/** B01001 (sex by age) cells, men and women: ages are cells 3–6 (under 18) and 20–25 (65 and over) for men, 24 later for women */
const ageCells = (from: number, to: number) =>
  [0, 24].flatMap((offset) =>
    Array.from({ length: to - from + 1 }, (_, i) => `B01001_${String(from + i + offset).padStart(3, "0")}E`));

export const MEDIAN_INCOME_VAR = "B19013_001E";
export const TOTAL_POP_VAR = "B01003_001E";

export const STAT_SECTIONS: StatSection[] = [
  {
    title: "Population",
    head: "Population, Socio-Economic, & Housing",
    rows: [r("Total population", TOTAL_POP_VAR)],
  },
  {
    title: "Race and Hispanic Origin",
    of: ["B03002_001E"],
    ofLabel: "% of population",
    rows: [
      r("Not Hispanic or Latino", "B03002_002E"),
      r("White", "B03002_003E", 1),
      r("Black or African American", "B03002_004E", 1),
      r("Asian", "B03002_006E", 1),
      r("Hispanic or Latino (any race)", "B03002_012E"),
    ],
  },
  {
    title: "Age",
    of: ["B01001_001E"],
    ofLabel: "% of population",
    rows: [
      r("Under Age 18", ageCells(3, 6)),
      r("Age 65 and Over", ageCells(20, 25)),
    ],
  },
  {
    title: "Foreign Born by Country of Birth",
    column: 1,
    head: "Foreign Born Country",
    of: ["B05002_013E"],
    ofLabel: "% of foreign born",
    basis: "countries of birth (of the foreign-born population)",
    minCount: 1,
    sortDesc: true,
    // How many rows each right-column table shows is set on the page, so the columns end level
    rows: BIRTH_COUNTRIES.map(([v, label]) => r(label, v)),
  },
  {
    title: "Hispanic or Latino by Origin",
    column: 1,
    head: "Latino Subgroup",
    sortDesc: true,
    of: ["B03001_003E"],
    ofLabel: "% of Hispanic or Latino",
    basis: "Latino subgroups (of the Hispanic or Latino population)",
    minCount: SUBGROUP_MIN,
    rows: [
      r("Mexican", "B03001_004E"),
      r("Puerto Rican", "B03001_005E"),
      r("Cuban", "B03001_006E"),
      r("Dominican", "B03001_007E"),
      r("Costa Rican", "B03001_009E"),
      r("Guatemalan", "B03001_010E"),
      r("Honduran", "B03001_011E"),
      r("Nicaraguan", "B03001_012E"),
      r("Panamanian", "B03001_013E"),
      r("Salvadoran", "B03001_014E"),
      r("Other Central American", "B03001_015E"),
      r("Argentinean", "B03001_017E"),
      r("Bolivian", "B03001_018E"),
      r("Chilean", "B03001_019E"),
      r("Colombian", "B03001_020E"),
      r("Ecuadorian", "B03001_021E"),
      r("Paraguayan", "B03001_022E"),
      r("Peruvian", "B03001_023E"),
      r("Uruguayan", "B03001_024E"),
      r("Venezuelan", "B03001_025E"),
      r("Other South American", "B03001_026E"),
    ],
  },
  {
    // Numbers are the 2024 release's, which added Afghan under Central Asian.
    title: "Asian by Detailed Group",
    column: 1,
    head: "Asian Subgroup",
    sortDesc: true,
    of: ["B02015_001E"],
    ofLabel: "% of Asian (alone)",
    basis: "Asian subgroups (of the Asian alone population)",
    minCount: SUBGROUP_MIN,
    rows: [
      r("Chinese, except Taiwanese", "B02015_002E"),
      r("Hmong", "B02015_003E"),
      r("Japanese", "B02015_004E"),
      r("Korean", "B02015_005E"),
      r("Mongolian", "B02015_006E"),
      r("Okinawan", "B02015_007E"),
      r("Taiwanese", "B02015_008E"),
      r("Other East Asian", "B02015_009E"),
      r("Burmese", "B02015_010E"),
      r("Cambodian", "B02015_011E"),
      r("Filipino", "B02015_012E"),
      r("Indonesian", "B02015_013E"),
      r("Laotian", "B02015_014E"),
      r("Malaysian", "B02015_015E"),
      r("Mien", "B02015_016E"),
      r("Singaporean", "B02015_017E"),
      r("Thai", "B02015_018E"),
      r("Vietnamese", "B02015_019E"),
      r("Other Southeast Asian", "B02015_020E"),
      r("Asian Indian", "B02015_021E"),
      r("Bangladeshi", "B02015_022E"),
      r("Bhutanese", "B02015_023E"),
      r("Nepalese", "B02015_024E"),
      r("Pakistani", "B02015_025E"),
      r("Sikh", "B02015_026E"),
      r("Sri Lankan", "B02015_027E"),
      r("Other South Asian", "B02015_028E"),
      r("Afghan", "B02015_029E"),
      r("Kazakh", "B02015_030E"),
      r("Uzbek", "B02015_031E"),
      r("Other Central Asian", "B02015_032E"),
    ],
  },
  {
    title: "Nativity and Citizenship",
    of: ["B05002_001E"],
    ofLabel: "% of population",
    rows: [
      r("Foreign born", "B05002_013E"),
      r("Naturalized citizen", "B05001_005E", 1),
      r("Not a U.S. citizen", "B05001_006E", 1),
    ],
  },
  {
    title: "Language",
    of: ["B06007_001E"],
    ofLabel: "% of population 5 and over",
    basis: "limited English proficiency (of people age 5 and over)",
    rows: [r("Limited English proficiency", ["B06007_005E", "B06007_008E"])],
  },
  {
    // Median household income is put just above this, in compute.ts
    title: "Poverty",
    of: ["B17001_001E"],
    ofLabel: "% of population",
    basis: "poverty (of people whose poverty status is determined)",
    rows: [r("Population below poverty level", "B17001_002E")],
  },
  {
    title: "Housing",
    of: ["B25003_001E"],
    ofLabel: "% of occupied units",
    basis: "housing (of occupied units)",
    rows: [
      { ...r("Total housing units", "B25001_001E"), noPct: true },
      r("Occupied housing units", "B25003_001E"),
      r("Owner occupied", "B25003_002E", 1),
      r("Renter occupied", "B25003_003E", 1),
    ],
  },
];

/** Every variable the page uses, each once */
export const STAT_VARS: string[] = [...new Set([
  TOTAL_POP_VAR,
  MEDIAN_INCOME_VAR,
  ...STAT_SECTIONS.flatMap((s) => [...(s.of ?? []), ...s.rows.flatMap((row) => row.vars)]),
])];
