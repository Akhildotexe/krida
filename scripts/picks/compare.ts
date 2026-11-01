// A page with the algorithm's lists and Claude's side by side, from a run's lists.json, and the numbers behind it.
//   node --import ./scripts/picks/resolve.mjs scripts/picks/compare.ts --lists <lists.json> --head <head.html> --out <page.html>
// The head file holds the page's title and what it found, written after reading the numbers this prints without --head.
import { readFileSync, writeFileSync } from "node:fs";
import { langsFor } from "../../server/titles.ts";
import { genreNames } from "../../shared/tmdb.ts";

type Item = {
  id: string; type: "movie" | "series"; name: string; year?: string; poster?: string; reason?: string; lang?: string;
  genres?: (string | number)[]; rating?: number; scores?: { imdb?: number };
};
type List = { key: string; title: string; claude: Item[]; algorithm: Item[]; algorithmAt?: number; dropped: { id: string; name: string; why: string }[] };

const option = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const lists = JSON.parse(readFileSync(option("--lists")!, "utf8")) as List[];

const needLang = lists.flatMap((l) => l.algorithm).filter((i) => !i.lang && i.id.startsWith("tt")).map((i) => i.id);
const langs = await langsFor([...new Set(needLang)], needLang.length + 1).catch(() => new Map<string, string>());
const clean = (i: Item) => ({ ...i, lang: i.lang ?? langs.get(i.id), genres: (i.genres ?? []).flatMap((g) => (typeof g === "number" ? genreNames([g]) : [g])) });

const LANGUAGE = new Intl.DisplayNames(["en"], { type: "language" });
const langName = (code?: string) => {
  if (!code) return "";
  try { return LANGUAGE.of(code) ?? code; } catch { return code; }
};
const imdbOf = (i: Item) => i.scores?.imdb ?? i.rating;
const anime = (i: { id: string; lang?: string; genres?: (string | number)[] }) => i.id.startsWith("kitsu:") || (i.lang === "ja" && !!i.genres?.includes("Animation"));
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return undefined;
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

