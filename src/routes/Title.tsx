import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { useAction, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { motion } from "motion/react";
import {
  CheckCircleIcon,
  FilmStripIcon,
  MonitorPlayIcon,
  PlayIcon,
  StarIcon,
  UsersThreeIcon,
} from "@phosphor-icons/react";
import { api } from "../../convex/_generated/api";
import { useAuthed } from "../lib/session";
import { art, episodeTitle, getMeta, useAsync, type Meta, type Video } from "../lib/cinemeta";
import { episodeLabel, timeLeft } from "../lib/format";
import { mediaFor, playTarget, usePlay, useSuggest, useWatchAfter, type Media, type ProgressItem } from "../lib/play";
import { useParty } from "../lib/party";
import { useOpenStartParty } from "../components/partyEntry";
import { AfterThisButton, SuggestIcon, usePartyRoom } from "../components/partyActions";
import { ONLINE_MS, useNow } from "../party/shared";
import { playAdd } from "../lib/sound";
import { Art, PosterCard } from "../components/artwork";
import { Rail } from "../components/rail";
import { Avatar, Button, cx, EmptyState, IconButton, Spinner } from "../components/ui";
import { TitleArt } from "./Home";
import { SourcesSheet } from "../components/sources";
import { RateButton } from "../components/taste";
import { CardActions } from "../components/actions";
import { SaveButton, StatusButton } from "../components/watchStatus";
import { TrailerDialog } from "../components/trailer";
import { trailerIds } from "../lib/trailers";

export function Title() {
  const { type, id } = useParams<{ type: "movie" | "series"; id: string }>();
  const valid = (type === "movie" || type === "series") && !!id;
  const meta = useAsync(valid ? `meta:${type}:${id}` : null, () => getMeta(type!, id!));

  if (!valid) return <EmptyState className="pt-32" title="That link doesn’t point to a title" />;
  if (meta.error)
    return (
      <EmptyState
        className="min-h-[70dvh] pt-24"
        title="Couldn’t load this title"
        description="Cinemeta didn’t answer. Check your connection and try again."
        action={<Button onClick={() => location.reload()}>Try again</Button>}
      />
    );
  if (!meta.data)
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner className="text-fg-faint" />
      </div>
    );
  return <TitleView key={meta.data.id} meta={meta.data} />;
}

