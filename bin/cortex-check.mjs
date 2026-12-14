#!/usr/bin/env node
import { setTimeout as delay } from "node:timers/promises";
import { monitorOnce, formatMonitor } from "../lib/monitor.mjs";
import { loadMonitorStack, monitorConfig, notifyMonitor, stackLocation, stackOrigin } from "../lib/monitor-schedule.mjs";
import { posix, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { forgetProject, mcpRules, projectRoot, readRules, rulesFor, saveState } from "../lib/local-project.mjs";
import { hookConfig, preflight } from "../lib/review-hook.mjs";
import { parseArgs } from "node:util";
import {
  DEFAULT_API_ORIGIN, formatMarkdownReport, formatTerminalReport, REQUIREMENT_KEYS, runCheck, runInit, STARTER_SLUGS,
} from "../lib/cli.mjs";

const HELP = `cortex-check — check package.json dependency changes with CORTEX (zero-clone).

Usage:
  cortex-check [options]              Check staged or branch package.json diffs
  cortex-check remember [options]     Save this project's --require and --starter on this device
  cortex-check recall [--json]        Show local rules and the matching MCP arguments
  cortex-check forget [--stack PATH]  Clear project rules and history, or just one exported stack's history
  cortex-check hook-config --client NAME  Print an opt-in project hook for codex, claude or cursor
  cortex-check hook --client NAME     Review the agent's event on stdin before it runs
  cortex-check monitor [options]      Compare package and service evidence with the last successful check
  cortex-check monitor-config --stack PATH  Print a macOS LaunchAgent plist for review. Installs nothing
  cortex-check init [options]         Scaffold AGENTS.md, CLAUDE.md, Cursor rule, Claude hook and the GitHub
                                      Action workflow

Check options:
  --repo PATH        Target Git repository (default: current directory)
  --staged           Compare HEAD with the Git index (default)
  --base REF         Compare merge-base(REF, HEAD) with --head
  --head REF         Proposed commit/branch (default: HEAD when --base is set)
  --manifest PATH    Limit check to one relative package.json path
  --starter SLUG     Starter context (${STARTER_SLUGS.join(", ")})
  --require KEY      Require rule (${REQUIREMENT_KEYS.join(", ")}); repeat for multiple
  --no-memory        Ignore this project's saved rules for this run
  --no-versions      Send package names only without declared semver versions
  --api URL          CORTEX origin (default: CORTEX_API_URL or ${DEFAULT_API_ORIGIN})
  --json             Write machine-readable JSON report
  --markdown         Write Markdown report (ideal for GitHub PR comments)
  --strict           Exit 2 on unverified packages (default exits 0 unless fail)

Monitor options:
  --tool NAME        Public service name (repeatable). Without --tool, default to package.json
  --manifest PATH    Review a manifest, alone or alongside explicitly named services
  --stack PATH       Check a Projects monitoring file with its own tools, rules and optional starter
  --notify           Request a macOS notification for new alerts with --stack (count only)
  --watch            Repeat in this terminal until Ctrl+C. No background service
  --interval MIN     Whole minutes for --watch or monitor-config (1–1440, default 60)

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
  const subcommand = ["init", "remember", "recall", "forget", "hook", "hook-config", "monitor", "monitor-config"].includes(argv[0]) ? argv.shift() : "check";
  const { values } = parseArgs({
    args: argv,
    options: {
      repo: { type: "string" },
      client: { type: "string" },
      "no-memory": { type: "boolean" },
      tool: { type: "string", multiple: true },
      stack: { type: "string" },
      "stack-hash": { type: "string" },
      notify: { type: "boolean" },
      watch: { type: "boolean" },
      interval: { type: "string" },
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

  if (subcommand !== "init" && (values["dry-run"] || values.force)) throw Error("Only init accepts --dry-run or --force.");
  if (!["monitor", "monitor-config"].includes(subcommand) && (values.watch || values.tool || values.interval !== undefined)) {
    throw Error("Use monitor with --tool, --watch or --interval.");
  }
  if (!["monitor", "monitor-config", "forget"].includes(subcommand)
    && (values.stack !== undefined || values["stack-hash"] !== undefined || values.notify)) {
    throw Error("Use --stack with monitor, monitor-config or forget.");
  }
  if (values.client && !["hook", "hook-config"].includes(subcommand)) throw Error("--client requires hook or hook-config.");
  // Never silently drop a privacy setting or change the target of an opt-in operation.
  const localFlags = ["repo", "json"];
  const checkFlags = ["repo", "api", "starter", "require", "no-memory", "no-versions"];
  const allowed = {
    remember: [...localFlags, "starter", "require"], recall: localFlags,
    forget: values.stack === undefined ? localFlags : ["stack", "json"],
    "hook-config": ["client", "no-memory", "no-versions", "json"],
    hook: [...checkFlags, "client"],
    monitor: values.stack === undefined
      ? [...checkFlags, "json", "tool", "watch", "interval", "manifest"]
      : ["stack", "stack-hash", "api", "notify", "json", "watch", "interval"],
    "monitor-config": ["stack", "api", "notify", "interval"],
  }[subcommand];
  const invalid = allowed && Object.keys(values).find(key => !allowed.includes(key));
  if (invalid) throw Error("--" + invalid + " is not supported by " + subcommand + ".");
  if (values.starter !== undefined && !STARTER_SLUGS.includes(values.starter)) {
    throw new Error(`Choose --starter from: ${STARTER_SLUGS.join(", ")}.`);
  }
  const requirements = {};
  for (const key of values.require ?? []) {
    if (!REQUIREMENT_KEYS.includes(key)) throw new Error(`Unknown --require ${JSON.stringify(key)}. Choose from: ${REQUIREMENT_KEYS.join(", ")}.`);
    requirements[key] = true;
  }

  if (subcommand === "hook-config") {
    console.log(JSON.stringify(hookConfig(values.client, resolve(process.argv[1]), values), null, 2));
    process.exit(0);
  }
  if (subcommand === "monitor" || subcommand === "monitor-config") {
    if (subcommand === "monitor" && values.interval !== undefined && !values.watch) throw Error("--interval requires --watch.");
    const minutes = values.interval ?? "60";
    if (!/^[1-9][0-9]{0,3}$/.test(minutes) || Number(minutes) > 1440) throw Error("Use an interval of 1 to 1440 minutes.");
    if (subcommand === "monitor-config") {
      console.log(monitorConfig(values, Number(minutes)));
      process.exit(0);
    }
    if (values.notify && process.platform !== "darwin") throw Error("--notify requires macOS.");
    if (values.watch && values.stack !== undefined) {
      values.api = stackOrigin(values.api);
      values["stack-hash"] = loadMonitorStack(values.stack, values["stack-hash"]).hash;
    }
    do {
      try {
        const report = await monitorOnce(values, requirements);
        console.log(values.json ? JSON.stringify(report) : formatMonitor(report));
        if (values.notify) notifyMonitor(report);
      } catch (error) {
        if (!values.watch) throw error;
        console.error("Review unavailable. Kept the previous baseline. Retrying in " + minutes + " minutes. " + error.message);
      }
      if (values.watch) await delay(Number(minutes) * 60000);
    } while (values.watch);
  } else if (subcommand === "hook") {
    const outcome = await preflight(readFileSync(0, "utf8"), values, requirements);
    if (outcome.stdout) process.stdout.write(outcome.stdout);
    if (outcome.stderr) process.stderr.write(outcome.stderr);
    process.exitCode = outcome.exitCode;
  } else if (["remember", "recall", "forget"].includes(subcommand)) {
    const root = values.stack === undefined ? projectRoot(values.repo ?? ".") : stackLocation(values.stack).root;
    if (subcommand === "forget") {
      forgetProject(root);
      const message = values.stack === undefined ? "Cleared local project rules and monitoring history." : "Cleared this stack's monitoring history.";
      console.log(values.json ? '{"cleared":true}' : message);
    } else {
      if (subcommand === "remember") {
        if (!values.starter && !values.require?.length) throw Error("Specify --require or --starter. Use forget to clear the project.");
        saveState(root, "rules", { version: 1, requirements, starter: values.starter });
      }
      const rules = readRules(root);
      const flags = mcpRules(rules);
      console.log(values.json ? JSON.stringify({ ...rules, mcp: flags }, null, 2)
        : "Local project rules for MCP · " + JSON.stringify(flags));
    }
  } else if (subcommand === "init") {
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

  if (subcommand === "check") {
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
      ...rulesFor(projectRoot(values.repo ?? "."), values, requirements),
      includeVersions: !values["no-versions"],
      api: values.api,
    });

    if (values.json) console.log(JSON.stringify(report, null, 2));
    else if (values.markdown) console.log(formatMarkdownReport(report));
    else console.log(formatTerminalReport(report));

    if (report.status === "fail") process.exitCode = 1;
    else if (report.status === "unknown" && values.strict) process.exitCode = 2;
    else process.exitCode = 0;
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (process.argv.includes("--json")) console.log(JSON.stringify({ status: "error", error: message }));
  else console.error((process.argv.includes("--stack-hash") ? new Date().toISOString() + " · " : "") + "cortex-check failed: " + message);
  process.exitCode = 3;
}
