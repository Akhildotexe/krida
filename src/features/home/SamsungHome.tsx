import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from "react";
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
import { logoFor, warmLogo } from "./logoArt";
import { useResume } from "./slides";
import { useHome } from "./useHome";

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

// Mount only after the remote rests. A new selection tears down the decoder immediately.
function Preview({ item }: { item: Tile }) {
  const { sources } = useTitleTrailer(item, 720, true);
  const files = useMemo(() => sources?.filter(s => s.kind === "file"), [sources]);
  return files?.length ? <AmbientTrailer kind="banner" sources={files} active muted /> : null;
}

// The shelf has already requested this image. Reuse its decoded picture, including
// any fallback, instead of starting another artwork lookup on every arrow press.
// Two layers trade places, so one title's picture dissolves into the next.
function Spotlight({ item, active, card, children }: { item: Tile; active: boolean; card: RefObject<HTMLButtonElement | null>; children: ReactNode }) {
  const trailers = useAmbientTrailers("screen", true);
  const { id, type, name, progress } = item;
  const scene = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const source = card.current;
    const box = scene.current;
    if (!source || !box) return;
    const update = () => {
      const thumb = source.querySelector("img");
      const url = thumb?.naturalWidth ? thumb.currentSrc : "";
      const [a, b] = box.querySelectorAll<HTMLImageElement>(":scope > img");
      const front = b.dataset.on === undefined ? a : b;
      const back = front === a ? b : a;
      if (front.dataset.on !== undefined && front.dataset.url === url) return;
      delete front.dataset.on;
      if (!url) return;
      back.src = back.dataset.url = url;
      back.dataset.on = "";
    };
    update();
    source.addEventListener("load", update, true);
    return () => source.removeEventListener("load", update, true);
  }, [card, item]);
  const [settled, setSettled] = useState<string>();
  const [preview, setPreview] = useState<string>();
  const [, drawn] = useState(0);
  useEffect(() => {
    if (!active) return;
    const details = setTimeout(() => {
      setSettled(id);
      warmLogo(id, () => drawn(n => n + 1));
    }, 180);
    const timer = setTimeout(() => setPreview(id), 1700);
    return () => {
      clearTimeout(details);
      clearTimeout(timer);
      setPreview(undefined);
    };
  }, [active, id]);
  const { data } = useAsync(settled === id && !item.description ? "meta:" + type + ":" + id : null, () => getMeta(type, id));
  const score = cardScores(scoreSource(item))[0];
  const media = progress?.media;
  const reason = item.reason?.startsWith("Like ") ? "Because you watched " + item.reason.slice(5) : item.reason;
  const facts = [
    type === "series" ? "Series" : "Movie",
    item.year ?? data?.year,
    ...item.genres.slice(0, 2),
    score && score.value + " " + score.short,
  ];
  const remaining = progress && !progress.finished && progress.duration > 0 ? progress : null;
  const episode = media?.type === "series" ? episodeLabel(media.season, media.episode) : "";
  const logo = logoFor(id);
  return <>
    <div className="tv-scene" aria-hidden ref={scene}>
      <img alt="" decoding="async" />
      <img alt="" decoding="async" />
      {trailers && active && preview === id && <Preview item={item} />}
    </div>
    <div className="tv-hero">
      <div className="tv-copy">
        <h1 className="font-display font-semibold" data-long={name.length > 21 || undefined} aria-label={name}>
          {logo ? <img src={logo} alt="" /> : name}
        </h1>
        <p className="tv-facts truncate font-medium">{facts.filter(Boolean).map(fact => <span key={fact}>{fact}</span>)}</p>
        {progress ? <p className="tv-resume">
          <span className="truncate">{progress.finished ? "Up next" : [episode, media?.episodeTitle].filter(Boolean).join("  ·  ") || "Resume"}</span>
          {remaining && <>
            <span className="tv-progress"><span style={{ width: Math.max(0, Math.min(100, remaining.position / remaining.duration * 100)) + "%" }} /></span>
            <span>{timeLeft(remaining.position, remaining.duration)}</span>
          </>}
        </p> : <p className="line-clamp-2 text-fg-muted">{reason || item.description || data?.description}</p>}
      </div>
      {children}
    </div>
  </>;
}

function actionFor(item: Tile) {
  return item.progress ? item.progress.finished ? "Play next" : "Resume" : "Play";
}

const artwork = (tile: Tile) => tile.background ?? art.background(tile.id) ?? tile.poster;

