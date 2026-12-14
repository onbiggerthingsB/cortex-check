/**
 * Zero-clone CORTEX CLI core: checks Git package.json diffs via POST /api/stack-check
 * and scaffolds cross-agent guardrail files via `cortex-check init`.
 */
import { closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import path from "node:path";
import { npmIdentity, readDependencyChanges } from "./git-diff.mjs";
import { checkedApiOrigin, reviewStatus, advisoryLine, failingAdvisoryOf, GUARD_TOOL_LENGTH, privateScopes } from "./guard.mjs";
import { heldBackFiles, HOOK_PATH, hookEntry, packOrigin, REQUIREMENTS, rulesPack, SETTINGS_PATH, STARTERS } from "./rules-pack.mjs";

export const DEFAULT_API_ORIGIN = "https://pomfret-coding-index.vercel.app";
export const REQUIREMENT_KEYS = REQUIREMENTS.map(option => option.key);
export const STARTER_SLUGS = STARTERS.map(starter => starter.slug);
const BATCH_SIZE = 20;

const terminalText = value => String(value).replace(/[\x00-\x1f\x7f-\x9f]/g, char => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"));

export function normalizeOrigin(origin) {
  const clean = (origin || process.env.CORTEX_API_URL || DEFAULT_API_ORIGIN).trim().replace(/\/+$/, "");
  const parsed = checkedApiOrigin(clean);
  if (!parsed) throw new Error("Invalid --api origin. Use HTTPS or a loopback address without credentials or a path.");
  return parsed;
}

export async function runCheck(options) {
  const apiOrigin = normalizeOrigin(options.api);
  const repo = path.resolve(options.repo ?? ".");
  const { manifests, comparison, localPackages, npmrc } = readDependencyChanges(repo, {
    base: options.base,
    head: options.head,
    manifest: options.manifest,
  });
  const requirements = options.requirements ?? {};
  const includeVersions = options.includeVersions !== false;
  const fetcher = options.fetch ?? fetch;

  const queries = [];
  const queryMap = new Map();
  // Scopes an .npmrc or .yarnrc sends to another registry, unioned over every manifest in the diff: the working tree's
  // files from each manifest's folder up to the Git top level, the same paths in the compared commits, and the user's
  // and global config.
  const scopes = privateScopes(npmrc.dirs, process.env, { texts: npmrc.texts, yarnTexts: npmrc.yarnTexts });
  const rows = manifests.map(file => ({
    ...file,
    changes: file.changes.map(change => {
      if (change.kind === "removed") return change;
      const target = npmIdentity(change.name, change.proposed, localPackages, scopes);
      if (target.reason !== undefined) return { ...change, review: { status: "unknown", reason: target.reason } };
      // Only what npmIdentity allows leaves: name@version, or the npm page (the name alone). A name@version longer than
      // the API takes for one tool goes as the npm page, as the hook sends it, so it can't fail the whole batch.
      const named = includeVersions && target.version !== undefined ? `${target.name}@${target.version}` : undefined;
      const tooLong = named !== undefined && named.length > GUARD_TOOL_LENGTH;
      const spec = named !== undefined && !tooLong ? named : `https://npmjs.com/package/${target.name}`;
      const note = tooLong ? `Only the package name was checked: name@version is over the ${GUARD_TOOL_LENGTH} characters CORTEX takes for one tool.` : target.note;
      if (!queryMap.has(spec)) {
        queryMap.set(spec, null);
        queries.push(spec);
      }
      return { ...change, _query: spec, _label: named ?? target.name, ...(note && { _note: note }) };
    }),
  }));

  for (let i = 0; i < queries.length; i += BATCH_SIZE) {
    const chunk = queries.slice(i, i + BATCH_SIZE);
    const body = { tools: chunk, requirements, ...(options.starter && { starter: options.starter }) };
    const response = await fetcher(`${apiOrigin}/api/stack-check`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000), redirect: "error", credentials: "omit",
    });
    if (!response.ok) throw new Error(`CORTEX API (${apiOrigin}/api/stack-check) answered HTTP ${response.status}.`);
    const payload = await response.json();
    if (!Array.isArray(payload?.items) || payload.items.length !== chunk.length) {
      throw new Error("CORTEX API returned an incomplete stack check response.");
    }
    for (let j = 0; j < chunk.length; j++) queryMap.set(chunk[j], payload.items[j]);
  }

  const checkedManifests = rows.map(file => ({
    path: file.path,
    unchanged: file.unchanged,
    changes: file.changes.map(change => {
      if (!change._query) return change;
      const item = queryMap.get(change._query);
      const { _query, _note, _label, ...rest } = change;
      // An answer counts only for the tool it names (as the site's reader and the hook check); anything else fails open.
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return { ...rest, review: { status: "unknown", reason: `CORTEX's answer was empty, so ${_label} was not checked.` } };
      }
      if (item.input !== _query) {
        return { ...rest, review: { status: "unknown", reason: `CORTEX's answer named another package (${String(item.input)}), so ${_label} was not checked.` } };
      }
      if (!["pass", "fail", "unknown"].includes(item.status)) {
        return { ...rest, review: { status: "unknown", reason: "Missing or unrecognised package result. Check this dependency manually." } };
      }
      const status = reviewStatus(item);
      if (item.status === "pass" && status === "unknown") {
        return { ...rest, review: { status, item, reason: "The selected project rules passed, but the package evidence is incomplete." } };
      }
      return { ...rest, review: { status, item, ...(_note && { note: _note }) } };
    }),
  }));

  const statuses = checkedManifests.flatMap(file => file.changes.flatMap(change => (change.review ? [change.review.status] : [])));
  const status = statuses.includes("fail") ? "fail" : statuses.includes("unknown") ? "unknown" : statuses.length ? "pass" : "no-changes";
  return { status, apiOrigin, comparison, requirements, starter: options.starter, manifests: checkedManifests };
}

