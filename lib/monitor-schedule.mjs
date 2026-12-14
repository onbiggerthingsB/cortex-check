import { execFileSync } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { normalizeOrigin } from "./cli.mjs";
import { privateScopes, scopeOf } from "./guard.mjs";
import { digest } from "./local-project.mjs";
import { readMonitorStack } from "./monitor-stack.mjs";

// A file's history is independent of the current checkout and sibling exports.
// Resolve the parent separately so forget still works after removing the file.
export function stackLocation(file) {
  if (!file?.trim()) throw Error("Use --stack PATH to choose a monitoring file.");
  const target = path.join(realpathSync(path.dirname(file)), path.basename(file));
  return { target, root: "monitor-stack:" + target };
}

function readFile(target) {
  const message = "Choose a regular monitoring file of at most 16 KB. Symbolic links are not supported.";
  if (!lstatSync(target).isFile()) throw Error(message);
  const fd = openSync(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 16 * 1024) throw Error(message);
    const content = readFileSync(fd, "utf8");
    try { return JSON.parse(content); }
    catch { throw Error("Invalid JSON in monitoring file."); }
  } finally {
    closeSync(fd);
  }
}

export function loadMonitorStack(file, expectedHash) {
  const location = stackLocation(file);
  const stack = readMonitorStack(readFile(location.target));
  if (typeof stack === "string") throw Error(stack);
  const hash = digest(JSON.stringify(stack));
  if (expectedHash !== undefined && expectedHash !== hash) {
    throw Error("Monitoring file changed. Review it and regenerate the schedule or restart the watch.");
  }
  const scopes = privateScopes([path.dirname(location.target)]);
  if (scopes.has("*") || stack.tools.some(tool => scopes.has(scopeOf(tool)))) {
    throw Error("A private registry may apply to this monitoring file. Confirm which tools are public before monitoring.");
  }
  return { ...location, stack, hash };
}

// Never copy credentials or query parameters from an environment variable into a plist.
export const stackOrigin = normalizeOrigin;

function string(value) {
  if (/[\x00-\x1f\x7f-\x9f\ufffe\uffff]/.test(value)) throw Error("Unsupported control character in schedule path.");
  return "<string>" + value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") + "</string>";
}

// Print only. No shell, installer, user-provided command or environment inheritance is needed.
export function monitorConfig(values, minutes) {
  const { target, root, hash } = loadMonitorStack(values.stack);
  const label = "local.cortex.monitor." + digest(root).slice(0, 16);
  const log = path.join(homedir(), "Library", "Logs", label);
  const args = [process.execPath, realpathSync(process.argv[1]), "monitor", "--stack", target,
    "--stack-hash", hash, "--api", stackOrigin(values.api), ...(values.notify ? ["--notify"] : [])];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>" + string(label),
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...args.map(arg => "    " + string(arg)),
    "  </array>",
    "  <key>RunAtLoad</key><true/>",
    "  <key>StartInterval</key><integer>" + minutes * 60 + "</integer>",
    "  <key>Umask</key><integer>63</integer>",
    "  <key>StandardOutPath</key>" + string(log + ".log"),
    "  <key>StandardErrorPath</key>" + string(log + ".error.log"),
    "</dict>",
    "</plist>",
  ].join("\n");
}

/**
 * No file paths, tool names or server text in AppleScript or on the lock screen.
 * @param {{alerts: unknown[], checkedAt?: string}} report
 * @param {(file: string, args: string[], options: {timeout: number, stdio: "ignore"}) => unknown} [execute]
 */
export function notifyMonitor(report, execute = execFileSync) {
  const count = report.alerts.length;
  if (!count) return;
  const text = count + (count === 1 ? " new stack alert." : " new stack alerts.");
  try {
    execute("/usr/bin/osascript", ["-e", 'display notification "' + text + '" with title "CORTEX"'],
      { timeout: 5000, stdio: "ignore" });
  } catch {
    console.error(report.checkedAt + " · Could not display the macOS notification. See the review output.");
  }
}
