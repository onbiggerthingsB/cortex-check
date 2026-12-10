# `cortex-check`

Zero-dependency Node 22 CLI and reusable GitHub Action that checks `package.json` dependency diffs against **CORTEX** project requirements, dated npm lifecycle facts, and Baseline native replacements — without cloning the CORTEX repository. It is published at [onbiggerthingsB/cortex-check](https://github.com/onbiggerthingsB/cortex-check), a copy of the `packages/cortex-check` folder in CORTEX's own repository, under the MIT licence.

## Quick Start

**The CLI is not published to npm yet.** Don't run `npx cortex-check`: that npm name isn't CORTEX's, so it would run someone else's package. Run it from a clone of [onbiggerthingsB/cortex-check](https://github.com/onbiggerthingsB/cortex-check) (`<clone>` is where you cloned it; it needs Node 22 and no install step):

Check staged `package.json` changes in any Git repository:

```sh
node <clone>/bin/cortex-check.mjs --staged --require free --require browserOnly --starter image-resizer
```

Compare a feature branch against `main` and emit Markdown:

```sh
node <clone>/bin/cortex-check.mjs --base origin/main --head HEAD --markdown
```

Scaffold `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/cortex.mdc`, `.claude/settings.json` and `.claude/hooks/cortex-guard.mjs`:

```sh
node <clone>/bin/cortex-check.mjs init --require free --require noAccount --require browserOnly
```

`init` also writes `.github/workflows/cortex-check.yml`. It runs this composite action, pinned to a full commit SHA of the public repository (`CORTEX_ACTION_REF` in `lib/rules-pack.mjs` names the commit it writes). Use that workflow if you can. One you write yourself needs the full history checked out, so the base branch exists, and `pull-requests: write` for the comment:

```yaml
permissions:
  contents: read
  pull-requests: write
# ...
    steps:
      - uses: actions/checkout@<40-character commit SHA>
        with:
          fetch-depth: 0
      - uses: onbiggerthingsB/cortex-check@<40-character commit SHA>
        with:
          base: origin/main
```

The action sets up Node 22, fails the job when `cortex-check` exits non-zero, and has two outputs: `status` (`pass`, `fail` or `error`) and `exit_code`. It posts its sticky comment only on pull requests from the same repository.

`init` writes the same files the CORTEX site's rules pack will show once CORTEX has its own address (both come from `lib/rules-pack.mjs`; the site's pack always uses the public address, and `init --api` uses the origin you give it, falling back to the public address with a note for a local preview). It keeps a file that already exists unless you pass `--force`, merges `.claude/settings.json` instead of replacing it (the hook is added once, everything else is kept), writes the hook only when that file registers it, and never writes through a symbolic link.

## The Claude Code hook

`.claude/hooks/cortex-guard.mjs` runs before Claude Code's Bash, Edit, Write and MultiEdit calls, as `node "$CLAUDE_PROJECT_DIR/.claude/hooks/cortex-guard.mjs"`, so it works from any folder. It checks only what a call adds or changes:

- **Bash:** each command in the line that adds packages with `npm`, `pnpm`, `yarn` or `bun` (including `pnpm --filter … add`, `npm -w … i`, `yarn workspace … add`, and commands behind `sudo`, `time`, `env` or `NAME=value`), and `npm pkg set dependencies.<name>=<spec>` (or `devDependencies`, `peerDependencies`, `optionalDependencies`). Flags and their values are skipped: a flag the hook doesn't know as a switch (such as `--save-dev`) is taken to have a value, so a value like `--email me@example.com` or an `--_authToken` is never read as a package. Launchers such as `timeout`, `corepack` and `npx` are seen through, and quoted text or a here-document's body (a commit message, a README written with `<<EOF`) is never read as a command; a `$(…)` inside it is read on its own.
- **Write, Edit, MultiEdit on a `package.json`:** the file on disk with the change applied, compared declaration by declaration; only added or changed dependencies are checked, in batches of 20.

It sends what the CLI sends (below), embeds `lib/versions.mjs` to decide it, and blocks a call (exit 2) only when CORTEX reports a retired package, a failing advisory (an OSV malicious-package advisory, or a critical one covering the version, printed with its OSV link) or a requirement conflict. An answer that doesn't name the tool it was sent for is skipped with a note. Like the CLI, it never sends the name of one of your own workspace packages (declared or as an alias's target): it reads the `name` of each package in the folders that `package.json` `workspaces` (a list or `{ "packages": [...] }`) and `pnpm-workspace.yaml` `packages` list (literal paths, `dir/*`, `dir/**` and `{a,b}`, skipping `node_modules`), in the project's folder and each folder above it up to the Git top level or 10 levels up, whichever comes first, on your device. It also withholds a package in a scope an `.npmrc` or Yarn classic `.yarnrc` sends to another registry (see Privacy), and says so in a note. If CORTEX can't be reached or answers with something it can't read, it lets the call through with a note.

Where its output goes: a blocked call (exit 2) gives CORTEX's reason on stderr, which Claude Code shows the model. A call it lets through (exit 0) has nothing on stderr; its cautions (`CORTEX cautions for this change:` and one line per caution) and its `[cortex-guard]` notes go to Claude as one JSON object on stdout, `{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"…"}}`, which Claude Code gives the model next to the tool's result. The notes come first, then the cautions. The text is cut at a whole line to 8,000 characters, ending with `(n more not shown)`, so a long list of cautions is cut before any note. The object has no `permissionDecision`, so your own permission prompts are unchanged. With nothing to say, the hook prints nothing.

**Not checked:** a `package.json` written any other way, such as a heredoc (`cat > package.json <<EOF`), `sed -i`, a script, or an editor outside Claude Code. `cortex-check --staged` (and the workflow) still checks those changes before they merge.