// Only the picture and the name under it. Everything else about a title is in the hero.
const Card = memo(function Card({ item }: { item: Tile }) {
  const { name, progress } = item;
  const remaining = progress && !progress.finished && progress.duration > 0 ? progress : null;
  return <>
    <span className="tv-art">
      <Art src={artwork(item)} alt="" lookup={{ name }} className="absolute inset-0" eager />
      {remaining && <span className="tv-progress"><span style={{ width: Math.max(0, Math.min(100, remaining.position / remaining.duration * 100)) + "%" }} /></span>}
    </span>
    <span className="tv-label truncate">{name}</span>
  </>;
});

const PAGE_SIZE = 4;

function windowStart(at: number, count: number, size: number, previous = 0) {
  return Math.max(0, Math.min(Math.max(previous, at - size + 1), at, count - size));
}

type Positions = Record<string, { id: string; first: number }>;
const position = (r: Shelf, last: Positions) => Math.max(0, r.items.findIndex(i => i.id === last[r.key]?.id));

// Only warm the edges when the remote rests. A held arrow should never queue
// an entire catalog of full-size backdrops ahead of the current selection.
function useNeighborArt(rows: Shelf[] | undefined, index: number, last: Positions, active: boolean) {
  useEffect(() => {
    if (!rows || !active) return;
    const row = rows[index];
    if (!row) return;
    const timer = setTimeout(() => {
      const start = windowStart(position(row, last), row.items.length, PAGE_SIZE, last[row.key]?.first);
      const neighbors = [row.items[start - 2], row.items[start + PAGE_SIZE + 2], row.items[start + PAGE_SIZE + 3]];
      for (const tile of row.items.slice(start, start + PAGE_SIZE)) warmLogo(tile.id);
      for (const tile of neighbors) {
        const url = tile && artwork(tile);
        if (url) {
          const image = new Image();
          image.fetchPriority = "low";
          image.src = url;
        }
      }
    }, 140);
    return () => clearTimeout(timer);
  }, [rows, index, last, active]);
}

