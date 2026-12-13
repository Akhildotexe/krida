import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { BackspaceIcon, MagnifyingGlassIcon, ArrowRightIcon } from "@phosphor-icons/react";
import { useReadyTiming } from "../../data/telemetry";
import { Art } from "../../ui/artwork";
import { art } from "../../data/cinemeta";
import { toRail } from "../../ui/tv";
import { isTvPlayKey } from "../../ui/tizen";
import { usePlayTitle } from "../play";
import { useSearch } from "./components/useSearch";
import { pickTopResult } from "./components/topResult";
import "./samsungSearch.css";

const keys = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890"];
const suggestions = ["Action", "Comedy", "Drama", "Thriller", "Anime", "Horror", "Romance", "Mystery", "Telugu"];
const columns = 3;

// A history entry belongs to one visit. Another search, including one sent by phone, starts fresh.
let opened: { entry: string; href: string } | undefined;

export function SamsungSearch() {
  const [params, setParams] = useSearchParams();
  const { key: entry, state } = useLocation();
  const fromPhone = state?.phoneSearch === true;
  const handled = useRef<string | null>(null);
  const [restore] = useState(() => opened?.entry === entry ? opened.href : null);
  const query = params.get("q") ?? params.get("genre") ?? "";
  const [input, setInput] = useState(query);
  const keyboard = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const lastKey = useRef(0);
  const play = usePlayTitle();
  const found = useSearch(query.trim());
  const { data } = found;
  const current = input.trim() === query.trim();
  const browsing = input.trim().length < 2;
  useReadyTiming("search", current && !!data, query);

  // Remote typing replaces one history entry. A query sent by phone also changes this URL.
  const [previous, setPrevious] = useState(query);
  if (previous !== query) {
    setPrevious(query);
    if (!current) setInput(query);
  }
  useEffect(() => {
    if (current) return;
    const timer = setTimeout(() => setParams(input.trim() ? { q: input.trim() } : {}, { replace: true }), 180);
    return () => clearTimeout(timer);
  }, [input, current, setParams]);

  const focusKey = (at: number) => {
    const key = keyboard.current?.children[at];
    if (!(key instanceof HTMLButtonElement)) return;
    lastKey.current = at;
    key.focus({ preventScroll: true });
  };
  const focusResult = (at: number) => {
    const options = results.current?.children;
    if (!options?.length) return;
    const choice = options[Math.min(at, options.length - 1)];
    if (!(choice instanceof HTMLElement) || !choice.matches("a,button")) return;
    choice.focus({ preventScroll: true });
    choice.scrollIntoView({ block: "nearest", behavior: "instant" });
  };

  useLayoutEffect(() => {
    if (!data || !current || handled.current === entry) return;
    const returning = restore && opened?.entry === entry;
    if (!returning && !fromPhone) return;
    handled.current = entry;
    opened = undefined;
    const links = [...(results.current?.querySelectorAll("a") ?? [])];
    const at = returning ? links.findIndex(link => link.getAttribute("href") === restore) : 0;
    if (at >= 0 && (fromPhone || document.activeElement === document.body || document.activeElement === keyboard.current?.firstElementChild)) focusResult(at);
  }, [restore, data, entry, fromPhone, current]);

  useLayoutEffect(() => {
    const back = (e: Event) => {
      if (results.current?.contains(document.activeElement) || field.current === document.activeElement) {
        focusKey(lastKey.current);
      } else if (input) {
        setInput("");
        focusKey(0);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("krida-search-back", back);
    return () => window.removeEventListener("krida-search-back", back);
  }, [input]);

  const onKey = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const typing = target === field.current;
    if (!typing && /^[a-z0-9 ]$/i.test(e.key)) {
      e.preventDefault();
      setInput(value => value + e.key);
      focusKey(lastKey.current);
      return;
    }
    if (!typing && e.key === "Backspace") {
      e.preventDefault();
      setInput(value => value.slice(0, -1));
      focusKey(lastKey.current);
      return;
    }
    const { key } = e;
    if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(key)) return;
    if (typing && (key === "ArrowLeft" || key === "ArrowRight")) return;
    e.preventDefault();
    e.stopPropagation();
    if (typing) {
      if (key === "ArrowUp") toRail();
      else focusKey(lastKey.current);
      return;
    }
    if (results.current?.contains(target)) {
      const at = Array.prototype.indexOf.call(results.current.children, target);
      if (key === "ArrowLeft" && at % columns === 0) focusKey(lastKey.current);
      else if (key === "ArrowUp" && at < columns) toRail();
      else if (key === "ArrowRight" && at % columns === columns - 1) return;
      else focusResult(at + (key === "ArrowDown" ? columns : key === "ArrowUp" ? -columns : key === "ArrowLeft" ? -1 : 1));
      return;
    }
    const at = lastKey.current;
    const action = at >= keys.length;
    if (key === "ArrowUp") {
      if (at < 6) toRail();
      else focusKey(action ? 30 + 2 * (at - keys.length) : at - 6);
    } else if (key === "ArrowDown") {
      if (!action) focusKey(at < 30 ? at + 6 : keys.length + Math.floor((at - 30) / 2));
    } else if (key === "ArrowRight") {
      if (action ? at === keys.length + 2 : at % 6 === 5) focusResult(0);
      else focusKey(at + 1);
    } else if (action ? at === keys.length : at % 6 === 0) toRail();
    else focusKey(at - 1);
  };

  const matches = useMemo(() => {
    if (!data) return [];
    const best = pickTopResult(query, data.results, data.person);
    return [...new Map([
      ...(best ? [best] : []), ...data.results, ...(data.genre?.results ?? []),
      ...(data.anime ?? []), ...(data.person?.titles ?? []),
    ].map(item => [item.type + item.id, item])).values()];
  }, [query, data]);
  // Keep the keyboard mounted with identical props while results and the input change.
  const letters = useMemo(() => (
    <div ref={keyboard} className="tv-keys" onFocus={e => {
      lastKey.current = Array.prototype.indexOf.call(e.currentTarget.children, e.target);
    }}>
      {keys.map((key, index) => (
        <button key={key} data-tv-start={index === 0 || undefined} onClick={() => setInput(value => value + key.toLowerCase())}>{key}</button>
      ))}
      <button onClick={() => setInput(value => value + " ")}>Space</button>
      <button aria-label="Delete letter" onClick={() => setInput(value => value.slice(0, -1))}><BackspaceIcon /></button>
      <button onClick={() => setInput("")}>Clear</button>
    </div>
  ), []);
  const person = data?.person;
  return (
    <main data-tv-search onKeyDown={onKey}>
      <section>
        <form onSubmit={e => { e.preventDefault(); focusResult(0); }}>
          <MagnifyingGlassIcon />
          <input ref={field} data-search-field value={input} onChange={e => setInput(e.target.value)}
            aria-label="Search titles, people, genres and languages" placeholder="Search Krida" autoComplete="off" />
        </form>
        {letters}
        <p>Type on your phone with Control TV.</p>
      </section>
      <section>
        <h1 className="truncate">{browsing ? "Explore" : "Results for “" + input.trim() + "”"}</h1>
        <div ref={results} className="tv-results" onClickCapture={e => {
          const href = (e.target as Element).closest("a")?.getAttribute("href");
          if (href) opened = { entry, href };
        }}>
          {browsing ? suggestions.map(name => (
            <button key={name} onClick={() => { setInput(name); focusKey(0); }}>{name}<ArrowRightIcon /></button>
          )) : !current || found.loading ? <p>Searching…</p> : found.error ? (
            <button className="col-span-full" onClick={() => { focusKey(0); found.retry(); }}>Search couldn’t connect. Try again</button>
          ) : <>
            {person && <Link to={"/person/" + person.id}>
              <Art src={person.photo} alt="" className="aspect-2/3 rounded-card" />
              <strong>{person.name}</strong><span>{person.role}</span>
            </Link>}
            {matches.map(item => (
              <Link key={item.type + item.id} to={"/title/" + item.type + "/" + item.id} onKeyDown={e => {
                if (isTvPlayKey(e)) {
                  e.preventDefault();
                  if (!e.repeat) void play(item.type, item.id);
                }
              }}>
                <Art src={item.poster ?? art.poster(item.id)} alt="" fallbackTitle={item.name} className="aspect-2/3 rounded-card" />
                <strong>{item.name}</strong><span>{[item.type === "movie" ? "Movie" : "Series", item.year].filter(Boolean).join(" · ")}</span>
              </Link>
            ))}
            {!person && !matches.length && <p>No matches. Try another title or genre.</p>}
            {found.hasMore && <button onClick={() => void found.loadMore()}>{found.loadingMore ? "Loading…" : found.moreError ? "Try again" : "Show more"}</button>}
          </>}
        </div>
      </section>
    </main>
  );
}
