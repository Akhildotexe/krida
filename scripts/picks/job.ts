// What the picks and Wrapped jobs share: reading Krida's tables, publishing to it, and asking Claude in a locked-down
// session. `prod` reaches production through the main checkout; otherwise the CLI talks to the QA app (npm run qa -- up).
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { assertLocal, qaSession } from "../lib/qa.ts";

export const MAIN_CHECKOUT = join(homedir(), "dev/krida");
const root = join(import.meta.dirname, "../..");

/** The Convex CLI on prod (from the main checkout) or on the QA app's backend. */
export function convexCli(args: string[], prod: boolean) {
  if (prod) return spawnSync("npx", ["convex", ...args, "--prod"], { cwd: MAIN_CHECKOUT, encoding: "utf8", maxBuffer: 2e9 });
  const { convexUrl } = qaSession();
  assertLocal(convexUrl);
  const { adminKey } = JSON.parse(readFileSync(join(root, ".qa/backend/.convex/local/default/config.json"), "utf8")) as { adminKey: string };
  return spawnSync(process.execPath, [join(root, "node_modules/convex/bin/main.js"), ...args, "--url", convexUrl, "--admin-key", adminKey], { cwd: root, encoding: "utf8", maxBuffer: 2e9 });
}

/** A table, as the CLI prints it. The CLI can write rows to either stream, so neither is ever echoed. */
export function readTable<T>(table: string, prod = true): T[] {
  const r = convexCli(["data", table, "--limit", "16000", "--format", "jsonLines"], prod);
  if (r.status !== 0) throw new Error(`Couldn't read ${table} (exit ${r.status})`);
  return `${r.stdout}\n${r.stderr}`.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as T);
}

/** Runs an internal function with its arguments. */
export function runFunction(name: string, args: unknown, prod = true) {
  const r = convexCli(["run", name, JSON.stringify(args)], prod);
  if (r.status !== 0) throw new Error(`${name} failed (exit ${r.status}): ${r.stderr.slice(0, 500)}`);
}

/**
 * Claude Code on the prompt, answering in the schema's shape. Restricted: no settings, hooks or skills from this Mac,
 * file tools confined to `cwd`, and only the named commands to run. A minimal env, so the login is the Mac's Claude
 * sign-in and only the keys named in `keys` are around.
 */
export async function askClaude<T>({ cwd, prompt, schema, commands = [], keys = [] }: {
  cwd: string; prompt: string; schema: object; commands?: string[]; keys?: string[];
}): Promise<{ answer: T; usage: unknown }> {
  const env = Object.fromEntries(["HOME", "USER", "PATH", "TMPDIR", "LANG", ...keys].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
  const tools = commands.length ? "Read,Grep,Glob,Bash" : "Read,Grep,Glob";
  // Not spawnSync: a run takes minutes, and a frozen event loop would leave every connection in this process stale.
  const child = spawn("claude", [
    "-p", "--restricted", "--strict-mcp-config", "--no-session-persistence",
    "--model", "claude-opus-5-5", "--effort", "high",
    "--tools", tools,
    "--allowedTools", "Read", "Grep", "Glob", ...commands.map((c) => `Bash(${c}:*)`),
    "--output-format", "json", "--json-schema", JSON.stringify(schema),
  ], { cwd, env, timeout: 45 * 60_000 });
  child.stdin.end(prompt);
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  const status = await new Promise<number | string | null>((done, fail) => {
    child.on("error", fail);
    child.on("close", (code, signal) => done(code ?? signal));
  });
  if (status !== 0) throw new Error(`claude exited ${status}: ${(stderr || stdout).slice(0, 800)}`);
  const out = JSON.parse(stdout) as { structured_output?: T; result?: string; usage?: unknown; total_cost_usd?: number; duration_ms?: number; num_turns?: number; modelUsage?: unknown };
  const answer = out.structured_output ?? (out.result ? JSON.parse(out.result) as T : undefined);
  if (!answer) throw new Error("Claude's answer was empty");
  return { answer, usage: { usage: out.usage, modelUsage: out.modelUsage, costUsd: out.total_cost_usd, ms: out.duration_ms, turns: out.num_turns } };
}
