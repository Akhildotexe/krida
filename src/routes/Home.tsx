import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import {
  BookmarkSimpleIcon,
  MagnifyingGlassIcon,
  PlayIcon,
  PopcornIcon,
  SparkleIcon,
  UsersThreeIcon,
  XIcon,
} from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { useAuthed } from "../lib/session";
import { art, getMeta, nextEpisode } from "../lib/cinemeta";
import { episodeLabel, timeLeft } from "../lib/format";
import { mediaFor, usePlay, type Media } from "../lib/play";
import { Art, PosterCard } from "../components/artwork";
import { Rail } from "../components/rail";
import { Avatar, Button, ButtonLink, cx, IconButton } from "../components/ui";
import { useOpenStartParty } from "../components/partybar";
import { useParty } from "../lib/party";
import { useNow } from "../party/shared";

type ProgressRow = Doc<"progress">;


export function Home() {
  const { token } = useAuthed();
  const continueRows = useQuery(api.progress.continueWatching, { token });
  const myList = useQuery(api.library.list, { token });
  const live = useQuery(api.rooms.live, { token });

  // Presence is a heartbeat, so "here" is judged on this clock rather than by the server.
  const now = useNow(10_000);
  const liveRooms = (live ?? [])
    .map((r) => ({ ...r, members: r.members.filter((m) => now - m.lastSeenAt < 30_000) }))
    .filter((r) => r.members.length > 0);
  const hero = continueRows?.[0];
  const loading = continueRows === undefined || myList === undefined;
  const party = useParty();

  return (
    <main className="flex flex-col gap-12 pb-16">
      {loading ? <HeroSkeleton /> : hero ? <ResumeHero row={hero} /> : <WelcomeHero />}

      {liveRooms.length > 0 && (
        <section className="flex flex-col gap-3 px-4 md:px-12">
          {liveRooms.map((room) => (
            <LiveCard key={room._id} room={room} />
          ))}
        </section>
      )}

      {party === null && liveRooms.length === 0 && !loading && <PartyPromo />}

      {continueRows && continueRows.length > 0 && (
        <Rail title="Continue watching" itemWidth="w-[72vw] sm:w-[300px] lg:w-[340px]">
          {continueRows.map((row) => (
            <ContinueCard key={row._id} row={row} />
          ))}
        </Rail>
      )}

      {myList && myList.length > 0 && (
        <Rail
          title="My list"
          action={
            <Link to="/library" className="text-body font-medium text-fg-muted hover:text-fg">
              See all
            </Link>
          }
        >
          {myList.map((item) => (
            <PosterCard
              key={item._id}
              to={`/title/${item.type}/${item.imdbId}`}
              poster={item.poster ?? art.poster(item.imdbId)}
              title={item.name}
              subtitle={item.year}
            />
          ))}
        </Rail>
      )}

      <CatalogPlaceholder />
    </main>
  );
}

function useResume() {
  const play = usePlay();
  return async (row: ProgressRow) => {
    const media = row.media as Media;
    if (row.finished && media.type === "series") {
      const meta = await getMeta("series", media.imdbId).catch(() => undefined);
      const next = meta && nextEpisode(meta, media.videoId);
      if (meta && next) return play(mediaFor(meta, next));
    }
    return play(media, { startAt: row.finished ? 0 : row.position });
  };
}

function ResumeHero({ row }: { row: ProgressRow }) {
  const resume = useResume();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const m = row.media;
  const label = m.type === "series" ? `${episodeLabel(m.season, m.episode)} · ${m.episodeTitle ?? ""}` : m.year;

  return (
    <section className="relative isolate flex min-h-[72dvh] items-end overflow-hidden md:min-h-[78dvh]">
      <Art
        src={art.backgroundLarge(m.imdbId)}
        alt=""
        eager
        className="absolute inset-0 -z-10 bg-page"
        imgClassName="object-[center_25%]"
      />
      <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-page via-page/50 to-page/0" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-r from-page/80 via-page/20 to-transparent" />
      <div className="flex w-full max-w-2xl flex-col gap-4 px-4 pt-32 pb-8 md:px-12 md:pb-12">
        <p className="text-caption font-semibold tracking-[0.08em] text-accent uppercase">
          {row.finished ? "Up next" : "Continue watching"}
        </p>
        <TitleArt imdbId={m.imdbId} name={m.name} />
        <p className="truncate text-subhead text-fg-muted">
          {label}
          {!row.finished && <span className="text-fg-faint"> · {timeLeft(row.position, row.duration)}</span>}
        </p>
        {!row.finished && (
          <div className="h-1 w-full max-w-sm overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full bg-accent" style={{ width: `${(row.position / row.duration) * 100}%` }} />
          </div>
        )}
        <div className="mt-2 flex flex-wrap gap-3">
          <Button
            variant="primary"
            size="lg"
            loading={busy}
            icon={<PlayIcon weight="fill" />}
            onClick={async () => {
              setBusy(true);
              await resume(row);
              setBusy(false);
            }}
          >
            {row.finished ? "Play next episode" : "Resume"}
          </Button>
          <Button size="lg" onClick={() => navigate(`/title/${m.type}/${m.imdbId}`)}>
            Details
          </Button>
        </div>
      </div>
    </section>
  );
}