// Playback unmounts the entire browsing shell. Keep only IDs, scoped to
// this viewer and this history entry, so Back can rebuild the same rows.
let saved: { viewer: string; entry: string; rowKey: string; last: Positions; order: string[] } | undefined;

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
  const [focused, setFocused] = useState(false);
  const [rowKey, setRow] = useState(restore?.rowKey ?? "");
  const [last, setLast] = useState<Positions>(restore?.last ?? {});
  useLayoutEffect(() => {
    if (shown) saved = { viewer: me._id, entry, rowKey, last, order };
  }, [me._id, shown, entry, rowKey, last, order]);
  const moving = useRef(false);
  const card = useRef<HTMLButtonElement>(null);
  const play = useRef<HTMLButtonElement>(null);
  const info = useRef<HTMLButtonElement>(null);
  const index = Math.max(0, rows?.findIndex(r => r.key === rowKey) ?? 0);
  const row = rows?.[index];
  const col = row ? position(row, last) : 0;
  useNeighborArt(rows, index, last, shown && focused);
  useReadyTiming("home", !!rows);

  // Update the native focus in the same commit as the selection, before the next key.
  useLayoutEffect(() => {
    // The catalog can arrive after history when returning from playback.
    if (shown && (moving.current || document.activeElement?.matches(".tv-strip button:not([data-tv-start])"))) {
      card.current?.focus({ preventScroll: true });
    }
    moving.current = false;
  });

  useLayoutEffect(() => {
    if (!shown || !row || !rows) return;
    const back = (e: Event) => {
      if (!focused) return;
      if (col) {
        moving.current = true;
        setLast(prev => ({ ...prev, [row.key]: { id: row.items[0].id, first: 0 } }));
      } else if (index) {
        moving.current = true;
        setRow(rows[0].key);
        setLast(prev => ({ ...prev, [rows[0].key]: { id: rows[0].items[0].id, first: 0 } }));
      } else if (document.activeElement === card.current) return;
      else card.current?.focus({ preventScroll: true });
      e.preventDefault();
    };
    window.addEventListener("krida-home-back", back);
    return () => window.removeEventListener("krida-home-back", back);
  }, [shown, focused, row, rows, index, col]);

  if (!rows || !row) return <main className="grid h-screen place-content-center gap-4 text-center">
    {!rows ? <p>Loading titles…</p> : <>
      <h1>No titles to show yet</h1>
      <Link data-variant="primary" className="rounded-full px-5 py-3" to="/search">Search for a movie or show</Link>
    </>}
  </main>;

  const item = row.items[col];
  const start = (tile: Tile) => tile.progress ? resume(tile.progress) : playTitle(tile.type, tile.id);
  const details = (tile: Tile) => navigate("/title/" + tile.type + "/" + tile.id);
  const select = (shelf: Shelf, at: number, from = last[shelf.key]?.first) => {
    const id = shelf.items[at].id;
    const offset = windowStart(at, shelf.items.length, PAGE_SIZE, from);
    setRow(shelf.key);
    setLast(prev => ({ ...prev, [shelf.key]: { id, first: offset } }));
  };
  const onKey = (e: KeyboardEvent) => {
    if (isTvPlayKey(e)) {
      e.preventDefault();
      if (!e.repeat) void start(item);
      return;
    }
    const jump = e.keyCode === 417 || e.key === "MediaFastForward" ? 1 : e.keyCode === 412 || e.key === "MediaRewind" ? -1 : 0;
    if (jump) {
      e.preventDefault();
      const at = Math.max(0, Math.min(row.items.length - 1, col + jump * PAGE_SIZE));
      if (at !== col) {
        moving.current = true;
        select(row, at, (last[row.key]?.first ?? 0) + jump * PAGE_SIZE);
      }
      return;
    }
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.target !== card.current) {
      if (e.key === "ArrowUp") toRail();
      if (e.key === "ArrowDown") card.current?.focus();
      if (e.key === "ArrowRight") info.current?.focus();
      if (e.key === "ArrowLeft") {
        if (e.target === info.current) play.current?.focus();
        else toRail();
      }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const at = index + (e.key === "ArrowDown" ? 1 : -1);
      if (rows[at]) {
        if (rows.length !== order.length) setOrder(rows.map(r => r.key));
        moving.current = true;
        // Stay in the same visible column on first entry. Revisiting a shelf
        // restores the chosen title, including the first card before any moves.
        const next = rows[at];
        const offset = windowStart(col, row.items.length, PAGE_SIZE, last[row.key]?.first);
        if (!last[row.key]) setLast(prev => ({ ...prev, [row.key]: { id: item.id, first: offset } }));
        if (last[next.key]) setRow(next.key);
        else select(next, Math.min(col - offset, next.items.length - 1));
      } else if (e.key === "ArrowUp" && !e.repeat) play.current?.focus();
      return;
    }
    const at = col + (e.key === "ArrowRight" ? 1 : -1);
    if (row.items[at]) {
      moving.current = true;
      select(row, at);
    } else if (e.key === "ArrowLeft" && !e.repeat) toRail();
  };
  return (
    <main data-tv-home onKeyDown={onKey} onFocus={() => setFocused(true)}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}>
      <div className="tv-shelves">
        {/* The row above and the two below stay mounted, so a row slides to its new place instead of being swapped. */}
        {rows.slice(Math.max(0, index - 1), index + 3).map(shelf => {
          const at = position(shelf, last);
          const offset = windowStart(at, shelf.items.length, PAGE_SIZE, last[shelf.key]?.first);
          const from = Math.max(0, offset - 1);
          return <section key={shelf.key} aria-label={shelf.title} data-at={rows.indexOf(shelf) - index}>
            <header><h2 className="truncate">{shelf.title}</h2>
              {shelf === row && shelf.items.length > PAGE_SIZE && <span className="sr-only">{at + 1} / {shelf.items.length}</span>}
            </header>
            <div className="tv-strip" style={{ "--at": offset } as CSSProperties}>
              {shelf.items.slice(from, offset + PAGE_SIZE + 2).map((tile, n) => {
                const slot = from + n - offset;
                const selected = shelf === row && offset + slot === at;
                return <button key={tile.id} ref={selected ? card : undefined} data-tv-start={selected || undefined}
                  data-slot={slot} style={{ "--i": from + n } as CSSProperties}
                  tabIndex={selected ? 0 : -1} aria-label={(tile.progress ? actionFor(tile) : "More info") + " " + tile.name}
                  onFocus={() => { if (!selected) select(shelf, offset + slot); }}
                  onClick={() => tile.progress ? start(tile) : details(tile)}>
                  <Card item={tile} />
                </button>;
              })}
            </div>
          </section>;
        })}
      </div>
      {/* After the shelves: its layout effect reads the selected card, whose ref is set in tree order. */}
      <Spotlight item={item} card={card} active={shown && focused}>
        {index === 0 && <div className="tv-quick">
          <button tabIndex={-1} ref={play} onClick={() => start(item)}><PlayIcon weight="fill" />{actionFor(item)}</button>
          <button tabIndex={-1} ref={info} onClick={() => details(item)}><InfoIcon />More info</button>
        </div>}
      </Spotlight>
    </main>
  );
}
