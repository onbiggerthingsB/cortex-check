import { guard, letThrough } from "./guard.mjs";
import { normalizeOrigin } from "./cli.mjs";
import { projectRoot, rulesFor } from "./local-project.mjs";

const clients = ["codex", "claude", "cursor"];
function clientName(name) {
  if (!clients.includes(name)) throw Error("Choose --client codex, claude or cursor.");
  return name;
}

// Only print a fragment. A config file owned by another app is never edited.
export function hookConfig(client, entry, values = {}) {
  clientName(client);
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  const command = quote(process.execPath) + " " + quote(entry) + " hook --client " + client
    + (values["no-versions"] ? " --no-versions" : "") + (values["no-memory"] ? " --no-memory" : "");
  if (client === "cursor") return { version: 1, hooks: { beforeShellExecution: [{ command, timeout: 15 }] } };
  return { hooks: { PreToolUse: [{
    matcher: client === "codex" ? "^Bash$" : "Bash|Edit|Write|MultiEdit",
    hooks: [{ type: "command", command, timeout: 15 }],
  }] } };
}

function response(client, outcome) {
  if (client !== "cursor") return outcome;
  const denied = outcome.exitCode === 2;
  const message = denied ? outcome.stderr : outcome.stdout && JSON.parse(outcome.stdout).hookSpecificOutput.additionalContext;
  const reply = { permission: denied ? "deny" : "allow", ...(message && { user_message: message, agent_message: message }) };
  return { exitCode: 0, stdout: JSON.stringify(reply), stderr: "" };
}

export async function preflight(raw, values, requirements, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const client = clientName(values.client);
  try {
    const input = JSON.parse(raw);
    const cwd = input?.cwd || values.repo || process.cwd();
    const root = projectRoot(values.repo || (client === "claude" && env.CLAUDE_PROJECT_DIR) || cwd);
    const rules = rulesFor(root, values, requirements);
    const event = client === "cursor" ? { tool_name: "Bash", tool_input: { command: input.command }, cwd } : input;
    const origin = normalizeOrigin(values.api || env.CORTEX_API_URL);
    const outcome = await guard(event, { ...rules, origin, includeVersions: !values["no-versions"] }, {
      env: { ...env, CLAUDE_PROJECT_DIR: root, CORTEX_API_URL: origin }, cwd, fetchImpl,
    });
    return response(client, outcome);
  } catch {
    return response(client, letThrough(["CORTEX could not read the tool event or local rules. Check the dependency manually."]));
  }
}
