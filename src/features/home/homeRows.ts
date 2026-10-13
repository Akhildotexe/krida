/**
 * Home row order. Like Netflix: what you're in the middle of, then rows about you, broken up by
 * what's popular right now, so the page alternates between "for you" and "for everyone".
 * A profile's own order (from Settings) wins; rows it never ordered fall back to this.
 */
const RANKS: [RegExp, number][] = [
  [/^continue$/, 10],
  [/^picks$/, 20],
  [/netflix-top10.*:series$/, 30],
  [/^simkl:watching$/, 25],
  [/^together$/, 40],
  [/^because:/, 50],
  [/anilist_trending/, 60],
  [/^tmdb:trending:series$/, 65],
  [/\.nfx:series$/, 70],
  [/^friend:/, 80],
  [/netflix-top10.*:movie$/, 90],
  [/^genre:0$/, 100],
  [/^tmdb:trending:movie$/, 105],
  [/\.nfx:movie$/, 110],
  [/^mylist$/, 120],
  [/^simkl:planned$/, 125],
  [/^genre:1$/, 130],
  [/\.dnp:series$/, 140],
  [/anilist_popular-this-season/, 150],
  [/^genre:2$/, 160],
  [/\.dnp:movie$/, 170],
  [/anilist_all-time/, 180],
  [/^popular:movie$/, 190],
  [/^popular:series$/, 200],
];

export function defaultRank(key: string) {
  return RANKS.find(([re]) => re.test(key))?.[1] ?? 250;
}

/** "Because you watched" rows come in order, so the second one sorts after a popular row. */
function rank(key: string, becauseIndex: Map<string, number>) {
  const base = defaultRank(key);
  const i = becauseIndex.get(key);
  return i === undefined ? base : base + i * 45;
}

export function orderRows<T extends { key: string }>(rows: T[], order: string[], hidden: string[]) {
  const because = new Map(rows.filter((r) => r.key.startsWith("because:")).map((r, i) => [r.key, i]));
  const position = new Map(order.map((k, i) => [k, i]));
  const hiddenSet = new Set(hidden);
  // Rows the profile placed come first in its order; rows that appeared since go after, by default rank.
  const value = (key: string) => position.get(key) ?? 1000 + rank(key, because);
  return rows.filter((r) => !hiddenSet.has(r.key)).sort((a, b) => value(a.key) - value(b.key));
}

/** Every row a profile could see, in its current order, for the Settings list (hidden ones included). */
export function allRowsInOrder<T extends { key: string }>(rows: T[], order: string[]) {
  return orderRows(rows, order, []);
}

const HOUR = 60 * 60 * 1000;

/** How fresh a catalog row is, in words: "Updated 3 h ago". */
export function updatedLabel(at: number, now: number) {
  const hours = Math.floor((now - at) / HOUR);
  if (hours < 1) return "Updated in the last hour";
  if (hours < 24) return `Updated ${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "Updated yesterday" : `Updated ${days} days ago`;
}
