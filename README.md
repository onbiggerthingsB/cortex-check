# `cortex-check`

Zero-dependency Node 22 CLI and reusable GitHub Action that checks `package.json` dependency diffs against **CORTEX** project requirements, dated npm lifecycle facts, and Baseline native replacements — without cloning the CORTEX repository. It is published at [onbiggerthingsB/cortex-check](https://github.com/onbiggerthingsB/cortex-check), a copy of the `packages/cortex-check` folder in CORTEX's own repository, under the MIT licence.

## Quick Start

Use `--strict` with the CLI or `strict: "true"` with the Action to block an unverified dependency. A successful job alone does not certify every version.

**The CLI is not published to npm yet.** Don't run `npx cortex-check`. The project has no verified npm release under that name. Run it from a clone of [onbiggerthingsB/cortex-check](https://github.com/onbiggerthingsB/cortex-check) (`<clone>` is where you cloned it; it needs Node 22 and no install step):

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

The Action sets up Node 22 and writes its report under `RUNNER_TEMP`. It can update a comment on a same-repository pull request. Set `comment: "false"` to skip the comment and omit the write permission.

| `status` | `exit_code` | Default job result | With `strict: "true"` |
| --- | --- | --- | --- |
| `pass` | 0 | Pass | Pass |
| `fail` | 1 | Block | Block |
| `unknown` | 2 | Pass with unverified evidence | Block |
| `error` | 3 | Block | Block |

`init` and the website generate a workflow pinned to a full public commit. Existing projects keep the version in their workflow until you update the pin. Review the changes before replacing an existing workflow. The CLI keeps existing files by default and merges the Claude hook into the existing settings.

The CLI and generated hook accept HTTPS origins or HTTP loopback for local testing. They check explicit registry pins in npm overrides, Yarn resolutions and pnpm overrides. Bundled code and unsupported selectors require local review. Executable runners check the requested package and leave application arguments private. Use Git diff checks as well, since shell analysis cannot observe every file write.

## Use CORTEX across coding sessions

Use this checkout's Node 22 CLI for the commands below. In a CORTEX checkout it lives at `packages/cortex-check/bin/cortex-check.mjs`. The separate public copy can lag behind. Run the commands from the project you want to review. Set `CLI` to the absolute path to this trusted file.

### Remember requirements on this device

```sh
node "$CLI" remember --require free --require browserOnly --starter image-resizer
node "$CLI" recall --json
node "$CLI" --staged
```

`remember` replaces this checkout's saved requirements and optional starter. It stores only those fields and a format version. Checks, the local hooks below and the monitor combine saved requirements with any extra `--require` options. An explicit starter takes precedence. Use `--no-memory` for a single check that ignores the saved rules. The standalone hook from `init` uses the rules it was created with.

An agent with local terminal access can use the `mcp` object from `recall --json` as arguments to `check_cortex_stack`, alongside public `tools`. Confirm the current requirements first. Connecting the remote MCP server alone gives it no access to the folder or saved state.

### Review a proposed installation

```sh
node "$CLI" hook-config --client codex
node "$CLI" hook-config --client claude
node "$CLI" hook-config --client cursor
```

Choose one snippet for your client. These commands print JSON. Add `--no-versions` for names-only reviews or `--no-memory` for a hook that ignores saved requirements. Review and merge only the relevant entry into the client's existing hooks and approve it in the client if needed. The commands use POSIX shell quoting and absolute paths to Node and this CLI. Keep them local and regenerate after either path moves. To stop reviews, remove the entry.

| Client | Project file | What the hook sees |
| --- | --- | --- |
| [Codex](https://developers.openai.com/codex/hooks/) | `.codex/hooks.json` | Bash commands before execution |
| [Claude Code](https://code.claude.com/docs/en/hooks) | `.claude/settings.local.json` | Bash commands and supported edits to package.json |
| [Cursor](https://cursor.com/docs/agent/hooks) | `.cursor/hooks.json` | Shell commands before execution |

For Claude Code choose either this local hook or the standalone one from `init`. Both use the parser described below. They review supported dependency changes without running the proposed command. CORTEX blocks known conflicts, retired packages and failing advisories. If it cannot reach the server, it allows the call and reports the missed review. Shell wrappers, scripts and editor changes outside those events can escape review. Check the staged diff as well.

### Track changes while you work

```sh
node "$CLI" monitor --tool Open-Meteo --json
node "$CLI" monitor --manifest package.json --tool Open-Meteo --watch --interval 60
```

The first command checks only the named public service. Repeat `--tool` to add others. With no names the default is the project root's `package.json`. To include both, name the manifest explicitly. A monitor reads the current manifest on disk, including uncommitted edits. It sends public registry identities and recognized versions in batches of 20 under the same scope and workspace exclusions as the hooks. Use `--no-versions` for a names-only manifest check. Only name services you want to send to the configured server.

Each run compares the latest CORTEX catalog evidence for prices, terms, package support and requirement checks. An initial review flags existing conflicts and lifecycle warnings. Later reviews report changes once, even if the price changes without flipping the verdict. A new verification date alone stays quiet. An incomplete or failed batch leaves the last successful review intact. Counts distinguish unverified and withheld items. Changes in upstream provider sites become visible only when CORTEX's data is refreshed.

`--watch` repeats in the foreground every 60 minutes by default, or every 1 to 1440 minutes with `--interval`. Press Ctrl+C to stop. It creates no background job. One-shot failures exit 3. Completed reviews return 0 and report alerts in the output. Use `--staged` for a pass/fail gate.

### Check an exported stack with the browser closed

In Projects, download a monitoring file for one saved stack. Keep it in a private, stable folder that your Mac can read in the background. Set `CLI` to this checkout's absolute CLI path and `STACK` to the file you chose. Inspect the JSON before sending a request.

```sh
STACK="$HOME/Stacks/weather.json"
cat "$STACK"
```

The file contains only the format version, 1–20 public service names, npm packages or catalog IDs, selected rules and an optional starter. An exact catalog reference like `/resources/date-fns` is sent as data and never opened as a path. This example checks two tools for a free weather chart.

```json
{"version":1,"tools":["Open-Meteo","vue@3"],"requirements":{"free":true},"starter":"weather-chart"}
```

Use only names and versions you want to send to CORTEX. The CLI checks syntax and rejects known private scopes from npm and Yarn classic settings in the file's folder and the user settings described below. It cannot tell whether a name is public. It rejects extra fields, URLs, paths, unsupported version strings, symbolic link files and files over 16 KB. It reads no checkout rules or manifest for this mode.

To check once and create an independent baseline, run `node "$CLI" monitor --stack "$STACK"`. Add `--json` for a machine-readable report or `--watch` for repeated foreground checks. A new file path starts a separate history. The CLI compares against its own last successful check. It cannot read or update the browser's accepted facts. To change the tools or rules, export again and restart the watch or regenerate the schedule.

### Schedule checks on macOS

**Preview only.** The following commands generate and inspect a private temporary plist. They send no requests and install nothing. The schedule records the absolute paths to Node, the trusted CLI and the stack file, a fingerprint of the validated request and the selected API origin. Set `--api` explicitly to override `CORTEX_API_URL` or the default public origin. Omit `--notify` if you only want logs.

```sh
preview=$(mktemp "$HOME/.cortex-monitor.XXXXXX")
node "$CLI" monitor-config --stack "$STACK" --interval 60 --notify > "$preview" &&
  plutil -lint "$preview" &&
  plutil -p "$preview"
```

**Start only after reviewing the preview.** Run the following from the same terminal. If this file already has a schedule, stop it first. Keep the CLI and stack outside folders that macOS restricts for background processes.

```sh
label=$(plutil -extract Label raw -o - "$preview")
plist="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
test -n "$label" && test ! -e "$plist" && mv "$preview" "$plist" &&
  launchctl bootstrap "$domain" "$plist"
launchctl print "$domain/$label"
```

The LaunchAgent runs one check on load and at the selected interval while you are logged in, including after future logins. Sleeping Macs can miss intervals. The browser and terminal can both close. If the request changes, the job refuses to send it until you review and replace the schedule. Regenerate after moving the CLI, Node or the file.

The local reports can include public tool names, prices and source links. Errors go to a separate log. With `--notify`, each completed review that finds alerts also requests a count-only macOS notification. Delivery depends on notification permissions and Focus settings. Initial conflicts and warnings count as alerts.

```sh
tail -n 30 "$HOME/Library/Logs/$label.log" "$HOME/Library/Logs/$label.error.log"
```

**Stop and prevent restart at login.** Use the same variables above. In a new terminal, set `plist` to the installed file, recover `label` with `plutil -extract Label raw -o - "$plist"` and set `domain="gui/$(id -u)"`.

```sh
launchctl bootout "$domain/$label" && mv "$plist" "$HOME/$label.plist.disabled"
```

If the job was never loaded, move the plist out of LaunchAgents directly. To remove the saved baseline, run `node "$CLI" forget --stack "$STACK"`. Keep or delete the export, disabled plist and logs separately. Stopping browser checks or clearing browser data does not stop this independent schedule.

### Clear local data

```sh
node "$CLI" forget
```

Local rules and one monitoring baseline per checkout live in `~/.cortex/projects/`, keyed by a hash of the canonical checkout path. Each exported stack has a separate baseline there, keyed by a hash of its file path. The baseline holds hashes of identities and evidence plus the check time. Changing the endpoint, manifest path or service list starts a new baseline. Stop any watch first, then run `forget` to clear both files for this checkout. Hook configurations and exported stacks remain under your control.

## The Claude Code hook

`.claude/hooks/cortex-guard.mjs` runs before Claude Code's Bash, Edit, Write and MultiEdit calls, as `node "$CLAUDE_PROJECT_DIR/.claude/hooks/cortex-guard.mjs"`, so it works from any folder. It checks only what a call adds or changes:

- **Bash:** each command in the line that adds packages with `npm`, `pnpm`, `yarn` or `bun` (including `pnpm --filter … add`, `npm -w … i`, `yarn workspace … add`, and commands behind `sudo`, `time`, `env` or `NAME=value`), and `npm pkg set dependencies.<name>=<spec>` (or `devDependencies`, `peerDependencies`, `optionalDependencies`). Flags and their values are skipped: a flag the hook doesn't know as a switch (such as `--save-dev`) is taken to have a value, so a value like `--email me@example.com` or an `--_authToken` is never read as a package. Launchers such as `timeout`, `corepack` and `npx` are seen through, and quoted text or a here-document's body (a commit message, a README written with `<<EOF`) is never read as a command; a `$(…)` inside it is read on its own.
- **Write, Edit, MultiEdit on a `package.json`:** the file on disk with the change applied, compared declaration by declaration; only added or changed dependencies are checked, in batches of 20.

It sends what the CLI sends (below), embeds `lib/versions.mjs` to decide it, and blocks a call (exit 2) only when CORTEX reports a retired package, a failing advisory (an OSV malicious-package advisory, or a critical one covering the version, printed with its OSV link) or a requirement conflict. An answer that doesn't name the tool it was sent for is skipped with a note. Like the CLI, it never sends the name of one of your own workspace packages (declared or as an alias's target): it reads the `name` of each package in the folders that `package.json` `workspaces` (a list or `{ "packages": [...] }`) and `pnpm-workspace.yaml` `packages` list (literal paths, `dir/*`, `dir/**` and `{a,b}`, skipping `node_modules`), in the project's folder and each folder above it up to the Git top level or 10 levels up, whichever comes first, on your device. It also withholds a package in a scope an `.npmrc` or Yarn classic `.yarnrc` sends to another registry (see Privacy), and says so in a note. If CORTEX can't be reached or answers with something it can't read, it lets the call through with a note.

Where its output goes: a blocked call (exit 2) gives CORTEX's reason on stderr, which Claude Code shows the model. A call it lets through (exit 0) has nothing on stderr; its cautions (`CORTEX cautions for this change:` and one line per caution) and its `[cortex-guard]` notes go to Claude as one JSON object on stdout, `{"hookSpecificOutput":{"hookEventName":"PreToolUse","additionalContext":"…"}}`, which Claude Code gives the model next to the tool's result. The notes come first, then the cautions. The text is cut at a whole line to 8,000 characters, ending with `(n more not shown)`, so a long list of cautions is cut before any note. The object has no `permissionDecision`, so your own permission prompts are unchanged. With nothing to say, the hook prints nothing.

**Not checked:** a `package.json` written any other way, such as a heredoc (`cat > package.json <<EOF`), `sed -i`, a script, or an editor outside Claude Code. `cortex-check --staged` (and the workflow) still checks those changes before they merge.

## Privacy

- Diff checks read Git blobs directly via `git cat-file` with hooks and `fsmonitor` disabled — never executes project scripts or opens symlinks. The one exception is the `.npmrc` and `.yarnrc` files below: the CLI also opens those in your working tree, your user config, your home folder and the global config (regular files only, on your device; they can only add withholding, and nothing in them is sent).
- Manifest checks use only the four dependency maps (`dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies`) for outgoing package names and allowed versions. Scripts and other fields stay on your device.
- A monitor also accepts public services you name. With `--stack` it sends the validated tools, active requirements and optional starter from that file. The file path and local history stay on the device. Scheduled checks write logs under `~/Library/Logs/`. Keep those logs private and remove them when you no longer need them.
- Sends npm package names as they are declared, selected requirement flags, and optional starter slug to `POST /api/stack-check`. A package in a scope your npm or Yarn config (`.npmrc`, `.yarnrc`) sends to another registry is not sent at all (see below). It also sends a declared version (unless `--no-versions` is passed) when it reads as a published version or a range (`1.2.3`, `^18.2.0`, `>=2 <4`), or is one of the common dist-tags `latest`, `next`, `canary`, `beta`, `alpha`, `rc`, `experimental`, `insiders`, `nightly`, `stable`, `lts`, `dev`, `preview` or `edge`: the same rules the CORTEX site uses (`lib/versions.mjs`). A sent version has its `+build` part dropped and its spaces collapsed.
- The package name alone is sent, without the version, for any other dist-tag word (such as a token), a `-pre` or `+build` part on a partial or wildcard version (`1-x`, `1.x-x`, `*+x`), or a prerelease longer than 32 characters. An npm alias (`npm:<target>@<version>`) sends its target's name, with the target's version only when that version may be sent.
- Nothing about a dependency is sent, and it is reported as unverified, for local paths (`./`, `../`, `~/`, `/`, `C:\`), `file:`/`link:`/`workspace:`/`portal:`/`patch:`/`catalog:` specs, Git, GitHub and URL specs, tarballs, and any other text that is not a version or range (such as a command), or when the name is not a valid npm name.
- To withhold your own workspace packages, the CLI also reads the `name` of each `package.json` in the repository, on your device; a dependency with one of those names is not sent, and the names themselves never are.
- A non-public default registry in npm or Yarn config, `--registry`, `NPM_CONFIG_REGISTRY`, `YARN_REGISTRY`, or `YARN_NPM_REGISTRY_SERVER` withholds the whole batch, including unscoped names. A non-public `npmRegistryServer` line in `.yarnrc.yml` has the same effect, even inside a scope. An ambiguous command option can hide an argument. The hook reports this locally without sending its value.
- Private-registry scopes: a scope is private when an `.npmrc` that applies to the project maps `@scope:registry=` to a host other than `registry.npmjs.org`, `registry.npmjs.com` or `registry.yarnpkg.com` (a value that does not parse as a URL, or has `${VAR}`, `;` or `#` in it, counts as private). When in doubt it withholds: the private scopes of every `.npmrc` that might apply are unioned. The CLI reads, for every manifest in the diff, the `.npmrc` in the manifest's folder and each folder above it up to the Git top level (whatever folder it runs from), in your working tree and as a Git blob in the head commit (the index when staged) and the base commit; plus your user config (the file `NPM_CONFIG_USERCONFIG` / `npm_config_userconfig` names, else `~/.npmrc`) and the global config `NPM_CONFIG_GLOBALCONFIG` / `npm_config_globalconfig` names. A repository with no working tree (bare) is read from its Git blobs only. The hook reads the working tree's files from the project's folder, the event's folder, the editing manifest's folder, each folder the command names (`cd`, `pushd`, `--prefix`, `--dir`, `--cwd`, `--chdir`, `-C`, `sudo -D`; `$(git rev-parse --show-toplevel)` is the nearest folder above with a `.git`) and every folder above them up to the Git top level or 10 levels up, whichever comes first, plus the same user and global config, the command's own `--userconfig` file, `--globalconfig` file, `--use-yarnrc` file and `--@scope:registry=<url>` flags, and an `NPM_CONFIG_USERCONFIG=` or `NPM_CONFIG_GLOBALCONFIG=` set on the command line (in any case). Chained `cd`/`pushd` are followed in order, also behind shell keywords (`if`, `then`, `do`, `{`, `!` …), assignments and `builtin`/`command`, and `~`, `$HOME` and `$CLAUDE_PROJECT_DIR` are expanded. Since a `cd` inside `( … )` or a `popd` can put the shell back in an earlier folder, the shell may be in any folder the line has been in so far (the event's folder, every `cd`/`pushd` target and every folder a folder flag names): a relative folder or file argument, `$PWD` and `$(git rev-parse --show-toplevel)` are resolved from each of them, and all are read (past 64 such folders the argument counts as unresolved). If a folder or config file the command names can't be resolved (`cd -`, a bare `cd`, a `cd` to a bare relative name with `CDPATH` set or changed on the line, any other `$VAR`, an empty value, a command substitution or backticks, a glob), or the line runs `eval`, the hook sends no scoped name (`@x/y`) from that call and says so in a note, while unscoped names still go. A dependency in a private scope, declared or as an alias's target, is withheld: nothing about it (name, version or scope) is sent, and the report (or the hook's note) says it was not sent. Yarn classic's `.yarnrc` (`"@scope:registry" "<url>"`, with or without a colon after the key) is read on the same folders (by the CLI also as Git blobs in the head, or the index, and the base), and your home folder's. The report and the hook's note say the scope is mapped to another registry by your npm or Yarn config. **Not covered:** folder changes the hook can't see (sourced scripts, shell functions and aliases), npm's default global config (`$PREFIX/etc/npmrc`), Yarn classic's `$PREFIX/etc/yarnrc` and the `.npmrc` and `.yarnrc` files it reads in folders above the Git top level (it looks all the way up to `/`) or, for the hook, more than 10 levels up, pnpm's global rc, complex YAML, Bun's `bunfig.toml` `[install.scopes]`, and scope registries set by environment variables other than the two config-file ones above.
