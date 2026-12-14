import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";
import { dependencyName } from "./versions.mjs";
import { normalizeOrigin } from "./cli.mjs";
import { npmIdentity, readDeclarations } from "./git-diff.mjs";
import { GUARD_TOOL_LENGTH, privateScopes, workspacePackageNames } from "./guard.mjs";
import { digest, projectRoot, readState, rulesFor, saveState } from "./local-project.mjs";
import { loadMonitorStack, stackOrigin } from "./monitor-schedule.mjs";

function readManifest(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 2_000_000) throw Error("Expected a regular package.json smaller than 2 MB.");
  return readFileSync(file, "utf8");
}

// Each round reviews one manifest and/or explicitly supplied service names. The
// watcher never runs project scripts or reads lockfiles, source text or goals.
function inputs(root, manifest, names, versions) {
  const entries = [];
  let withheld = 0;
  if (manifest) {
    const parts = manifest.split(/[\\/]/);
    if (parts.at(-1) !== "package.json" || parts.some(p => !p || [".", "..", "node_modules", ".git"].includes(p) || p.includes(":"))) {
      throw Error("Use a relative package.json path inside this project.");
    }
    const dirs = [root];
    for (const part of parts.slice(0, -1)) {
      const child = path.join(dirs.at(-1), part);
      if (!lstatSync(child).isDirectory()) throw Error("The manifest must not pass through a symlink.");
      dirs.push(child);
    }
    const manifests = dirs.map((dir, index) => {
      try { return { dir, text: readManifest(path.join(dir, "package.json")) }; }
      catch (error) {
        if (index === dirs.length - 1 || error.code !== "ENOENT") throw error;
        return { dir, text: "{}" };
      }
    });
    const workspace = workspacePackageNames(manifests);
    const scopes = privateScopes(dirs);
    let data;
    try { data = JSON.parse(manifests.at(-1).text); }
    catch { throw Error("Malformed package.json."); }
    if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Malformed package.json.");
    const declarations = readDeclarations(data, "package.json");
    for (const [section, dependencies] of declarations) {
      for (const [key, spec] of dependencies) {
        const name = dependencyName(key, section);
        if (workspace.has(name)) { withheld++; continue; }
        const target = npmIdentity(name, spec, undefined, scopes);
        if (!target.name || workspace.has(target.name)) { withheld++; continue; }
        const versioned = versions && target.version && target.name + "@" + target.version;
        const tool = versioned && versioned.length <= GUARD_TOOL_LENGTH ? versioned : "https://npmjs.com/package/" + target.name;
        entries.push({ key: digest(section + "/" + key), tool });
      }
    }
  }
  for (const name of names) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,99}$/.test(name)) throw Error("--tool takes a public service name only.");
    entries.push({ key: digest("service/" + name), tool: name });
  }
  return { entries, withheld };
}

const hash = values => digest(JSON.stringify(values));
const clean = text => String(text ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 360);

function summarize(item) {
  const checks = item.checks;
  const terms = item.terms ?? [];
  const cost = terms.filter(term => term.text.startsWith("Cost:"));
  const access = terms.filter(term => !term.text.startsWith("Cost:"));
  const lifecycle = item.notice?.state || item.package?.verdict;
  const flags = item.package?.cautions ?? [];
  // Review dates alone do not change a decision.
  const snapshot = {
    cost: hash(cost.map(term => term.text)),
    terms: hash(access.map(term => term.text)),
    lifecycle: hash([item.notice?.state, item.package?.verdict, flags.map(flag => [flag.kind, flag.id, flag.severity, flag.text])]),
    rules: hash([item.status, checks.map(check => [check.key, check.status])]),
  };
  const problem = checks.find(check => check.status === "fail");
  const current = cost[0];
  const warning = flags[0];
  return {
    snapshot, status: item.status,
    issues: {
      cost: current?.text ?? "Price evidence unavailable",
      terms: access[0]?.text ?? "Service terms unavailable",
      lifecycle: item.notice?.text ?? warning?.text ?? item.package?.headline ?? "Package evidence changed",
      rules: problem?.detail ?? "Current verdict · " + item.status,
    },
    sources: { cost: current?.sourceUrl, terms: access[0]?.sourceUrl, rules: problem?.sourceUrl,
      lifecycle: item.notice?.sourceUrl ?? warning?.source ?? item.package?.facts?.[0]?.source },
    attention: !!warning || !!item.notice || ["retired", "newer-major", "unverified", "unsupported"].includes(lifecycle),
  };
}

