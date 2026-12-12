import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { InfoIcon, PlayIcon } from "@phosphor-icons/react";
import { art, getMeta, useAsync } from "../../data/cinemeta";
import { useContinueWatching, useMyList } from "../../data/rows";
import { useAuthed } from "../../data/session";
import { useReadyTiming } from "../../data/telemetry";
import { Art } from "../../ui/artwork";
import { episodeLabel, timeLeft } from "../../ui/format";
import { usePageShown } from "../../ui/pageShown";
import { cardScores, scoreSource } from "../../ui/scores";
import { toRail } from "../../ui/tv";
import { isTvPlayKey } from "../../ui/tizen";
import { usePlayTitle } from "../play";
import { AmbientTrailer, useAmbientTrailers, useTitleTrailer } from "../trailers";
import type { ProgressRow, RowItem } from "./Home";
import { orderRows } from "./homeRows";
import { useLogo, warmLogo } from "./logoArt";
import { useResume } from "./slides";
import { useHome } from "./useHome";

/**
 * Home on a Samsung TV. A boxed hero at the top holds the title you'd most likely put on, with Resume or Play under
 * the remote. Down goes into the rows: the row with the remote sits under the menu, its selected title grown into a
 * wide card at the left with its facts under it, the rest of the row as posters. Rows slide under the selection, so
 * it never moves on the screen.
 */

type Tile = RowItem & { progress?: ProgressRow };
type Shelf = { key: string; title: string; items: Tile[] };

function useShelves() {
  const { token } = useAuthed();
  const home = useHome(token);
  const history = useContinueWatching();
  const list = useMyList();
  return useMemo(() => {
    const rows: Shelf[] = [];
    if (history?.length) rows.push({
      key: "continue", title: "Continue watching",
      items: history.map(progress => ({ ...progress.media, id: progress.media.imdbId, genres: [], progress })),
    });
    if (home && list?.length) rows.push({
      key: "mylist", title: "Plan to watch",
      items: list.map(item => ({ ...item, id: item.imdbId, genres: [] })),
    });
    if (!home && !rows.length) return undefined;
    if (home) rows.push(...home.rows, ...home.friends);
    return orderRows(rows.filter(row => row.items.length), home?.order ?? [], home?.hidden ?? []);
  }, [history, list, home]);
}

const wide = (tile: Tile) => tile.background ?? art.background(tile.id) ?? tile.poster;
const tall = (tile: Tile) => tile.poster ?? art.poster(tile.id) ?? tile.background;
const remainingOf = (tile: Tile) => tile.progress && !tile.progress.finished && tile.progress.duration > 0 ? tile.progress : null;

function actionFor(item: Tile) {
  return item.progress ? item.progress.finished ? "Play next" : "Resume" : "Play";
}

// Mount only after the remote rests. A new selection tears down the decoder immediately.
function Preview({ item }: { item: Tile }) {
  const { sources } = useTitleTrailer(item, 720, true);
  const files = useMemo(() => sources?.filter(s => s.kind === "file"), [sources]);
  return files?.length ? <AmbientTrailer kind="banner" sources={files} active muted /> : null;
}

/** What has happened since the remote came to rest on a title: its details may load, then its trailer may play. */
function useRest(id: string, active: boolean) {
  const [settled, setSettled] = useState<string>();
  const [preview, setPreview] = useState<string>();
  useEffect(() => {
    if (!active) return;
    const details = setTimeout(() => setSettled(id), 180);
    const timer = setTimeout(() => setPreview(id), 1700);
    return () => {
      clearTimeout(details);
      clearTimeout(timer);
      setPreview(undefined);
    };
  }, [active, id]);
  return { settled: settled === id, preview: preview === id };
}

function Progress({ item }: { item: Tile }) {
  const remaining = remainingOf(item);
  if (!remaining) return null;
  return <span className="tv-progress"><span style={{ width: Math.max(0, Math.min(100, remaining.position / remaining.duration * 100)) + "%" }} /></span>;
}

