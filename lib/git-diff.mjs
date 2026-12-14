/**
 * Hardened Git blob reader for package.json dependency diffs.
 * Reads exact Git blobs via `git cat-file` with hooks, fsmonitor, and diff drivers disabled.
 * Never opens working tree files, symlinks, or runs project scripts.
 */
import { spawnSync } from "node:child_process";
import { devNull } from "node:os";
import path from "node:path";
import { privateScopeOf } from "./guard.mjs";
import { declarationToSend, isNpmName, dependencyName, extraDependencyMaps } from "./versions.mjs";

const SECTIONS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
const isObject = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isRegular = file => file.mode === "100644" || file.mode === "100755";

function git(repo, args, allowMissing = false) {
  const run = spawnSync("git", ["--no-pager", "-c", "core.fsmonitor=false", "-c", `core.hooksPath=${devNull}`, "-C", repo, ...args], {
    encoding: "utf8",
    input: "",
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_ALLOW_PROTOCOL: "", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" },
  });
  if (run.error) throw run.error;
  if (allowMissing && run.status === 1) return "";
  if (run.status !== 0) throw new Error(run.stderr.trim() || `git ${args[0]} failed.`);
  return run.stdout;
}

export function readDeclarations(manifest, label) {
  const map = new Map();
  for (const section of SECTIONS) {
    const raw = manifest[section];
    const entries = new Map();
    if (raw !== undefined) {
      if (!isObject(raw)) throw new Error(`${label} needs an object for ${section}.`);
      for (const [name, spec] of Object.entries(raw)) {
        if (typeof spec !== "string") throw new Error(`${label} needs a string for ${section}[${JSON.stringify(name)}].`);
        entries.set(name, spec);
      }
    }
    map.set(section, entries);
  }
  for (const [section, entries] of extraDependencyMaps(manifest)) map.set(section, entries);
  return map;
}

function compareDeclarations(before, after) {
  const changes = [];
  let unchanged = 0;
  for (const section of new Set([...before.keys(), ...after.keys()])) {
    const oldMap = before.get(section) ?? new Map();
    const nextMap = after.get(section) ?? new Map();
    for (const key of [...new Set([...oldMap.keys(), ...nextMap.keys()])].sort()) {
      const name = dependencyName(key, section);
      const previous = oldMap.get(key);
      const proposed = nextMap.get(key);
      if (previous === proposed) unchanged++;
      else if (previous === undefined) changes.push({ name, section, kind: "added", proposed });
      else if (proposed === undefined) changes.push({ name, section, kind: "removed", previous });
      else changes.push({ name, section, kind: "changed", previous, proposed });
    }
  }
  return { changes, unchanged };
}

function fileDeltas(repo, trees, manifest, namesOnly = false) {
  const paths = manifest ? [":(top,literal)" + manifest] : [":(top,glob,icase)**/package.json", ":(top,glob,icase,exclude)**/node_modules/**"];
  const raw = git(repo, [
    "diff", "--raw", "-z", "--no-abbrev", "--no-renames", "--no-ext-diff", "--no-textconv",
    "--no-color", "--no-relative", "--ignore-submodules=all", ...trees, "--", ...paths,
  ]);
  const fields = raw.split("\0");
  const files = [];
  for (let i = 0; i < fields.length - 1; i += 2) {
    const [beforeMode, afterMode, beforeId, afterId, state] = fields[i].slice(1).split(" ");
    const filePath = fields[i + 1];
    if (state === "U") {
      if (namesOnly) continue;
      throw new Error(`Resolve the Git merge conflict in ${filePath} before checking dependencies.`);
    }
    if (!["A", "D", "M", "T"].includes(state)) throw new Error(`Unexpected Git change for ${filePath} (${state}).`);
    files.push({ path: filePath, before: { mode: beforeMode, oid: beforeId }, after: { mode: afterMode, oid: afterId } });
  }
  return files;
}

/**
 * What CORTEX may be sent for one declaration (rulings D2, R3 and R4), from declarationToSend: `{ name, version }`,
 * `{ name, note }` when only the name may leave (or an alias's target name), or `{ reason }` when nothing is sent.
 * A name that a package in this repository's own workspace also has is never sent, nor one in a scope npm or Yarn config
 * (.npmrc or .yarnrc) sends to another registry (`privateScopes`, from guard.mjs privateScopes).
 */