function monitorTarget(values, requirements) {
  if (values.stack !== undefined) {
    const { root, stack, hash: fingerprint } = loadMonitorStack(values.stack, values["stack-hash"]);
    const apiOrigin = stackOrigin(values.api);
    const options = { requirements: stack.requirements, ...(stack.starter && { starter: stack.starter }) };
    const entries = [...new Set(stack.tools)].map(tool => ({ key: digest(tool), tool }));
    return { root, apiOrigin, context: hash([apiOrigin, fingerprint]), entries, withheld: 0, options };
  }
  const root = projectRoot(values.repo ?? ".");
  const names = [...new Set((values.tool ?? []).map(name => name.trim()))].sort();
  const manifest = values.manifest ?? (names.length ? undefined : "package.json");
  if (manifest === "") throw Error("Specify a package.json path.");
  const apiOrigin = normalizeOrigin(values.api);
  const context = hash([apiOrigin, manifest, names]);
  return {
    root, apiOrigin, context, ...inputs(root, manifest, names, !values["no-versions"]),
    options: rulesFor(root, values, requirements),
  };
}

export async function monitorOnce(values, requirements, fetchImpl = fetch) {
  const { root, apiOrigin, context, entries, withheld, options } = monitorTarget(values, requirements);
  const previous = readState(root, "monitor");
  const before = previous?.context === context ? previous.rows : undefined;
  const queries = [...new Set(entries.map(entry => entry.tool))];
  const answers = new Map();
  for (let i = 0; i < queries.length; i += 20) {
    const tools = queries.slice(i, i + 20);
    const response = await fetchImpl(`${apiOrigin}/api/stack-check`, {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ tools, ...options }), signal: AbortSignal.timeout(15000), redirect: "error", credentials: "omit",
    });
    if (!response.ok) throw Error("Monitor check returned HTTP " + response.status);
    let items;
    try { ({ items } = await response.json()); }
    catch { throw Error("Invalid monitoring response."); }
    if (!Array.isArray(items) || items.length !== tools.length) throw Error("Incomplete monitoring response.");
    for (const [index, item] of items.entries()) {
      const valid = ["pass", "fail", "unknown"];
      if (item?.input !== tools[index] || !valid.includes(item.status) || !Array.isArray(item.checks)
        || Object.keys(options.requirements).some(key => !item.checks.some(c => c?.key === key && valid.includes(c.status)))
        || (item.terms !== undefined && (!Array.isArray(item.terms) || item.terms.some(term => typeof term?.text !== "string")))) {
        throw Error("Invalid monitoring response.");
      }
      answers.set(item.input, summarize(item));
    }
  }
  const rows = {};
  const alerts = [];
  for (const { key, tool } of entries) {
    const { snapshot, issues, sources, status, attention } = answers.get(tool);
    rows[key] = snapshot;
    const prior = before?.[key];
    for (const kind of Object.keys(snapshot)) {
      const initialWarning = (kind === "rules" && status === "fail") || (kind === "lifecycle" && attention);
      if (prior ? prior[kind] === snapshot[kind] : !initialWarning) continue;
      alerts.push({ tool, kind, status, message: clean(issues[kind]), ...(sources[kind] && { source: clean(sources[kind]) }) });
    }
  }
  // Publish the new baseline only when all batches were valid.
  const checkedAt = new Date().toISOString();
  saveState(root, "monitor", { context, checkedAt, rows });
  const counts = { pass: 0, fail: 0, unknown: 0 };
  for (const answer of answers.values()) counts[answer.status]++;
  return { checkedAt, baseline: !before, counts, checked: queries.length, withheld, alerts };
}

export function formatMonitor(report) {
  const heading = report.baseline ? "Initial review" : "Changes since last review";
  return [
    heading + " · " + report.checkedAt,
    report.checked + " checked · " + report.counts.fail + " conflicts · " + report.counts.unknown + " unverified · " + report.withheld + " withheld",
    ...report.alerts.map(a => [a.tool, a.kind, a.message, a.source].filter(Boolean).join(" · ")),
    ...(!report.alerts.length ? ["No new alerts."] : []),
  ].join("\n");
}