export function formatTerminalReport(report) {
  const lines = [`CORTEX check · ${report.status} · ${report.comparison.mode} · ${report.apiOrigin}`];
  for (const file of report.manifests) {
    lines.push(`${file.path} (${file.unchanged} unchanged)`);
    for (const change of file.changes) {
      const spec = [change.previous, change.proposed].filter(v => v !== undefined).join(" → ");
      const review = change.review;
      lines.push(`  ${change.kind} ${change.section} · ${change.name} ${spec}${review ? " · " + review.status : ""}`);
      if (!review) continue;
      if (review.reason) { lines.push(`    ${review.reason}`); continue; }
      if (review.note) lines.push(`    ${review.note}`);
      const item = review.item;
      if (item.package) lines.push(`    ${item.package.headline} ${item.package.reason}`);
      const advisory = failingAdvisoryOf(item);
      if (advisory) lines.push(`    Advisory: ${advisoryLine(advisory)}`);
      for (const caution of item.package?.cautions ?? []) lines.push(`    Caution [${caution.kind}]: ${caution.text}${caution.source ? ` (${caution.source})` : ""}`);
      for (const check of item.checks ?? []) {
        lines.push(`    ${check.key} · ${check.status} · ${check.detail}${check.sourceUrl ? ` (${check.sourceUrl})` : ""}`);
      }
      if (item.replacement) {
        lines.push(`    Starter replacement: ${item.replacement.name} — ${item.replacement.detail} (${report.apiOrigin}${item.replacement.href})`);
      }
      for (const alt of (item.alternatives ?? []).slice(0, 3)) {
        const base = alt.baseline ? ` [Baseline ${alt.baseline.status}${alt.baseline.since ? " " + alt.baseline.since.slice(0, 4) : ""}]` : "";
        lines.push(`    ${alt.tier === "alternative" ? "Alternative" : `Alternative [${alt.tier}]`}: ${alt.name}${base} — ${alt.detail} (${alt.sourceUrl})`);
      }
    }
  }
  if (report.status === "no-changes") lines.push("No added or changed dependency declarations to check.");
  return lines.map(terminalText).join("\n");
}

