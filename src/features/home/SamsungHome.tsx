import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useNavigate } from "react-router";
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
import { usePlayTitle } from "../play";
import { AmbientTrailer, useAmbientTrailers, useTitleTrailer } from "../trailers";
import type { ProgressRow, RowItem } from "./Home";
import { orderRows } from "./homeRows";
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

function Spotlight({ item, active }: { item: Tile; active: boolean }) {
  const trailers = useAmbientTrailers("screen", true);
  const [settled, setSettled] = useState(false);
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    if (!active) return;
    const details = setTimeout(() => setSettled(true), 180);
    const timer = setTimeout(() => setPreview(true), 1700);
    return () => {
      clearTimeout(details);
      clearTimeout(timer);
      setPreview(false);
    };
  }, [active]);
  const { id, type, name, progress } = item;
  const [logoReady, setLogoReady] = useState(false);
  const logo = art.logo(id) ?? item.logo;
  const { data } = useAsync(settled && !item.description ? "meta:" + type + ":" + id : null, () => getMeta(type, id));
  const score = cardScores(scoreSource(item))[0];
  const media = progress?.media;
  const episode = media?.type === "series" ? episodeLabel(media.season, media.episode) : null;
  const reason = item.reason?.startsWith("Like ") ? "Because you watched " + item.reason.slice(5) : item.reason;
  const facts = [
    progress?.finished ? "Up next" : episode || (type === "series" ? "Series" : "Movie"),
    progress && !progress.finished ? timeLeft(progress.position, progress.duration) : item.year,
    ...item.genres.slice(0, 2),
    score && score.value + " " + score.short,
  ];
  return <>
    <div className="tv-scene" aria-hidden>
      <Art src={item.background ?? art.background(id) ?? data?.background ?? item.poster} alt="" lookup={{ name }} eager className="absolute inset-0" />
      {trailers && active && preview && <Preview item={item} />}
    </div>
    <div className="tv-copy">
      {reason && <div className="truncate text-fg-muted">{reason}</div>}
      <h1 className="font-display font-semibold" aria-label={name}>
        {!logoReady && <span className="line-clamp-2">{name}</span>}
        {settled && logo && <img alt="" src={logo} decoding="async" hidden={!logoReady} onLoad={() => setLogoReady(true)} />}
      </h1>
      <p className="truncate font-medium">{facts.filter(Boolean).join("   ·   ")}</p>
      <p className="line-clamp-2 text-fg-muted">{media?.episodeTitle || item.description || data?.description}</p>
    </div>
  </>;
}

function Card({ item }: { item: Tile }) {
  const { id, background, poster, name, progress } = item;
  return <>
    <Art src={background ?? art.background(id) ?? poster} alt="" lookup={{ name }} className="absolute inset-0" />
    <span className="tv-caption"><span className="truncate">{name}</span></span>
    {progress && !progress.finished && progress.duration > 0 && (
      <span className="tv-progress"><span style={{ width: Math.min(100, progress.position / progress.duration * 100) + "%" }} /></span>
    )}
  </>;
}

// The remote always has the same focus target. Mount only the visible strip and the row peeking in below it.
export function SamsungHome() {
  const shelves = useShelves();
  // Keep each visited pair adjacent if a catalog refresh inserts a row mid-session.
  const [order, setOrder] = useState<string[]>([]);
  const rows = useMemo(() => shelves && order.length ? orderRows(shelves, order, []) : shelves, [shelves, order]);
  const shown = usePageShown();
  const navigate = useNavigate();
  const resume = useResume();
  const playTitle = usePlayTitle();
  const [focused, setFocused] = useState(false);
  const [rowKey, setRow] = useState("");
  const [last, setLast] = useState<Record<string, string>>({});
  const card = useRef<HTMLButtonElement>(null);
  const play = useRef<HTMLButtonElement>(null);
  const info = useRef<HTMLButtonElement>(null);
  const index = Math.max(0, rows?.findIndex(r => r.key === rowKey) ?? 0);
  const row = rows?.[index];
  const column = (r: Shelf) => Math.max(0, r.items.findIndex(i => i.id === last[r.key]));
  const col = row ? column(row) : 0;
  useReadyTiming("home", !!rows);

  useLayoutEffect(() => {
    if (!shown || !row || !rows) return;
    const back = (e: Event) => {
      if (!focused) return;
      if (col) setLast(prev => ({ ...prev, [row.key]: row.items[0].id }));
      else if (index) {
        setRow(rows[0].key);
        setLast(prev => ({ ...prev, [rows[0].key]: rows[0].items[0].id }));
      } else if (document.activeElement === card.current) return;
      card.current?.focus();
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
  const start = () => item.progress ? resume(item.progress) : playTitle(item.type, item.id);
  const details = () => navigate("/title/" + item.type + "/" + item.id);
  const onKey = (e: KeyboardEvent) => {
    if ([415, 10252].includes(e.keyCode) || ["MediaPlay", "MediaPlayPause"].includes(e.key)) {
      e.preventDefault();
      if (!e.repeat) void start();
      return;
    }
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.target !== card.current) {
      if (e.key === "ArrowDown") card.current?.focus();
      if (e.key === "ArrowRight") info.current?.focus();
      if (e.key === "ArrowLeft") {
        if (e.target === info.current) play.current?.focus();
        else toRail();
      }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const next = rows[index + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) {
        if (rows.length !== order.length) setOrder(rows.map(r => r.key));
        setRow(next.key);
      }
      else if (e.key === "ArrowUp") play.current?.focus();
      return;
    }
    const next = row.items[col + (e.key === "ArrowRight" ? 1 : -1)];
    if (next) {
      setRow(row.key);
      setLast(prev => ({ ...prev, [row.key]: next.id }));
    } else if (e.key === "ArrowLeft" && !e.repeat) toRail();
  };
  const action = item.progress ? item.progress.finished ? "Play next" : "Resume" : "Play";
  return (
    <main data-tv-home onKeyDown={onKey} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
      <Spotlight key={item.id} item={item} active={shown && focused} />
      <div className="tv-quick">
        <button ref={play} onClick={start}><PlayIcon weight="fill" />{action}</button>
        <button ref={info} onClick={details}><InfoIcon />More info</button>
      </div>
      <div className="tv-shelves">
        {rows.slice(index, index + 2).map((shelf, offset) => {
          const at = column(shelf);
          return <section key={offset} aria-label={shelf.title}>
            <header><h2 className="truncate">{shelf.title}</h2><span>{at + 1} / {shelf.items.length}</span></header>
            <div className="tv-strip">
              {!offset && <button data-tv-start ref={card} aria-label={(item.progress ? action : "More info") + " " + item.name}
                onClick={item.progress ? start : details}><Card key={item.id} item={item} /></button>}
              {shelf.items.slice(at + (offset ? 0 : 1), at + 5).map(tile =>
                <div key={tile.id} aria-hidden><Card item={tile} /></div>)}
            </div>
          </section>;
        })}
      </div>
    </main>
  );
}
