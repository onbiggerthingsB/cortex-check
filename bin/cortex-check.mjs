#!/usr/bin/env node
import { posix } from "node:path";
import { parseArgs } from "node:util";
import {
  DEFAULT_API_ORIGIN, formatMarkdownReport, formatTerminalReport, REQUIREMENT_KEYS, runCheck, runInit, STARTER_SLUGS,
} from "../lib/cli.mjs";

const HELP = `cortex-check — check package.json dependency changes with CORTEX (zero-clone).

Usage:
  cortex-check [options]              Check staged or branch package.json diffs
  cortex-check init [options]         Scaffold AGENTS.md, CLAUDE.md, Cursor rule and Claude hook (the GitHub Action
                                      workflow arrives with the action pin refresh)

Check options:
  --repo PATH        Target Git repository (default: current directory)
  --staged           Compare HEAD with the Git index (default)
  --base REF         Compare merge-base(REF, HEAD) with --head
  --head REF         Proposed commit/branch (default: HEAD when --base is set)
  --manifest PATH    Limit check to one relative package.json path
  --starter SLUG     Starter context (${STARTER_SLUGS.join(", ")})
  --require KEY      Require rule (${REQUIREMENT_KEYS.join(", ")}); repeat for multiple
  --no-versions      Send package names only without declared semver versions
  --api URL          CORTEX origin (default: CORTEX_API_URL or ${DEFAULT_API_ORIGIN})
  --json             Write machine-readable JSON report
  --markdown         Write Markdown report (ideal for GitHub PR comments)
  --strict           Exit 2 on unverified packages (default exits 0 unless fail)

Init options:
  --repo PATH        Target directory (default: current directory)
  --force            Overwrite existing guardrail files (.claude/settings.json is always merged,
                     and nothing is written through a symbolic link)
  --dry-run          Print files that would be created without writing
  --starter SLUG     Embed starter context in generated rules/hook
  --require KEY      Embed requirement flag in generated rules/hook
  --api URL          CORTEX origin to embed`;

try {
  const argv = process.argv.slice(2);
  const subcommand = argv[0] === "init" ? "init" : "check";
  const args = subcommand === "init" ? argv.slice(1) : argv;
  const { values } = parseArgs({
    args,
    options: {
      repo: { type: "string" },
      staged: { type: "boolean" },
      base: { type: "string" },
      head: { type: "string" },
      manifest: { type: "string" },
      starter: { type: "string" },
      require: { type: "string", multiple: true },
      "no-versions": { type: "boolean" },
      api: { type: "string" },
      json: { type: "boolean" },
      markdown: { type: "boolean" },
      strict: { type: "boolean" },
      force: { type: "boolean" },
      "dry-run": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }

  if (values.starter !== undefined && !STARTER_SLUGS.includes(values.starter)) {
    throw new Error(`Choose --starter from: ${STARTER_SLUGS.join(", ")}.`);
  }
  const requirements = {};
  for (const key of values.require ?? []) {
    if (!REQUIREMENT_KEYS.includes(key)) throw new Error(`Unknown --require ${JSON.stringify(key)}. Choose from: ${REQUIREMENT_KEYS.join(", ")}.`);
    requirements[key] = true;
  }

  if (subcommand === "init") {
    const result = runInit({
      repo: values.repo,
      api: values.api,
      requirements,
      starter: values.starter,
      force: values.force,
      dryRun: values["dry-run"],
    });
    if (values.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      const verb = result.dryRun ? "Would write" : "Wrote";
      const merged = new Set(result.merged);
      if (result.written.length) {
        console.log(`${verb}:\n` + result.written.map(p => `  + ${p}${merged.has(p) ? " (merged: the CORTEX hook registered, other settings kept)" : ""}`).join("\n"));
      }
      if (result.skipped.length) console.log("Kept as they are (pass --force to overwrite; .claude/settings.json is only ever merged):\n" + result.skipped.map(p => `  = ${p}`).join("\n"));
      if (result.refused.length) console.error("Refused:\n" + result.refused.map(entry => `  ! ${entry.path}: ${entry.reason}`).join("\n"));
      if (result.heldBack.length) console.log("Held back:\n" + result.heldBack.map(entry => `  - ${entry.path}: ${entry.reason}`).join("\n"));
      for (const note of result.notes) console.log(`Note: ${note}`);
    }
    process.exit(result.refused.length ? 1 : 0);
  }

  if ((values.base !== undefined && !values.base) || (values.head !== undefined && !values.head)
    || (values.staged && values.base) || (values.head && !values.base)) {
    throw new Error("Choose --staged or --base REF [--head REF].");
  }
  if (values.manifest !== undefined && (posix.basename(values.manifest) !== "package.json" || posix.isAbsolute(values.manifest)
    || values.manifest.split("/").some(part => !part || part === "." || part === ".." || part === "node_modules"))) {
    throw new Error("--manifest needs a relative package.json path outside node_modules.");
  }

  const report = await runCheck({
    repo: values.repo,
    base: values.base,
    head: values.head,
    manifest: values.manifest,
    starter: values.starter,
    requirements,
    includeVersions: !values["no-versions"],
    api: values.api,
  });

  if (values.json) console.log(JSON.stringify(report, null, 2));
  else if (values.markdown) console.log(formatMarkdownReport(report));
  else console.log(formatTerminalReport(report));

  if (report.status === "fail") process.exitCode = 1;
  else if (report.status === "unknown" && values.strict) process.exitCode = 2;
  else process.exitCode = 0;
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (process.argv.includes("--json")) console.log(JSON.stringify({ status: "error", error: message }));
  else console.error("cortex-check failed: " + message);
  process.exitCode = 3;
}