function TitleView({ meta }: { meta: Meta }) {
  const { token } = useAuthed();
  const play = usePlay();
  const progress = useQuery(api.progress.forTitle, { token, imdbId: meta.id });
  const [sourcesFor, setSourcesFor] = useState<Media | null>(null);
  const [starting, setStarting] = useState(false);
  const party = useParty();
  const openStartParty = useOpenStartParty();
  const watchAfter = useWatchAfter();
  // What the party has lined up after the current title (shown right away, before the server echoes it).
  const [optimisticNext, setOptimisticNext] = useState<string | null>(null);
  const nextId = optimisticNext ?? party?.next?.media.videoId;
  const lineUp = async (media: Media) => {
    setOptimisticNext(media.videoId);
    playAdd();
    await watchAfter(media);
    setOptimisticNext(null);
  };
  // While the party is picking, this page puts things on its table.
  const room = usePartyRoom();
  const suggest = useSuggest();
  const now = useNow();
  const picking = party?.status === "idle";
  const suggestedIds = new Set(room?.suggestions.map((s) => s.media.videoId));

  const simkl = useQuery(api.simkl.forTitle, { token, id: meta.id });
  const info = useTitleInfo(meta);
  const trailers = useMemo(() => trailerIds(meta, info?.trailer), [meta, info?.trailer]);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const target = useMemo(() => playTarget(meta, progress, simkl?.next), [meta, progress, simkl?.next]);
  const watchedElsewhere = useMemo(() => new Set(simkl?.watched ?? []), [simkl?.watched]);
  const targetMedia = mediaFor(meta, target.video);
  const startAt = target.row && !target.row.finished ? target.row.position : 0;

  const year = meta.releaseInfo ?? meta.year;
  const genres = meta.genres ?? meta.genre ?? [];
  const facts = [year, meta.runtime, ...genres.slice(0, 3)].filter(Boolean);

  const baseLabel =
    meta.type === "movie"
      ? target.row
        ? "Resume"
        : "Play"
      : target.row
        ? `Resume ${episodeLabel(target.video?.season, target.video?.episode)}`
        : target.video
          ? `Play ${episodeLabel(target.video.season, target.video.episode)}`
          : "Play S1 E1";
  const playLabel = party ? `${baseLabel} in party` : baseLabel;
  const partyNames = party?.members.filter((m) => !m.isMe).map((m) => m.name) ?? [];
  // With someone here to agree with, suggesting is the main thing; alone, playing is.
  const pickingWith = picking
    ? (room?.members ?? party.members).filter((m) => !m.isMe && now - m.lastSeenAt < ONLINE_MS).map((m) => m.name)
    : [];
  const which = meta.type === "series" && target.video ? ` ${episodeLabel(target.video.season, target.video.episode)}` : "";
  const suggested = suggestedIds.has(targetMedia.videoId);
  const partyLine = !party
    ? null
    : !picking
      ? partyNames.length
        ? `You’re in a party with ${partyNames.join(" and ")}. Play puts this on for everyone.`
        : "You’re in a party. Play puts this on there."
      : pickingWith.length
        ? `Picking with ${pickingWith.join(" and ")}. Suggest puts it on the table, and it starts when you’re ${pickingWith.length > 1 ? "all" : "both"} in.`
        : "You’re in a party. Suggest this for when they get here, or play it now.";
  const playButton = (primary = true, label = playLabel, before?: () => void) => (
    <Button
      variant={primary ? "primary" : "secondary"}
      size="lg"
      loading={starting}
      icon={<PlayIcon weight="fill" />}
      onClick={async () => {
        before?.();
        setStarting(true);
        await play(targetMedia, { startAt });
        setStarting(false);
      }}
      className="min-w-0"
    >
      <span className="truncate">{label}</span>
    </Button>
  );
  const suggestButton = (primary: boolean) => (
    <Button
      variant={primary ? "primary" : "secondary"}
      size="lg"
      icon={<SuggestIcon done={suggested} />}
      aria-disabled={suggested || undefined}
      onClick={suggested ? undefined : () => void suggest(targetMedia)}
    >
      {suggested ? `Suggested${which}` : `Suggest${which}`}
    </Button>
  );

  return (
    <main className="pb-16">
      <section className="relative isolate flex min-h-[78dvh] items-end overflow-hidden">
        <Art
          src={meta.background ?? art.backgroundLarge(meta.id)}
          alt=""
          eager
          className="absolute inset-0 -z-10 bg-page"
          imgClassName="object-[center_20%]"
        />
        <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-page via-page/60 to-page/10" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-r from-page/90 via-page/30 to-transparent" />

        <div className="flex w-full max-w-3xl flex-col gap-4 px-4 pt-32 pb-8 md:px-12">
          <TitleArt imdbId={meta.id} name={meta.name} logo={meta.logo} size="page" />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-fg-muted">
            {meta.imdbRating && (
              <span className="inline-flex items-center gap-1 font-medium text-fg">
                <StarIcon weight="fill" className="-mb-px text-accent" />
                <span className="tabular-nums">{meta.imdbRating}</span>
              </span>
            )}
            {facts.map((f, i) => (
              <span key={i} className="flex items-center gap-3">
                {(i > 0 || meta.imdbRating) && <span aria-hidden className="size-1 rounded-full bg-fg-faint" />}
                {f}
              </span>
            ))}
          </div>
          <Ratings meta={meta} info={info} />
          {meta.description && (
            <Description text={meta.description} />
          )}
          {target.row && (
            <div className="flex max-w-sm items-center gap-3">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{ width: `${(target.row.position / target.row.duration) * 100}%` }}
                />
              </div>
              <span className="shrink-0 text-caption text-fg-faint tabular-nums">
                {timeLeft(target.row.position, target.row.duration)}
              </span>
            </div>
          )}
          {party && (
            <p className="mt-2 flex items-center gap-2 text-body text-fg-muted">
              <span className="flex -space-x-1.5">
                {party.members.slice(0, 3).map((m) => (
                  <Avatar key={m._id} name={m.name} hue={m.hue} size={20} ring />
                ))}
              </span>
              {partyLine}
            </p>
          )}
          {/* Outside picking, phones give Play and Trailer the first row and the icons the second. */}
          <div
            className={cx(
              "mt-2 gap-3",
              trailers.length && !picking ? "grid grid-cols-[minmax(0,1fr)_auto] md:flex md:flex-wrap md:items-center" : "flex flex-wrap items-center",
            )}
          >
            {picking && pickingWith.length ? (
              <>
                {suggestButton(true)}
                {playButton(false, target.row ? "Resume now" : "Play now")}
              </>
            ) : picking ? (
              <>
                {playButton()}
                {suggestButton(false)}
              </>
            ) : (
              playButton()
            )}
            {trailers.length > 0 && (
              <Button variant="glass" size="lg" icon={<MonitorPlayIcon />} onClick={() => setTrailerOpen(true)}>
                Trailer
              </Button>
            )}
            <div className={cx("flex flex-wrap items-center gap-3", trailers.length && !picking ? "col-span-2 md:contents" : "contents")}>
              {picking ? null : party ? (
                <AfterThisButton
                  size="lg"
                  lined={nextId === targetMedia.videoId}
                  onLineUp={() => void lineUp(targetMedia)}
                />
              ) : (
                <IconButton
                  label="Watch together"
                  size="lg"
                  tone="glass"
                  onClick={() => openStartParty(targetMedia, startAt)}
                >
                  <UsersThreeIcon />
                </IconButton>
              )}
              <SaveButton item={{ id: meta.id, type: meta.type, name: meta.name, poster: meta.poster, year }} />
              <StatusButton item={{ id: meta.id, type: meta.type, name: meta.name, poster: meta.poster, year }} />
              <RateButton item={{ id: meta.id, type: meta.type, name: meta.name, poster: meta.poster }} />
              <IconButton
                label={target.video ? `Choose a source for ${episodeLabel(target.video.season, target.video.episode)}` : "Choose a source"}
                size="lg"
                tone="glass"
                onClick={() => setSourcesFor(targetMedia)}
              >
                <FilmStripIcon />
              </IconButton>
            </div>
          </div>
          {(meta.cast?.length || meta.director?.length) && (
            <p className="max-w-[60ch] truncate text-body text-fg-faint">
              {meta.director?.length ? <>Directed by {meta.director.slice(0, 2).join(", ")}. </> : null}
              {meta.cast?.length ? <>With {meta.cast.slice(0, 4).join(", ")}</> : null}
            </p>
          )}
        </div>
      </section>

      {meta.type === "series" && (
        <Episodes
          meta={meta}
          progress={progress}
          initialSeason={target.video?.season}
          onPlay={(video, row) => play(mediaFor(meta, video), { startAt: row && !row.finished ? row.position : 0 })}
          partyMode={!party ? undefined : picking ? "picking" : "watching"}
          nextId={nextId ?? undefined}
          suggestedIds={suggestedIds}
          watchedElsewhere={watchedElsewhere}
          onQueue={(video) => void lineUp(mediaFor(meta, video))}
          onSuggest={(video) => void suggest(mediaFor(meta, video))}
        />
      )}

      <MoreLikeThis meta={meta} />

      <SourcesSheet
        media={sourcesFor}
        onClose={() => setSourcesFor(null)}
        onPick={(index, key) => {
          const media = sourcesFor!;
          setSourcesFor(null);
          const row = progress?.find((p) => p.videoId === media.videoId);
          void play(media, { sourceIndex: index, sourceKey: key, startAt: row && !row.finished ? row.position : 0 });
        }}
      />

      <TrailerDialog
        open={trailerOpen}
        onClose={() => setTrailerOpen(false)}
        name={meta.name}
        ids={trailers}
        backdrop={meta.background ?? art.background(meta.id)}
        action={
          <>
            {playButton(true, playLabel, () => setTrailerOpen(false))}
            {partyNames.length > 0 && (
              <p className="text-center text-body text-fg-faint md:text-left">
                Just for you. {partyNames.join(" and ")} won’t see it.
              </p>
            )}
          </>
        }
      />
    </main>
  );
}

