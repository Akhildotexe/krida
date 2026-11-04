import type { Stats, Story } from "../../convex/lib/statsShape";
import type { HistoryLine } from "./people";

/*
 * What stands between Claude's Wrapped and the person reading it. Claude writes from `facts.json` (made here from the
 * profile's computed stats) and the history; these checks decide. Every title a chapter shows has to be in the history,
 * and every number written anywhere has to be one the facts or the history hold, so a chapter can't invent a statistic.
 */

type Kind = "movie" | "series";
type Ref = { id: string; type: Kind; name: string; poster?: string };
type Chapter = Story["chapters"][number];
export type Written = {
  chapters: { layout: Chapter["layout"]; eyebrow: string; title: string; detail?: string; figure?: string; refs: { id: string; caption?: string }[] }[];
  persona: Story["persona"];
};
export type Dropped = { chapter: number; title: string; why: string };

const MIN_CHAPTERS = 5;
const MAX_CHAPTERS = 12;
const LIMITS = { eyebrow: 40, title: 90, detail: 220, figure: 12, caption: 40, personaName: 40, personaLine: 160, tag: 24 };
const REFS: Record<Chapter["layout"], [number, number]> = { cover: [0, 24], title: [1, 1], titles: [2, 5], figure: [0, 1], words: [0, 0] };