const statsOf = (items: ReturnType<typeof clean>[]) => {
  const count = (test: (i: ReturnType<typeof clean>) => boolean) => items.filter(test).length;
  const byLang = new Map<string, number>();
  for (const i of items) byLang.set(langName(i.lang) || "Unknown", (byLang.get(langName(i.lang) || "Unknown") ?? 0) + 1);
  return {
    titles: items.length,
    medianImdb: median(items.flatMap((i) => (imdbOf(i) ? [imdbOf(i)!] : []))),
    medianYear: median(items.flatMap((i) => (Number.parseInt(i.year ?? "", 10) ? [Number.parseInt(i.year!, 10)] : []))),
    anime: count(anime),
    films: count((i) => i.type === "movie" && !anime(i)),
    shows: count((i) => i.type === "series" && !anime(i)),
    languages: [...byLang.entries()].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l} ${n}`).join(", "),
  };
};

const prepared = lists.map((l) => {
  const claude = l.claude.map(clean);
  const algorithm = l.algorithm.map(clean);
  const inClaude = new Set(claude.map((i) => i.id));
  const inAlgorithm = new Set(algorithm.map((i) => i.id));
  return { ...l, claude, algorithm, inClaude, inAlgorithm, overlap: claude.filter((i) => inAlgorithm.has(i.id)).length, claudeStats: statsOf(claude), algorithmStats: statsOf(algorithm) };
});

if (!option("--head")) {
  console.log(JSON.stringify(prepared.map((l) => ({ list: l.title, overlap: l.overlap, algorithmAt: l.algorithmAt && new Date(l.algorithmAt).toISOString(), algorithm: l.algorithmStats, claude: l.claudeStats, dropped: l.dropped })), null, 1));
  process.exit(0);
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const small = (poster?: string) => poster?.replace("/w500/", "/w154/").replace("/w342/", "/w154/");

const card = (i: ReturnType<typeof clean>, both: boolean) => `<div class="card">
${i.poster ? `<img src="${esc(small(i.poster))}" alt="" width="56" height="84">` : `<span class="noart"></span>`}
<div class="text"><p class="name">${esc(i.name)}</p>
<p class="meta">${[i.year, langName(i.lang), imdbOf(i) ? `IMDb ${imdbOf(i)}` : ""].filter(Boolean).map(esc).join(", ")}${both ? ` <b class="both">On both</b>` : ""}</p>
${i.reason ? `<p class="why">${esc(i.reason)}</p>` : ""}</div></div>`;

const row = (label: string, a: unknown, c: unknown, numeric = true) => `<tr${numeric ? ' class="num"' : ""}><th scope="row">${label}</th><td>${esc(a)}</td><td>${esc(c)}</td></tr>`;

const section = (l: (typeof prepared)[number]) => {
  const rows = Array.from({ length: Math.max(l.algorithm.length, l.claude.length) }, (_, n) => {
    const a = l.algorithm[n];
    const c = l.claude[n];
    return `<li><span class="rank">${n + 1}</span>${a ? card(a, l.inClaude.has(a.id)) : "<div></div>"}${c ? card(c, l.inAlgorithm.has(c.id)) : "<div></div>"}</li>`;
  }).join("\n");
  return `<section><h2>${esc(l.title)}</h2>
<div class="wide"><table class="numbers"><tr><th scope="col"></th><th scope="col">Algorithm</th><th scope="col">Claude</th></tr>
${row("Median IMDb", l.algorithmStats.medianImdb, l.claudeStats.medianImdb)}
${row("Median year", l.algorithmStats.medianYear, l.claudeStats.medianYear)}
${row("Films, shows, anime", `${l.algorithmStats.films}, ${l.algorithmStats.shows}, ${l.algorithmStats.anime}`, `${l.claudeStats.films}, ${l.claudeStats.shows}, ${l.claudeStats.anime}`)}
${row("Languages", l.algorithmStats.languages, l.claudeStats.languages, false)}
</table></div>
<p class="note">${l.overlap} of ${l.claude.length} titles are on both lists.</p>
<div class="heads"><span></span><b>Algorithm, on Home today</b><b>Claude</b></div>
<ol class="sides">${rows}</ol>
<details><summary>Claude's titles the checks removed: ${l.dropped.length}</summary>
${l.dropped.length ? `<ul>${l.dropped.map((d) => `<li>${esc(d.name)}: ${esc(d.why)}</li>`).join("")}</ul>` : "<p>None.</p>"}
</details></section>`;
};

const css = `
:root { color-scheme: light dark; --fg:#1d1d1f; --muted:#55555a; --bg:#fbfbfa; --line:#dcdcd8; --accent:#0b57d0; --art:#e8e8e4; }
@media (prefers-color-scheme: dark) { :root { --fg:#ececea; --muted:#a8a8a4; --bg:#151515; --line:#333331; --accent:#8ab4f8; --art:#2a2a28; } }
* { box-sizing: border-box; }
html { background: var(--bg); }
body { margin:0; background:var(--bg); color:var(--fg); font:17px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; }
main { max-width: 1000px; margin: 0 auto; padding: 40px 16px 64px; }
h1 { font-size: 2.5rem; line-height:1.15; margin: 0 0 10px; text-wrap: balance; }
h2 { font-size: 1.5rem; line-height:1.3; margin: 56px 0 12px; }
p { margin: 0 0 12px; max-width: 55ch; text-wrap: pretty; }
.lede { color: var(--muted); margin-bottom: 20px; }
.ask { padding-left: 1.4em; margin: 0 0 12px; } .ask li { margin-bottom: 6px; }
.ask li, details li { max-width: 55ch; }
.ask li::marker { color: var(--accent); font-weight: 600; }
.wide { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; font-size: 0.95rem; }
th, td { text-align: left; padding: 8px 10px 8px 0; border-bottom: 1px solid var(--line); vertical-align: top; font-variant-numeric: tabular-nums; }
th { font-weight: 500; color: var(--muted); }
.numbers tr.num td { text-align: right; }
.numbers tr:first-child th:not(:first-child) { text-align: right; }
.note { color: var(--muted); margin-top: 12px; }
.heads, .sides > li { display: grid; grid-template-columns: 1.6rem 1fr 1fr; gap: 12px; }
.heads { position: sticky; top: 0; background: var(--bg); padding: 10px 0; border-bottom: 1px solid var(--line); font-size: 0.95rem; z-index: 1; }
.heads b { font-weight: 600; }
.sides { list-style: none; margin: 0; padding: 0; }
.sides > li { padding: 12px 0; border-bottom: 1px solid var(--line); }
.rank { color: var(--muted); font-size: 0.875rem; font-variant-numeric: tabular-nums; }
.card { display: flex; gap: 10px; min-width: 0; }
.card img, .noart { flex: none; width: 56px; height: 84px; border-radius: 4px; background: var(--art); object-fit: cover; display: block; }
.text { min-width: 0; }
.text p { margin: 0; }
.name { font-weight: 500; overflow-wrap: anywhere; line-height: 1.3; }
.meta, .why { font-size: 0.875rem; line-height: 1.35; }
.meta { color: var(--muted); margin-top: 2px !important; }
.why { margin-top: 4px !important; }
.both { font-weight: 500; color: var(--accent); white-space: nowrap; }
details { margin-top: 12px; }
summary { cursor: pointer; color: var(--accent); padding: 12px 0; }
@media (max-width: 40rem) {
  h1 { font-size: 2rem; }
  main { padding-inline: 12px; }
  .heads, .sides > li { grid-template-columns: 1fr 1fr; gap: 10px; }
  .rank, .heads > span { display: none; }
  .card { flex-direction: column; gap: 6px; }
}
@media print { .heads { position: static; } summary { color: var(--fg); } }
`;

const [title, ...head] = readFileSync(option("--head")!, "utf8").split("\n");
writeFileSync(option("--out")!, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(title)}</title>
<style>${css}</style></head><body><main>
<h1>${esc(title)}</h1>
${head.join("\n")}
${prepared.map(section).join("\n")}
</main>
<script>
addEventListener("beforeprint", () => document.querySelectorAll("details").forEach((d) => { d.dataset.wasOpen = d.open; d.open = true; }));
addEventListener("afterprint", () => document.querySelectorAll("details").forEach((d) => (d.open = d.dataset.wasOpen === "true")));
</script>
</body></html>
`);