const MARKDOWN_ENTITIES = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", "`": "&#96;", "@": "&#64;", "|": "&#124;", "[": "&#91;", "]": "&#93;",
  "*": "&#42;", "_": "&#95;", "~": "&#126;", "\\": "&#92;", "#": "&#35;", "!": "&#33;", ":": "&#58;", "$": "&#36;",
};

/**
 * Text for a GitHub comment that can open no code span, mention, HTML tag, link (`https:`, `www.`), emphasis, math
 * (`$…$`) or table cell: one line, with every character Markdown or GitHub could read as syntax written as an HTML
 * entity (P3).
 */
export function markdownText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim()
    .replace(/[&<>`@|[\]*_~\\#!:$]/g, char => MARKDOWN_ENTITIES[char])
    .replace(/(www)\./gi, "$1&#46;");
}

/** Untrusted text shown as code: an HTML code element around escaped text, which no backtick in it can close. */
const markdownCode = value => `<code>${markdownText(value)}</code>`;

/** A link only to an http(s) address, with the characters that could end the link written as %-escapes. */
function markdownLink(label, url) {
  let parsed;
  try { parsed = new URL(url); } catch { return markdownText(label); }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return markdownText(label);
  const href = parsed.href.replace(/[\s()<>`|[\]\\]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
  return `[${markdownText(label)}](${href})`;
}

export function formatMarkdownReport(report) {
  // FAIL: a retired package, a failing advisory or a requirement conflict.
  const badge = { pass: "PASS", fail: "FAIL", unknown: "UNVERIFIED", "no-changes": "NO CHANGES" }[report.status] ?? "UNKNOWN";
  const lines = [`## CORTEX Dependency Check · \`${badge}\``, ""];
  if (report.status === "no-changes") {
    lines.push("No added or changed public npm declarations found in <code>package.json</code>.");
    return lines.join("\n") + "\n";
  }
  const activeReqs = Object.entries(report.requirements ?? {}).filter(([, on]) => on).map(([key]) => markdownCode(key));
  if (activeReqs.length || report.starter) {
    lines.push(`**Rules:** ${activeReqs.join(", ") || "lifecycle only"}${report.starter ? ` · **Starter:** ${markdownCode(report.starter)}` : ""}`, "");
  }
  for (const file of report.manifests) {
    lines.push(`### ${markdownCode(file.path)}`, "");
    lines.push("| Package | Change | Verdict | Details & Replacements |");
    lines.push("| --- | --- | --- | --- |");
    for (const change of file.changes) {
      if (change.kind === "removed") continue;
      const review = change.review;
      const spec = [change.previous, change.proposed].filter(v => v !== undefined).join(" → ");
      const details = [];
      if (review?.reason) {
        details.push(markdownText(review.reason));
      } else if (review?.item) {
        const item = review.item;
        if (review.note) details.push(markdownText(review.note));
        if (item.package) details.push(`**${markdownText(item.package.headline)}** ${markdownText(item.package.reason)}`);
        const advisory = failingAdvisoryOf(item);
        if (advisory) {
          const id = advisory.caution.id ?? "Advisory";
          details.push(`❌ **Advisory** ${advisory.url ? markdownLink(id, advisory.url) : markdownText(id)}: ${markdownText(advisory.text)}`);
        }
        for (const c of item.package?.cautions ?? []) details.push(`⚠️ ${markdownText(c.text)}${c.source ? ` ${markdownLink("source", c.source)}` : ""}`);
        for (const check of item.checks ?? []) {
          if (check.status === "fail") details.push(`❌ ${markdownCode(check.key)}: ${markdownText(check.detail)}`);
        }
        if (item.replacement) {
          details.push(`✅ **Starter:** ${markdownLink(item.replacement.name, report.apiOrigin + item.replacement.href)} — ${markdownText(item.replacement.detail)}`);
        }
        for (const alt of (item.alternatives ?? []).slice(0, 2)) {
          const base = alt.baseline ? ` (Baseline ${markdownText(alt.baseline.status)})` : "";
          const link = markdownLink(alt.name, alt.href ? report.apiOrigin + alt.href : alt.sourceUrl);
          details.push(`↳ ${link}${base}: ${markdownText(alt.detail)}`);
        }
      }
      lines.push(`| ${markdownCode(change.name)} | ${markdownText(change.kind)} ${markdownCode(spec)} | **${markdownText(review?.status ?? "skipped")}** | ${details.join("<br>") || "Checked"} |`);
    }
    lines.push("");
  }
  lines.push(`Checked against ${markdownLink("CORTEX", report.apiOrigin + "/projects")}. Only package names as declared (and versions the allow-list permits) and active flags were sent; nothing was sent about your own workspace packages or packages in a scope your npm or Yarn config maps to another registry.`);
  return lines.join("\n") + "\n";
}

const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const runsGuard = hook => isObject(hook) && typeof hook.command === "string" && hook.command.includes(HOOK_PATH);

/**
 * `text` (an existing .claude/settings.json, or undefined) with the CORTEX hook registered once: earlier CORTEX
 * registrations are replaced and everything else is kept as it was (ruling D6, P2-10). With `register: false` (the hook
 * file could not be written) earlier CORTEX registrations are only removed. Returns `{ content, changed }`; throws an
 * Error whose message says why the file can't be merged.
 */
export function mergeHookSettings(text, { register = true } = {}) {
  let settings = {};
  if (text !== undefined) {
    try { settings = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new Error("is not valid JSON"); }
    if (!isObject(settings)) throw new Error("is not a JSON object");
  }
  const hooks = settings.hooks ?? {};
  if (!isObject(hooks)) throw new Error('has a "hooks" value that is not an object');
  const preToolUse = hooks.PreToolUse ?? [];
  if (!Array.isArray(preToolUse)) throw new Error('has a "hooks.PreToolUse" value that is not a list');
  const ours = hookEntry();
  const registrations = preToolUse.flatMap(entry => (isObject(entry) && Array.isArray(entry.hooks) ? entry.hooks.filter(runsGuard) : []));
  if (register && text !== undefined && registrations.length === 1
    && preToolUse.some(entry => JSON.stringify(entry) === JSON.stringify(ours))) {
    return { content: text, changed: false };
  }
  if (!register && (text === undefined || registrations.length === 0)) return { content: text, changed: false };
  const kept = [];
  for (const entry of preToolUse) {
    if (isObject(entry) && Array.isArray(entry.hooks) && entry.hooks.some(runsGuard)) {
      const others = entry.hooks.filter(hook => !runsGuard(hook));
      if (others.length) kept.push({ ...entry, hooks: others });
    } else {
      kept.push(entry);
    }
  }
  const merged = { ...settings, hooks: { ...hooks, PreToolUse: register ? [...kept, ours] : kept } };
  return { content: JSON.stringify(merged, null, 2) + "\n", changed: true };
}

/**
 * Why `relative` can't be written under `root`: a part of its path that is a symbolic link, a folder on the way that
 * is not a folder, or the file itself being something other than a file (a folder). Undefined when it can be.
 */
function blockedPath(root, relative) {
  const parts = relative.split("/");
  for (let i = 1; i <= parts.length; i += 1) {
    const shown = parts.slice(0, i).join("/");
    let stat;
    try {
      stat = lstatSync(path.join(root, ...parts.slice(0, i)));
    } catch (error) {
      if (error?.code === "ENOENT") return undefined;
      throw error;
    }
    if (stat.isSymbolicLink()) return `${shown} is a symbolic link; init does not write through one`;
    if (i < parts.length && !stat.isDirectory()) return `${shown} is not a folder`;
    if (i === parts.length && !stat.isFile()) return `${shown} is not a file`;
  }
  return undefined;
}

/** Writes a file that is not a symbolic link (O_NOFOLLOW where the system has it), replacing what is there. */
function writeRegularFile(file, content) {
  const descriptor = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0), 0o644);
  try {
    writeSync(descriptor, content);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Writes the rules pack (rules-pack.mjs, the site's generator) into `repo`. Existing files are kept unless `force`;
 * .claude/settings.json is always merged, never replaced. Nothing is written through a symbolic link. The hook is
 * written only when the settings file can register it, and the settings register it only once the hook file is in
 * place (written first, or already there); otherwise an earlier CORTEX registration is removed. Returns the origin the
 * files carry (`apiOrigin`), notes about it, and what was written, merged, skipped, refused and held back (ruling R14:
 * the GitHub workflow while its action pin is the placeholder; a held-back file is not a refusal).
 */
export function runInit(options) {
  const given = normalizeOrigin(options.api);
  const apiOrigin = packOrigin(given);
  const notes = apiOrigin === given ? [] : [`${given} is a local preview no other computer can reach, so the files use ${apiOrigin}.`];
  const heldBack = heldBackFiles().map(({ path: file, reason }) => ({ path: file, reason }));
  const targetDir = path.resolve(options.repo ?? ".");
  const files = rulesPack({ origin: apiOrigin, requirements: options.requirements ?? {}, starter: options.starter });
  const written = [];
  const merged = [];
  const skipped = [];
  const refused = [];
  const refuse = (file, reason) => refused.push({ path: file, reason });
  const destOf = file => path.join(targetDir, ...file.split("/"));
  const blocked = new Map(files.map(file => [file.path, blockedPath(targetDir, file.path)]));
  const write = (file, content) => {
    if (options.dryRun) return true;
    try {
      mkdirSync(path.dirname(destOf(file)), { recursive: true });
      writeRegularFile(destOf(file), content);
      return true;
    } catch (error) {
      refuse(file, `${file} could not be written (${error?.code ?? error?.message ?? "error"}).`);
      return false;
    }
  };

  // First whether the settings file can take the hook: if not, the hook is not written.
  let existing;
  let settingsReady = false;
  if (blocked.get(SETTINGS_PATH)) {
    refuse(SETTINGS_PATH, blocked.get(SETTINGS_PATH) + ".");
  } else {
    try { existing = readFileSync(destOf(SETTINGS_PATH), "utf8"); } catch (error) { if (error?.code !== "ENOENT") throw error; }
    try {
      mergeHookSettings(existing);
      settingsReady = true;
    } catch (error) {
      refuse(SETTINGS_PATH, `${SETTINGS_PATH} ${error.message}; add the hook to it by hand.`);
    }
  }

  // Every other file, the hook among them.
  let hookInPlace = false;
  for (const file of files) {
    if (file.path === SETTINGS_PATH) continue;
    if (blocked.get(file.path)) {
      refuse(file.path, blocked.get(file.path) + ".");
      continue;
    }
    if (file.path === HOOK_PATH && !settingsReady) {
      refuse(HOOK_PATH, `${HOOK_PATH} was not written, because ${SETTINGS_PATH} could not register it.`);
      continue;
    }
    let exists = true;
    try { lstatSync(destOf(file.path)); } catch (error) { if (error?.code === "ENOENT") exists = false; else throw error; }
    if (exists && !options.force) {
      skipped.push(file.path);
    } else if (write(file.path, file.content)) {
      written.push(file.path);
    } else {
      continue;
    }
    if (file.path === HOOK_PATH) hookInPlace = true;
  }

  // Then the settings, registering the hook only if its file is in place.
  if (settingsReady) {
    const { content, changed } = mergeHookSettings(existing, { register: hookInPlace });
    if (changed) {
      if (write(SETTINGS_PATH, content)) {
        written.push(SETTINGS_PATH);
        if (existing !== undefined) merged.push(SETTINGS_PATH);
      }
    } else if (hookInPlace) {
      skipped.push(SETTINGS_PATH);
    } else {
      refuse(SETTINGS_PATH, `the CORTEX hook was not registered, because ${HOOK_PATH} could not be written.`);
    }
  }
  return { targetDir, apiOrigin, notes, dryRun: Boolean(options.dryRun), written, merged, skipped, refused, heldBack };
}
