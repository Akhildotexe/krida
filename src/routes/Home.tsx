import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useConvex, useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { CaretRightIcon, InfoIcon, MagnifyingGlassIcon, PlayIcon, SpeakerHighIcon, SpeakerSlashIcon, XIcon } from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { useAuthed } from "../lib/session";
import { art, getMeta, nextEpisode, type MediaType } from "../lib/cinemeta";
import { episodeLabel, timeLeft } from "../lib/format";
import { mediaFor, playTarget, usePlay, useWarmOnHover, type Media } from "../lib/play";
import { orderRows, updatedLabel } from "../lib/homeRows";
import { useHome, type HomeData } from "../lib/useHome";
import { useTitleTrailer } from "../lib/trailerSources";
import { useAmbientTrailers, usePreviewOpen, useTrailerSound } from "../lib/ambient";
import { useNow } from "../party/shared";
import { Art, TitleArt } from "../components/artwork";
import { AmbientTrailer } from "../components/ambientTrailer";
import { ExpandingPoster } from "../components/expandingPoster";
import { useWarmRow } from "../lib/warmRow";
import { cardScores, itemMeta, scoreSource } from "../components/scores";
import { CardActions } from "../components/actions";
import { usePartyEntry } from "../components/partyEntry";
import { POSTER_WIDTH, Rail } from "../components/rail";
import { Avatar, Button, cx, IconButton } from "../components/ui";
import { MakeItYours, StarterSheet } from "../components/taste";

type ProgressRow = Doc<"progress">;
type HomeRow = HomeData["rows"][number];
type RowItem = HomeRow["items"][number];
type Seed = NonNullable<HomeRow["seed"]>;
type Person = NonNullable<HomeRow["people"]>[number];

/** The same warm gradient `Art` falls back to, for tiles that set their own text over missing art. */
const ART_FALLBACK = "bg-[linear-gradient(160deg_in_oklch,oklch(0.24_0.02_60),oklch(0.17_0.01_40))]";

export function Home() {
  const { token, me } = useAuthed();
  const home = useHome(token);
  const dismissKey = `krida.makeItYours.${me._id}`;
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(dismissKey) === "1");
  const [rating, setRating] = useState(false);
  const continueRows = useQuery(api.progress.continueWatching, { token });
  const myList = useQuery(api.library.list, { token });
  const warmup = useMutation(api.catalogs.warmup);

  // A fresh deployment has no catalogs cached yet: ask for them once.
  const asked = useRef(false);
  useEffect(() => {
    if (home?.empty && !asked.current) {
      asked.current = true;
      void warmup({ token });
    }
  }, [home?.empty, warmup, token]);

  const slides = useMemo(() => buildSlides(continueRows, home), [continueRows, home]);

  const rows = useMemo(() => {
    if (!home) return [];
    const all: { key: string; node: React.ReactNode }[] = [];
    if (continueRows?.length)
      all.push({
        key: "continue",
        node: (
          <Rail title="Continue watching" itemWidth="w-[72vw] sm:w-[300px] lg:w-[340px]">
            {continueRows.map((row) => (
              <ContinueCard key={row._id} row={row} />
            ))}
          </Rail>
        ),
      });
    if (myList?.length)
      all.push({
        key: "mylist",
        node: <MyListRail items={myList} />,
      });
    for (const row of home.rows) all.push({ key: row.key, node: <HomeRail row={row} /> });
    for (const row of home.friends) all.push({ key: row.key, node: <FriendRail title={row.title} items={row.items} /> });
    return orderRows(all, home.order, home.hidden);
  }, [home, continueRows, myList]);

  return (
    <main className="flex flex-col gap-10 pb-16">
      {slides === undefined ? <HeroSkeleton /> : slides.length ? <Hero slides={slides} /> : <WelcomeHero />}

      {home?.coldStart && !dismissed && (
        <MakeItYours
          onRate={() => setRating(true)}
          onDismiss={() => {
            localStorage.setItem(dismissKey, "1");
            setDismissed(true);
          }}
        />
      )}
      <StarterSheet open={rating} onClose={() => setRating(false)} />

      {home === undefined ? (
        <RowsSkeleton />
      ) : (
        rows.map((r) => (
          <div key={r.key} className="rise-in">
            {r.node}
          </div>
        ))
      )}
      {home?.empty && (
        <p className="px-4 text-body text-fg-faint md:px-12">Loading catalogs for the first time. Rows appear in a minute.</p>
      )}
    </main>
  );
}

