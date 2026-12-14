/**
 * What may leave the device for one declared dependency (rulings D2, R3 and R4): a dependency-free port of the CORTEX
 * site's lib/npm-versions.ts `versionToSend`, `isSendableVersion`, `declarationToSend` and `isNpmName`.
 * A version is sent only when the site reads it as `latest`, one exact version or a range (build metadata dropped,
 * whitespace collapsed), or as a dist-tag on the short SENDABLE_TAGS list. Any other dist-tag word, a prerelease or
 * build part on a partial or wildcard version, or a prerelease over MAX_PRERELEASE_LENGTH characters sends the package
 * name alone. Paths (`./`, `../`, `~/`, `/`, `\`), `file:`, `link:`, `workspace:`, `portal:`, `patch:`, `catalog:`, Git or
 * URL specs, local tarballs and anything unreadable send nothing. An `npm:` alias sends its target name, with the
 * target's version only when that version may be sent.
 * tests/version-privacy.test.mts holds these to tests/fixtures/version-privacy-cases.json and to the site, so keep them
 * identical. They are small and pure so the generated agent hook can embed this module.
 */

const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

/** Whether the text is a valid npm package name: 1 to 214 characters, lower case, URL-safe, no leading "." or "_", optional "@scope/". */
export function isNpmName(name) {
  return typeof name === "string" && name.length >= 1 && name.length <= 214 && NPM_NAME.test(name);
}

/** The dist-tags a declared version may be sent as (ruling R3). Any other word sends the package name alone. */
export const SENDABLE_TAGS = Object.freeze([
  "latest", "next", "canary", "beta", "alpha", "rc", "experimental", "insiders", "nightly", "stable", "lts", "dev", "preview", "edge",
]);
/** The longest prerelease part a sent version may carry (ruling R4); a longer one sends the package name alone. */
export const MAX_PRERELEASE_LENGTH = 32;

