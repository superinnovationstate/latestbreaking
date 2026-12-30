#!/usr/bin/env node
/** Puts the data of the `content` branch into this checkout before a build (scripts/lib/contentBranch.ts). */
import { overlayContent } from "./lib/contentBranch.ts";
import { requiredFlag, runCli } from "./lib/cli.ts";

await runCli("Usage: node scripts/overlay-content.ts --from <checkout of the content branch>", (args) => {
  const { briefs, takedowns } = overlayContent(requiredFlag(args, "--from"), process.cwd());
  console.log(`Copied ${briefs.length} checked briefs. ${takedowns} pages are taken down.`);
});
