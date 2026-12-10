/**
 * The CORTEX rules pack (ruling D3): the one generator of the files a project drops in so coding agents check npm
 * dependencies with CORTEX. AGENTS.md, CLAUDE.md, a Cursor rule, Claude Code's .claude/settings.json and its
 * PreToolUse hook (.claude/hooks/cortex-guard.mjs), and a GitHub workflow. The site (lib/agent-rules-pack.ts, in the
 * browser) and `cortex-check init` both call rulesPack, and a test holds their output identical. Pure and browser-safe:
 * no Node imports. The hook is versions.mjs and guard.mjs as they are, read from hook-sources.mjs (generated from them).
 */
import { GUARD_SOURCE, VERSIONS_SOURCE } from "./hook-sources.mjs";

/** The five project requirements: `key` in the API and the CLI's --require, `param` (snake_case) for agents and MCP. */
export const REQUIREMENTS = Object.freeze([
  { key: "free", param: "free", label: "Free", description: "The project can use a documented free option." },
  { key: "noAccount", param: "no_account", label: "No account", description: "The person using the tool can start without signing up." },
  { key: "noCard", param: "no_card", label: "No payment card", description: "The qualifying option does not ask for a payment card." },
  { key: "browserOnly", param: "browser_only", label: "Browser only", description: "The project runs in a browser without a server of your own." },
  { key: "commercial", param: "commercial", label: "Commercial use", description: "The provider permits commercial use under the stated conditions." },
].map(option => Object.freeze(option)));

/** CORTEX's tested starters; each page is /starters/<slug>. */
export const STARTERS = Object.freeze([
  { slug: "weather-chart", title: "Weather chart" },
  { slug: "markdown-notes", title: "Markdown notes" },
  { slug: "image-resizer", title: "Image resizer" },
  { slug: "caption-lookup", title: "Caption lookup" },
  { slug: "transit-lookup", title: "Transit schedule lookup" },
].map(starter => Object.freeze(starter)));

/** What to relay when CORTEX names a replacement: the site's replacementReply, word for word. */
export const REPLACEMENT_REPLY = "If package.useInstead names a replacement for the checked version, name it in your final reply, cite its source and include any compatibility condition the publisher gives.";

export const HOOK_PATH = ".claude/hooks/cortex-guard.mjs";
export const SETTINGS_PATH = ".claude/settings.json";
/** Claude Code runs the hook from whatever folder the session is in, so the command names it from the project's root. */
export const HOOK_COMMAND = `node "$CLAUDE_PROJECT_DIR/${HOOK_PATH}"`;
export const HOOK_MATCHER = "Bash|Edit|Write|MultiEdit";
export const HOOK_TIMEOUT_SECONDS = 15;

/** The PreToolUse entry that registers the hook. */
export function hookEntry() {
  return { matcher: HOOK_MATCHER, hooks: [{ type: "command", command: HOOK_COMMAND, timeout: HOOK_TIMEOUT_SECONDS }] };
}

const GUARD_IMPORT = 'import { declarationToSend, isNpmName } from "./versions.mjs";\n';

/** CORTEX's public address. The site's `siteOrigin` (lib/agent-prompt.ts) is the same value; a test asserts it. */
export const DEFAULT_ORIGIN = "https://pomfret-coding-index.vercel.app";

/** A preview on this computer: no other machine's agent can reach it (the same rule as the site's isLocalPreview). */
const isLocalHost = hostname => /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(hostname) || /\.localhost$/i.test(hostname);

