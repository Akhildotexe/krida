/**
 * Search words Krida reads as tags: "telugu comedy", "90s horror movies", "best korean thrillers".
 * Pure, so the Search page uses the same parser to light up the chips it shows.
 */

type Kind = "movie" | "series";

export type Years = { from: number; to: number };

export type Tags = {
  /** Original languages; a title in any of them fits. */
  languages: string[];
  /** A title has to fit all of them. */
  genres: string[];
  type?: Kind;
  /** A decade ("90s"), a single year, or a range ("2015-2020"). */
  years?: Years;
  /** The lowest TMDB rating that fits, out of 10. */
  rating?: number;
  sort?: "best" | "new";
};

/** Languages by TMDB's original-language code. The first six get chips on the Search page. */
export const LANGUAGES: { code: string; name: string; words: string[] }[] = [
  { code: "te", name: "Telugu", words: ["telugu", "tollywood"] },
  { code: "hi", name: "Hindi", words: ["hindi", "bollywood"] },
  { code: "ta", name: "Tamil", words: ["tamil", "kollywood"] },
  { code: "ml", name: "Malayalam", words: ["malayalam", "mollywood"] },
  { code: "ko", name: "Korean", words: ["korean"] },
  { code: "ja", name: "Japanese", words: ["japanese"] },
  { code: "kn", name: "Kannada", words: ["kannada", "sandalwood"] },
  { code: "bn", name: "Bengali", words: ["bengali", "bangla"] },
  { code: "mr", name: "Marathi", words: ["marathi"] },
  { code: "pa", name: "Punjabi", words: ["punjabi"] },
  { code: "en", name: "English", words: ["english", "hollywood"] },
  { code: "es", name: "Spanish", words: ["spanish"] },
  { code: "fr", name: "French", words: ["french"] },
  { code: "de", name: "German", words: ["german"] },
  { code: "it", name: "Italian", words: ["italian"] },
  { code: "pt", name: "Portuguese", words: ["portuguese", "brazilian"] },
  { code: "zh", name: "Chinese", words: ["chinese", "mandarin"] },
  { code: "cn", name: "Cantonese", words: ["cantonese"] },
  { code: "tr", name: "Turkish", words: ["turkish"] },
  { code: "th", name: "Thai", words: ["thai"] },
];

/** Genres in Krida's names, with the words people use for them. TMDB has no TV genre for the movie-only ones. */
export const GENRES: { name: string; words: string[]; movieOnly?: boolean }[] = [
  { name: "Action", words: ["action"] },
  { name: "Comedy", words: ["comedy", "comedies", "funny"] },
  { name: "Drama", words: ["drama", "dramas"] },
  { name: "Sci-Fi", words: ["sci fi", "scifi", "science fiction"] },
  { name: "Thriller", words: ["thriller", "thrillers"], movieOnly: true },
  { name: "Horror", words: ["horror", "scary"], movieOnly: true },
  { name: "Romance", words: ["romance", "romantic", "love"], movieOnly: true },
  { name: "Crime", words: ["crime"] },
  { name: "Fantasy", words: ["fantasy"] },
  { name: "Mystery", words: ["mystery", "mysteries"] },
  { name: "Animation", words: ["animation", "animated", "cartoons"] },
  { name: "Anime", words: ["anime"] },
  { name: "Documentary", words: ["documentary", "documentaries", "docs"] },
  { name: "Family", words: ["family", "kids"] },
  { name: "Adventure", words: ["adventure"] },
  { name: "War", words: ["war"] },
  { name: "Western", words: ["western", "westerns"] },
];

export const DECADES = [2020, 2010, 2000, 1990, 1980];
/** The ratings offered as a floor, out of 10. */
export const RATINGS = [6, 7, 8];

type Part = Partial<Omit<Tags, "genres" | "languages">> & { genres?: string[]; languages?: string[] };