/** The title logo when one exists, set in the display face when it doesn't. */
export function TitleArt({ imdbId, name, size = "hero" }: { imdbId: string; name: string; size?: "hero" | "page" }) {
  const [failed, setFailed] = useState(false);
  if (failed)
    return (
      <h1
        className={cx(
          "font-display font-semibold text-fg",
          size === "hero" ? "text-[length:clamp(2.25rem,1.5rem+3vw,3.5rem)] leading-[1.05] tracking-[-0.025em]" : "text-hero",
        )}
      >
        {name}
      </h1>
    );
  return (
    <h1 className="m-0">
      <img
        src={art.logo(imdbId)}
        alt={name}
        onError={() => setFailed(true)}
        className={cx(
          "w-auto max-w-[80%] object-contain object-left drop-shadow-[0_2px_12px_oklch(0_0_0/0.5)]",
          size === "hero" ? "max-h-[120px] md:max-h-[160px]" : "max-h-[100px] md:max-h-[140px]",
        )}
      />
    </h1>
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
          className="flex h-14 max-w-xl items-center gap-3 rounded-full bg-white/10 pr-2 pl-5 backdrop-blur-md focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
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
        <p className="text-body text-fg-muted">
          Anything you start shows up here, ready to resume. Invite each other from any title.
        </p>
      </div>
    </section>
  );
}

function HeroSkeleton() {
  return <div className="min-h-[72dvh] md:min-h-[78dvh]" />;
}

function ContinueCard({ row }: { row: ProgressRow }) {
  const resume = useResume();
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
    <div className="group relative">
      <button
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
          <span
            className={cx(
              "absolute top-1/2 left-1/2 grid size-12 -translate-1/2 place-items-center rounded-full bg-black/50 text-[20px] text-white backdrop-blur-md",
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
        tone="glass"
        onClick={remove}
        className="absolute top-2 right-2 opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
      >
        <XIcon />
      </IconButton>
    </div>
  );
}

function LiveCard({
  room,
}: {
  room: {
    _id: string;
    kind: "solo" | "party";
    media?: Media;
    members: { _id: string; name: string; hue: number }[];
    playing: boolean;
  };
}) {
  const navigate = useNavigate();
  const names = room.members.map((m) => m.name).join(" and ");
  const plural = room.members.length > 1;
  const media = room.media;
  const what = !media
    ? "Picking something to watch"
    : media.episodeTitle
      ? `${media.name} · ${episodeLabel(media.season, media.episode)}`
      : media.name;
  return (
    <div className="flex items-center gap-4 rounded-card bg-surface p-3 shadow-raised">
      {media ? (
        <Art
          src={media.background ?? art.background(media.imdbId)}
          alt=""
          fallbackTitle={media.name}
          className="aspect-video w-28 shrink-0 rounded-[8px] img-outline"
        />
      ) : (
        <span className="grid aspect-video w-28 shrink-0 place-items-center rounded-[8px] bg-white/6 text-[28px] text-accent">
          <PopcornIcon weight="fill" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="relative flex size-2">
            <span className="absolute inset-0 animate-ping rounded-full bg-success/60 motion-reduce:animate-none" />
            <span className="relative size-2 rounded-full bg-success" />
          </span>
          <p className="truncate text-body font-medium">
            {names} {plural ? "are" : "is"} {room.kind === "party" ? "in a party" : "watching"}
          </p>
        </div>
        <p className="truncate text-body text-fg-muted" title={what}>
          {what}
        </p>
      </div>
      <div className="hidden -space-x-2 sm:flex">
        {room.members.map((m) => (
          <Avatar key={m._id} name={m.name} hue={m.hue} size={28} ring />
        ))}
      </div>
      <Button variant="primary" icon={<UsersThreeIcon weight="bold" />} onClick={() => navigate(`/watch/${room._id}`)}>
        Join
      </Button>
    </div>
  );
}

/** How you start watching together when nobody has yet. */
function PartyPromo() {
  const openStartParty = useOpenStartParty();
  return (
    <section className="px-4 md:px-12">
      <div className="flex flex-wrap items-center gap-4 rounded-card bg-surface p-4 shadow-raised">
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-accent/15 text-[24px] text-accent">
          <PopcornIcon weight="fill" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-body font-medium">Watch party</p>
          <p className="text-body text-fg-muted">Pick together, switch titles whenever you like, and line up what’s next.</p>
        </div>
        <Button variant="primary" icon={<UsersThreeIcon weight="bold" />} onClick={() => openStartParty()}>
          Start a party
        </Button>
      </div>
    </section>
  );
}

/** Catalogs and recommendations are still to be decided; this holds their place honestly. */
function CatalogPlaceholder() {
  return (
    <section className="flex flex-col gap-3 px-4 md:px-12">
      <h2 className="text-title font-semibold">Catalogs</h2>
      <div className="relative overflow-hidden rounded-sheet bg-surface p-6 shadow-raised md:p-8">
        <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 hidden w-1/2 gap-3 opacity-40 md:flex [mask-image:linear-gradient(to_left,black,transparent)]">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="aspect-2/3 h-full shrink-0 rounded-card bg-white/6" />
          ))}
        </div>
        <div className="relative flex max-w-md flex-col gap-3">
          <SparkleIcon size={24} className="text-accent" />
          <p className="text-subhead font-medium">Recommendations and catalogs go here</p>
          <p className="text-body text-fg-muted">
            We’ll pick the rows together later: trending, by genre, or lists you both follow. Until then, search finds
            anything and My list keeps what you save.
          </p>
          <div className="mt-2 flex gap-3">
            <ButtonLink to="/search" icon={<MagnifyingGlassIcon />}>
              Search
            </ButtonLink>
            <ButtonLink to="/library" variant="ghost" icon={<BookmarkSimpleIcon />}>
              My list
            </ButtonLink>
          </div>
        </div>
      </div>
    </section>
  );
}
