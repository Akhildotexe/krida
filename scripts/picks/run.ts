// A picks run: exports the two profiles to the taste repo, adds title facts, lets Claude write the lists, checks them,
// saves them next to what the algorithm would show, and with --publish puts them on Home. Scheduled on the Mac mini as
// box.krida-picks (docs/ops.md, "Claude's picks").
//   node --import ./scripts/picks/resolve.mjs scripts/picks/run.ts [--repo ~/box/jobs/krida-picks/taste] [--skip-claude] [--publish]
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { allRows, languageRow } from "../../server/catalogs.ts";
import { featuresFor } from "../../server/meta.ts";
import { computeRows } from "../../server/recs.ts";
import { toRec } from "../../server/score.ts";
import { langsFor, ratingsFor, scoresFrom } from "../../server/titles.ts";
import { genreNames, mapLimit, tmdb, tmdbImage, yearOf, type TmdbItem } from "../../shared/tmdb.ts";
import { tasteOf } from "../../shared/taste.ts";
import { findById } from "./find.ts";
import { historyFor, historyLines, outcomeOf, type Tables } from "./people.ts";
import { validate, type Facts, type Pick } from "./validate.ts";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const repo = resolve(option("--repo") ?? join(homedir(), "box/jobs/krida-picks/taste"));
const main = join(homedir(), "dev/krida");
const now = Date.now();
const date = new Date(now).toISOString().slice(0, 10);
const PEOPLE = ["Kausthubh", "Sahir"] as const;
// A list this short means something went wrong; Home keeps what it has.
const MIN_TO_PUBLISH = 12;
const say = (text: string) => console.log(`[picks ${new Date().toISOString().slice(11, 19)}] ${text}`);

// ---------------------------------------------------------------------------------------------
// Reading Krida

/** A table on prod, as the CLI prints it. The CLI can write rows to either stream, so neither is ever echoed. */
function readTable<T>(table: string): T[] {
  const r = spawnSync("npx", ["convex", "data", table, "--prod", "--limit", "16000", "--format", "jsonLines"], { cwd: main, encoding: "utf8", maxBuffer: 2e9 });
  if (r.status !== 0) throw new Error(`Couldn't read ${table} (exit ${r.status})`);
  return `${r.stdout}\n${r.stderr}`.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as T);
}

/** The keys title lookups need, from the dev deployment. They stay in this process and the lookup command's env. */
function loadKeys() {
  for (const name of ["TMDB_API_KEY", "MDBLIST_API_KEY", "AIOSTREAMS_URL", "AIOSTREAMS_UUID", "AIOSTREAMS_PASSWORD"]) {
    if (process.env[name]) continue;
    const r = spawnSync("npx", ["convex", "env", "get", name], { cwd: main, encoding: "utf8" });
    if (r.status !== 0 || !r.stdout.trim()) throw new Error(`Couldn't read ${name} from the dev deployment`);
    process.env[name] = r.stdout.trim();
  }
}

// ---------------------------------------------------------------------------------------------
// Files in the taste repo

const write = (path: string, text: string) => {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
};
const commit = (message: string) => {
  spawnSync("git", ["add", "-A"], { cwd: repo });
  spawnSync("git", ["commit", "-q", "-m", message], { cwd: repo });
};
const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
const read = (path: string) => (existsSync(join(repo, path)) ? readFileSync(join(repo, path), "utf8") : "");

type TitleLine = { id: string; name?: string; type: "movie" | "series"; year?: string; lang?: string; genres?: string[]; cast?: string[]; director?: string[]; synopsis?: string; scores?: unknown };

