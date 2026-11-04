import { Link } from "react-router";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { ArrowClockwiseIcon, XIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../data/session";
import { art } from "../../data/cinemeta";
import { Art } from "../../ui/artwork";
import { episodeLabel } from "../../ui/format";
import { Button, Spinner } from "../../ui/ui";
import { downloadLine, isActive, useGetIt, useStopDownload, type Download } from "../downloads";
import { Group, Switch } from "./settingsParts";

/** Settings → Downloads: what Krida is getting onto TorBox, what it got, what didn't work, and the overnight switch. */
export function Downloads() {
  const { token } = useAuthed();
  const list = useQuery(api.downloads.list, { token });
  const setPrepare = useMutation(api.downloads.setPrepare).withOptimisticUpdate((store, { on }) => {
    const now = store.getQuery(api.downloads.list, { token });
    if (now) store.setQuery(api.downloads.list, { token }, { ...now, prepare: on });
  });
  return (
    <div className="flex flex-col gap-8">
      <Group>
        <Switch
          label="Get my lists ready overnight"
          hint="Each night Krida looks through your Plan to watch and your top 5 picks. Anything with no good copy on TorBox gets downloaded, a few at a time, so it plays when you get to it."
          checked={list?.prepare ?? true}
          onChange={(on) => void setPrepare({ token, on })}
        />
      </Group>
      {list === undefined ? (
        <div className="grid h-24 place-items-center text-fg-muted">
          <Spinner />
        </div>
      ) : (
        <>
          <Section title="Downloading" empty="Nothing is downloading. Get it on a title that isn’t on TorBox starts one.">
            {list.active.map((d) => <Row key={d.key} download={d} />)}
          </Section>
          <Section title="Ready" empty="Nothing has finished downloading yet. Titles show here once they do, ready to play.">
            {list.ready.map((d) => <Row key={d.key} download={d} />)}
          </Section>
          {list.failed.length > 0 && (
            <Section title="Didn’t work">
              {list.failed.map((d) => <Row key={d.key} download={d} />)}
            </Section>
          )}
          {list.fine.length > 0 && (
            <Section title="Already on TorBox">
              {list.fine.map((d) => <Row key={d.key} download={d} />)}
            </Section>
          )}
          <p className="max-w-[60ch] text-body text-fg-faint">
            TorBox downloads up to {list.slots} at once. Overnight, Krida uses at most {list.autoSlots} of them, so Get it always
            has room. Krida tries one copy at a time, best first, and moves on to the next after 5 minutes if nobody is sharing it.
          </p>
        </>
      )}
    </div>
  );
}

function Section({ title, empty, children }: { title: string; empty?: string; children: React.ReactNode[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-subhead font-semibold">{title}</h2>
      {children.length ? (
        <ul className="flex flex-col divide-y divide-line rounded-sheet bg-surface shadow-raised">{children}</ul>
      ) : (
        <p className="text-body text-fg-faint">{empty}</p>
      )}
    </section>
  );
}

const WHY: Record<Download["why"], string> = { asked: "", plan: "From Plan to watch", pick: "From your picks" };

function Row({ download: d }: { download: Download }) {
  const stop = useStopDownload();
  const getIt = useGetIt();
  const m = d.media;
  const active = isActive(d);
  const percent = Math.round(d.progress * 100);
  const title = m.type === "series" && m.season !== undefined ? `${m.name} · ${episodeLabel(m.season, m.episode)}` : m.name;
  const line = active
    ? `${d.state === "getting" && percent > 0 ? `${percent}% · ` : ""}${downloadLine(d)}`
    : d.state === "ready"
      ? [d.copy?.label, WHY[d.why]].filter(Boolean).join(" · ")
      : (d.note ?? d.found ?? "Didn’t download");
  return (
    <li className="flex min-h-18 items-center gap-3 py-3 pr-3 pl-4">
      <Link to={`/title/${m.type}/${m.imdbId}`} className="flex min-w-0 flex-1 items-center gap-4">
        <Art src={m.poster ?? art.poster(m.imdbId)} alt="" className="aspect-2/3 w-10 shrink-0 rounded-md bg-raised" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-medium">{title}</span>
          {d.state === "getting" && (
            <span className="progress-groove mt-1.5 block h-1 overflow-hidden rounded-full bg-white/15">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
            </span>
          )}
          <span className="mt-1 block truncate text-caption text-fg-muted tabular-nums">{line}</span>
        </span>
      </Link>
      {active ? (
        <Button variant="ghost" icon={<XIcon />} onClick={() => void stop(d.key)}>
          Stop
        </Button>
      ) : d.state === "failed" ? (
        <Button variant="ghost" icon={<ArrowClockwiseIcon />} onClick={() => void getIt(m)}>
          Try again
        </Button>
      ) : null}
    </li>
  );
}
