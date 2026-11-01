import { franchise } from "../../shared/franchise";

/*
 * What stands between Claude's answer and Home. Claude only suggests; these checks decide. A pick has to name a title
 * TMDB knows by that IMDb id and that name, be unseen by whoever it's for, clear the same rating floor as the
 * algorithm's Top picks (server/score.ts PICKS_FLOOR), and be the only one of its franchise in the list.
 */

export const PICKS_FLOOR = 6.5;

export type Pick = { id: string; type: "movie" | "series"; name: string; year?: string; reason: string };
/** What TMDB and MDBList say about a picked id; null when TMDB doesn't know it. */
export type Facts = { name: string; year?: string; imdb?: number };
export type Rules = { exclude: Set<string>; seenFranchises: Set<string>; size: number };
export type Dropped = { id: string; name: string; why: string };

// Compared without case, punctuation or accents, so "Spirited Away" matches "Spirited away!" and "Amélie" matches "Amelie".
const plain = (name: string) => name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();

const sameTitle = (a: string, b: string) => {
  const [x, y] = [plain(a), plain(b)];
  return x === y || x.includes(y) || y.includes(x);
};

/** The picks that pass, in Claude's order and capped at `size`, and why each of the others didn't. */
export function validate(picks: Pick[], facts: Map<string, Facts | null>, rules: Rules) {
  const kept: Pick[] = [];
  const dropped: Dropped[] = [];
  const taken = new Set(rules.seenFranchises);
  for (const pick of picks) {
    const drop = (why: string) => dropped.push({ id: pick.id, name: pick.name, why });
    if (kept.length >= rules.size) break;
    const known = facts.get(pick.id);
    if (!known) { drop("TMDB doesn't know this id"); continue; }
    if (!sameTitle(known.name, pick.name)) { drop(`The id is ${known.name}`); continue; }
    if (rules.exclude.has(pick.id)) { drop("Already seen, saved or dropped"); continue; }
    if (known.imdb !== undefined && known.imdb < PICKS_FLOOR) { drop(`IMDb ${known.imdb} is under ${PICKS_FLOOR}`); continue; }
    const key = franchise(known.name);
    if (!key || taken.has(key)) { drop("Franchise already seen or in this list"); continue; }
    taken.add(key);
    // The hero reads a reason starting "Like " as "Because you watched…" (src/features/home/slides.ts).
    kept.push({ ...pick, name: known.name, year: known.year, reason: pick.reason.replace(/^Like /, "Similar to ") });
  }
  return { kept, dropped };
}
