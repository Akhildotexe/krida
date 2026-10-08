export type Kind = "all" | "movie" | "series";

export const titleLink = (i: { type: "movie" | "series"; id: string }) => `/title/${i.type}/${i.id}`;

/** "about 2,660 hours", from minutes. */
export function hoursLabel(minutes: number) {
  const h = minutes / 60;
  return h < 1 ? `${Math.round(minutes)} minutes` : h < 10 ? `${Math.round(h * 10) / 10} hours` : `${Math.round(h).toLocaleString()} hours`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthName = (m: number) => MONTHS[m];
export function shortDate(t: number, now = Date.now()) {
  const d = new Date(t), n = new Date(now);
  if (d.toDateString() === n.toDateString()) return "today";
  return `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}${d.getFullYear() !== n.getFullYear() ? `, ${d.getFullYear()}` : ""}`;
}

/** Case- and accent-insensitive, so "pokemon" finds "Pokémon". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Without spaces or punctuation, so "spiderman" finds "Spider-Man". */
const squash = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, "");

/** One filter for every Library view and the nav's suggestions: the type chosen and what's typed. */
export function libraryFilter(kind: Kind, query: string) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return (i: { type: "movie" | "series"; name: string }) => {
    if (kind !== "all" && i.type !== kind) return false;
    const name = fold(i.name);
    return words.every((w) => name.includes(w) || (squash(w).length > 0 && squash(name).includes(squash(w))));
  };
}

export type Sort = "recent" | "score" | "title";
export function sortBy<T extends { name: string; at: number; rating?: number }>(items: T[], sort: Sort) {
  if (sort === "recent") return items;
  const byTitle = (a: T, b: T) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", ignorePunctuation: true });
  return [...items].sort(sort === "title" ? byTitle : (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || b.at - a.at);
}

/** Year · Movie, or Year · Show, under a poster. */
export const factsOf = (i: { type: "movie" | "series"; year?: string }) =>
  [i.year?.slice(0, 4), i.type === "movie" ? "Movie" : "Show"].filter(Boolean).join(" · ");

type Shelves<T> = Record<"watching" | "rewatching" | "list" | "hold" | "dropped" | "watched", T[]>;
/** Every title once, across all of the Library's collections. */
export function allEntries<T extends { id: string }>(data: Shelves<T>) {
  const seen = new Set<string>();
  return [...data.watching, ...data.rewatching, ...data.list, ...data.hold, ...data.dropped, ...data.watched].filter((e) => !seen.has(e.id) && !!seen.add(e.id));
}
