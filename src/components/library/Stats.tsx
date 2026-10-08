import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { FunctionReturnType } from "convex/server";
import { ChartBarIcon, SparkleIcon } from "@phosphor-icons/react";
import type { api } from "../../../convex/_generated/api";
import type { Stats } from "../../../convex/lib/statsShape";
import { hoursLabel, shortDate, titleLink } from "../../lib/library";
import { art } from "../../lib/cinemeta";
import { Art } from "../artwork";
import { Button, ButtonLink, EmptyState } from "../ui";
import { Clock, HoursByMonth, Legend, ScoreHistogram, ShareBar, TasteMap } from "./charts";
import { SectionHead } from "./shared";

export function StatBlock({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return <section className="min-w-0 space-y-5 rounded-card bg-surface p-5 shadow-raised sm:p-6"><SectionHead title={title} note={note} />{children}</section>;
}

export function StatsView({ result, error, onRefresh, onWrapped }: {
  result: FunctionReturnType<typeof api.wrapped.get> | undefined; error: boolean; onRefresh: () => void; onWrapped: () => void;
}) {
  const [key, setKey] = useState("all");
  const stats = result?.stats;
  if (result === undefined && !error) return <div aria-busy className="flex flex-col gap-8"><p role="status" className="sr-only">Loading your stats…</p>
    <div className="skeleton h-6 w-64 rounded-full" />
    <div className="grid grid-cols-2 gap-6 border-b border-line pb-8 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <div key={i} className="flex flex-col gap-3"><div className="skeleton h-4 w-28 rounded-full" /><div className="skeleton h-12 w-32 rounded-control" /></div>)}</div>
    <div className="skeleton h-[340px] rounded-card" />
  </div>;
  if (!stats) return <EmptyState icon={<ChartBarIcon />} title={error ? "Couldn't start your stats" : result?.computing || !result ? "Putting your history together…" : "Your stats aren't ready yet"}
    description="Krida combines your watch history and scores. Large libraries can take a few minutes the first time."
    action={!result?.computing && <Button onClick={onRefresh}>Try again</Button>} />;
  if (!stats.coverage.titles && !stats.periods[0]?.minutes) return <EmptyState icon={<ChartBarIcon />} title="Your story starts with a watch"
    description="Finish something in Krida or connect Simkl in Settings to bring in your history. Your stats will grow from there."
    action={<ButtonLink to="/settings">Connect Simkl</ButtonLink>} />;
  const period = stats.periods.find((p) => p.key === key) ?? stats.periods[0];
  return <div className="flex flex-col gap-8">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-title font-semibold">Your time in other worlds</h2><p className="mt-1 text-caption text-fg-faint">{result?.computing ? "Refreshing your history…" : result?.computedAt ? `Updated ${shortDate(result.computedAt)}` : "Your recorded history"}{error && ". Refresh failed. Your previous stats are still here."}</p></div>
      <label className="flex items-center gap-3 text-body text-fg-muted">Watching during
        <select aria-label="Stats period" value={period.key} onChange={(e) => setKey(e.target.value)} className="min-h-11 rounded-control bg-overlay px-3 text-fg">
          {stats.periods.map((p) => <option key={p.key} value={p.key}>{p.key === "all" ? "All time" : p.key}</option>)}
        </select>
      </label>
    </div>
    <dl className="grid grid-cols-2 gap-6 border-b border-line pb-8 lg:grid-cols-4">
      {[[Math.round(period.minutes / 60).toLocaleString(), "Estimated hours"], [period.episodes.toLocaleString(), "Episodes recorded"], [period.movies.toLocaleString(), "Movies finished"], [period.scores.average?.toFixed(1) ?? "—", `Average score · ${period.scores.count} titles`]].map(([value, label]) => <div key={label}><dt className="text-body text-fg-faint">{label}</dt><dd className="mt-2 font-display text-[clamp(2rem,5vw,3.5rem)] leading-tight font-semibold tabular-nums">{value}</dd></div>)}
    </dl>
    <p className="-mt-4 max-w-3xl text-caption leading-relaxed text-fg-faint">Hours combine recorded playback and title runtimes. {Math.round(period.estimatedShare * 100)}% use a typical runtime. {period.bulkMinutes > 0 && `${hoursLabel(period.bulkMinutes)} have no reliable watch date and are included only in All time. `}{stats.coverage.undated && "Some imported episodes have no saved dates. Year totals cover dated history only."}</p>
    <StatBlock title="Hours by month" note={key === "all" ? "Last 24 months · dated history" : `${key} · dated history`}><Legend /><HoursByMonth period={period} />
      <details className="text-caption text-fg-muted"><summary className="flex min-h-11 cursor-pointer items-center">Read monthly values</summary><div className="overflow-x-auto"><table className="w-full text-left tabular-nums"><caption className="sr-only">Recorded minutes by month and type</caption><thead><tr>{["Month", "Anime · min", "Shows · min", "Movies · min"].map((h) => <th key={h} className="py-2 pr-3 font-medium">{h}</th>)}</tr></thead><tbody>{period.months.map((m) => <tr key={m.month}><th className="py-2 pr-3 font-normal">{m.month}</th><td>{m.anime}</td><td>{m.show}</td><td>{m.movie}</td></tr>)}</tbody></table></div></details>
    </StatBlock>
    <div className="grid gap-6 lg:grid-cols-2">
      <StatBlock title="What kept you watching" note={period.top.length ? "By recorded time and runtime estimates" : "No dated watches in this period"}>
        <ol className="flex flex-col gap-1">{period.top.map((t, i) => <li key={t.id}><Link to={titleLink(t)} className="group/top -mx-2 flex items-center gap-3 rounded-control p-2 hover:bg-white/5"><span className="w-4 text-caption text-fg-faint tabular-nums">{i + 1}</span><Art src={t.poster ?? art.poster(t.id)} alt="" fallbackTitle={t.name} className="aspect-2/3 w-9 shrink-0 rounded-[6px] img-outline" /><span className="min-w-0 flex-1 truncate text-body font-medium">{t.name}</span><span className="shrink-0 text-caption text-fg-muted tabular-nums">{hoursLabel(t.minutes)}</span></Link></li>)}</ol>
      </StatBlock>
      <StatBlock title="Where the time went" note="Time split across each title's known genres">
        {period.genres.length ? <div className="space-y-4">{period.genres.map((g) => <ShareBar key={g.name} label={g.name} value={Math.round(g.share * 100)} max={100} suffix="%" />)}</div> : <p className="text-body text-fg-muted">Genre details appear as Krida fills in your titles.</p>}
      </StatBlock>
      <StatBlock title="How you score" note="Current scores for titles watched in this period"><ScoreHistogram hist={period.scores.hist} /></StatBlock>
      <StatBlock title="When your evenings begin" note="Estimated starts from dated playback and watch records">
        {period.sessions >= 5 ? <><Clock clock={period.clock} /><p className="text-caption text-fg-faint">Based on {period.sessions} estimated sessions. Records separated by three hours start a new session.</p></> : <p className="py-8 text-body text-fg-muted">Not enough timed history yet. This appears after five estimated sessions with usable timestamps.</p>}
      </StatBlock>
    </div>
    <section className="space-y-4"><SectionHead title="Things Krida noticed" note="Across your whole history" />
      {stats.insights.length ? <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">{stats.insights.map((i) => <article key={i.key} className="border-t border-line pt-4"><h3 className="text-subhead font-medium text-balance">{i.title}</h3>{i.detail && <p className="mt-2 text-body text-fg-muted">{i.detail}</p>}{i.ref && <Link to={titleLink(i.ref)} className="mt-3 inline-flex min-h-11 items-center text-caption text-fg-muted underline decoration-white/20 underline-offset-4">{i.ref.name}</Link>}</article>)}</div> : <p className="text-body text-fg-muted">A few more watches and scores will give Krida something to notice.</p>}
    </section>
    <div className="grid gap-6 lg:grid-cols-2">
      <StatBlock title="Your taste map" note="All time · an interpretation of genres">
        {stats.taste.points.length ? <><Legend /><TasteMap taste={stats.taste} /><p className="text-caption text-fg-faint">Each dot is a title. The dotted line joins yearly averages for years with at least five dated titles. Similar genres cluster together.</p><details className="text-caption text-fg-muted"><summary className="flex min-h-11 cursor-pointer items-center">Read titles on the map</summary><ul className="max-h-64 space-y-2 overflow-auto">{stats.taste.points.map((p) => <li key={p.id}>{p.name}{p.score !== undefined && ` · ${p.score}/10`}</li>)}</ul></details></> : <p className="text-body text-fg-muted">The map appears when genre details are available.</p>}
      </StatBlock>
      <Friend stats={stats} />
      <StatBlock title="People you keep coming back to" note="In titles you scored 8 or higher">
        {stats.people.length ? <ul className="space-y-4">{stats.people.map((p) => <li key={p.name} className="flex items-baseline justify-between gap-4"><span className="text-body">{p.name}<span className="ml-2 text-caption text-fg-faint">{p.role === "director" ? "Director" : "Cast"}</span></span><span className="shrink-0 text-caption text-fg-muted">{p.count} titles</span></li>)}</ul> : <p className="text-body text-fg-muted">Rate a few favorites to find the people they share.</p>}
      </StatBlock>
      <StatBlock title="The years you visit" note="Release decades · across your whole history"><div className="space-y-4">{stats.decades.map((d) => <ShareBar key={d.decade} label={`${d.decade}s`} value={d.count} max={Math.max(...stats.decades.map((v) => v.count))} />)}</div></StatBlock>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-card bg-surface p-6 shadow-raised"><div><h2 className="font-display text-title font-semibold">There's a story in all this.</h2><p className="mt-1 text-body text-fg-muted">Your watches, your habits, your Wrapped.</p></div><Button icon={<SparkleIcon />} onClick={onWrapped}>Open Wrapped</Button></div>
    <p className="text-caption text-fg-faint">Genre details for {stats.coverage.factsFor} of {stats.coverage.factsWanted} titles. Bulk logging is detected heuristically and can include genuine watches. Repeat viewings are not counted separately. {stats.coverage.kridaSince && `Krida playback records begin ${shortDate(stats.coverage.kridaSince)}.`}</p>
  </div>;
}

function Friend({ stats }: { stats: Stats }) {
  const f = stats.friend;
  return <StatBlock title={f ? `You and ${f.name}` : "Better with a friend"} note="Across your whole history">
    {!f ? <p className="text-body text-fg-muted">Your comparison appears when another profile joins Krida.</p> : <div className="space-y-6">
      {f.agreement === undefined ? <><p className="font-display text-display font-semibold tabular-nums">{f.bothScored} of 5</p><p className="text-body text-fg-muted">Score five of the same titles to compare your taste. Each of you rates from your own profile.</p></> : <><p className="font-display text-[56px] leading-tight font-semibold tabular-nums">{Math.round(f.agreement * 100)}% <span className="text-title text-fg-muted">in agreement</span></p><p className="text-body text-fg-muted">Within one point on {Math.round(f.agreement * f.bothScored)} of {f.bothScored} shared scores.</p>{f.split && <p className="text-body">Your biggest split: <Link className="underline underline-offset-4" to={titleLink(f.split)}>{f.split.name}</Link>. You gave it {f.split.mine}, {f.name} gave it {f.split.theirs}.</p>}</>}
      {f.togetherMinutes > 0 && <p className="text-body text-fg-muted">About {hoursLabel(f.togetherMinutes)} in the same rooms across {f.parties} parties. Room presence includes pauses.</p>}
      {f.ask.length > 0 && <div><p className="mb-2 text-caption text-fg-faint">Favorites you could compare</p><ul className="space-y-2">{f.ask.slice(0, 3).map((t) => <li key={t.id}><Link to={titleLink(t)} className="inline-flex min-h-9 items-center text-body hover:underline">{t.name}</Link></li>)}</ul></div>}
    </div>}
  </StatBlock>;
}
