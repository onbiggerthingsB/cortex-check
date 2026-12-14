// Look up rules by canonical folder, never by a remote URL or a repository-supplied config file.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { REQUIREMENTS, STARTERS } from "./rules-pack.mjs";

export function projectRoot(start) {
  const folder = realpathSync(start);
  let manifest;
  for (let dir = folder; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, ".git"))) return dir;
    if (!manifest && existsSync(path.join(dir, "package.json"))) manifest = dir;
    if (path.dirname(dir) === dir) return manifest ?? folder;
  }
}

export const digest = value => createHash("sha256").update(value).digest("hex");

function location(root, part) {
  if (!["rules", "monitor"].includes(part)) throw Error("Invalid project state.");
  const parent = path.join(homedir(), ".cortex");
  const base = path.join(parent, "projects");
  for (const dir of [parent, base]) {
    try { if (!lstatSync(dir).isDirectory()) throw Error("Expected a private local CORTEX directory."); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return path.join(base, digest(root) + "." + part + ".json");
}

export function readState(root, part) {
  const file = location(root, part);
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 2_000_000) throw Error();
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw Error("Cannot read local CORTEX " + part + ". Inspect or clear the saved state.");
  }
}

export function saveState(root, part, data) {
  const file = location(root, part);
  const serialized = JSON.stringify(data) + "\n";
  if (Buffer.byteLength(serialized) > 2_000_000) throw Error("Local CORTEX state is too large.");
  const base = path.dirname(file);
  for (const dir of [path.dirname(base), base]) {
    try { mkdirSync(dir, { mode: 0o700 }); }
    catch (error) { if (error.code !== "EEXIST" || !lstatSync(dir).isDirectory()) throw error; }
  }
  const temp = file + "." + randomBytes(12).toString("hex");
  writeFileSync(temp, serialized, { flag: "wx", mode: 0o600 });
  try { renameSync(temp, file); }
  catch (error) { unlinkSync(temp); throw error; }
}

export function forgetProject(root) {
  for (const part of ["rules", "monitor"]) {
    try { unlinkSync(location(root, part)); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
}

export function readRules(root) {
  const saved = readState(root, "rules");
  if (saved === undefined) return { requirements: {} };
  if (!saved || saved.version !== 1 || !saved.requirements || typeof saved.requirements !== "object"
    || Array.isArray(saved.requirements) || Object.keys(saved).some(key => !["version", "requirements", "starter"].includes(key))
    || Object.entries(saved.requirements).some(([key, value]) => value !== true || !REQUIREMENTS.some(item => item.key === key))
    || (saved.starter !== undefined && !STARTERS.some(item => item.slug === saved.starter))) {
    throw Error("Invalid CORTEX memory. Use remember to replace it or forget to clear it.");
  }
  return { requirements: saved.requirements, ...(saved.starter && { starter: saved.starter }) };
}

export function rulesFor(root, values, requirements) {
  const saved = values["no-memory"] ? {} : readRules(root);
  const starter = values.starter ?? saved.starter;
  return { requirements: { ...saved.requirements, ...requirements }, ...(starter && { starter }) };
}

/** A public-only argument object for an agent's next check. */
export function mcpRules({ requirements, starter }) {
  return Object.fromEntries([
    ...REQUIREMENTS.filter(option => requirements[option.key]).map(option => [option.param, true]),
    ...(starter ? [["starter", starter]] : []),
  ]);
}