// ---------------------------------------------------------------------------------------------
// Hero

type Slide =
  | { kind: "resume"; key: string; row: ProgressRow }
  | { kind: "title"; key: string; item: RowItem; eyebrow: string };

/** What the hero rotates through: where you left off, then your best picks and today's #1. */
function buildSlides(continueRows: ProgressRow[] | undefined, home: HomeData | undefined): Slide[] | undefined {
  if (continueRows === undefined || home === undefined) return undefined;
  const slides: Slide[] = [];
  const used = new Set<string>();
  const first = continueRows[0];
  if (first) {
    slides.push({ kind: "resume", key: `resume:${first._id}`, row: first });
    used.add(first.media.imdbId);
  }
  const picks = home.rows.find((r) => r.key === "picks");
  for (const item of picks?.items ?? []) {
    if (slides.length >= 4) break;
    if (used.has(item.id) || !(item.background ?? art.background(item.id))) continue;
    used.add(item.id);
    slides.push({
      kind: "title",
      key: `pick:${item.id}`,
      item,
      eyebrow: item.reason?.startsWith("Like ") ? `Because you watched ${item.reason.slice(5)}` : "Top pick for you",
    });
  }
  for (const row of home.rows.filter((r) => r.style === "top10")) {
    const item = row.items[0];
    if (!item || used.has(item.id) || slides.length >= 5) continue;
    used.add(item.id);
    slides.push({ kind: "title", key: `top:${item.id}`, item, eyebrow: `#1 ${item.type === "movie" ? "movie" : "show"} on Netflix` });
  }
  return slides;
}

const SLIDE_SECONDS = 9;
// A slide rests this long on its backdrop before its trailer starts loading.
const HERO_TRAILER_DELAY_MS = 2500;
// The banner's trailer file height: it fills the width of the screen.
const HERO_FILE_HEIGHT = 1080;