const PHRASES = new Map<string, Part>();
for (const l of LANGUAGES) for (const w of l.words) PHRASES.set(w, { languages: [l.code] });
for (const g of GENRES) for (const w of g.words) PHRASES.set(w, { genres: [g.name] });
PHRASES.set("rom com", { genres: ["Romance", "Comedy"] });
PHRASES.set("romcom", { genres: ["Romance", "Comedy"] });
for (const w of ["movie", "movies", "film", "films", "cinema"]) PHRASES.set(w, { type: "movie" });
for (const w of ["show", "shows", "series", "tv", "tv show", "tv shows", "tv series"]) PHRASES.set(w, { type: "series" });
for (const w of ["best", "top", "top rated", "highest rated", "greatest", "good", "great"]) PHRASES.set(w, { sort: "best" });
for (const w of ["new", "newest", "latest", "recent"]) PHRASES.set(w, { sort: "new" });
for (const w of ["k drama", "k dramas", "kdrama", "kdramas"]) PHRASES.set(w, { languages: ["ko"], genres: ["Drama"], type: "series" });
// Read but meaningless on their own: "popular telugu comedy", "comedy movies in hindi", "telugu or tamil".
const FILLER = new Set(["popular", "trending", "and", "or", "in", "from", "of", "to"]);

const simplify = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function yearsOf(word: string): Tags["years"] | null {
  const decade = /^(19|20)?(\d)0s$/.exec(word);
  if (decade) {
    const century = decade[1] ? Number(decade[1]) * 100 : Number(decade[2]) >= 3 ? 1900 : 2000;
    const from = century + Number(decade[2]) * 10;
    return { from, to: from + 9 };
  }
  const year = /^(19[2-9]\d|20\d\d)$/.exec(word);
  return year ? { from: Number(year[1]), to: Number(year[1]) } : null;
}

/**
 * The tags in a query, when every word is one. A language or genre is required, so "2012", "1917"
 * or "new girl" stay title searches. Two years in a row ("2015-2020", "2015 to 2020") are a range,
 * and "rated 7+" is a lowest rating.
 */
export function parseTags(query: string): Tags | null {
  const words = simplify(query).split(" ").filter(Boolean);
  const tags: Tags = { languages: [], genres: [] };
  // Where the last year was read, so a second one right after it makes a range.
  let yearAt = -1;
  for (let i = 0; i < words.length; ) {
    let matched = 0;
    if (words[i] === "rated" && /^\d$/.test(words[i + 1] ?? "")) {
      tags.rating = Number(words[i + 1]);
      matched = 2;
    }
    // Longest phrase first, so "science fiction" beats "science".
    for (let n = Math.min(3, words.length - i); n > 0 && !matched; n--) {
      const phrase = words.slice(i, i + n).join(" ");
      const part = PHRASES.get(phrase);
      if (part) {
        const { genres, languages, ...rest } = part;
        Object.assign(tags, rest);
        for (const g of genres ?? []) if (!tags.genres.includes(g)) tags.genres.push(g);
        for (const l of languages ?? []) if (!tags.languages.includes(l)) tags.languages.push(l);
        matched = n;
      } else if (n === 1) {
        const years = yearsOf(phrase);
        if (years) {
          const prev = yearAt >= 0 && words.slice(yearAt + 1, i).every((w) => w === "to") ? tags.years : undefined;
          tags.years = prev ? { from: Math.min(prev.from, years.from), to: Math.max(prev.to, years.to) } : years;
          yearAt = i;
        }
        if (years || FILLER.has(phrase)) matched = 1;
      }
    }
    if (!matched) return null;
    i += matched;
  }
  return tags.languages.length || tags.genres.length ? tags : null;
}

const KNOWN = new Set([...PHRASES.keys(), ...FILLER, "rated"].flatMap((p) => p.split(" ")));

