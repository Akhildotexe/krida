// A Wrapped written by Claude, run only when the owner asks: reads a profile's history and computed stats, lets Claude
// write the chapters, checks every title and number (story.ts), saves the result and with --publish shows it in Wrapped.
// Without --prod it reads and writes the QA app (npm run qa -- up), for trying it on a QA profile.
//   node --import ./scripts/picks/resolve.mjs scripts/picks/wrapped.ts [--prod] [--person Kausthubh] [--repo <dir>] [--publish]
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { STATS_VERSION, type Stats } from "../../convex/lib/statsShape.ts";
import { assertQaProfile } from "../lib/qa.ts";
import { askClaude, readTable, runFunction } from "./job.ts";
import { historyLines, type Tables } from "./people.ts";
import { checkStory, factsOf, type Written } from "./story.ts";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const prod = flag("--prod");
const repo = resolve(option("--repo") ?? (prod ? join(homedir(), "box/jobs/krida-picks/taste") : join(here, "../../.artifacts/wrapped")));
const now = Date.now();
const date = new Date(now).toISOString().slice(0, 10);
const say = (text: string) => console.log(`[wrapped ${new Date().toISOString().slice(11, 19)}] ${text}`);

const ref = { type: "object", additionalProperties: false, required: ["id"], properties: { id: { type: "string" }, caption: { type: "string" } } };
const SCHEMA = {
  type: "object", additionalProperties: false, required: ["chapters", "persona"],
  properties: {
    chapters: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["layout", "eyebrow", "title", "refs"],
      properties: {
        layout: { enum: ["cover", "title", "titles", "figure", "words"] },
        eyebrow: { type: "string" }, title: { type: "string" }, detail: { type: "string" }, figure: { type: "string" },
        refs: { type: "array", items: ref },
      },
    } },
    persona: {
      type: "object", additionalProperties: false, required: ["name", "line", "tags"],
      properties: { name: { type: "string" }, line: { type: "string" }, tags: { type: "array", items: { type: "string" } } },
    },
  },
};

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};
const commit = (message: string) => {
  if (!existsSync(join(repo, ".git"))) return;
  spawnSync("git", ["add", "-A", "wrapped", "people"], { cwd: repo });
  spawnSync("git", ["commit", "-q", "-m", message], { cwd: repo });
};

type Posters = { id?: string; imdbId?: string; poster?: string; media?: { imdbId: string; poster?: string } };

async function run() {
  say(`reading ${prod ? "prod" : "the QA app"}`);
  const profiles = readTable<{ _id: string; name: string }>("profiles", prod).map(({ _id, name }) => ({ _id, name }));
  const names = option("--person") ? [option("--person")!] : prod ? ["Kausthubh", "Sahir"] : profiles.map((p) => p.name).slice(0, 1);
  const tables: Tables = {
    tracked: readTable("tracked", prod), viewing: readTable("viewing", prod), library: readTable("library", prod),
    feedback: readTable("feedback", prod), progress: readTable("progress", prod), unwatched: readTable("unwatched", prod),
  };
  const statsOf = (profileId: string) =>
    readTable<{ profileId: string; version: number; stats?: Stats }>("wrapped", prod).find((w) => w.profileId === profileId && w.version === STATS_VERSION)?.stats;
  // Anime have no poster under their own id elsewhere, so the one Krida saved with the title is kept.
  const posters = new Map<string, string>();
  for (const row of Object.values(tables).flat() as Posters[]) {
    const id = row.id ?? row.imdbId ?? row.media?.imdbId;
    const poster = row.poster ?? row.media?.poster;
    if (id && poster && !id.startsWith("tt")) posters.set(id, poster);
  }

  for (const name of names) {
    const profile = profiles.find((p) => p.name === name);
    if (!profile) throw new Error(`No profile named ${name}`);
    if (!prod) assertQaProfile(name);
    let stats = statsOf(profile._id);
    // Any change to the history clears the stats until Stats is opened or the nightly run, so a busy day leaves none.
    if (!stats) {
      say(`${name}: no current stats, computing them`);
      runFunction("wrapped:compute", { profileId: profile._id }, prod);
      stats = statsOf(profile._id);
    }
    if (!stats) throw new Error(`${name}'s stats changed while they were computed. Run this again.`);
    const slug = name.toLowerCase();
    const friend = stats.friend?.name ?? "their friend";
    const history = historyLines(tables, profile._id);
    const facts = factsOf(stats);
    write(`people/${slug}/history.jsonl`, history.map((l) => JSON.stringify(l)).join("\n") + "\n");
    write(`wrapped/${slug}/facts.json`, JSON.stringify(facts, null, 1));
    say(`${name}: ${history.length} titles in history`);

    say(`asking Claude for ${name}'s Wrapped`);
    const prompt = readFileSync(join(here, "wrapped.md"), "utf8").replaceAll("{name}", name).replaceAll("{slug}", slug).replaceAll("{friend}", friend);
    const { answer, usage } = await askClaude<Written>({ cwd: repo, prompt, schema: SCHEMA });
    const { story, dropped, why } = checkStory(answer, { history, facts, posters, writtenAt: now });
    write(`wrapped/${slug}/${date}.json`, JSON.stringify({ answer, story, dropped, why, usage }, null, 1));
    for (const d of dropped) say(`dropped chapter ${d.chapter} "${d.title}": ${d.why}`);
    commit(`Wrapped for ${name} ${date}`);
    if (!story) throw new Error(`${name}'s Wrapped didn't pass: ${why}. Claude's answer is in wrapped/${slug}/${date}.json`);
    say(`${name}: ${story.chapters.length} chapters kept of ${answer.chapters.length} written`);
    if (flag("--publish")) {
      runFunction("aiWrapped:publish", { profileId: profile._id, story }, prod);
      say(`published ${name}'s Wrapped`);
    }
  }
  if (prod && spawnSync("git", ["remote"], { cwd: repo, encoding: "utf8" }).stdout.trim()) {
    const pushed = spawnSync("git", ["push", "-q", "origin", "main"], { cwd: repo, encoding: "utf8" });
    if (pushed.status !== 0) say(`couldn't push the taste repo: ${pushed.stderr.slice(0, 300)}`);
  }
  say(`done: ${join(repo, "wrapped")}`);
}

await run();