/** The origin the files carry: the given http(s) origin, DEFAULT_ORIGIN when none is given or when it is a local preview. */
export function packOrigin(origin) {
  if (origin === undefined || origin === null || String(origin).trim() === "") return DEFAULT_ORIGIN;
  let url;
  try {
    url = new URL(String(origin).trim());
  } catch {
    throw new Error(`The rules pack needs an http(s) origin, not ${JSON.stringify(origin)}.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`The rules pack needs an http(s) origin, not ${JSON.stringify(origin)}.`);
  return isLocalHost(url.hostname) ? DEFAULT_ORIGIN : url.origin;
}

const mcpAddress = origin => `${origin}/api/mcp`;

function agentsMd(origin, active, starter) {
  const requirementLines = active.length
    ? active.map(option => `- **${option.label}** (\`${option.param}: true\`): ${option.description}`)
    : ["- No strict project flags selected yet; verify package lifecycle (retired, end-of-life, deprecated) and check citations before installing."];
  return [
    "# AGENTS.md — CORTEX Dependency & Tool Guardrails",
    "",
    "This project uses **CORTEX** (read-only public catalog and package lifecycle checker) to verify third-party packages and services before they are installed.",
    "",
    `- MCP server: \`${mcpAddress(origin)}\``,
    `- Agent guide: \`${origin}/llms.txt\``,
    `- Stack check API: \`POST ${origin}/api/stack-check\``,
    ...(starter ? [`- Starter baseline: **${starter.title}** (\`${origin}/starters/${starter.slug}\`)`] : []),
    "",
    "## Project Requirements",
    ...requirementLines,
    "",
    "## Rules for Coding Agents",
    "1. **Before adding a direct dependency, upgrading a major version, or editing `package.json`**, call `check_cortex_tool` (for one package with its planned version) or `check_cortex_stack` (for a whole stack of up to 20 tools).",
    "2. **Before picking a new library, API, or service**, call `shortlist_cortex` with the need and the active requirement flags above.",
    `3. **Report verdicts and citations clearly.** ${REPLACEMENT_REPLY}`,
    "4. **Tell the user about the options CORTEX lists.** When CORTEX returns a tested starter (`replacement`) or other `alternatives` (a built-in browser or Node API, a publisher's successor, a catalog peer), describe them and let the user choose before adding a package.",
    "5. **Check unlisted names carefully.** If CORTEX flags an `unlisted-package` or `newly-published` caution, verify the exact package name exists on npmjs.com before installing. The Claude Code hook's cautions arrive as context next to the result of the install or edit it let through (\"CORTEX cautions for this change\"): check those names the same way and tell the user what CORTEX noted.",
    "6. **Privacy boundary:** Send only public package names, planned versions, and project requirement flags to CORTEX. Never send local file paths, workspace names, secrets, student names, ages, or personal goals.",
    "7. **Offline fallback:** If CORTEX cannot be reached, note that fact clearly and proceed with your own engineering judgment.",
    "",
  ].join("\n");
}

function claudeMd(origin) {
  return [
    "# CLAUDE.md",
    "",
    "@AGENTS.md",
    "",
    "## Connecting CORTEX in Claude Code",
    "```sh",
    `claude mcp add --transport http cortex ${mcpAddress(origin)}`,
    "```",
    "",
    `If \`${SETTINGS_PATH}\` and \`${HOOK_PATH}\` are installed in this repository, Claude Code checks \`npm install\` / \`pnpm add\` / \`yarn add\` / \`bun add\` commands and \`package.json\` edits against CORTEX before they run. The hook sends only the dependencies a change adds or changes. A blocked call comes back with CORTEX's reason. A call it lets through may come with context next to its result: \"CORTEX cautions for this change\" and \`[cortex-guard]\` notes, such as a package not sent or not checked.`,
    "",
  ].join("\n");
}

function cursorRule(origin, active, starter) {
  const flags = active.length ? active.map(option => `\`${option.param}=true\``).join(", ") : "lifecycle and deprecation checks";
  return [
    "---",
    "description: Verify npm dependencies and project requirements with CORTEX before modifying package.json",
    'globs: ["**/package.json"]',
    "alwaysApply: false",
    "---",
    "",
    "# CORTEX Dependency Guardrail",
    "",
    `When adding, changing, or upgrading dependencies in \`package.json\`, verify every proposed public npm package and version against CORTEX (\`${mcpAddress(origin)}\`):`,
    "",
    `- Active project constraints: ${flags}${starter ? ` (starter: \`${starter.slug}\`)` : ""}.`,
    "- Call `check_cortex_stack` with the proposed `{ name, version }` pairs and active requirement flags (or `check_cortex_tool` for a single package).",
    `- ${REPLACEMENT_REPLY}`,
    "- If any package is retired, deprecated, or fails an active requirement, surface the dated source and CORTEX alternatives (tested starter or Baseline native API) before modifying `package.json`.",
    "- Never send local file paths, private workspace names, packages from a private registry scope, secrets, or user details to CORTEX.",
    "",
  ].join("\n");
}

function claudeSettings() {
  return JSON.stringify({ hooks: { PreToolUse: [hookEntry()] } }, null, 2) + "\n";
}

function hookScript(origin, active, starter) {
  if (!GUARD_SOURCE.includes(GUARD_IMPORT)) throw new Error("guard.mjs no longer imports versions.mjs the way rules-pack.mjs embeds it.");
  const requirements = Object.fromEntries(active.map(option => [option.key, true]));
  return [
    "#!/usr/bin/env node",
    "// CORTEX guard for Claude Code: a PreToolUse hook written by the CORTEX rules pack (packages/cortex-check). Before a",
    "// Bash install or an edit of a package.json runs, it checks the npm dependencies that call adds or changes with",
    "// CORTEX, and blocks the call (exit 2) when one is retired, has a failing advisory or conflicts with this project's",
    "// requirements. It sends only package names as declared, sendable versions and the requirement flags below, never",
    "// this project's own workspace package names nor a package in a scope an .npmrc or Yarn classic .yarnrc sends to",
    "// another registry (npm's default global config ($PREFIX/etc/npmrc), Yarn classic's $PREFIX/etc/yarnrc and the",
    "// .npmrc and .yarnrc it reads above the Git top level or more than 10 folders up, pnpm's global rc, a global",
    "// registry= override, Yarn Berry's npmScopes, Bun's bunfig.toml scopes and scope registries set by environment",
    "// variables other than the two config-file ones are not read, and folder changes it can't see (sourced scripts,",
    "// shell functions and aliases) are not followed; a folder or config file the command names that can't be",
    "// resolved, a line that runs eval and a CDPATH change before a cd withhold every scoped name); if CORTEX can't be",
    "// reached it lets the call through. A blocked call's reason goes to stderr (exit 2). When it lets a call through,",
    "// its notes and then its cautions go to Claude as one JSON object on stdout (hookSpecificOutput.additionalContext,",
    "// at most 8,000 characters, the cautions cut first) with no permissionDecision, so your permission prompts are",
    "// unchanged.",
    "// Not checked: a package.json written any other way, such as a heredoc (cat > package.json), sed -i, a script or",
    "// an editor outside Claude Code.",
    "// Below: this project's settings, then packages/cortex-check/lib/versions.mjs and lib/guard.mjs.",
    "// CORTEX_API_URL, when set to an http(s) address, replaces the origin.",
    "",
    "const CORTEX_SETTINGS = {",
    `  origin: ${JSON.stringify(origin)},`,
    `  requirements: ${JSON.stringify(requirements)},`,
    ...(starter ? [`  starter: ${JSON.stringify(starter.slug)},`] : []),
    "};",
    "",
    "// ---- packages/cortex-check/lib/versions.mjs ----",
    VERSIONS_SOURCE,
    "// ---- packages/cortex-check/lib/guard.mjs ----",
    GUARD_SOURCE.replace(GUARD_IMPORT, ""),
    "await main(CORTEX_SETTINGS);",
    "",
  ].join("\n");
}

/**
 * Placeholder: PR #10's head. Refresh to the merge commit before `agentRuleLive` is turned on (ruling D1). That commit
 * also removes the workflow's own comment step (the action's default comment takes over) and the workflow's
 * setup-node step (the new action sets up Node 22 itself).
 */
export const CORTEX_ACTION_REF = "7dffbb0a54233c2691a6bdf44fedf2a36d25e457";
/**
 * The placeholder pin (ruling R14). Its action runs a CLI from before the privacy fixes, which can send local paths,
 * so while CORTEX_ACTION_REF is this commit the pack holds the workflow back. A test keeps agentRuleLive off until then.
 */
export const PLACEHOLDER_ACTION_REF = "7dffbb0a54233c2691a6bdf44fedf2a36d25e457";
export const WORKFLOW_PATH = ".github/workflows/cortex-check.yml";
/** Why the workflow is left out while the pin is the placeholder (`init` prints it; its --json carries it). */
export const WORKFLOW_HELD_BACK = "The GitHub workflow is held back until the action pin points at a fixed commit: the commit it pins today runs a CLI that can send local file paths. It arrives with the pin refresh.";
const ACTION_USES = "onbiggerthingsB/pomfret-coding-index/packages/cortex-check";
// The same pins .github/workflows/check.yml uses.
const CHECKOUT_PIN = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1";
const SETUP_NODE_PIN = "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0";

/** The sticky-comment script; the workflow runs it, and a test holds action.yml's comment step to the same text. */
export const COMMENT_SCRIPT = [
  // -s: an empty report (a check that stopped before writing one) leaves the last comment as it was.
  "[ -s cortex-report.md ] || exit 0",
  "{ echo '<!-- cortex-dependency-check -->'; cat cortex-report.md; } > cortex-comment.md",
  'id="$(gh api --paginate "repos/$REPO/issues/$PR_NUMBER/comments" \\',
  "  --jq '.[] | select(.user.login == \"github-actions[bot]\" and (.body | contains(\"<!-- cortex-dependency-check -->\"))) | .id' | sed -n 1p)\"",
  'if [ -n "$id" ]; then',
  '  gh api -X PATCH "repos/$REPO/issues/comments/$id" -F body=@cortex-comment.md > /dev/null',
  "else",
  '  gh api "repos/$REPO/issues/$PR_NUMBER/comments" -F body=@cortex-comment.md > /dev/null',
  "fi",
];

function githubWorkflow(origin, active, starter, pin = CORTEX_ACTION_REF) {
  const indent = (lines, pad) => lines.map(line => pad + line);
  return [
    "name: CORTEX Dependency Check",
    "",
    "on:",
    "  pull_request:",
    "    paths:",
    '      - "**/package.json"',
    "",
    "permissions:",
    "  contents: read",
    "  pull-requests: write",
    "",
    "jobs:",
    "  cortex-check:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    `      - uses: ${CHECKOUT_PIN}`,
    "        with:",
    "          fetch-depth: 0",
    "          persist-credentials: false",
    `      - uses: ${SETUP_NODE_PIN}`,
    "        with:",
    "          node-version: 22",
    "      - name: Resolve base ref",
    "        id: base",
    "        env:",
    "          BASE_REF: ${{ github.base_ref }}",
    "        run: |",
    '          echo "base=origin/$BASE_REF" >> "$GITHUB_OUTPUT"',
    "      - name: Check package.json changes with CORTEX",
    "        id: cortex",
    `        uses: ${ACTION_USES}@${pin}`,
    "        with:",
    "          base: ${{ steps.base.outputs.base }}",
    `          api-url: ${JSON.stringify(origin)}`,
    ...(active.length ? [`          requirements: ${JSON.stringify(active.map(option => option.key).join(","))}`] : []),
    ...(starter ? [`          starter: ${JSON.stringify(starter.slug)}`] : []),
    '          comment: "false"',
    "      - name: Post or update sticky PR comment",
    "        if: always() && github.event.pull_request.head.repo.full_name == github.repository && hashFiles('cortex-report.md') != ''",
    "        shell: bash",
    "        env:",
    "          GH_TOKEN: ${{ github.token }}",
    "          REPO: ${{ github.repository }}",
    "          PR_NUMBER: ${{ github.event.pull_request.number }}",
    "        run: |",
    ...indent(COMMENT_SCRIPT, "          "),
    "",
  ].join("\n");
}

/** The origin, the active requirements (by API key; only `true` counts) and the starter the files are written for. */
function packParts({ origin, requirements = {}, starter } = {}) {
  const base = packOrigin(origin);
  const active = REQUIREMENTS.filter(option => requirements?.[option.key] === true);
  const chosen = starter === undefined ? undefined : STARTERS.find(item => item.slug === starter);
  if (starter !== undefined && !chosen) throw new Error(`CORTEX has no starter ${JSON.stringify(starter)}.`);
  return { base, active, chosen };
}

/**
 * The GitHub workflow file for these options, using the CORTEX action at `pin` (a full commit SHA). rulesPack includes
 * it only once CORTEX_ACTION_REF is past the placeholder; tests build it here to cover the template meanwhile.
 */
export function workflowFile(options = {}, pin = CORTEX_ACTION_REF) {
  if (!/^[0-9a-f]{40}$/.test(String(pin))) throw new Error(`The workflow needs the action pinned by a 40 hex character commit SHA, not ${JSON.stringify(pin)}.`);
  const { base, active, chosen } = packParts(options);
  return {
    id: "github-workflow",
    path: WORKFLOW_PATH,
    label: "GitHub Action",
    summary: "Runs the pinned CORTEX action on PRs touching package.json, fails on a retired package, a failing advisory or a requirement conflict, and posts a sticky report comment.",
    content: githubWorkflow(base, active, chosen, pin),
  };
}

/** The files the pack leaves out for now, each `{ id, path, reason }` (ruling R14). */
export function heldBackFiles() {
  return CORTEX_ACTION_REF === PLACEHOLDER_ACTION_REF ? [{ id: "github-workflow", path: WORKFLOW_PATH, reason: WORKFLOW_HELD_BACK }] : [];
}

/**
 * The pack's files for an http(s) origin, the active requirements (by API key; only `true` counts) and an optional
 * starter slug: five files, and the GitHub workflow once the action pin is past the placeholder (heldBackFiles says
 * why it is missing). Throws on an origin that isn't http(s) or a starter CORTEX doesn't have.
 */
export function rulesPack(options = {}) {
  const { base, active, chosen } = packParts(options);
  const heldBack = new Set(heldBackFiles().map(file => file.id));
  const files = [
    {
      id: "agents",
      path: "AGENTS.md",
      label: "AGENTS.md",
      summary: "Universal agent rules file (Linux Foundation standard — read by Codex, Claude, Cursor, Copilot, and Gemini).",
      content: agentsMd(base, active, chosen),
    },
    {
      id: "claude",
      path: "CLAUDE.md",
      label: "CLAUDE.md",
      summary: "Claude Code entry file referencing @AGENTS.md and the CORTEX MCP command.",
      content: claudeMd(base),
    },
    {
      id: "cursor",
      path: ".cursor/rules/cortex.mdc",
      label: "Cursor rule",
      summary: "Glob-scoped Cursor rule triggered automatically when editing package.json.",
      content: cursorRule(base, active, chosen),
    },
    {
      id: "claude-settings",
      path: SETTINGS_PATH,
      label: "Claude hook config",
      summary: "Registers the PreToolUse guardrail hook for Bash, Edit, Write and MultiEdit calls.",
      content: claudeSettings(),
    },
    {
      id: "claude-hook",
      path: HOOK_PATH,
      label: "PreToolUse hook",
      summary: "Node hook that checks only the dependencies a command or package.json edit adds or changes, and blocks one that is retired, has a failing advisory or conflicts with the requirements, with exit code 2.",
      content: hookScript(base, active, chosen),
    },
    workflowFile(options),
  ];
  return files.filter(file => !heldBack.has(file.id));
}