function Hero({ slides }: { slides: Slide[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  const current = slides[Math.min(index, slides.length - 1)];
  const next = () => setIndex((i) => (i + 1) % slides.length);

  // Don't rotate while the tab is hidden.
  useEffect(() => {
    const onVisibility = () => {
      setPaused(document.hidden);
      setHidden(document.hidden);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // A title slide's trailer plays muted behind it. Not for where you left off: you know that one.
  const trailersOn = useAmbientTrailers("(min-width: 768px)");
  const title = current.kind === "title" ? current.item : undefined;
  const { sources } = useTitleTrailer(title, HERO_FILE_HEIGHT, trailersOn);
  const [trailer, setTrailer] = useState(false);
  // Once a slide's trailer has shown, the slide waits for it to end, even while it's paused.
  const [heldFor, setHeldFor] = useState<string>();
  const [sound, setSound] = useTrailerSound();
  const previewOpen = usePreviewOpen();
  const section = useRef<HTMLElement>(null);
  const inView = useInView(section);

  return (
    <section
      ref={section}
      // The artwork runs on under the docked Party panel, so its glass has a picture behind it.
      className="relative isolate -mr-(--dock-width) flex min-h-[72dvh] items-end overflow-hidden pr-(--dock-width) md:min-h-[80dvh]"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      aria-roledescription="carousel"
      aria-label="Featured"
    >
      {/* Backdrops crossfade; each stays mounted so returning to it is instant. */}
      {slides.map((s, i) => (
        <Art
          key={s.key}
          src={backdropFor(s)}
          alt=""
          eager={i <= 1}
          className={cx(
            "absolute inset-0 -z-20 bg-page transition-opacity duration-700 ease-out motion-reduce:duration-150",
            s === current ? "opacity-100" : "opacity-0",
          )}
          imgClassName="object-[center_25%]"
        />
      ))}
      {/* Paused while a poster below plays its own, while scrolled away, and while the tab is hidden; the slide waits for it to end. */}
      {!!sources?.length && (
        <AmbientTrailer
          key={current.key}
          kind="banner"
          sources={sources}
          active={!hidden && inView && !previewOpen}
          muted={!sound}
          delay={HERO_TRAILER_DELAY_MS}
          onShown={(on) => {
            setTrailer(on);
            if (on) setHeldFor(current.key);
          }}
          onEnded={() => {
            setHeldFor(undefined);
            next();
          }}
          className="-z-20"
        />
      )}
      <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-page via-page/45 to-page/0" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-r from-page/85 via-page/25 to-transparent" />

      <div className="flex w-full items-end gap-6 px-4 pt-32 pb-8 md:px-12 md:pb-12">
        <AnimatePresence mode="wait" initial={false}>
          {/* The wrapper only moves. The fade is a variable each line and each button applies to itself: opacity
              on an ancestor would hide the backdrop from the glass buttons until the fade ended. */}
          <motion.div
            key={current.key}
            initial={{ "--fade": 0, y: 8 }}
            animate={{ "--fade": 1, y: 0, transition: { duration: 0.32, ease: [0.23, 1, 0.32, 1] } }}
            exit={{ "--fade": 0, transition: { duration: 0.14, ease: "easeIn" } }}
            className="flex w-full max-w-2xl flex-col gap-4 [&>*:not([data-actions])]:opacity-(--fade) [&>[data-actions]>*]:opacity-(--fade)"
            aria-live="polite"
          >
            {current.kind === "resume" ? <ResumeContent row={current.row} /> : <TitleContent item={current.item} eyebrow={current.eyebrow} />}
          </motion.div>
        </AnimatePresence>
        {/* Level with the buttons beside it. */}
        <div className="ml-auto hidden h-12 shrink-0 items-center gap-4 self-end md:flex">
          {trailer && (
            <IconButton label={sound ? "Turn sound off" : "Turn sound on"} tone="glass" onClick={() => setSound(!sound)}>
              {sound ? <SpeakerHighIcon /> : <SpeakerSlashIcon />}
            </IconButton>
          )}
          {slides.length > 1 && (
            <div className="flex items-center gap-1.5" role="tablist" aria-label="Featured titles">
              {slides.map((s, i) => (
                <button
                  key={s.key}
                  role="tab"
                  aria-selected={s === current}
                  aria-label={`Show ${slideName(s)}`}
                  onClick={() => {
                    setHeldFor(undefined);
                    setIndex(i);
                  }}
                  className="group/dot grid h-6 place-items-center px-0.5"
                >
                  <span className={cx("relative block h-1 overflow-hidden rounded-full bg-white/25", s === current ? "w-8" : "w-4 group-hover/dot:bg-white/45")}>
                    {s === current && (
                      <span
                        key={current.key}
                        onAnimationEnd={next}
                        className="absolute inset-0 origin-left rounded-full bg-fg"
                        style={{
                          animation: `hero-progress ${SLIDE_SECONDS}s linear forwards`,
                          animationPlayState: paused || heldFor === current.key ? "paused" : "running",
                        }}
                      />
                    )}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/** Whether most of an element is on screen. */
function useInView(ref: React.RefObject<HTMLElement | null>) {
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.4 });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return inView;
}

const slideName = (s: Slide) => (s.kind === "resume" ? s.row.media.name : s.item.name);
function backdropFor(s: Slide) {
  const id = s.kind === "resume" ? s.row.media.imdbId : s.item.id;
  return art.backgroundLarge(id) ?? (s.kind === "resume" ? s.row.media.background : s.item.background);
}

/** What Resume plays: the same spot, or the next episode of a finished one. */
async function resumeTarget(row: ProgressRow): Promise<{ media: Media; startAt: number }> {
  const media = row.media as Media;
  if (row.finished && media.type === "series") {
    const meta = await getMeta("series", media.imdbId).catch(() => undefined);
    const next = meta && nextEpisode(meta, media.videoId);
    if (meta && next) return { media: mediaFor(meta, next), startAt: 0 };
  }
  return { media, startAt: row.finished ? 0 : row.position };
}

function useResume() {
  const play = usePlay();
  return async (row: ProgressRow) => {
    const { media, startAt } = await resumeTarget(row);
    return play(media, { startAt });
  };
}

/** What Play means for a title in a row or the hero: where you left off, or the movie, or a show from its first episode. */
function useTitleTarget() {
  const convex = useConvex();
  const { token } = useAuthed();
  return async (type: MediaType, id: string) => {
    const [meta, progress, simkl] = await Promise.all([
      getMeta(type, id),
      convex.query(api.progress.forTitle, { token, imdbId: id }),
      convex.query(api.simkl.forTitle, { token, id }),
    ]);
    const { video, row } = playTarget(meta, progress, simkl?.next);
    return { media: mediaFor(meta, video), startAt: row && !row.finished ? row.position : 0 };
  };
}

function usePlayTitle() {
  const play = usePlay();
  const target = useTitleTarget();
  return async (type: MediaType, id: string) => {
    try {
      const { media, startAt } = await target(type, id);
      await play(media, { startAt });
    } catch {
      toast.error("Couldn't load that title. Try again.");
    }
  };
}

function ResumeContent({ row }: { row: ProgressRow }) {
  const resume = useResume();
  const warmPlay = useWarmOnHover(async () => (await resumeTarget(row)).media);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const m = row.media;
  const label = m.type === "series" ? `${episodeLabel(m.season, m.episode)} · ${m.episodeTitle ?? ""}` : m.year;
  return (
    <>
      <p className="text-caption font-semibold tracking-[0.08em] text-accent uppercase">
        {row.finished ? "Up next" : "Continue watching"}
      </p>
      <TitleArt imdbId={m.imdbId} name={m.name} logo={m.logo} />
      <p className="truncate text-subhead text-fg-muted">
        {label}
        {!row.finished && <span className="text-fg-faint"> · {timeLeft(row.position, row.duration)}</span>}
      </p>
      {!row.finished && (
        <div className="h-1 w-full max-w-sm overflow-hidden rounded-full bg-white/15">
          <div className="h-full rounded-full bg-accent" style={{ width: `${(row.position / row.duration) * 100}%` }} />
        </div>
      )}
      <div data-actions className="mt-2 flex flex-wrap gap-3">
        <Button
          variant="primary"
          size="lg"
          loading={busy}
          icon={<PlayIcon weight="fill" />}
          {...warmPlay}
          onClick={async () => {
            setBusy(true);
            await resume(row);
            setBusy(false);
          }}
        >
          {row.finished ? "Play next episode" : "Resume"}
        </Button>
        <Button variant="glass" size="lg" icon={<InfoIcon />} onClick={() => navigate(`/title/${m.type}/${m.imdbId}`)}>
          More info
        </Button>
      </div>
    </>
  );
}

function TitleContent({ item, eyebrow }: { item: RowItem; eyebrow: string }) {
  const playTitle = usePlayTitle();
  const target = useTitleTarget();
  const warmPlay = useWarmOnHover(async () => (await target(item.type, item.id)).media);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const facts = [item.year, ...item.genres.slice(0, 2)].filter(Boolean);
  return (
    <>
      <p className="text-caption font-semibold tracking-[0.08em] text-accent uppercase">{eyebrow}</p>
      <TitleArt imdbId={item.id} name={item.name} logo={item.logo} />
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body text-fg-muted">
        {cardScores(scoreSource(item)).slice(0, 4).map((s) => (
          <span key={s.key} title={s.label}>
            <span className="font-medium text-fg tabular-nums">{s.value}</span> {s.short}
          </span>
        ))}
        <span>{facts.join(" · ")}</span>
      </p>
      {item.description && <p className="line-clamp-2 max-w-[55ch] text-subhead text-fg-muted md:line-clamp-3">{item.description}</p>}
      <div data-actions className="mt-2 flex flex-wrap gap-3">
        <Button
          variant="primary"
          size="lg"
          loading={busy}
          icon={<PlayIcon weight="fill" />}
          {...warmPlay}
          onClick={async () => {
            setBusy(true);
            await playTitle(item.type, item.id);
            setBusy(false);
          }}
        >
          Play
        </Button>
        <Button variant="glass" size="lg" icon={<InfoIcon />} onClick={() => navigate(`/title/${item.type}/${item.id}`)}>
          More info
        </Button>
      </div>
    </>
  );
}

function WelcomeHero() {
  const navigate = useNavigate();
  const { me } = useAuthed();
  const [query, setQuery] = useState("");
  return (
    <section className="relative isolate flex min-h-[64dvh] items-center overflow-hidden px-4 pt-24 pb-8 md:px-12">
      <div
        aria-hidden
        className="absolute inset-0 -z-10"
        style={{
          background: `radial-gradient(70% 60% at 20% 0%, oklch(0.36 0.07 ${me.hue} / 0.45), transparent 70%), radial-gradient(50% 50% at 90% 20%, oklch(0.34 0.08 75 / 0.25), transparent 70%)`,
        }}
      />
      <div className="flex w-full max-w-2xl flex-col gap-6">
        <h1 className="font-display text-[length:clamp(2.25rem,1.5rem+3vw,3.5rem)] leading-[1.05] font-semibold tracking-[-0.025em]">
          What are we watching tonight, {me.name}?
        </h1>
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            navigate(`/search?q=${encodeURIComponent(query.trim())}`);
          }}
          // The same field as Search's own; the page behind is flat, so no glass.
          className="flex h-14 max-w-xl items-center gap-3 rounded-full bg-white/6 pr-2 pl-5 ring-1 ring-line ring-inset focus-within:bg-white/8 focus-within:ring-white/25"
        >
          <MagnifyingGlassIcon size={20} className="shrink-0 text-fg-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search movies and shows"
            aria-label="Search movies and shows"
            enterKeyHint="search"
            className="min-w-0 flex-1 bg-transparent text-subhead text-fg outline-none placeholder:text-fg-faint"
          />
          <Button type="submit" variant="primary">
            Search
          </Button>
        </form>
      </div>
    </section>
  );
}

function HeroSkeleton() {
  return <div className="min-h-[72dvh] md:min-h-[80dvh]" />;
}

/**
 * Holds the shape of the first rows while they load, so nothing below jumps: a title with its reason,
 * then posters with their two lines of text.
 */
function RowsSkeleton() {
  return (
    <div className="flex flex-col gap-10" aria-hidden>
      {[0, 1].map((r) => (
        <div key={r} className="flex flex-col gap-3">
          <div className="flex h-7 items-center gap-3 px-4 md:px-12">
            <div className="skeleton h-5 w-48 rounded-full" />
            <div className="skeleton h-3.5 w-28 rounded-full" />
          </div>
          <div className="flex gap-3 overflow-hidden px-4 md:gap-4 md:px-12">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className={cx("flex shrink-0 flex-col gap-2", POSTER_WIDTH)}>
                <div className="skeleton aspect-2/3 w-full rounded-card" />
                {/* 36px: a body line and a caption line, like the card's own text. */}
                <div className="flex h-9 flex-col justify-between px-0.5 py-0.5">
                  <div className="skeleton h-4 w-4/5 rounded-full" />
                  <div className="skeleton h-3 w-1/2 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Rows

/** A row from the server, in the shape its kind calls for. */
function HomeRail({ row }: { row: HomeRow }) {
  const subtitle = row.subtitle ?? (row.updatedAt !== undefined ? <UpdatedAgo at={row.updatedAt} /> : undefined);
  const warm = useWarmRow(row.items);
  if (row.style === "top10")
    return (
      <Rail title={row.title} subtitle={subtitle} itemWidth="w-max" gap="gap-2" onPointerEnter={warm}>
        {row.items.map((item, i) => (
          <Top10Card key={item.id} item={item} rank={i + 1} />
        ))}
      </Rail>
    );
  if (row.key.startsWith("together"))
    return (
      <Rail title={row.title} subtitle={subtitle} action={<PartyAction />} itemWidth="w-[80vw] sm:w-[300px] lg:w-[340px]">
        {row.items.map((item) => (
          <TogetherCard key={item.id} item={item} people={row.people} />
        ))}
      </Rail>
    );
  // "Because you loved X" opens with X itself, which carries the row's title.
  if (row.seed)
    return (
      <Rail title={row.title} hideTitle itemWidth="w-max" onPointerEnter={warm}>
        {[
          <div key="seed" className={POSTER_WIDTH}>
            <SeedTile seed={row.seed} />
          </div>,
          ...row.items.map((item) => <ItemPoster key={item.id} item={item} />),
        ]}
      </Rail>
    );
  return (
    // Posters size themselves, so one can widen into its trailer.
    <Rail title={row.title} subtitle={subtitle} itemWidth="w-max" onPointerEnter={warm}>
      {row.items.map((item) => (
        <ItemPoster key={item.id} item={item} />
      ))}
    </Rail>
  );
}

/** "<friend> has been watching". */
function FriendRail({ title, items }: { title: string; items: RowItem[] }) {
  const warm = useWarmRow(items);
  return (
    <Rail title={title} itemWidth="w-max" onPointerEnter={warm}>
      {items.map((item) => (
        <ItemPoster key={item.id} item={item} />
      ))}
    </Rail>
  );
}

function MyListRail({ items }: { items: SavedItem[] }) {
  const titles = useMemo(() => items.map((item) => ({ ...item, id: item.imdbId })), [items]);
  const warm = useWarmRow(titles);
  return (
    <Rail
      title="Plan to watch"
      // Posters size themselves, so one can widen into its trailer.
      itemWidth="w-max"
      action={
        <Link to="/library" className="text-body font-medium text-fg-muted hover:text-fg">
          See all
        </Link>
      }
      onPointerEnter={warm}
    >
      {items.map((item) => (
        <SavedPoster key={item._id} item={item} />
      ))}
    </Rail>
  );
}

function UpdatedAgo({ at }: { at: number }) {
  // Hours are the finest unit shown, so a slow clock is plenty.
  const now = useNow(5 * 60_000);
  return <>{updatedLabel(at, now)}</>;
}

/** Into the party from the "For you and…" row: the same entry point as the header button. */
function PartyAction() {
  const { entry, go, loading } = usePartyEntry();
  if (loading) return null;
  const label = entry.kind === "mine" ? "Back to your party" : entry.kind === "theirs" ? "Join the party" : "Start a party";
  return (
    <button
      onClick={go}
      className="-my-2 inline-flex shrink-0 items-center gap-1 rounded-control py-2 text-body font-medium text-fg-muted hover:text-fg"
    >
      {label}
      <CaretRightIcon className="-mb-px" />
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// Cards

function ItemPoster({ item }: { item: RowItem }) {
  const playTitle = usePlayTitle();
  const target = useTitleTarget();
  return (
    <ExpandingPoster
      item={item}
      subtitle={itemMeta(item)}
      score={scoreSource(item)}
      actions={<CardActions item={item} />}
      onPlay={() => playTitle(item.type, item.id)}
      playMedia={async () => (await target(item.type, item.id)).media}
    />
  );
}

/** A title in Plan to watch; its status button can take it out again, with an undo. */
type SavedItem = { _id: string; imdbId: string; type: MediaType; name: string; poster?: string; year?: string };

function SavedPoster({ item }: { item: SavedItem }) {
  const playTitle = usePlayTitle();
  const target = useTitleTarget();
  const title = { id: item.imdbId, type: item.type, name: item.name, poster: item.poster, year: item.year };
  return (
    <ExpandingPoster
      item={title}
      subtitle={item.year}
      actions={<CardActions undo item={title} />}
      onPlay={() => playTitle(item.type, item.imdbId)}
      playMedia={async () => (await target(item.type, item.imdbId)).media}
    />
  );
}

/** Netflix's Top 10 tile: a big outlined rank tucked behind a standard-size poster, which widens into its trailer like any other. */
function Top10Card({ item, rank }: { item: RowItem; rank: number }) {
  const playTitle = usePlayTitle();
  const target = useTitleTarget();
  return (
    <div className="group flex items-end">
      {/* About 1.2x the poster's width, so the digits stand a little over half its height at every breakpoint. */}
      <span
        aria-hidden
        className="-mr-[0.13em] shrink-0 font-display text-[45vw] leading-[0.74] font-bold tracking-[-0.06em] text-page [-webkit-text-stroke:2px_oklch(0.6_0.012_60)] group-hover:[-webkit-text-stroke-color:var(--color-fg)] sm:text-[190px] lg:text-[220px]"
      >
        {rank}
      </span>
      {/* A soft shadow on the left edge lifts the poster off the numeral behind it. */}
      <div className="shrink-0 rounded-card shadow-[-10px_0_24px_-8px_oklch(0_0_0/0.7)]">
        <ExpandingPoster
          item={item}
          caption={false}
          subtitle={`Number ${rank} in the top 10`}
          score={scoreSource(item)}
          actions={<CardActions item={item} />}
          onPlay={() => playTitle(item.type, item.id)}
          playMedia={async () => (await target(item.type, item.id)).media}
        />
      </div>
    </div>
  );
}

/** "For you and…": a wide backdrop with the title's logo and both of you on it. */
function TogetherCard({ item, people }: { item: RowItem; people?: Person[] }) {
  const meta = itemMeta(item);
  return (
    <div data-card className="group/card relative min-w-0 transition-transform duration-100 ease-out has-[>a:active]:scale-[0.985]">
      <Link to={`/title/${item.type}/${item.id}`} className="flex min-w-0 flex-col gap-2 rounded-card outline-offset-4">
        <div className="relative">
          {/* No fallback title: the logo slot sets the name when the art is missing. */}
          <Art
            src={item.background ?? art.background(item.id)}
            alt=""
            className={cx("aspect-video w-full rounded-card img-outline group-hover/card:brightness-110", ART_FALLBACK)}
          />
          <div aria-hidden className="absolute inset-0 rounded-card bg-linear-to-t from-black/80 to-transparent to-60%" />
          <CardLogo item={item} />
          {people && (
            <span className="absolute right-3 bottom-3 flex -space-x-1.5">
              {people.map((p) => (
                <Avatar key={p._id} name={p.name} hue={p.hue} size={26} ring />
              ))}
            </span>
          )}
        </div>
        <div className="min-w-0 px-0.5">
          <p className="truncate text-body font-medium text-fg" title={item.name}>
            {item.name}
          </p>
          {meta && <p className="truncate text-caption text-fg-faint">{meta}</p>}
        </div>
      </Link>
      {/* Like a poster's: shown while hovered, while a key has focus inside, and while a menu is open. Touch
          screens leave them to the title page, so they don't sit on every logo. */}
      <div
        data-hover-reveal
        className={cx(
          "pointer-events-none absolute top-2 right-2 flex gap-1.5 opacity-0 [@media(hover:none)]:hidden",
          "group-hover/card:pointer-events-auto group-hover/card:opacity-100",
          "group-has-focus-visible/card:pointer-events-auto group-has-focus-visible/card:opacity-100",
          "group-has-[[aria-expanded=true]]/card:pointer-events-auto group-has-[[aria-expanded=true]]/card:opacity-100",
        )}
      >
        <CardActions item={item} />
      </div>
    </div>
  );
}

/** The title's logo on its backdrop, or its name in the display face when there's no logo. */
function CardLogo({ item }: { item: RowItem }) {
  const src = art.logo(item.id) ?? item.logo;
  const [failed, setFailed] = useState(false);
  if (!src || failed)
    return (
      <p className="absolute bottom-3 left-3.5 line-clamp-2 max-w-[60%] font-display text-title font-semibold text-balance text-fg">
        {item.name}
      </p>
    );
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
      className="absolute bottom-3.5 left-3.5 max-h-[46px] w-auto max-w-[55%] object-contain object-left-bottom drop-shadow-[0_2px_12px_oklch(0_0_0/0.5)]"
    />
  );
}

/** The first tile of a "Because you…" row: the title it grows from, dimmed, with the reason set on it. */
function SeedTile({ seed }: { seed: Seed }) {
  const body = (
    <>
      <Art
        src={seed.poster ?? art.poster(seed.id)}
        alt=""
        className={cx("aspect-2/3 w-full rounded-card img-outline", ART_FALLBACK)}
        imgClassName="brightness-[.45] saturate-[.8] group-hover/seed:brightness-[.55]"
      />
      <div aria-hidden className="absolute inset-0 rounded-card bg-linear-to-t from-black/60 to-transparent to-50%" />
      <div className="absolute inset-x-3 bottom-3.5 flex flex-col gap-0.5">
        <span className="text-caption text-fg-muted">{seed.loved ? "Because you loved" : "Because you watched"}</span>
        <span className="line-clamp-3 font-display text-title font-semibold text-balance text-fg">{seed.name}</span>
      </div>
    </>
  );
  // Older rows may not know the seed's type; then the tile is a label, not a link.
  return seed.type ? (
    <Link to={`/title/${seed.type}/${seed.id}`} className="group/seed press-soft relative block rounded-card outline-offset-4">
      {body}
    </Link>
  ) : (
    <div className="relative">{body}</div>
  );
}

function ContinueCard({ row }: { row: ProgressRow }) {
  const resume = useResume();
  const warmPlay = useWarmOnHover(async () => (await resumeTarget(row)).media);
  const { token } = useAuthed();
  const setHidden = useMutation(api.progress.setHidden);
  const [busy, setBusy] = useState(false);
  const m = row.media;
  const ratio = row.duration ? row.position / row.duration : 0;

  const remove = async () => {
    await setHidden({ token, imdbId: m.imdbId, hidden: true });
    toast(`Removed “${m.name}” from Continue watching`, {
      duration: 5000,
      action: { label: "Undo", onClick: () => void setHidden({ token, imdbId: m.imdbId, hidden: false }) },
    });
  };

  return (
    <div data-card className="group relative">
      <button
        {...warmPlay}
        onClick={async () => {
          setBusy(true);
          await resume(row);
          setBusy(false);
        }}
        className="press-soft flex w-full flex-col gap-2 rounded-card text-left"
        aria-label={`Resume ${m.name}`}
      >
        <div className="relative w-full">
          <Art
            src={m.background ?? art.background(m.imdbId)}
            alt=""
            fallbackTitle={m.name}
            className="aspect-video w-full rounded-card img-outline group-hover:brightness-110"
          />
          <div aria-hidden className="absolute inset-0 rounded-card bg-linear-to-t from-black/70 via-transparent" />
          {/* A scrim, not a blur: there's one on every card in the row. */}
          <span
            aria-hidden
            className={cx(
              "absolute top-1/2 left-1/2 grid size-12 -translate-1/2 place-items-center rounded-full bg-black/60 text-[20px] text-white shadow-[inset_0_0_0_1px_oklch(1_0_0/0.12)]",
              busy ? "opacity-100" : "opacity-0 group-hover:opacity-100",
            )}
          >
            <PlayIcon weight="fill" className="translate-x-px" />
          </span>
          {!row.finished && (
            <div className="absolute inset-x-3 bottom-3 h-1 overflow-hidden rounded-full bg-white/20">
              <div className="h-full rounded-full bg-accent" style={{ width: `${ratio * 100}%` }} />
            </div>
          )}
        </div>
        <div className="min-w-0 px-0.5">
          <p className="truncate text-body font-medium" title={m.name}>
            {m.name}
          </p>
          <p className="truncate text-caption text-fg-faint">
            {m.type === "series" ? `${row.finished ? "Next after " : ""}${episodeLabel(m.season, m.episode)} · ` : ""}
            {row.finished ? "Finished" : timeLeft(row.position, row.duration)}
          </p>
        </div>
      </button>
      <IconButton
        label={`Remove ${m.name} from Continue watching`}
        size="sm"
        tone="scrim"
        onClick={remove}
        // The only way out of the row, so touch screens keep it shown.
        className="absolute top-2 right-2 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100"
      >
        <XIcon />
      </IconButton>
    </div>
  );
}