const UNSUPPORTED = /^(?:\((?:bundled|local reference)\)$|file:|link:|workspace:|git\+|git:|github:|https?:|npm:)/i;
const OWNER_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const TARBALL = /\.(?:tgz|tar\.gz|tar)$/i;
const WILDCARD = /^[xX*]$/;
const FULL = /^[=v]*(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const PARTIAL = /^[=v]*([0-9xX*]+)(?:\.([0-9xX*]+))?(?:\.([0-9xX*]+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const OPERATOR = /^(?:>=|<=|>|<|\^|~|=)?/;
const TAG = /^[A-Za-z][A-Za-z0-9._-]*$/;
const COMPARATOR = /^[=v]*([0-9xX*]+)(?:\.([0-9xX*]+))?(?:\.([0-9xX*]+))?(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/;

const at = (major, minor, patch) => ({ major, minor, patch });

function comparePre(a, b) {
  const left = a.split(".");
  const right = b.split(".");
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) {
    const x = left[i];
    const y = right[i];
    if (x === y) continue;
    const xNumber = /^\d+$/.test(x);
    const yNumber = /^\d+$/.test(y);
    if (xNumber && yNumber) return Number(x) < Number(y) ? -1 : 1;
    if (xNumber) return -1;
    if (yNumber) return 1;
    return x < y ? -1 : 1;
  }
  return Math.sign(left.length - right.length);
}

function compareVersions(a, b) {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  if (a.pre === undefined && b.pre === undefined) return 0;
  if (a.pre === undefined) return 1;
  if (b.pre === undefined) return -1;
  return comparePre(a.pre, b.pre);
}

/** "3", "3.1", "3.1.x", "3.*" or "3.1.2": what is given, up to the first wildcard; "any" for a bare wildcard. */
function readPartial(text) {
  const match = PARTIAL.exec(text);
  if (!match) return undefined;
  const numbers = [];
  let seenWildcard = false;
  for (const part of match.slice(1, 4)) {
    if (part === undefined) continue;
    if (WILDCARD.test(part)) seenWildcard = true;
    else if (/^\d+$/.test(part) && !seenWildcard) numbers.push(Number(part));
    else return undefined;
  }
  if (numbers.length === 0) return "any";
  const [major, minor = 0, patch = 0] = numbers;
  const partial = { level: numbers.length, major, minor, patch };
  if (match[4] && numbers.length === 3) partial.pre = match[4];
  return partial;
}

function nextAfter(p) {
  if (p.level === 1) return at(p.major + 1, 0, 0);
  if (p.level === 2) return at(p.major, p.minor + 1, 0);
  return at(p.major, p.minor, p.patch + 1);
}

function spanOf(operator, p) {
  if (p === "any") return {};
  const zero = at(p.major, p.minor, p.patch);
  if (p.pre) zero.pre = p.pre;
  switch (operator) {
    case "":
    case "=":
      return { low: zero, high: nextAfter(p) };
    case "^":
      if (p.major > 0 || p.level === 1) return { low: zero, high: at(p.major + 1, 0, 0) };
      if (p.minor > 0 || p.level === 2) return { low: zero, high: at(0, p.minor + 1, 0) };
      return { low: zero, high: at(0, 0, p.patch + 1) };
    case "~":
      return { low: zero, high: p.level === 1 ? at(p.major + 1, 0, 0) : at(p.major, p.minor + 1, 0) };
    case ">=":
      return { low: zero };
    case ">":
      return { low: nextAfter(p) };
    case "<":
      return { high: zero };
    case "<=":
      return { high: nextAfter(p) };
    default:
      return {};
  }
}

/** Whether one group of comparators joined by spaces reads as a non-empty stretch of versions. */
function readsAlternative(text) {
  const parts = text.replace(/(>=|<=|>|<|\^|~|=)\s+/g, "$1").trim().split(/\s+/);
  let low;
  let high;
  for (const part of parts) {
    const operator = OPERATOR.exec(part)[0];
    const partial = readPartial(part.slice(operator.length));
    if (partial === undefined) return false;
    const span = spanOf(operator, partial);
    if (span.low && (!low || compareVersions(span.low, low) > 0)) low = span.low;
    if (span.high && (!high || compareVersions(span.high, high) < 0)) high = span.high;
  }
  return !(low && high && compareVersions(low, high) >= 0);
}

const readsRange = text => text.split("||").every(alternative => alternative.trim() !== "" && readsAlternative(alternative));

/** The kind the site's readVersionAsk gives a trimmed spec, with exact, within and range read together as "readable". */
function readKind(text) {
  if (text === "" || text === "latest") return "latest";
  if (UNSUPPORTED.test(text) || OWNER_REPO.test(text)) return "unsupported";
  if (WILDCARD.test(text) || FULL.test(text) || readsRange(text)) return "readable";
  return TAG.test(text) ? "tag" : "unreadable";
}

/** Whether a readable spec has a part CORTEX does not send: -pre or +build on a partial or wildcard version, or a long prerelease. */
function withholdsPart(text) {
  for (const alternative of text.split("||")) {
    for (const part of alternative.replace(/(>=|<=|>|<|\^|~|=)\s+/g, "$1").trim().split(/\s+/)) {
      const match = COMPARATOR.exec(part.replace(/^(?:>=|<=|>|<|\^|~|=)/, ""));
      if (!match) return true;
      const [, major, minor, patch, pre, build] = match;
      const full = [major, minor, patch].every(number => number !== undefined && /^\d+$/.test(number));
      if ((pre !== undefined || build !== undefined) && !full) return true;
      if (pre !== undefined && pre.length > MAX_PRERELEASE_LENGTH) return true;
    }
  }
  return false;
}

/**
 * What may leave the device for a declared version: `{ send: "version", version }` (tidied), `{ send: "name" }` (the
 * package name alone) or `{ send: "nothing" }`, exactly as the site's versionToSend decides.
 */
export function versionToSend(spec) {
  if (typeof spec !== "string") return { send: "nothing" };
  const text = spec.trim().replace(/\s+/g, " ");
  if (text === "") return { send: "name" };
  if (TARBALL.test(text)) return { send: "nothing" };
  switch (readKind(text)) {
    case "latest":
      return { send: "version", version: "latest" };
    case "tag":
      return SENDABLE_TAGS.includes(text) ? { send: "version", version: text } : { send: "name" };
    case "readable":
      return withholdsPart(text) ? { send: "name" } : { send: "version", version: text.replace(/\+[0-9A-Za-z.-]+/g, "") };
    default:
      return { send: "nothing" };
  }
}

/** Whether a declared version may be sent as it is tidied by versionToSend. */
export function isSendableVersion(spec) {
  return versionToSend(spec).send === "version";
}

/**
 * What may leave the device for one declaration: `{ name, version }`, `{ name }` (the name alone), or undefined for
 * nothing. An `npm:` alias gives its target's name, with the target's version only when versionToSend sends it.
 */
export function declarationToSend(name, spec) {
  if (!isNpmName(name) || typeof spec !== "string") return undefined;
  const text = spec.trim();
  const alias = text.startsWith("npm:");
  let target = name;
  let version = text;
  if (alias) {
    const rest = text.slice(4);
    const at = rest.lastIndexOf("@");
    target = at > 0 ? rest.slice(0, at) : rest;
    version = at > 0 ? rest.slice(at + 1) : "";
  }
  if (!isNpmName(target)) return undefined;
  const sent = versionToSend(version);
  if (sent.send === "version") return { name: target, version: sent.version };
  if (sent.send === "name" || alias) return { name: target };
  return undefined;
}

/** These keys carry a selector only on the device. Only the final public npm
 * name is eligible for the regular version and registry privacy checks.
 * @param {Record<string, any>} manifest
 * @returns {Map<string, Map<string, string>>}
 */
export function extraDependencyMaps(manifest) {
  const result = new Map();
  function add(section, path, name, value) {
    if (!result.has(section)) result.set(section, new Map());
    const key = (isNpmName(name) ? name : "(unsupported selector)") + "\0" + JSON.stringify(path);
    result.get(section).set(key, typeof value === "string" && !value.startsWith("$") ? value : "(local reference)");
  }
  for (const [section, source] of [["overrides", manifest.overrides], ["resolutions", manifest.resolutions],
    ["pnpm.overrides", manifest.pnpm?.overrides]]) {
    if (source === undefined) continue;
    // npm permits nested selectors and "." to specify the parent itself.
    const stack = [{ path: [], parent: "", value: source }];
    while (stack.length) {
      const { path, parent, value } = stack.pop();
      if (!value || typeof value !== "object" || Array.isArray(value) || path.length > 32) {
        add(section, path, parent, value);
        continue;
      }
      for (const [selector, child] of Object.entries(value)) {
        let target = selector;
        if (section === "pnpm.overrides") target = selector.split(">").at(-1).trim();
        if (section === "resolutions") target = selector.replace(/^(\*\*\/|\*\/)+/, "");
        const name = selector === "." ? parent : target.replace(/^(@[^/]+\/[^@/]+|[^@/]+)@[^/]*$/, "$1");
        stack.push({ path: [...path, selector], parent: name, value: child });
      }
    }
  }
  for (const section of ["bundledDependencies", "bundleDependencies"]) {
    const list = manifest[section];
    const names = list === true ? Object.keys(manifest.dependencies ?? {}) : Array.isArray(list) ? list : [];
    // Bundled code is not proof of an independently resolved registry version.
    for (const name of names) if (typeof name === "string") add(section, [name], name, "(bundled)");
  }
  return result;
}

/** Direct keys are untrusted names. Only unwrap selectors we encoded ourselves.
 * @param {string} key
 * @param {string} [section]
 */
export function dependencyName(key, section) {
  if (section && ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"].includes(section)) return key;
  return key.split("\0", 1)[0];
}
