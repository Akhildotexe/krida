import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { toast } from "sonner";
import { CaretDownIcon, CaretRightIcon, CheckIcon, PlayIcon, PlusIcon, StarIcon, UsersThreeIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../lib/session";
import { useParty } from "../../lib/party";
import { art, getMeta, nextEpisode, useAsync, type Meta } from "../../lib/cinemeta";
import { episodeLabel, plural } from "../../lib/format";
import { mediaFor, usePlay } from "../../lib/play";
import { useSaved, useSetSaved } from "../../lib/mine";
import { Art, PosterCard, StatusBadge, TitleArt } from "../artwork";
import { CardActions } from "../actions";
import { useOpenStartParty } from "../partyEntry";
import { Rail } from "../rail";
import { Button, cx } from "../ui";

export type Found = FunctionReturnType<typeof api.titles.search>;
export type Result = Found["results"][number];
type Person = NonNullable<Found["person"]>;
type ProgressRow = FunctionReturnType<typeof api.progress.forTitle>[number];

/** Art's own fallback surface, for boxes that already carry the title in text. */
export const ART_FALLBACK = "bg-[linear-gradient(160deg_in_oklch,oklch(0.24_0.02_60),oklch(0.17_0.01_40))]";

const PERSON_ROW = "search-person";
const kindLabel = (type: Result["type"]) => (type === "movie" ? "Movie" : "Show");
const resultSubtitle = (m: { year?: string; type: Result["type"] }) => [m.year, kindLabel(m.type)].filter(Boolean).join(" · ");

/** Shown only if the wait is long enough to notice. */
export function Delayed({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setVisible(true), 300);
    return () => clearTimeout(t);
  }, []);
  return <div className={cx("contents", !visible && "[&>*]:invisible")}>{children}</div>;
}

/** Rails bring their own page padding. */
export const FullBleed = ({ children }: { children: ReactNode }) => <div className="-mx-4 md:-mx-12">{children}</div>;

const grid = "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7";

export function ResultCard({ item: m }: { item: Result }) {
  // Search results are snapshots; saved state also changes directly from this card.
  const saved = useSaved(m.id);
  const status =
    saved === undefined || (m.status && m.status !== "saved" && m.status !== "planned")
      ? m.status
      : saved
        ? "saved"
        : m.status === "planned"
          ? "planned"
          : undefined;
  return (
    <PosterCard
      to={`/title/${m.type}/${m.id}`}
      poster={m.poster}
      title={m.name}
      subtitle={resultSubtitle(m)}
      badge={status ? <StatusBadge status={status} /> : undefined}
      progress={m.progress}
      actions={<CardActions item={m} />}
    />
  );
}

export function ResultsGrid({ items }: { items: Result[] }) {
  return (
    <ul className={grid}>
      {items.map((m, i) => (
        <li key={`${m.type}:${m.id}`} className="rise-in" style={{ ["--i" as string]: Math.min(i, 10) }}>
          <ResultCard item={m} />
        </li>
      ))}
    </ul>
  );
}

export function ResultsSkeleton() {
  return (
    <Delayed>
      <ul className={grid} aria-hidden>
        {Array.from({ length: 14 }).map((_, i) => (
          <li key={i} className="flex flex-col gap-2">
            <div className="skeleton aspect-2/3 rounded-card" />
            <div className="skeleton h-4 w-3/4 rounded-full" />
          </li>
        ))}
      </ul>
    </Delayed>
  );
}

export function PersonRail({ person }: { person: Person }) {
  return (
    // The person card above jumps here; focus lands on the row so the keyboard follows.
    <div id={PERSON_ROW} tabIndex={-1} className="outline-hidden">
      <FullBleed>
        <Rail
          title={
            <span className="flex items-center gap-3">
              <Art src={person.photo} alt="" className={cx("size-10 shrink-0 rounded-full img-outline", ART_FALLBACK)} imgClassName="object-[center_20%]" />
              <span className="min-w-0">
                <span className="block truncate">{person.name}</span>
                <span className="block text-body font-normal text-fg-muted">{person.role}</span>
              </span>
            </span>
          }
        >
          {person.titles.map((m) => (
            <ResultCard key={m.id} item={m} />
          ))}
        </Rail>
      </FullBleed>
    </div>
  );
}

