// Types for rules-pack.mjs, the one generator of the CORTEX rules pack (lib/agent-rules-pack.ts and cli.mjs use it).

/** CORTEX's public address, used when no origin is given or the origin is a local preview. */
export const DEFAULT_ORIGIN: string;

export type RulesPackRequirementKey = "free" | "noAccount" | "noCard" | "browserOnly" | "commercial";
export type RulesPackStarterSlug = "weather-chart" | "markdown-notes" | "image-resizer" | "caption-lookup" | "transit-lookup" | "homework-dashboard" | "csv-explorer" | "flashcard-study" | "timeline-builder";
export type RulesPackFileId = "agents" | "claude" | "cursor" | "claude-settings" | "claude-hook" | "github-workflow";

export type RulesPackFile = {
  id: RulesPackFileId;
  path: string;
  label: string;
  summary: string;
  content: string;
};

export type RulesPackOptions = {
  /** An http(s) origin; the files use its `URL.origin`. Missing, or a local preview address, means DEFAULT_ORIGIN. */
  origin?: string;
  /** Active requirements by API key; only `true` counts. */
  requirements?: Partial<Record<RulesPackRequirementKey, boolean>>;
  starter?: RulesPackStarterSlug;
};

export type RulesPackRequirement = {
  readonly key: RulesPackRequirementKey;
  readonly param: string;
  readonly label: string;
  readonly description: string;
};

export type RulesPackHookEntry = {
  matcher: string;
  hooks: { type: "command"; command: string; timeout: number }[];
};

/** The full commit SHA of onbiggerthingsB/cortex-check whose composite action the generated workflow uses. */
export const CORTEX_ACTION_REF: string;
/** The placeholder pin: with it, the pack holds the workflow back (ruling R14). */
export const PLACEHOLDER_ACTION_REF: string;
/** Where the GitHub workflow goes: .github/workflows/cortex-check.yml. */
export const WORKFLOW_PATH: string;
/** Why the workflow is held back when the pin is the placeholder. */
export const WORKFLOW_HELD_BACK: string;
/** A file the pack leaves out for now, and why. */
export type RulesPackHeldBack = { id: RulesPackFileId; path: string; reason: string };
/** The files the pack leaves out with the action at `pin` (CORTEX_ACTION_REF by default): the workflow for the placeholder, none otherwise. */
export function heldBackFiles(pin?: string): RulesPackHeldBack[];
/** The GitHub workflow file for these options with the action at `pin` (a 40 hex character SHA; CORTEX_ACTION_REF by default). */
export function workflowFile(options?: RulesPackOptions, pin?: string): RulesPackFile;
/** The origin the files carry: the given http(s) origin, or DEFAULT_ORIGIN when none is given or it is a local preview. */
export function packOrigin(origin?: string): string;
/** The lines of the sticky PR comment script (run under `bash -eo pipefail`). */
export const COMMENT_SCRIPT: readonly string[];
export const REQUIREMENTS: readonly RulesPackRequirement[];
export const STARTERS: readonly { readonly slug: RulesPackStarterSlug; readonly title: string }[];
export const REPLACEMENT_REPLY: string;
export const HOOK_PATH: string;
export const SETTINGS_PATH: string;
export const HOOK_COMMAND: string;
export const HOOK_MATCHER: string;
export const HOOK_TIMEOUT_SECONDS: number;
export function hookEntry(): RulesPackHookEntry;
/** The pack's files with the action at `pin` (CORTEX_ACTION_REF by default); the placeholder pin leaves the workflow out. */
export function rulesPack(options?: RulesPackOptions, pin?: string): RulesPackFile[];