export function npmIdentity(name, declaration, localPackages, privateScopes) {
  if (!isNpmName(name)) return { reason: "The declared name does not identify a public npm package." };
  const sent = declarationToSend(name, declaration);
  if (!sent) {
    return { reason: "This declaration is a local path, workspace, Git, URL or other non-registry source, or text CORTEX does not read as a version, so nothing about it was sent. Its public npm identity is unverified." };
  }
  const hidden = privateScopeOf({ name, spec: declaration }, privateScopes);
  if (hidden === "*") return { reason: "A registry may be private. No package names were sent. Verify this dependency locally." };
  if (hidden) {
    return { reason: `${hidden} is mapped to another registry by your npm or Yarn config, so nothing about it was sent. Its public npm identity is unverified.` };
  }
  if (localPackages?.has(sent.name)) {
    return { reason: `${localPackages.get(sent.name)} also declares ${sent.name}. Confirm which package the workspace resolves.` };
  }
  if (sent.version === undefined) return { name: sent.name, note: "Only the package name was checked; this declared version stayed on this device." };
  return { name: sent.name, version: sent.version };
}

export function readDependencyChanges(repo, options = {}) {
  const emptyTree = git(repo, ["hash-object", "-t", "tree", "--stdin"]).trim();
  const commit = ref => git(repo, ["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"]).trim();
  const head = options.base ? commit(options.head ?? "HEAD") : undefined;
  const base = options.base && head
    ? git(repo, ["merge-base", commit(options.base), head]).trim()
    : git(repo, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], true).trim() || emptyTree;
  const targetTrees = from => (head ? [from, head] : ["--cached", from]);
  const comparison = { mode: head ? "branch" : "staged", base, target: head ?? "index" };
  const cache = new Map();

  const readBlob = (file, filePath, namesOnly = false) => {
    if (file.mode === "000000") return {};
    if (!isRegular(file)) throw new Error(`${filePath} must be a regular file (Git mode ${file.mode}).`);
    let cached = cache.get(file.oid);
    if (cached === undefined) {
      const bytes = git(repo, ["cat-file", "blob", file.oid]);
      let data;
      try { data = JSON.parse(bytes.replace(/^\uFEFF/, "")); } catch { /* malformed */ }
      cached = isObject(data) ? data : null;
      cache.set(file.oid, cached);
    }
    if (cached) return cached;
    if (namesOnly) return {};
    throw new Error(`${filePath} must contain a valid JSON object (Git blob ${file.oid.slice(0, 12)}).`);
  };

  const files = fileDeltas(repo, targetTrees(base), options.manifest);
  const manifests = files.map(file => ({
    path: file.path,
    ...compareDeclarations(readDeclarations(readBlob(file.before, file.path), file.path), readDeclarations(readBlob(file.after, file.path), file.path)),
  }));

  const localPackages = new Map();
  // Every name a proposed declaration could send: the declared name and, for an npm alias, its target. A workspace
  // package with one of these names is recorded, so npmIdentity withholds it whichever way it is declared.
  const proposed = new Set(manifests.flatMap(file => file.changes.filter(change => change.kind !== "removed").flatMap(change => {
    const target = declarationToSend(change.name, change.proposed)?.name;
    return target === undefined || target === change.name ? [change.name] : [change.name, target];
  })));
  if (proposed.size) {
    for (const file of fileDeltas(repo, targetTrees(emptyTree), undefined, true)) {
      if (!isRegular(file.after)) continue;
      const name = readBlob(file.after, file.path, true).name;
      if (typeof name === "string" && proposed.has(name) && !localPackages.has(name)) localPackages.set(name, file.path);
    }
  }

  // Where an .npmrc or Yarn classic .yarnrc that applies to these manifests may be: the folders from each manifest's
  // folder up to the Git top level in the working tree, and the same paths as Git blobs in the compared trees (the head,
  // or the index when staged, and the base). `texts` and `yarnTexts` hold the blobs' text, each to be parsed as its own
  // kind. The caller unions the private scopes of all of them.
  const npmrc = { dirs: [], texts: [], yarnTexts: [] };
  if (manifests.length) {
    // A repository with no working tree (bare, mirror) has no working-tree .npmrc files: only the blobs are read.
    let top;
    try { top = git(repo, ["rev-parse", "--show-toplevel"]).trim(); } catch { top = undefined; }
    const chains = new Set();
    for (const file of manifests) {
      let folder = path.posix.dirname(file.path);
      for (;;) {
        chains.add(folder === "." ? "" : folder);
        if (folder === "." || folder === "/") break;
        folder = path.posix.dirname(folder);
      }
    }
    npmrc.dirs = top === undefined ? [] : [...chains].map(folder => path.join(top, ...folder.split("/").filter(Boolean)));
    const trees = [head ?? ":", base];
    for (const folder of chains) {
      for (const tree of trees) {
        for (const [file, texts] of [[".npmrc", npmrc.texts], [".yarnrc", npmrc.yarnTexts], [".yarnrc.yml", npmrc.yarnTexts]]) {
          const spec = `${tree === ":" ? ":" : tree + ":"}${folder ? folder + "/" : ""}${file}`;
          try {
            texts.push(git(repo, ["cat-file", "blob", spec]));
          } catch { /* no such file at this path in this tree */ }
        }
      }
    }
  }
  return { comparison, manifests, localPackages, npmrc };
}