/** The title's logo, or its name set in type when it has none. Nothing until that's known, so the two never swap. */
function Name({ item, heading }: { item: Tile; heading?: boolean }) {
  const logo = useLogo(item.id);
  const Tag = heading ? "h1" : "p";
  return <Tag className="tv-name font-display font-semibold" data-long={item.name.length > 21 || undefined} aria-label={heading ? item.name : undefined} aria-hidden={!heading || undefined}>
    {logo ? <img src={logo} alt="" /> : logo === null ? item.name : null}
  </Tag>;
}

/** The facts line, then where you are in it or what it's about. */
function About({ item, settled }: { item: Tile; settled: boolean }) {
  const { id, type, progress } = item;
  const { data } = useAsync(settled && !progress && !item.description ? "meta:" + type + ":" + id : null, () => getMeta(type, id));
  const score = cardScores(scoreSource(item))[0];
  const media = progress?.media;
  const remaining = remainingOf(item);
  const reason = item.reason?.startsWith("Like ") ? "Because you watched " + item.reason.slice(5) : item.reason;
  const episode = media?.type === "series" ? episodeLabel(media.season, media.episode) : "";
  const facts = [
    type === "series" ? "Series" : "Movie",
    item.year ?? data?.year,
    ...item.genres.slice(0, 2),
    score && score.value + " " + score.short,
  ];
  return <>
    <p className="tv-facts truncate">{facts.filter(Boolean).map(fact => <span key={fact}>{fact}</span>)}</p>
    {progress ? <p className="tv-resume truncate">
      {[progress.finished ? "Up next" : [episode, media?.episodeTitle].filter(Boolean).join(" · ") || "Resume",
        remaining && timeLeft(remaining.position, remaining.duration)].filter(Boolean).map(part => <span key={part}>{part}</span>)}
    </p> : <p className="tv-about line-clamp-2">{reason || item.description || data?.description}</p>}
  </>;
}

const Poster = memo(function Poster({ item }: { item: Tile }) {
  return <>
    <Art src={tall(item)} alt="" fallbackTitle={item.name} lookup={{ name: item.name }} className="absolute inset-0" eager />
    <Progress item={item} />
  </>;
});

function Wide({ item, preview }: { item: Tile; preview: boolean }) {
  const trailers = useAmbientTrailers("screen", true);
  return <>
    <span className="tv-scene">
      <Art src={wide(item)} alt="" lookup={{ name: item.name }} className="absolute inset-0" eager />
      {trailers && preview && <Preview item={item} />}
    </span>
    <Name item={item} />
    <Progress item={item} />
  </>;
}

const PAGE_SIZE = 4;
// One poster and its gap, in vw: how far a row slides for one press (--tv-step in styles.css).
const STEP = 14.33;

type Positions = Record<string, string>;
const position = (r: Shelf, last: Positions) => Math.max(0, r.items.findIndex(i => i.id === last[r.key]));

// The next title either way grows into a wide card, which is a picture the row hasn't asked for yet.
function useNeighborArt(row: Shelf | undefined, col: number, active: boolean) {
  useEffect(() => {
    if (!row || !active) return;
    for (const tile of [row.items[col + 1], row.items[col - 1]]) {
      const url = tile && wide(tile);
      if (!tile || !url) continue;
      const image = new Image();
      image.fetchPriority = "low";
      image.src = url;
      warmLogo(tile.id);
    }
  }, [row, col, active]);
}

// Playback unmounts the entire browsing shell. Keep only IDs, scoped to
// this viewer and this history entry, so Back can rebuild the same rows.
let saved: { viewer: string; entry: string; hero: boolean; rowKey: string; last: Positions; order: string[] } | undefined;