/** Facts for every title in the histories. Titles already in the file aren't fetched again. */
async function addTitleFacts(titles: { id: string; imdb?: string; type: "movie" | "series" }[]) {
  const kept = new Map(read("catalog/titles.jsonl").split("\n").filter(Boolean).map((l) => {
    const t = JSON.parse(l) as TitleLine;
    return [t.id, t] as const;
  }));
  const missing = [...new Map(titles.filter((t) => !kept.has(t.id)).map((t) => [t.id, t])).values()];
  say(`title facts: ${kept.size} kept, ${missing.length} to fetch`);
  const features = await mapLimit(missing, 8, (t) => featuresFor(t.id, t.type).catch(() => null));
  const lookupId = (t: { id: string; imdb?: string }) => t.imdb ?? t.id;
  const { ratings } = await ratingsFor(missing.map((t) => ({ id: lookupId(t), type: t.type })), 6);
  const langs = await langsFor(missing.map(lookupId).filter((id) => id.startsWith("tt")), missing.length).catch(() => new Map<string, string>());
  let without = 0;
  missing.forEach((t, i) => {
    const f = features[i];
    if (!f) without++;
    kept.set(t.id, {
      id: t.id, type: t.type, name: f?.name, year: f?.year, lang: f?.lang ?? langs.get(lookupId(t)), genres: f?.genres,
      cast: f?.cast.slice(0, 5), director: f?.director, synopsis: f?.description?.slice(0, 300), scores: scoresFrom(ratings.get(lookupId(t))),
    });
  });
  say(`title facts: ${without} titles have no facts`);
  write("catalog/titles.jsonl", jsonl([...kept.values()].sort((a, b) => a.id.localeCompare(b.id))));
}

/** What's on Krida's catalog rows today, each person's language rows and this month's releases. */
async function writeNow(langs: string[]) {
  const rows = await allRows().catch((error) => {
    say(`catalog rows failed: ${error}`);
    return [];
  });
  const byLang = await Promise.all(langs.flatMap((l) => (["movie", "series"] as const).map((type) => languageRow(l, type).catch(() => []))));
  const recent = await Promise.all((["movie", "tv"] as const).map((t) =>
    tmdb<{ results: TmdbItem[] }>(`/trending/${t}/week`).then((b) => b.results.map((r) => ({
      id: `tmdb:${t}:${r.id}`, type: t === "movie" ? "movie" as const : "series" as const, name: r.title ?? r.name, year: yearOf(r), lang: r.original_language, synopsis: r.overview?.slice(0, 200), genres: [] as string[], poster: tmdbImage(r.poster_path, "w342"),
    }))).catch(() => [])));
  const seen = new Set<string>();
  const items = [
    ...rows.flatMap((r) => r.items.map((i) => ({ ...i, row: r.title }))),
    ...byLang.flat().map((i) => ({ ...i, row: `language ${i.lang}` })),
    ...recent.flat().map((i) => ({ ...i, row: "trending this week" })),
  ].filter((i) => !seen.has(i.id) && seen.add(i.id));
  const { ratings } = await ratingsFor(items.filter((i) => i.id.startsWith("tt")), 6);
  write("catalog/now.jsonl", jsonl(items.map((i) => ({
    id: i.id.startsWith("tmdb:") ? undefined : i.id, name: i.name, type: i.type, year: i.year, lang: i.lang, genres: i.genres.slice(0, 4), row: i.row,
    imdb: ratings.get(i.id)?.imdb, synopsis: "description" in i ? (i.description as string | undefined)?.slice(0, 200) : i.synopsis,
  }))));
  say(`catalog/now.jsonl: ${items.length} titles from ${rows.length} rows`);
}

// ---------------------------------------------------------------------------------------------
// Claude

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["kausthubh", "sahir", "together"],
  properties: {
    kausthubh: { $ref: "#/$defs/person" }, sahir: { $ref: "#/$defs/person" },
    together: { type: "object", additionalProperties: false, required: ["picks"], properties: { picks: { $ref: "#/$defs/picks" } } },
  },
  $defs: {
    person: { type: "object", additionalProperties: false, required: ["picks", "notes"], properties: { picks: { $ref: "#/$defs/picks" }, notes: { type: "string" } } },
    picks: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["id", "type", "name", "reason"],
      properties: { id: { type: "string" }, type: { enum: ["movie", "series"] }, name: { type: "string" }, year: { type: "string" }, reason: { type: "string" } },
    } },
  },
};

