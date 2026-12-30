/** Small helpers shared by the command-line scripts. */

export class UsageError extends Error {}

/** Value of `--name value`. A flag with no value, or followed by another flag, is an error. */
export function flagValue(args: readonly string[], name: string): string | undefined {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const value = args[i + 1];
  if (value === undefined || value.startsWith("--")) throw new UsageError(`${name} needs a value`);
  return value;
}

export function requiredFlag(args: readonly string[], name: string): string {
  const value = flagValue(args, name);
  if (value === undefined) throw new UsageError(`${name} is required`);
  return value;
}

/** Runs a CLI body. Exit code 2 means wrong usage, 1 means the work failed. */
export async function runCli(usage: string, body: (args: readonly string[]) => Promise<void> | void): Promise<void> {
  try {
    await body(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`${err.message}\n\n${usage}`);
      process.exitCode = 2;
      return;
    }
    console.error(err instanceof Error ? `ERROR: ${err.message}` : err);
    process.exitCode = 1;
  }
}