## Privacy

- Reads Git blobs directly via `git cat-file` with hooks and `fsmonitor` disabled — never executes project scripts or opens symlinks. The one exception is the `.npmrc` and `.yarnrc` files below: the CLI also opens those in your working tree, your user config, your home folder and the global config (regular files only, on your device; they can only add withholding, and nothing in them is sent).
- Only the four dependency maps (`dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies`) are ever sent, as package names and allowed versions; `scripts` and every other field stay on your device.
- Sends npm package names as they are declared, selected requirement flags, and optional starter slug to `POST /api/stack-check`. A package in a scope your npm or Yarn config (`.npmrc`, `.yarnrc`) sends to another registry is not sent at all (see below). It also sends a declared version (unless `--no-versions` is passed) when it reads as a published version or a range (`1.2.3`, `^18.2.0`, `>=2 <4`), or is one of the common dist-tags `latest`, `next`, `canary`, `beta`, `alpha`, `rc`, `experimental`, `insiders`, `nightly`, `stable`, `lts`, `dev`, `preview` or `edge`: the same rules the CORTEX site uses (`lib/versions.mjs`). A sent version has its `+build` part dropped and its spaces collapsed.
- The package name alone is sent, without the version, for any other dist-tag word (such as a token), a `-pre` or `+build` part on a partial or wildcard version (`1-x`, `1.x-x`, `*+x`), or a prerelease longer than 32 characters. An npm alias (`npm:<target>@<version>`) sends its target's name, with the target's version only when that version may be sent.
- Nothing about a dependency is sent, and it is reported as unverified, for local paths (`./`, `../`, `~/`, `/`, `C:\`), `file:`/`link:`/`workspace:`/`portal:`/`patch:`/`catalog:` specs, Git, GitHub and URL specs, tarballs, and any other text that is not a version or range (such as a command), or when the name is not a valid npm name.
- To withhold your own workspace packages, the CLI also reads the `name` of each `package.json` in the repository, on your device; a dependency with one of those names is not sent, and the names themselves never are.
- Private-registry scopes: a scope is private when an `.npmrc` that applies to the project maps `@scope:registry=` to a host other than `registry.npmjs.org`, `registry.npmjs.com` or `registry.yarnpkg.com` (a value that does not parse as a URL, or has `${VAR}`, `;` or `#` in it, counts as private). When in doubt it withholds: the private scopes of every `.npmrc` that might apply are unioned. The CLI reads, for every manifest in the diff, the `.npmrc` in the manifest's folder and each folder above it up to the Git top level (whatever folder it runs from), in your working tree and as a Git blob in the head commit (the index when staged) and the base commit; plus your user config (the file `NPM_CONFIG_USERCONFIG` / `npm_config_userconfig` names, else `~/.npmrc`) and the global config `NPM_CONFIG_GLOBALCONFIG` / `npm_config_globalconfig` names. A repository with no working tree (bare) is read from its Git blobs only. The hook reads the working tree's files from the project's folder, the event's folder, the editing manifest's folder, each folder the command names (`cd`, `pushd`, `--prefix`, `--dir`, `--cwd`, `--chdir`, `-C`, `sudo -D`; `$(git rev-parse --show-toplevel)` is the nearest folder above with a `.git`) and every folder above them up to the Git top level or 10 levels up, whichever comes first, plus the same user and global config, the command's own `--userconfig` file, `--globalconfig` file, `--use-yarnrc` file and `--@scope:registry=<url>` flags, and an `NPM_CONFIG_USERCONFIG=` or `NPM_CONFIG_GLOBALCONFIG=` set on the command line (in any case). Chained `cd`/`pushd` are followed in order, also behind shell keywords (`if`, `then`, `do`, `{`, `!` …), assignments and `builtin`/`command`, and `~`, `$HOME` and `$CLAUDE_PROJECT_DIR` are expanded. Since a `cd` inside `( … )` or a `popd` can put the shell back in an earlier folder, the shell may be in any folder the line has been in so far (the event's folder, every `cd`/`pushd` target and every folder a folder flag names): a relative folder or file argument, `$PWD` and `$(git rev-parse --show-toplevel)` are resolved from each of them, and all are read (past 64 such folders the argument counts as unresolved). If a folder or config file the command names can't be resolved (`cd -`, a bare `cd`, a `cd` to a bare relative name with `CDPATH` set or changed on the line, any other `$VAR`, an empty value, a command substitution or backticks, a glob), or the line runs `eval`, the hook sends no scoped name (`@x/y`) from that call and says so in a note, while unscoped names still go. A dependency in a private scope, declared or as an alias's target, is withheld: nothing about it (name, version or scope) is sent, and the report (or the hook's note) says it was not sent. Yarn classic's `.yarnrc` (`"@scope:registry" "<url>"`, with or without a colon after the key) is read on the same folders (by the CLI also as Git blobs in the head, or the index, and the base), and your home folder's. The report and the hook's note say the scope is mapped to another registry by your npm or Yarn config. **Not covered:** folder changes the hook can't see (sourced scripts, shell functions and aliases), npm's default global config (`$PREFIX/etc/npmrc`), Yarn classic's `$PREFIX/etc/yarnrc` and the `.npmrc` and `.yarnrc` files it reads in folders above the Git top level (it looks all the way up to `/`) or, for the hook, more than 10 levels up, pnpm's global rc, a global `registry=` override (unscoped names are still sent), Yarn Berry's `.yarnrc.yml` `npmScopes`, Bun's `bunfig.toml` `[install.scopes]`, and scope registries set by environment variables other than the two config-file ones above.