function Episodes({
  meta,
  progress,
  initialSeason,
  onPlay,
  onQueue,
  onSuggest,
  partyMode,
  nextId,
  suggestedIds,
  watchedElsewhere,
}: {
  meta: Meta;
  progress: ProgressItem[] | undefined;
  initialSeason?: number;
  onPlay: (video: Video, row?: ProgressItem) => void;
  onQueue: (video: Video) => void;
  onSuggest: (video: Video) => void;
  partyMode?: "picking" | "watching";
  nextId?: string;
  suggestedIds: Set<string>;
  watchedElsewhere: Set<string>;
}) {
  const seasons = useMemo(() => {
    const set = new Set((meta.videos ?? []).map((v) => v.season));
    const list = [...set].sort((a, b) => a - b);
    // Specials last: most people want season 1 first.
    return [...list.filter((s) => s > 0), ...list.filter((s) => s === 0)];
  }, [meta.videos]);
  const [season, setSeason] = useState(initialSeason ?? seasons[0] ?? 1);
  useEffect(() => {
    if (initialSeason !== undefined) setSeason(initialSeason);
  }, [initialSeason]);

  const byVideo = useMemo(() => new Map((progress ?? []).map((p) => [p.videoId, p])), [progress]);
  const inSeason = (meta.videos ?? []).filter((v) => v.season === season);
  // Long-running anime can have a thousand episodes in one season: show them fifty at a time.
  const PAGE = 50;
  const ranges = Math.ceil(inSeason.length / PAGE);
  const latest = progress?.find((p) => inSeason.some((v) => v.id === p.videoId));
  const [range, setRange] = useState(() =>
    latest ? Math.floor(Math.max(0, inSeason.findIndex((v) => v.id === latest.videoId)) / PAGE) : 0,
  );
  useEffect(() => {
    if (range >= ranges) setRange(0);
  }, [season, range, ranges]);
  const episodes = ranges > 1 ? inSeason.slice(range * PAGE, range * PAGE + PAGE) : inSeason;

  if (seasons.length === 0)
    return <EmptyState title="No episodes listed yet" description="Cinemeta has no episode list for this show." />;

  return (
    <section className="flex flex-col gap-4 px-4 md:px-12">
      <div className="flex items-center gap-4">
        <h2 className="shrink-0 text-title font-semibold">Episodes</h2>
        <div role="tablist" aria-label="Seasons" className="flex min-w-0 gap-1 overflow-x-auto scrollbar-none">
          {seasons.map((s) => {
            const active = s === season;
            return (
              <button
                key={s}
                role="tab"
                aria-selected={active}
                onClick={() => setSeason(s)}
                className={cx(
                  "relative h-9 shrink-0 rounded-full px-4 text-body font-medium",
                  active ? "text-page" : "text-fg-muted hover:text-fg",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="season-pill"
                    className="absolute inset-0 rounded-full bg-fg"
                    transition={{ type: "spring", duration: 0.3, bounce: 0 }}
                  />
                )}
                <span className="relative">{s === 0 ? "Specials" : `Season ${s}`}</span>
              </button>
            );
          })}
        </div>
      </div>
      {ranges > 1 && (
        <div role="tablist" aria-label="Episode ranges" className="-mt-1 flex gap-1 overflow-x-auto scrollbar-none">
          {Array.from({ length: ranges }).map((_, i) => {
            const first = inSeason[i * PAGE]?.episode;
            const last = inSeason[Math.min(inSeason.length, (i + 1) * PAGE) - 1]?.episode;
            return (
              <button
                key={i}
                role="tab"
                aria-selected={i === range}
                onClick={() => setRange(i)}
                className={cx(
                  "h-8 shrink-0 rounded-full px-3 text-body font-medium tabular-nums",
                  i === range ? "bg-white/15 text-fg" : "text-fg-muted hover:bg-white/8 hover:text-fg",
                )}
              >
                {first}–{last}
              </button>
            );
          })}
        </div>
      )}
      <ol className="grid gap-x-6 gap-y-2 lg:grid-cols-2">
        {episodes.map((v) => (
          <EpisodeRow
            key={v.id}
            video={v}
            row={byVideo.get(v.id)}
            imdbId={meta.id}
            onPlay={() => onPlay(v, byVideo.get(v.id))}
            onQueue={() => onQueue(v)}
            onSuggest={() => onSuggest(v)}
            partyMode={partyMode}
            lined={nextId === v.id}
            suggested={suggestedIds.has(v.id)}
            watchedElsewhere={watchedElsewhere.has(`${v.season}:${v.episode}`)}
          />
        ))}
      </ol>
    </section>
  );
}