export function TitleRail({ title, items }: { title: string; items: Result[] }) {
  return (
    <FullBleed>
      <Rail title={title}>
        {items.map((m) => (
          <ResultCard key={m.id} item={m} />
        ))}
      </Rail>
    </FullBleed>
  );
}

/** The search named one title: it leads, with Play right there, and the near namesakes and person beside it. */
export function BestMatch({ top, also, person }: { top: Result; also: Result[]; person: Person | null }) {
  const aside = also.length > 0 || !!person;
  return (
    <section
      aria-label="Top result"
      className={cx("grid gap-6 lg:gap-8", aside ? "lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : "max-w-4xl")}
    >
      <TopResult key={top.id} item={top} />
      {aside && (
        <div className="flex min-w-0 flex-col gap-4">
          {also.length > 0 && <AlsoMatching items={also} />}
          {person && <PersonCard person={person} />}
        </div>
      )}
    </section>
  );
}

/** What Play does here, in the title page's order: resume, the next episode, or the start. */
function playPlan(meta: Meta, progress: ProgressRow[] | undefined) {
  const latest = progress?.[0];
  if (meta.type === "movie") {
    const resume = !!latest && !latest.finished && latest.position > 60;
    return { video: undefined, startAt: resume ? latest.position : 0, label: resume ? "Resume" : "Play" };
  }
  const episodes = (meta.videos ?? []).filter((v) => v.season > 0);
  const current = latest && episodes.find((v) => v.id === latest.videoId);
  if (latest && current && !latest.finished)
    return { video: current, startAt: latest.position, label: `Resume ${episodeLabel(current.season, current.episode)}` };
  const next = latest && nextEpisode(meta, latest.videoId);
  if (next) return { video: next, startAt: 0, label: `Play ${episodeLabel(next.season, next.episode)}` };
  return { video: episodes[0] ?? meta.videos?.[0], startAt: 0, label: "Play" };
}

function TopResult({ item }: { item: Result }) {
  const { token, me } = useAuthed();
  const meta = useAsync(`meta:${item.type}:${item.id}`, () => getMeta(item.type, item.id));
  const progress = useQuery(api.progress.forTitle, { token, imdbId: item.id });
  const profiles = useQuery(api.profiles.list);
  const party = useParty();
  const play = usePlay();
  const openStartParty = useOpenStartParty();
  const saved = useSaved(item.id);
  const setSaved = useSetSaved();
  const [busy, setBusy] = useState<"play" | "party" | null>(null);
  const others = (profiles ?? []).filter((p) => p._id !== me._id);
  const m = meta.data;
  const plan = m ? playPlan(m, progress) : undefined;
  const label = plan?.label ?? "Play";
  const rating = item.rating ?? (Number.parseFloat(m?.imdbRating ?? "") || undefined);
  const facts = [item.year, kindLabel(item.type), m?.runtime, (m?.genres ?? m?.genre)?.[0]].filter(Boolean);
  const href = `/title/${item.type}/${item.id}`;

  const start = async (kind: "play" | "party") => {
    setBusy(kind);
    try {
      const loaded = await getMeta(item.type, item.id);
      const { video, startAt } = playPlan(loaded, progress);
      if (kind === "play") await play(mediaFor(loaded, video), { startAt });
      else openStartParty(mediaFor(loaded, video), startAt);
    } catch {
      toast.error("Couldn't load that title. Try again.");
    }
    setBusy(null);
  };

  return (
    <article className="relative flex min-w-0 flex-col gap-4 md:block md:aspect-video">
      <Link
        to={href}
        aria-label={`Open ${item.name}`}
        className="group/hero relative block aspect-video overflow-hidden rounded-card md:absolute md:inset-0 md:aspect-auto md:rounded-sheet"
      >
        <Art
          src={art.backgroundLarge(item.id) ?? m?.background}
          alt=""
          eager
          className={cx("absolute inset-0", ART_FALLBACK)}
          imgClassName="group-hover/hero:brightness-110"
        />
        <span aria-hidden className="absolute inset-0 hidden bg-linear-to-t from-page/95 via-page/20 via-65% to-transparent md:block" />
        <span aria-hidden className="absolute inset-0 rounded-[inherit] img-outline" />
      </Link>
      {/* Over the art on wider screens; the art stays clickable through everything but the buttons. */}
      <div className="pointer-events-none relative flex min-w-0 flex-col gap-2.5 md:absolute md:inset-x-6 md:bottom-6">
        <p className="text-caption font-semibold tracking-[0.08em] text-accent uppercase">Top result</p>
        <TitleArt imdbId={item.id} name={item.name} logo={m?.logo} size="card" as="h2" />
        <p className="flex min-w-0 items-center gap-x-2 text-body text-fg-muted">
          {rating && (
            <span className="inline-flex shrink-0 items-center gap-1 font-medium text-fg">
              <StarIcon weight="fill" className="-mb-px text-accent" />
              <span className="tabular-nums">{rating.toFixed(1)}</span>
            </span>
          )}
          <span className="truncate">{facts.join(" · ")}</span>
        </p>
        <div className="pointer-events-auto mt-1 flex flex-wrap gap-2.5">
          <Button
            variant="primary"
            size="lg"
            loading={busy === "play"}
            icon={<PlayIcon weight="fill" />}
            onClick={() => void start("play")}
          >
            {party ? `${label} in party` : label}
          </Button>
          <Button
            size="lg"
            aria-label={saved ? "Remove from My list" : "Add to My list"}
            aria-pressed={!!saved}
            aria-busy={saved === undefined || undefined}
            icon={saved ? <CheckIcon weight="bold" className="text-accent" /> : <PlusIcon weight="bold" />}
            onClick={() =>
              saved !== undefined &&
              void setSaved({ type: item.type, imdbId: item.id, name: item.name, poster: item.poster, year: item.year }, !saved)
            }
          >
            My list
          </Button>
          {/* In a party, Play already puts it on for everyone. */}
          {!party && others.length > 0 && (
            <Button size="lg" loading={busy === "party"} icon={<UsersThreeIcon />} onClick={() => void start("party")}>
              {others.length === 1 ? `Watch with ${others[0].name}` : "Watch together"}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

function AlsoMatching({ items }: { items: Result[] }) {
  return (
    <section aria-labelledby="also-matching" className="flex flex-col gap-1">
      <h2 id="also-matching" className="text-subhead font-semibold">
        Also matching
      </h2>
      <ul>
        {items.map((m) => (
          <li key={`${m.type}:${m.id}`} className="border-b border-line last:border-0">
            <Link
              to={`/title/${m.type}/${m.id}`}
              className="-mx-2 flex min-h-11 items-center gap-3.5 rounded-control px-2 py-2.5 hover:bg-white/6"
            >
              <Art
                src={m.poster}
                alt=""
                className={cx("aspect-2/3 w-12 shrink-0 rounded-[8px] img-outline", ART_FALLBACK)}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-fg" title={m.name}>
                  {m.name}
                </span>
                <span className="block truncate text-caption text-fg-faint">
                  {resultSubtitle(m)}
                  {m.status === "watched" && <span className="text-accent"> · Watched</span>}
                  {m.status === "watching" && <span className="text-fg-muted"> · Watching</span>}
                </span>
              </span>
              <CaretRightIcon aria-hidden className="shrink-0 text-subhead text-fg-faint" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PersonCard({ person }: { person: Person }) {
  const jump = () => {
    const row = document.getElementById(PERSON_ROW);
    if (!row) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    row.focus({ preventScroll: true });
  };
  return (
    <button
      onClick={jump}
      className="press-soft flex min-h-11 w-full items-center gap-3 rounded-card bg-surface p-3 text-left shadow-raised hover:bg-raised"
    >
      <Art src={person.photo} alt="" className={cx("size-12 shrink-0 rounded-full img-outline", ART_FALLBACK)} imgClassName="object-[center_20%]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-fg">{person.name}</span>
        <span className="block truncate text-caption text-fg-faint">
          {[person.role, plural(person.titles.length, "title", "titles")].filter(Boolean).join(" · ")}
        </span>
      </span>
      <CaretDownIcon aria-hidden className="shrink-0 text-subhead text-fg-faint" />
    </button>
  );
}