export function SamsungHome() {
  const { me } = useAuthed();
  const { key: entry } = useLocation();
  const restore = saved?.viewer === me._id && saved.entry === entry ? saved : undefined;
  const shelves = useShelves();
  // Keep each visited pair adjacent if a catalog refresh inserts a row mid-session.
  const [order, setOrder] = useState<string[]>(restore?.order ?? []);
  const rows = useMemo(() => shelves && order.length ? orderRows(shelves, order, []) : shelves, [shelves, order]);
  const shown = usePageShown();
  const navigate = useNavigate();
  const resume = useResume();
  const playTitle = usePlayTitle();
  const trailers = useAmbientTrailers("screen", true);
  const [focused, setFocused] = useState(false);
  const [hero, setHero] = useState(restore?.hero ?? true);
  const [rowKey, setRow] = useState(restore?.rowKey ?? "");
  const [last, setLast] = useState<Positions>(restore?.last ?? {});
  useLayoutEffect(() => {
    if (shown) saved = { viewer: me._id, entry, hero, rowKey, last, order };
  }, [me._id, shown, entry, hero, rowKey, last, order]);
  const moving = useRef(false);
  const slide = useRef(0);
  const target = useRef<HTMLButtonElement>(null);
  const info = useRef<HTMLButtonElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const index = Math.max(0, rows?.findIndex(r => r.key === rowKey) ?? 0);
  const row = rows?.[index];
  const col = row ? position(row, last) : 0;
  const featured = rows?.[0]?.items[0];
  const item = row?.items[col];
  const current = hero ? featured : item;
  const rest = useRest(current?.id ?? "", shown && focused && !!current);
  useNeighborArt(row, col, shown && focused && !hero);
  useReadyTiming("home", !!rows);

  // Update the native focus in the same commit as the selection, before the next key.
  useLayoutEffect(() => {
    // The catalog can arrive after history when returning from playback.
    if (shown && (moving.current || document.activeElement?.matches("[data-tv-home] button:not([data-tv-start], .tv-more)"))) {
      target.current?.focus({ preventScroll: true });
    }
    moving.current = false;
    // The selection is already in its new place. Start the row a step back and let it run in.
    if (slide.current) strip.current?.animate?.(
      [{ transform: `translateX(${slide.current * STEP}vw)` }, { transform: "none" }],
      { duration: 220, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
    );
    slide.current = 0;
  });

  useLayoutEffect(() => {
    if (!shown || !row || !rows) return;
    const back = (e: Event) => {
      if (!focused) return;
      moving.current = true;
      if (!hero && col) setLast(prev => ({ ...prev, [row.key]: row.items[0].id }));
      else if (!hero) setHero(true);
      else if (document.activeElement === target.current) {
        moving.current = false;
        return;
      } else target.current?.focus({ preventScroll: true });
      e.preventDefault();
    };
    window.addEventListener("krida-home-back", back);
    return () => window.removeEventListener("krida-home-back", back);
  }, [shown, focused, hero, row, rows, col]);

  if (!rows || !row || !item || !featured) return <main className="grid h-screen place-content-center gap-4 text-center">
    {!rows ? <p>Loading titles…</p> : <>
      <h1>No titles to show yet</h1>
      <Link data-variant="primary" className="rounded-full px-5 py-3" to="/search">Search for a movie or show</Link>
    </>}
  </main>;

  const start = (tile: Tile) => tile.progress ? resume(tile.progress) : playTitle(tile.type, tile.id);
  const details = (tile: Tile) => navigate("/title/" + tile.type + "/" + tile.id);
  const select = (shelf: Shelf, at: number) => {
    if (shelf === row && !hero) slide.current = Math.max(-PAGE_SIZE, Math.min(PAGE_SIZE, at - col));
    moving.current = true;
    setHero(false);
    setRow(shelf.key);
    setLast(prev => ({ ...prev, [row.key]: item.id, [shelf.key]: shelf.items[at].id }));
  };
  const onKey = (e: KeyboardEvent) => {
    if (isTvPlayKey(e)) {
      e.preventDefault();
      if (!e.repeat) void start(hero ? featured : item);
      return;
    }
    const jump = e.keyCode === 417 || e.key === "MediaFastForward" ? 1 : e.keyCode === 412 || e.key === "MediaRewind" ? -1 : 0;
    if (jump && !hero) {
      e.preventDefault();
      const at = Math.max(0, Math.min(row.items.length - 1, col + jump * PAGE_SIZE));
      if (at !== col) select(row, at);
      return;
    }
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (hero) {
      if (e.key === "ArrowUp") toRail();
      if (e.key === "ArrowDown") select(rows[0], position(rows[0], last));
      if (e.key === "ArrowRight") info.current?.focus();
      if (e.key === "ArrowLeft") {
        if (e.target === info.current) target.current?.focus();
        else if (!e.repeat) toRail();
      }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const next = rows[index + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) {
        if (rows.length !== order.length) setOrder(rows.map(r => r.key));
        select(next, position(next, last));
      } else if (e.key === "ArrowUp") {
        moving.current = true;
        setHero(true);
      }
      return;
    }
    const at = col + (e.key === "ArrowRight" ? 1 : -1);
    if (row.items[at]) select(row, at);
    else if (e.key === "ArrowLeft" && !e.repeat) toRail();
  };
  return (
    <main data-tv-home data-hero={hero || undefined} onKeyDown={onKey} onFocus={() => setFocused(true)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}>
      <div className="tv-billboard" aria-hidden={!hero || undefined}>
        <div className="tv-scene">
          <Art src={featured.background ?? art.backgroundLarge(featured.id) ?? wide(featured)} alt="" lookup={{ name: featured.name }} className="absolute inset-0" eager />
          {trailers && hero && rest.preview && <Preview item={featured} />}
        </div>
        <div className="tv-copy">
          <Name item={featured} heading={hero} />
          <About item={featured} settled={hero && rest.settled} />
          {featured.progress && <Progress item={featured} />}
          <div className="tv-buttons">
            <button ref={hero ? target : undefined} data-tv-start={hero || undefined} tabIndex={hero ? 0 : -1} onClick={() => start(featured)}>
              <PlayIcon weight="fill" />{actionFor(featured)}
            </button>
            <button ref={info} className="tv-more" tabIndex={-1} onClick={() => details(featured)}><InfoIcon />More info</button>
          </div>
        </div>
      </div>
      <div className="tv-shelves">
        {/* The row above and the two below stay mounted, so a row slides to its new place instead of being swapped. */}
        {rows.slice(Math.max(0, index - 1), index + 3).map(shelf => {
          const at = position(shelf, last);
          const open = !hero && shelf === row;
          return <section key={shelf.key} aria-label={shelf.title} data-at={rows.indexOf(shelf) - index} data-open={open || undefined}>
            <header><h2 className="truncate">{shelf.title}</h2>
              {open && shelf.items.length > PAGE_SIZE && <span className="sr-only">{at + 1} / {shelf.items.length}</span>}
            </header>
            <div className="tv-strip" ref={shelf === row ? strip : undefined}>
              {shelf.items.slice(at, at + 7).map((tile, slot) => {
                const selected = open && slot === 0;
                return <button key={tile.id} ref={selected ? target : undefined} data-tv-start={selected || undefined}
                  data-slot={slot} style={{ "--n": slot } as CSSProperties}
                  tabIndex={selected ? 0 : -1} aria-label={(tile.progress ? actionFor(tile) : "More info") + " " + tile.name}
                  onFocus={() => { if (!selected) select(shelf, at + slot); }}
                  onClick={() => tile.progress ? start(tile) : details(tile)}>
                  {selected ? <Wide item={tile} preview={rest.preview} /> : <Poster item={tile} />}
                </button>;
              })}
            </div>
          </section>;
        })}
      </div>
      {!hero && <div className="tv-info">
        <h1 className="sr-only" aria-label={item.name}>{item.name}</h1>
        <About item={item} settled={rest.settled} />
      </div>}
    </main>
  );
}
