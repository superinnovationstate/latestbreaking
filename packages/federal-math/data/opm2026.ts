import { CHECKED_2026_12_22, type Sourced } from "./source.ts";

/** 2026 General Schedule base pay, grades 1-15 by steps 1-10. Grades 1 and 2 have uneven steps. */
export const GS_BASE_PAY_2026: Sourced<readonly (readonly number[])[]> = {
  source: {
    agency: "OPM",
    title: "Salary Table 2026-GS",
    url: "https://www.opm.gov/policy-data-oversight/pay-leave/salaries-wages/salary-tables/26Tables/html/GS.aspx",
    locator: "annual rates by grade and step",
    checkedOnUtcDate: CHECKED_2026_12_22,
    checkedAgainst: "primary_document",
  },
  value: [
    [22_584, 23_341, 24_092, 24_840, 25_589, 26_028, 26_771, 27_519, 27_550, 28_248],
    [25_393, 25_997, 26_839, 27_550, 27_858, 28_677, 29_496, 30_315, 31_134, 31_953],
    [27_708, 28_632, 29_556, 30_480, 31_404, 32_328, 33_252, 34_176, 35_100, 36_024],
    [31_103, 32_140, 33_177, 34_214, 35_251, 36_288, 37_325, 38_362, 39_399, 40_436],
    [34_799, 35_959, 37_119, 38_279, 39_439, 40_599, 41_759, 42_919, 44_079, 45_239],
    [38_791, 40_084, 41_377, 42_670, 43_963, 45_256, 46_549, 47_842, 49_135, 50_428],
    [43_106, 44_543, 45_980, 47_417, 48_854, 50_291, 51_728, 53_165, 54_602, 56_039],
    [47_738, 49_329, 50_920, 52_511, 54_102, 55_693, 57_284, 58_875, 60_466, 62_057],
    [52_727, 54_485, 56_243, 58_001, 59_759, 61_517, 63_275, 65_033, 66_791, 68_549],
    [58_064, 59_999, 61_934, 63_869, 65_804, 67_739, 69_674, 71_609, 73_544, 75_479],
    [63_795, 65_922, 68_049, 70_176, 72_303, 74_430, 76_557, 78_684, 80_811, 82_938],
    [76_463, 79_012, 81_561, 84_110, 86_659, 89_208, 91_757, 94_306, 96_855, 99_404],
    [90_925, 93_956, 96_987, 100_018, 103_049, 106_080, 109_111, 112_142, 115_173, 118_204],
    [107_446, 111_028, 114_610, 118_192, 121_774, 125_356, 128_938, 132_520, 136_102, 139_684],
    [126_384, 130_597, 134_810, 139_023, 143_236, 147_449, 151_662, 155_875, 160_088, 164_301],
  ],
};

export const GS_LOCALITY_2026: Sourced<Readonly<Record<string, { readonly label: string; readonly pct: number }>>> = {
  source: {
    agency: "OPM",
    title: "Complete set of 2026 locality pay tables",
    url: "https://www.opm.gov/policy-data-oversight/pay-leave/salaries-wages/salary-tables/pdf/2026/saltbl.pdf",
    locator: "locality payment stated in each table heading",
    checkedOnUtcDate: CHECKED_2026_12_22,
    checkedAgainst: "primary_document",
  },
  value: {
    rest_of_us: { label: "Rest of U.S.", pct: 17.06 },
    washington_dc: { label: "Washington-Baltimore-Arlington, DC-MD-VA-WV-PA", pct: 33.94 },
    san_francisco: { label: "San Jose-San Francisco-Oakland, CA", pct: 46.34 },
    new_york: { label: "New York-Newark, NY-NJ-CT-PA", pct: 37.95 },
    los_angeles: { label: "Los Angeles-Long Beach, CA", pct: 36.47 },
    seattle: { label: "Seattle-Tacoma, WA", pct: 31.57 },
    boston: { label: "Boston-Worcester-Providence, MA-RI-NH-CT-ME-VT", pct: 32.58 },
    chicago: { label: "Chicago-Naperville, IL-IN-WI", pct: 30.86 },
    houston: { label: "Houston-The Woodlands, TX", pct: 35.0 },
    denver: { label: "Denver-Aurora, CO", pct: 30.52 },
  },
};

export const EXECUTIVE_LEVEL_IV_2026: Sourced<number> = {
  source: {
    agency: "Federal Register",
    title: "Adjustments of Certain Rates of Pay, Schedule 5 (Executive Schedule)",
    url: "https://www.federalregister.gov/documents/2025/12/23/2025-23844/adjustments-of-certain-rates-of-pay",
    locator: "Schedule 5, Level IV",
    checkedOnUtcDate: CHECKED_2026_12_22,
    checkedAgainst: "primary_document",
  },
  value: 197_200,
};