function EpisodeRow({
  video,
  row,
  imdbId,
  onPlay,
  onQueue,
  onSuggest,
  partyMode,
  lined,
  suggested,
  watchedElsewhere,
}: {
  video: Video;
  row?: ProgressItem;
  imdbId: string;
  onPlay: () => void;
  onQueue: () => void;
  onSuggest: () => void;
  partyMode?: "picking" | "watching";
  lined: boolean;
  suggested: boolean;
  watchedElsewhere: boolean;
}) {
  const upcoming = video.released ? new Date(video.released).getTime() > Date.now() : false;
  const released = video.released
    ? new Date(video.released).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : undefined;
  const overview = video.overview ?? video.description;
  return (
    <li className="group flex items-start gap-4 rounded-card p-2 hover:bg-white/4">
      <button
        onClick={onPlay}
        disabled={upcoming}
        className="press-soft relative w-32 shrink-0 rounded-[8px] sm:w-48"
        aria-label={`Play ${episodeLabel(video.season, video.episode)}, ${episodeTitle(video)}`}
      >
        <Art
          src={video.thumbnail ?? art.background(imdbId)}
          alt=""
          className="aspect-video w-full rounded-[8px] img-outline"
        />
        {!upcoming && (
          <span className="absolute inset-0 grid place-items-center rounded-[8px] bg-black/30 opacity-0 group-hover:opacity-100">
            <span className="grid size-10 place-items-center rounded-full bg-black/60 text-white backdrop-blur-md">
              <PlayIcon weight="fill" className="translate-x-px" />
            </span>
          </span>
        )}
        {row && !row.finished && (
          <span className="absolute inset-x-2 bottom-2 h-1 overflow-hidden rounded-full bg-black/50">
            <span
              className="block h-full rounded-full bg-accent"
              style={{ width: `${(row.position / row.duration) * 100}%` }}
            />
          </span>
        )}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-1 py-1">
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-body font-medium text-fg">
            <span className="text-fg-faint tabular-nums">{video.episode}.</span> {episodeTitle(video)}
          </p>
          {(row?.finished || (watchedElsewhere && !row)) && (
            <CheckCircleIcon
              weight="fill"
              className="mt-0.5 shrink-0 text-fg-faint"
              aria-label={row?.finished ? "Watched" : "Watched (on Simkl)"}
            />
          )}
        </div>
        <div className="flex min-h-8 items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-caption text-fg-faint">
            {upcoming ? `Airs ${released}` : released}
            {row && !row.finished && ` · ${timeLeft(row.position, row.duration)}`}
          </p>
          {/* Sources and starting a party live on the page's main buttons; a row only suggests or lines up. */}
          {partyMode && !upcoming && (
            <div
              className={cx(
                "-my-1 -mr-1 flex shrink-0",
                !(partyMode === "picking" ? suggested : lined) &&
                  "md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100",
              )}
            >
              {partyMode === "picking" ? (
                <IconButton
                  size="sm"
                  label={suggested ? "On the table" : `Suggest ${episodeLabel(video.season, video.episode)}`}
                  aria-pressed={suggested}
                  onClick={suggested ? undefined : onSuggest}
                  className={cx(suggested && "text-accent")}
                >
                  <SuggestIcon done={suggested} />
                </IconButton>
              ) : (
                <AfterThisButton lined={lined} onLineUp={onQueue} />
              )}
            </div>
          )}
        </div>
        {overview && <p className="line-clamp-2 text-body text-fg-muted">{overview}</p>}
      </div>
    </li>
  );
}

