import { useEffect, useRef, useState } from "react";
import { ArrowDownIcon, DownloadSimpleIcon, XIcon } from "@phosphor-icons/react";
import { toast } from "sonner";
import type { Stats } from "../../../convex/lib/statsShape";
import { art } from "../../lib/cinemeta";
import { hoursLabel } from "../../lib/library";
import { Art } from "../artwork";
import { Button, EmptyState, IconButton } from "../ui";
import { TasteMap } from "./charts";

/** A scrollable retrospective. Nothing advances on a timer, and every chapter has a real record behind it. */
export function Wrapped({ stats, name, computing, onClose, onRefresh }: {
  stats?: Stats; name: string; computing?: boolean; onClose: () => void; onRefresh: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const el = ref.current;
    const trigger = document.activeElement as HTMLElement | null;
    el?.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { el?.close(); document.body.style.overflow = overflow; trigger?.focus(); };
  }, []);
  const all = stats?.periods[0];
  const enough = !!all && (all.minutes > 0 || (stats?.coverage.titles ?? 0) > 0);
  const top = all?.top[0];
  const save = async () => {
    if (!stats || !all || saving) return;
    setSaving(true);
    try {
      await document.fonts.ready;
      const canvas = document.createElement("canvas");
      canvas.width = 1080; canvas.height = 1350;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      // Opaque export colors match the dark theme; no remote art or account identifiers enter the card.
      ctx.fillStyle = "#191916"; ctx.fillRect(0, 0, 1080, 1350);
      ctx.fillStyle = "#ddb864"; ctx.font = '500 28px "Inter Variable", sans-serif'; ctx.fillText("KRIDA / WRAPPED", 80, 110);
      const wrap = (text: string, y: number, font: string, line = 72) => {
        ctx.font = font;
        let row = "";
        for (const word of text.split(/\s+/)) {
          const next = row ? `${row} ${word}` : word;
          if (ctx.measureText(next).width > 920 && row) { ctx.fillText(row, 80, y); y += line; row = word; } else row = next;
        }
        ctx.fillText(row, 80, y); return y + line;
      };
      ctx.fillStyle = "#f4f2eb";
      wrap(`${name.slice(0, 40)}'s watch story`, 215, '500 52px "Inter Variable", sans-serif', 62);
      wrap(stats.persona.name, 415, '600 84px "Fraunces Variable", serif', 96);
      ctx.fillStyle = "#bdbbb3";
      wrap(stats.persona.line, 650, '400 32px "Inter Variable", sans-serif', 48);
      ctx.fillStyle = "#f4f2eb";
      ctx.font = '600 92px "Inter Variable", sans-serif'; ctx.fillText(Math.round(all.minutes / 60).toLocaleString(), 80, 925);
      ctx.font = '400 30px "Inter Variable", sans-serif'; ctx.fillText("estimated hours · all time", 80, 980);
      ctx.font = '400 28px "Inter Variable", sans-serif'; ctx.fillText(`${all.episodes.toLocaleString()} episodes · ${all.movies.toLocaleString()} movies`, 80, 1080);
      ctx.fillStyle = "#bdbbb3"; ctx.font = '400 23px "Inter Variable", sans-serif';
      ctx.fillText("Based on recorded history. Includes runtime estimates.", 80, 1210);
      ctx.fillText("Repeat viewings are not counted separately.", 80, 1250);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => b ? resolve(b) : reject(new Error("Couldn't create image")), "image/png"));
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = "krida-wrapped.png"; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch { toast.error("Couldn't save your card. Try again."); }
    finally { setSaving(false); }
  };
  return <dialog ref={ref} aria-labelledby="wrapped-title" onCancel={(e) => { e.preventDefault(); onClose(); }} className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-y-auto overscroll-contain bg-page p-0 text-fg backdrop:bg-page">
    <div className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-page/95 px-5 py-3 backdrop-blur md:px-12"><span className="text-caption font-medium tracking-widest text-fg-muted uppercase">Krida Wrapped · All time</span><IconButton label="Close Wrapped" onClick={onClose}><XIcon /></IconButton></div>
    {!stats || !enough ? <div className="mx-auto max-w-xl px-6 py-24"><h1 id="wrapped-title" className="sr-only">Your Wrapped</h1><EmptyState title={!stats ? computing ? "Finding your story…" : "Your Wrapped isn't ready yet" : "A few watches make a story"}
      description={!stats ? "Krida is gathering your history and title details. Large libraries can take a few minutes." : "Finish something or connect Simkl to bring your history into Krida."}
      action={!stats && !computing ? <Button onClick={onRefresh}>Try again</Button> : <Button onClick={onClose}>Back to Library</Button>} /></div> : <>
      <section className="relative isolate flex min-h-[640px] flex-col justify-end overflow-hidden px-6 py-16 sm:min-h-[760px] md:px-16">
        {top && <Art src={art.backgroundLarge(top.id)} alt="" className="absolute inset-0 -z-20 opacity-35" />}
        <div className="absolute inset-0 -z-10 bg-linear-to-t from-page via-page/50 to-page/20" />
        <p className="mb-6 text-caption font-medium tracking-widest text-fg-muted uppercase">{name}'s watch story</p>
        <h1 id="wrapped-title" className="max-w-4xl font-display text-[clamp(3rem,8vw,7rem)] leading-[1.05] font-semibold text-balance">All those evenings.<br />All those worlds.</h1>
        <p className="mt-8 max-w-lg text-subhead text-fg-muted">Your history, told back to you. Scroll to see what stayed.</p>
        <ArrowDownIcon aria-hidden className="mt-10 text-2xl text-fg-faint" />
      </section>
      <div className="mx-auto max-w-6xl px-6 md:px-16">
        <section className="border-t border-line py-20 md:py-28">
          <p className="text-caption text-fg-faint">01 / The time you gave it</p>
          <p className="mt-8 font-display text-[clamp(4rem,12vw,10rem)] leading-none font-semibold tabular-nums">{Math.round(all!.minutes / 60).toLocaleString()}</p>
          <h2 className="mt-4 text-title font-medium">hours in other worlds, approximately.</h2>
          <p className="mt-6 max-w-xl text-subhead text-fg-muted">{all!.episodes.toLocaleString()} recorded episodes. {all!.movies.toLocaleString()} finished movies.</p>
          <p className="mt-6 max-w-xl text-caption leading-relaxed text-fg-faint">All-time history from Krida and Simkl, including undated entries. Time combines playback records and runtime estimates. {Math.round(all!.estimatedShare * 100)}% uses a typical runtime. Repeat viewings are not counted separately.</p>
        </section>
        {top && <section className="grid items-center gap-8 border-t border-line py-20 sm:grid-cols-[1fr_180px] md:py-28">
          <div><p className="text-caption text-fg-faint">02 / The one that stayed</p><h2 className="mt-8 font-display text-[clamp(2rem,5vw,4rem)] leading-tight font-semibold text-balance">{top.name}</h2><p className="mt-5 text-subhead text-fg-muted">About {hoursLabel(top.minutes)}. More recorded time than any other title.</p></div>
          <Art src={top.poster ?? art.poster(top.id)} alt={top.name} fallbackTitle={top.name} className="aspect-2/3 w-40 rounded-card img-outline sm:w-full" />
        </section>}
        {stats.insights.slice(0, 3).map((insight) => <section key={insight.key} className="border-t border-line py-20 md:py-28"><p className="text-caption text-fg-faint">Something Krida noticed</p><h2 className="mt-8 max-w-3xl font-display text-[clamp(2rem,5vw,4rem)] leading-tight font-semibold text-balance">{insight.title}</h2>{insight.detail && <p className="mt-6 max-w-xl text-subhead text-fg-muted">{insight.detail}</p>}</section>)}
        {stats.taste.points.length > 0 && <section className="border-t border-line py-20"><h2 className="font-display text-display font-semibold">You have a type. A few, actually.</h2><p className="mt-4 mb-8 max-w-xl text-body text-fg-muted">Your titles, placed by genre. The dotted path follows your yearly averages where dates are known.</p><TasteMap taste={stats.taste} height={400} /></section>}
        <section className="border-t border-line py-20 md:py-28"><p className="text-caption text-fg-faint">Your viewing persona · all time</p><h2 className="mt-8 font-display text-[clamp(2.5rem,6vw,5rem)] leading-tight font-semibold">{stats.persona.name}</h2><p className="mt-6 max-w-xl text-subhead text-fg-muted">{stats.persona.line}</p><div className="mt-6 flex flex-wrap gap-2">{stats.persona.tags.map((t) => <span key={t} className="rounded-full bg-white/6 px-4 py-2 text-caption text-fg-muted">{t}</span>)}</div>
          <div className="mt-10 flex flex-wrap gap-3"><Button icon={<DownloadSimpleIcon />} onClick={() => void save()} disabled={saving}>{saving ? "Saving card…" : "Save your card"}</Button><Button variant="ghost" onClick={onClose}>Back to Library</Button></div><p className="mt-4 text-caption text-fg-faint">Downloads a PNG with your name and these stats. Nothing is posted.</p>
        </section>
      </div>
    </>}
  </dialog>;
}