const hours = (minutes: number) => (minutes < 600 ? Math.round(minutes / 6) / 10 : Math.round(minutes / 60));
const percent = (share: number) => Math.round(share * 100);
const date = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString().slice(0, 10));
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const clock = (minute: number) => {
  const h = Math.floor(minute / 60) % 24;
  return `${h % 12 || 12}:${String(minute % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};
const busiest = (counts: number[]) => (counts.some((c) => c > 0) ? counts.indexOf(Math.max(...counts)) : undefined);

/** The stats as Claude reads them: every number already rounded the way it may be written. */
export function factsOf(stats: Stats) {
  const period = (p: Stats["periods"][number]) => {
    const hour = busiest(p.clock);
    const weekday = busiest(p.weekdays);
    return {
      hours: hours(p.minutes), episodes: p.episodes, movies: p.movies, titles: p.titles, showsFinished: p.showsFinished,
      animePercent: percent(p.animeShare), estimatedPercent: percent(p.estimatedShare),
      ...(p.kinds ? { hoursByKind: { anime: hours(p.kinds.anime), shows: hours(p.kinds.show), movies: hours(p.kinds.movie) } } : {}),
      sessions: p.sessions,
      ...(p.medianStart !== undefined ? { usualStart: clock(p.medianStart) } : {}),
      ...(hour !== undefined ? { busiestHour: clock(hour * 60) } : {}),
      ...(weekday !== undefined ? { busiestWeekday: WEEKDAYS[weekday] } : {}),
      top: p.top.map((t) => ({ id: t.id, name: t.name, hours: hours(t.minutes), episodes: t.episodes })),
      genres: p.genres.map((g) => ({ name: g.name, percent: percent(g.share) })),
      scores: { count: p.scores.count, ...(p.scores.average !== undefined ? { average: Math.round(p.scores.average * 10) / 10 } : {}), tens: p.scores.tens },
      ...(p.binge ? { binge: { id: p.binge.id, name: p.binge.name, episodes: p.binge.episodes, days: p.binge.days, from: date(p.binge.from), to: date(p.binge.to) } } : {}),
      ...(p.gap ? { longestBreak: { days: p.gap.days, from: date(p.gap.from), to: date(p.gap.to) } } : {}),
    };
  };
  const [all, ...years] = stats.periods;
  const f = stats.friend;
  return {
    allTime: all ? period(all) : undefined,
    years: years.map((p) => ({ year: p.key, ...period(p) })),
    finish: stats.finish,
    decades: stats.decades.map((d) => ({ decade: `${d.decade}s`, titles: d.count })),
    people: stats.people.map((p) => ({ name: p.name, role: p.role, titles: p.count })),
    ...(f ? { friend: {
      name: f.name, bothScored: f.bothScored,
      ...(f.agreement !== undefined ? { agreePercent: percent(f.agreement) } : {}),
      ...(f.averageGap !== undefined ? { averageScoreGap: f.averageGap } : {}),
      ...(f.split ? { biggestSplit: { id: f.split.id, name: f.split.name, yourScore: f.split.mine, theirScore: f.split.theirs } } : {}),
      togetherHours: hours(f.togetherMinutes), parties: f.parties,
    } } : {}),
    planned: { count: stats.planned.count, ...(stats.planned.oldest ? { oldest: { id: stats.planned.oldest.id, name: stats.planned.oldest.name, savedOn: date(stats.planned.oldest.addedAt) } } : {}), ...(stats.planned.monthsToClear ? { monthsToClear: stats.planned.monthsToClear } : {}) },
    noticed: stats.insights.map((i) => ({ title: i.title, ...(i.detail ? { detail: i.detail } : {}), ...(i.ref ? { id: i.ref.id } : {}) })),
    coverage: { since: date(stats.coverage.since), kridaSince: date(stats.coverage.kridaSince), titles: stats.coverage.titles },
  };
}

const numbersIn = (text: string) => [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, "")));

/** Every number the facts and the history hold, so a chapter may quote any of them. */
export function allowedNumbers(facts: unknown, history: HistoryLine[]) {
  const out = new Set<number>();
  const walk = (value: unknown) => {
    if (typeof value === "number") out.add(value);
    else if (typeof value === "string") for (const n of numbersIn(value)) out.add(n);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(facts);
  for (const l of history) {
    walk([l.name, l.year, l.score, l.episodes, l.last]);
    if (l.plays) out.add(percent(l.plays.watched));
  }
  return out;
}

/** Claude's chapters that pass, with names and posters from the record, and why each of the others didn't. */
export function checkStory(written: Written, { history, facts, posters, writtenAt }: {
  history: HistoryLine[]; facts: unknown; posters: Map<string, string>; writtenAt: number;
}): { story?: Story; dropped: Dropped[]; why?: string } {
  const allowed = allowedNumbers(facts, history);
  const byId = new Map<string, HistoryLine>();
  for (const l of history) {
    byId.set(l.id, l);
    if (l.imdb) byId.set(l.imdb, l);
  }
  const unknownNumber = (...texts: (string | undefined)[]) => texts.flatMap((t) => (t ? numbersIn(t) : [])).find((n) => !allowed.has(n));
  const tooLong = (text: string | undefined, max: number) => text !== undefined && text.length > max;
  const dropped: Dropped[] = [];
  const chapters: Chapter[] = [];
  written.chapters.forEach((c, i) => {
    const drop = (why: string) => dropped.push({ chapter: i + 1, title: c.title, why });
    const [min, max] = REFS[c.layout];
    if (c.refs.length < min || c.refs.length > max) return drop(`A ${c.layout} chapter shows ${min === max ? min : `${min} to ${max}`} titles, not ${c.refs.length}`);
    if (c.layout === "figure" && !c.figure) return drop("A figure chapter needs its figure");
    if (tooLong(c.eyebrow, LIMITS.eyebrow) || tooLong(c.title, LIMITS.title) || tooLong(c.detail, LIMITS.detail) || tooLong(c.figure, LIMITS.figure)
      || c.refs.some((r) => tooLong(r.caption, LIMITS.caption))) return drop("Too long to fit");
    const missing = c.refs.find((r) => !byId.has(r.id));
    if (missing) return drop(`${missing.id} isn't in the history`);
    const number = unknownNumber(c.eyebrow, c.title, c.detail, c.figure, ...c.refs.map((r) => r.caption));
    if (number !== undefined) return drop(`${number} isn't in the stats or the history`);
    const refs = c.refs.map((r) => {
      const l = byId.get(r.id)!;
      const ref: Ref = { id: l.id, type: l.type, name: l.name };
      const poster = posters.get(l.id);
      return { ...ref, ...(poster ? { poster } : {}), ...(r.caption ? { caption: r.caption } : {}) };
    });
    chapters.push({ layout: c.layout, eyebrow: c.eyebrow, title: c.title, ...(c.detail ? { detail: c.detail } : {}), ...(c.figure ? { figure: c.figure } : {}), refs });
  });
  const { persona } = written;
  if (tooLong(persona.name, LIMITS.personaName) || tooLong(persona.line, LIMITS.personaLine) || persona.tags.length > 4 || persona.tags.some((t) => tooLong(t, LIMITS.tag)))
    return { dropped, why: "The persona is too long to fit" };
  const personaNumber = unknownNumber(persona.name, persona.line, ...persona.tags);
  if (personaNumber !== undefined) return { dropped, why: `The persona says ${personaNumber}, which isn't in the stats or the history` };
  if (chapters[0]?.layout !== "cover") return { dropped, why: "The opening chapter didn't pass" };
  if (chapters.length < MIN_CHAPTERS) return { dropped, why: `Only ${chapters.length} chapters passed` };
  return { story: { writtenAt, chapters: chapters.slice(0, MAX_CHAPTERS), persona }, dropped };
}
