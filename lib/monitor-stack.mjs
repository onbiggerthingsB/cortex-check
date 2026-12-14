// Shared by the Projects download and the standalone CLI. Keep this module browser-safe.
import { REQUIREMENTS, STARTERS } from "./rules-pack.mjs";
import { isNpmName, versionToSend } from "./versions.mjs";

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

function publicTool(tool) {
  if (typeof tool !== "string" || tool.length > 240 || tool !== tool.trim()) return false;
  // Keep exact catalog identities distinct. Never open these references as files or URLs.
  if (/^\/resources\/[a-zA-Z0-9_-]{1,180}$/.test(tool)) return true;
  if (STARTERS.some(({ slug }) => slug !== "weather-chart" &&
      (tool === "/starters/" + slug || tool === "/starters/" + slug + ".html"))) return true;
  if (/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,99}(?: \([a-zA-Z0-9 ._-]{1,40}\))?$/.test(tool) || isNpmName(tool)) return true;
  const at = tool.lastIndexOf("@");
  if (at < 1 || !isNpmName(tool.slice(0, at))) return false;
  const spec = tool.slice(at + 1);
  // Reject anything that would require redaction rather than silently changing the saved request.
  return versionToSend(spec).version === spec;
}

/**
 * A monitoring file grants no authority to select a server, command, schedule or local path.
 * @param {unknown} value
 * @returns {string | {version: 1, tools: string[], requirements: Partial<Record<import("./rules-pack.mjs").RulesPackRequirementKey, boolean>>, starter?: import("./rules-pack.mjs").RulesPackStarterSlug}}
 */
export function readMonitorStack(value) {
  if (!record(value) || value.version !== 1 || Object.keys(value).some(k => !["version", "tools", "requirements", "starter"].includes(k))) {
    return "Choose a version 1 monitoring file exported from Projects.";
  }
  if (!Array.isArray(value.tools) || value.tools.length < 1 || value.tools.length > 20) {
    return "Choose a stack of 1 to 20 public tools.";
  }
  const invalid = value.tools.findIndex(tool => !publicTool(tool));
  if (invalid !== -1) {
    return "Tool " + (invalid + 1) + " needs a public service or npm package name. Remove URLs, local paths or unsupported versions.";
  }
  if (!record(value.requirements) || Object.entries(value.requirements)
    .some(([key, flag]) => typeof flag !== "boolean" || !REQUIREMENTS.some(option => option.key === key))) {
    return "Use only recognized CORTEX requirements with true or false values.";
  }
  const requirements = Object.fromEntries(REQUIREMENTS.filter(({ key }) => value.requirements[key]).map(({ key }) => [key, true]));
  if (value.starter !== undefined && !STARTERS.some(({ slug }) => slug === value.starter)) {
    return "Choose an existing CORTEX starter.";
  }
  return { version: 1, tools: [...value.tools], requirements, ...(value.starter && { starter: value.starter }) };
}