/** True while someone may still be typing tags ("tel", "telugu com"), so the chips stay put. */
export function looksLikeTags(query: string): boolean {
  const words = simplify(query).split(" ").filter(Boolean);
  if (words.length === 0 || parseTags(query)) return true;
  return words.every((w, i) =>
    i === words.length - 1 && !query.endsWith(" ")
      ? [...KNOWN].some((k) => k.startsWith(w)) || /^\d{1,3}s?$/.test(w) || !!yearsOf(w)
      : KNOWN.has(w) || !!yearsOf(w),
  );
}

const displayNames = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "language" }) : undefined;
/** "Telugu" for "te". Codes Krida doesn't list are named by the browser or server, and kept as they are if neither knows them. */
export function languageName(code: string) {
  const listed = LANGUAGES.find((l) => l.code === code)?.name;
  if (listed) return listed;
  try {
    return displayNames?.of(code) ?? code;
  } catch {
    return code;
  }
}
export const decadeLabel = (from: number) => `${String(from).slice(from < 2000 ? 2 : 0)}s`;
/** The ends of a year range left open: the earliest year a query reads, and this year. */
export const FIRST_YEAR = 1920;
export const thisYear = () => new Date().getFullYear();

/** "2015", "90s", "2015–2020", "Since 2015" or "Before 1990". As a `query`, a plain range that reads back as the same years. */
export function yearsLabel({ from, to }: Years, query = false) {
  if (from === to) return String(from);
  if (from % 10 === 0 && to === from + 9) return decadeLabel(from);
  if (query) return `${from}-${to}`;
  return from <= FIRST_YEAR ? `Before ${to + 1}` : to >= thisYear() ? `Since ${from}` : `${from}–${to}`;
}
/** "Telugu or Hindi": any of them fits. */
export const languagesLabel = (codes: string[]) =>
  codes.map(languageName).reduce((out, name, i, all) => (i === 0 ? name : `${out}${i === all.length - 1 ? " or " : ", "}${name}`), "");

/** The query that means these tags, in a fixed order: "best 90s telugu hindi action comedy movies rated 7+". */
export function formatTags(tags: Tags): string {
  return [
    tags.sort,
    tags.years && yearsLabel(tags.years, true),
    ...tags.languages.map((l) => languageName(l).toLowerCase()),
    ...tags.genres.map((g) => g.toLowerCase()),
    tags.type && (tags.type === "movie" ? "movies" : "shows"),
    tags.rating && `rated ${tags.rating}+`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** A heading for the results: "Popular Telugu or Hindi comedy movies and shows", "Best horror movies since 2015 rated 8+". */
export function tagsTitle(tags: Tags): string {
  const anime = tags.genres.includes("Anime");
  // A year or decade reads before the rest ("Best 90s horror"), a range after it ("horror movies from 2015 to 2020").
  const y = tags.years;
  const before = y && (y.from === y.to || (y.from % 10 === 0 && y.to === y.from + 9)) ? yearsLabel(y) : undefined;
  const after =
    y && !before && (y.from <= FIRST_YEAR ? `before ${y.to + 1}` : y.to >= thisYear() ? `since ${y.from}` : `from ${y.from} to ${y.to}`);
  const genres = tags.genres.filter((g) => g !== "Anime").map((g) => (g === "Sci-Fi" ? "sci-fi" : g.toLowerCase()));
  const movieOnly = tags.genres.some((g) => GENRES.find((x) => x.name === g)?.movieOnly);
  const kinds =
    tags.type === "series" ? "shows" : tags.type === "movie" || movieOnly ? "movies" : anime ? "" : "movies and shows";
  const words = [
    tags.sort === "best" ? "Best" : tags.sort === "new" ? "New" : "Popular",
    before,
    tags.languages.length > 0 && languagesLabel(tags.languages),
    ...genres,
    anime && "anime",
    kinds,
    after,
    tags.rating && `rated ${tags.rating}+`,
  ].filter(Boolean);
  return words.join(" ");
}
