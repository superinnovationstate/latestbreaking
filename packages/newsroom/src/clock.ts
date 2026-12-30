/** Eastern time, in which the agencies publish. Pure: every function takes its instant as an argument. */
const EASTERN = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "2026-12-10" and "08:30" at Washington, as UTC. Tries both offsets, so it needs no table of clock changes. */
export function easternToUtc(date: string, time: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) throw new RangeError(`Not a date and time: ${date} ${time}`);
  for (const offset of ["-05:00", "-04:00"]) {
    const instant = new Date(`${date}T${time}:00${offset}`);
    if (Number.isNaN(instant.getTime())) throw new RangeError(`Not a date and time: ${date} ${time}`);
    if (EASTERN.format(instant).replace(", ", "T") === `${date}T${time}`) return utcSeconds(instant);
  }
  throw new RangeError(`${date} ${time} does not exist in Washington`);
}

export const utcSeconds = (instant: Date): string => instant.toISOString().replace(/\.\d+Z$/, "Z");
export const hoursBetween = (fromUtc: string, toUtc: string): number => (Date.parse(toUtc) - Date.parse(fromUtc)) / 3_600_000;

/** The slot a run belongs to: both clocks name the same one, so only the first of them does the work. */
export function slotOf(instant: Date, minutes: number): string {
  const ms = instant.getTime();
  if (!Number.isFinite(ms)) throw new RangeError("Slot instant is not a valid Date");
  if (!Number.isFinite(minutes) || minutes <= 0) throw new RangeError(`Slot size must be a positive number of minutes, got ${minutes}`);
  const size = minutes * 60_000;
  return utcSeconds(new Date(Math.floor(ms / size) * size));
}
