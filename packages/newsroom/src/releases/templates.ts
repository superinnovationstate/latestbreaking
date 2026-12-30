/** Every Lane A template. A brief names its template, and the daily check reads the release again with it. */
import type { LaneATemplate } from "./common.ts";
import { CPI } from "./cpi.ts";
import { FOMC } from "./fomc.ts";
import { GDP } from "./gdp.ts";
import { JOBS } from "./jobs.ts";
import { PCE } from "./pce.ts";

export const LANE_A: readonly LaneATemplate[] = [CPI, JOBS, PCE, GDP, FOMC];

export function laneATemplate(id: string): LaneATemplate {
  const template = LANE_A.find((t) => t.id === id);
  if (!template) throw new Error(`No Lane A template '${id}'`);
  return template;
}