type Answer = { kausthubh: { picks: Pick[]; notes: string }; sahir: { picks: Pick[]; notes: string }; together: { picks: Pick[] } };

async function askClaude(): Promise<{ answer: Answer; usage: unknown }> {
  // Restricted: no settings, hooks or skills from this Mac, file tools confined to the repo, and only ./lookup to run.
  // A minimal env, so the login is the Mac's Claude sign-in and only the lookup's keys are around.
  const env = Object.fromEntries(["HOME", "USER", "PATH", "TMPDIR", "LANG", "TMDB_API_KEY", "MDBLIST_API_KEY"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
  // Not spawnSync: a run takes minutes, and a frozen event loop would leave every connection in this process stale.
  const child = spawn("claude", [
    "-p", "--restricted", "--strict-mcp-config", "--no-session-persistence",
    "--model", "claude-opus-5-5", "--effort", "high",
    "--tools", "Read,Grep,Glob,Bash",
    "--allowedTools", "Read", "Grep", "Glob", "Bash(./lookup:*)",
    "--output-format", "json", "--json-schema", JSON.stringify(SCHEMA),
  ], { cwd: repo, env, timeout: 45 * 60_000 });
  child.stdin.end(readFileSync(join(here, "prompt.md"), "utf8"));
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  const status = await new Promise<number | string | null>((done, fail) => {
    child.on("error", fail);
    child.on("close", (code, signal) => done(code ?? signal));
  });
  if (status !== 0) throw new Error(`claude exited ${status}: ${(stderr || stdout).slice(0, 800)}`);
  const out = JSON.parse(stdout) as { structured_output?: Answer; result?: string; usage?: unknown; total_cost_usd?: number; duration_ms?: number; num_turns?: number; modelUsage?: unknown };
  const answer = out.structured_output ?? (out.result ? JSON.parse(out.result) as Answer : undefined);
  if (!answer) throw new Error("Claude's answer had no lists");
  return { answer, usage: { usage: out.usage, modelUsage: out.modelUsage, costUsd: out.total_cost_usd, ms: out.duration_ms, turns: out.num_turns } };
}

/** TMDB's name and year and MDBList's IMDb score for every id Claude named; null when TMDB has no such id. */
async function factsForPicks(picks: Pick[]) {
  const ids = [...new Map(picks.map((p) => [p.id, p])).values()];
  const found = await mapLimit(ids, 6, (p) => (p.id.startsWith("tt") ? findById(p.id) : Promise.resolve(null)));
  const { ratings, trailers } = await ratingsFor(ids, 2);
  const facts = new Map<string, Facts | null>();
  const details = new Map<string, TmdbItem>();
  ids.forEach((p, i) => {
    // The id has to be a title of the kind Claude said, or its page wouldn't open.
    const d = p.type === "movie" ? found[i]?.movie : found[i]?.series;
    if (d) details.set(p.id, d);
    facts.set(p.id, d ? { name: d.title ?? d.name ?? "", year: yearOf(d), imdb: ratings.get(p.id)?.imdb ?? (d.vote_count && d.vote_count >= 20 ? d.vote_average : undefined) } : null);
  });
  return { facts, details, ratings, trailers };
}

/** What each person's past picks turned into, for Claude to learn from. Lists from today are still untested. */
function writeOutcomes(people: { slug: string; lines: ReturnType<typeof historyLines> }[]) {
  const runs = spawnSync("git", ["ls-files", "runs"], { cwd: repo, encoding: "utf8" }).stdout.split("\n").filter((f) => f.endsWith("/lists.json")).sort();
  for (const p of people) {
    const past = runs.flatMap((file) => {
      const run = file.split("/")[1]!;
      if (run >= date) return [];
      return (JSON.parse(read(file)) as { key: string; title: string; claude: Pick[] }[])
        .filter((l) => l.key === p.slug || l.key === "together")
        .flatMap((l) => l.claude.map((c) => ({ run, list: l.title, id: c.id, name: c.name, reason: c.reason, outcome: outcomeOf(c.id, p.lines) })));
    });
    write(`people/${p.slug}/past-picks.jsonl`, past.length ? jsonl(past) : "");
  }
}

/** A pick as a row on Home shows it: the same fields as the algorithm's, from the same sources. */
async function homeItems(picks: Pick[], lookup: Awaited<ReturnType<typeof factsForPicks>>) {
  return await mapLimit(picks, 8, async (p) => {
    const d = lookup.details.get(p.id);
    const f = await featuresFor(p.id, p.type).catch(() => null);
    return toRec({
      id: p.id, type: p.type, name: p.name, year: p.year ?? f?.year,
      poster: f?.poster ?? tmdbImage(d?.poster_path, "w500"), background: f?.background ?? tmdbImage(d?.backdrop_path, "w1280"), logo: f?.logo,
      description: f?.description ?? d?.overview?.slice(0, 280), genres: f?.genres.length ? f.genres : genreNames(d?.genre_ids),
      rating: f?.rating, ratingSource: f?.ratingSource, cast: [], director: [], writer: [],
    }, p.reason, scoresFrom(lookup.ratings.get(p.id)), lookup.trailers.get(p.id));
  });
}

function publish(args: unknown) {
  const r = spawnSync("npx", ["convex", "run", "--prod", "aiPicks:publish", JSON.stringify(args)], { cwd: main, encoding: "utf8", maxBuffer: 1e8 });
  if (r.status !== 0) throw new Error(`Publishing failed (exit ${r.status}): ${r.stderr.slice(0, 500)}`);
}

// ---------------------------------------------------------------------------------------------

async function run() {
  mkdirSync(repo, { recursive: true });
  if (!existsSync(join(repo, ".git"))) spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  write(".gitignore", "lookup\n");
  write("lookup", `#!/bin/sh\nexec node --no-warnings --import ${join(here, "resolve.mjs")} ${join(here, "lookup.ts")} "$@"\n`);
  chmodSync(join(repo, "lookup"), 0o755);
  loadKeys();

  say("reading prod");
  const profiles = readTable<{ _id: string; name: string }>("profiles").map(({ _id, name }) => ({ _id, name }));
  const tables: Tables = {
    tracked: readTable("tracked"), viewing: readTable("viewing"), library: readTable("library"),
    feedback: readTable("feedback"), progress: readTable("progress"), unwatched: readTable("unwatched"),
  };
  const recs = readTable<{ profileId: string; kind: string; title: string; items: unknown[]; computedAt: number; langs?: string[] }>("recs");
  const people = PEOPLE.map((name) => {
    const id = profiles.find((p) => p.name === name)?._id;
    if (!id) throw new Error(`No profile named ${name}`);
    return { name, slug: name.toLowerCase() as "kausthubh" | "sahir", id, lines: historyLines(tables, id), taste: tasteOf(historyFor(tables, id), now) };
  });
  for (const p of people) {
    write(`people/${p.slug}/history.jsonl`, jsonl(p.lines));
    say(`${p.name}: ${p.lines.length} titles in history, ${p.taste.exclude.length} can't be picked`);
  }
  writeOutcomes(people);
  await addTitleFacts(people.flatMap((p) => p.lines.map((l) => ({ id: l.id, imdb: l.imdb, type: l.type }))));
  await writeNow([...new Set(recs.filter((r) => r.kind === "taste").flatMap((r) => r.langs ?? []))].filter((l) => l !== "anime").slice(0, 6));
  commit(`Export ${date}`);
  if (flag("--skip-claude")) return;

  say("asking Claude");
  const { answer, usage } = await askClaude();
  // Saved first: the lists are the expensive part, and a check can always be run again on them.
  write(`runs/${date}/answer.json`, JSON.stringify(answer, null, 1));
  say("checking the lists");
  const lists = [
    { key: "kausthubh", title: "Top picks for Kausthubh", picks: answer.kausthubh.picks, size: 24, people: [people[0]!], franchises: true, algorithmOf: 0, kind: "picks" },
    { key: "sahir", title: "Top picks for Sahir", picks: answer.sahir.picks, size: 24, people: [people[1]!], franchises: true, algorithmOf: 1, kind: "picks" },
    { key: "together", title: "For you and Sahir", picks: answer.together.picks, size: 20, people, franchises: false, algorithmOf: 0, kind: "together" },
  ];
  const lookup = await factsForPicks(lists.flatMap((l) => l.picks));
  const { facts, details, ratings } = lookup;
  // What the algorithm would show today: the rows in Krida hold Claude's lists once they're published, so it's worked
  // out here. A failure costs the comparison, never the run.
  const algorithm = await Promise.all(people.map((p, i) => {
    const other = people[1 - i]!;
    return computeRows(p.taste, [{ name: other.name, taste: other.taste }]).catch((error) => {
      say(`algorithm's rows for ${p.name} failed: ${error}`);
      return [];
    });
  }));
  const out = lists.map((l) => {
    const { kept, dropped } = validate(l.picks, facts, {
      exclude: new Set(l.people.flatMap((p) => p.taste.exclude)),
      seenFranchises: new Set(l.franchises ? l.people.flatMap((p) => p.taste.seenFranchises) : []),
      size: l.size,
    });
    say(`${l.title}: ${kept.length} kept of ${l.picks.length} written, ${dropped.length} dropped`);
    return {
      key: l.key, title: l.title,
      claude: kept.map((p) => {
        const d = details.get(p.id);
        return { ...p, poster: tmdbImage(d?.poster_path, "w342"), lang: d?.original_language, genres: d?.genre_ids, votes: d?.vote_count, scores: scoresFrom(ratings.get(p.id)) };
      }),
      dropped,
      algorithm: algorithm[l.algorithmOf]!.find((r) => r.kind === l.kind)?.items ?? [],
      algorithmAt: now,
    };
  });
  write(`runs/${date}/lists.json`, JSON.stringify(out, null, 1));
  write(`runs/${date}/usage.json`, JSON.stringify(usage, null, 1));
  write("people/kausthubh/notes.md", answer.kausthubh.notes + "\n");
  write("people/sahir/notes.md", answer.sahir.notes + "\n");
  commit(`Picks ${date}`);
  if (flag("--publish")) {
    const [mine, theirs, both] = out as [(typeof out)[number], (typeof out)[number], (typeof out)[number]];
    for (const list of out) if (list.claude.length < MIN_TO_PUBLISH) throw new Error(`${list.title} has only ${list.claude.length} titles; nothing published`);
    const sharedItems = await homeItems(both.claude, lookup);
    const [me, friend] = people as [(typeof people)[number], (typeof people)[number]];
    publish({ profileId: me.id, picks: await homeItems(mine.claude, lookup), together: { friend: friend.id, items: sharedItems }, runAt: now });
    publish({ profileId: friend.id, picks: await homeItems(theirs.claude, lookup), together: { friend: me.id, items: sharedItems }, runAt: now });
    say("published to Home");
  }
  if (spawnSync("git", ["remote"], { cwd: repo, encoding: "utf8" }).stdout.trim()) {
    const pushed = spawnSync("git", ["push", "-q", "origin", "main"], { cwd: repo, encoding: "utf8" });
    if (pushed.status !== 0) say(`couldn't push the taste repo: ${pushed.stderr.slice(0, 300)}`);
  }
  say(`done: ${join(repo, "runs", date)}`);
}

await run();
