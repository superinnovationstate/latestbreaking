import { CHECKED_2026_12_22, CHECKED_2026_12_23, type Sourced } from "./source.ts";

export type PovertyRegion = "contiguous_48_dc" | "alaska" | "hawaii";
export type PovertyTable = Readonly<Record<PovertyRegion, { readonly first: number; readonly perAdditional: number }>>;

export const HHS_POVERTY_2026: Sourced<PovertyTable> = {
  source: {
    agency: "HHS",
    title: "2026 HHS Poverty Guidelines",
    url: "https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines",
    locator: "2026 tables for the 48 states and DC, Alaska, and Hawaii",
    checkedOnUtcDate: CHECKED_2026_12_22,
    checkedAgainst: "primary_document",
  },
  value: {
    contiguous_48_dc: { first: 15_960, perAdditional: 5_680 },
    alaska: { first: 19_950, perAdditional: 7_100 },
    hawaii: { first: 18_360, perAdditional: 6_530 },
  },
};

export const HHS_POVERTY_2025: Sourced<PovertyTable> = {
  source: {
    agency: "Federal Register",
    title: "HHS, Annual Update of the HHS Poverty Guidelines (2025)",
    url: "https://www.federalregister.gov/documents/2025/01/17/2025-01377/annual-update-of-the-hhs-poverty-guidelines",
    locator: "2025 tables for the 48 states and DC, Alaska, and Hawaii",
    checkedOnUtcDate: CHECKED_2026_12_23,
    checkedAgainst: "primary_document",
  },
  value: {
    contiguous_48_dc: { first: 15_650, perAdditional: 5_500 },
    alaska: { first: 19_550, perAdditional: 6_880 },
    hawaii: { first: 17_990, perAdditional: 6_330 },
  },
};

/** The 2026-27 FAFSA uses the prior-prior-year (2024) guidelines, per the SAI guide. */
export const HHS_POVERTY_2024: Sourced<PovertyTable> = {
  source: {
    agency: "HHS",
    title: "Annual Update of the HHS Poverty Guidelines (89 FR 2961)",
    url: "https://www.federalregister.gov/documents/2024/01/17/2024-00796/annual-update-of-the-hhs-poverty-guidelines",
    locator: "2024 tables",
    checkedOnUtcDate: CHECKED_2026_12_23,
    checkedAgainst: "primary_document",
  },
  value: {
    contiguous_48_dc: { first: 15_060, perAdditional: 5_380 },
    alaska: { first: 18_810, perAdditional: 6_730 },
    hawaii: { first: 17_310, perAdditional: 6_190 },
  },
};