/** The closest titles to this one, scored the same way as your picks. */
function MoreLikeThis({ meta }: { meta: Meta }) {
  const { token } = useAuthed();
  const find = useAction(api.recs.moreLikeThis);
  const [items, setItems] = useState<RecItem[] | null>(() => similarCache.get(meta.id) ?? null);
  useEffect(() => {
    if (similarCache.has(meta.id)) return;
    let alive = true;
    find({ token, type: meta.type, id: meta.id }).then(
      (r) => {
        similarCache.set(meta.id, r);
        if (alive) setItems(r);
      },
      () => alive && setItems([]),
    );
    return () => {
      alive = false;
    };
  }, [meta.id, meta.type, token, find]);
  if (!items || items.length < 4) return null;
  return (
    <div className="mt-12">
      <Rail title="More like this">
        {items.map((item) => (
          <PosterCard
            key={item.id}
            to={`/title/${item.type}/${item.id}`}
            poster={item.poster ?? art.poster(item.id)}
            title={item.name}
            subtitle={item.year}
            score={item}
            actions={<CardActions item={item} />}
          />
        ))}
      </Rail>
    </div>
  );
}

type RecItem = FunctionReturnType<typeof api.recs.moreLikeThis>[number];
type TitleInfo = FunctionReturnType<typeof api.titles.info>;
const infoCache = new Map<string, TitleInfo>();

const SIMKL_STATUS = {
  completed: "Watched",
  watching: "Watching",
  hold: "On hold",
  dropped: "Dropped",
  plantowatch: "Plan to watch",
} as const;

/** MDBList's ratings, certification and trailer for a title, fetched once per visit. */
function useTitleInfo(meta: Meta) {
  const { token } = useAuthed();
  const load = useAction(api.titles.info);
  const [info, setInfo] = useState<TitleInfo | undefined>(() => infoCache.get(meta.id));
  useEffect(() => {
    if (infoCache.has(meta.id) || !meta.id.startsWith("tt")) return;
    let alive = true;
    load({ token, type: meta.type, id: meta.id }).then(
      (r) => {
        infoCache.set(meta.id, r);
        if (alive) setInfo(r);
      },
      () => alive && setInfo(null),
    );
    return () => {
      alive = false;
    };
  }, [meta.id, meta.type, token, load]);
  return info;
}

/**
 * Critics and audiences in one line (MDBList), then where you stand on Simkl. The line keeps its
 * height while ratings load, so the description and buttons below don't jump.
 */
function Ratings({ meta, info }: { meta: Meta; info: TitleInfo | undefined }) {
  const { token } = useAuthed();
  const simkl = useQuery(api.simkl.forTitle, { token, id: meta.id });
  const r = info?.ratings;
  const parts: { label: string; value: string }[] = [];
  if (r?.tomatoes) parts.push({ label: "Rotten Tomatoes", value: `${r.tomatoes}%` });
  if (r?.popcorn) parts.push({ label: "Audience", value: `${r.popcorn}%` });
  if (r?.metacritic) parts.push({ label: "Metacritic", value: String(r.metacritic) });
  if (r?.letterboxd) parts.push({ label: "Letterboxd", value: r.letterboxd.toFixed(1) });
  if (r?.mal) parts.push({ label: "MyAnimeList", value: r.mal.toFixed(1) });
  const status = simkl?.rewatching ? "Rewatching" : simkl?.status ? SIMKL_STATUS[simkl.status] : null;
  const reserve = meta.id.startsWith("tt") && info === undefined;
  if (!parts.length && !status && !info?.certification && !reserve) return null;
  return (
    <div className="flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1 text-body text-fg-muted">
      {info?.certification && (
        <span className="rounded-[4px] px-1.5 text-caption font-medium text-fg-muted ring-1 ring-fg-faint ring-inset">
          {info.certification}
        </span>
      )}
      {parts.map((p) => (
        <span key={p.label}>
          <span className="font-medium text-fg tabular-nums">{p.value}</span> {p.label}
        </span>
      ))}
      {status && (
        <span className="inline-flex items-center gap-1.5">
          {simkl!.status === "completed" && <CheckCircleIcon weight="fill" className="text-fg-faint" />}
          {status}
          {simkl!.rating !== null && <span className="text-fg-faint">· you rated it {simkl!.rating}/10</span>}
        </span>
      )}
    </div>
  );
}
const similarCache = new Map<string, RecItem[]>();

/** Long synopses (anime especially) clamp to four lines, with a way to read the rest. */
function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 320;
  return (
    <div className="flex max-w-[60ch] flex-col items-start gap-1">
      <p className={cx("text-subhead text-fg-muted", !open && "line-clamp-4")}>{text}</p>
      {long && (
        <button onClick={() => setOpen((o) => !o)} className="-ml-1 rounded-full px-1 text-body font-medium text-fg hover:underline">
          {open ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}
