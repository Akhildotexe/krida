import { describe, expect, test } from "vitest";
import { activeFilters, factsIndex, filtersLabel, matchesFilters, NO_FILTERS } from "../src/features/library/filters";

const dune = { id: "tt15239678", type: "movie" as const, year: "2024", rating: 9 };
const aot = { id: "kitsu:7442", type: "series" as const, year: "2013" };

describe("Library filters", () => {
  test("genres share one set of names across sources", () => {
    const index = factsIndex([{ id: dune.id, genres: ["Science Fiction", "Action & Adventure"] }, { id: aot.id, genres: ["Action", "Sports"] }]);
    expect(index.get(dune.id)?.genres).toEqual(["Sci-Fi", "Action", "Adventure"]);
    expect(index.get(aot.id)?.genres).toEqual(["Action", "Sport"]);
  });

  test("type, genre, decade and score combine; a title without genres yet doesn't match a genre", () => {
    const index = factsIndex([{ id: dune.id, genres: ["Sci-Fi"] }]);
    const sciFi = { ...NO_FILTERS, genres: ["Sci-Fi"] };
    expect(matchesFilters(sciFi, index)(dune)).toBe(true);
    expect(matchesFilters(sciFi, index)(aot)).toBe(false);
    expect(matchesFilters({ ...NO_FILTERS, formats: ["anime"], years: { from: 2010, to: 2019 } })(aot)).toBe(true);
    expect(matchesFilters({ ...NO_FILTERS, formats: ["series"] })(aot)).toBe(false);
    expect(matchesFilters({ ...NO_FILTERS, score: "high" })(dune)).toBe(true);
    expect(filtersLabel({ ...NO_FILTERS, formats: ["movie"], genres: ["Sci-Fi"], years: { from: 2020, to: 2029 }, score: "high" }))
      .toBe("Movies · Sci-Fi · 2020s · Scored 8 and up");
  });

  test("several genres keep titles that have all of them, like Search", () => {
    const index = factsIndex([{ id: dune.id, genres: ["Science Fiction", "Action & Adventure"] }, { id: aot.id, genres: ["Action", "Drama"] }]);
    const both = { ...NO_FILTERS, genres: ["Sci-Fi", "Action"] };
    expect(matchesFilters(both, index)(dune)).toBe(true);
    expect(matchesFilters(both, index)(aot)).toBe(false);
    expect(activeFilters(both)).toBe(1);
    expect(filtersLabel(both)).toBe("Sci-Fi + Action");
  });

  test("several types or languages keep a title in any of them", () => {
    const rrr = { id: "tt8178634", type: "movie" as const, year: "2022" };
    const index = factsIndex([
      { id: dune.id, genres: [], language: "en", rating: 8.1 }, { id: rrr.id, genres: [], language: "te", rating: 7.8 }, { id: aot.id, genres: [], language: "ja" },
    ]);
    const either = { ...NO_FILTERS, formats: ["movie" as const, "anime" as const] };
    expect([dune, rrr, aot].map(matchesFilters(either, index))).toEqual([true, true, true]);
    expect([dune, rrr, aot].map(matchesFilters({ ...either, formats: ["series", "anime"] }, index))).toEqual([false, false, true]);
    const indian = { ...NO_FILTERS, languages: ["te", "hi"] };
    expect([dune, rrr, aot].map(matchesFilters(indian, index))).toEqual([false, true, false]);
    // Without facts yet, nothing matches a language.
    expect(matchesFilters(indian)(rrr)).toBe(false);
    expect(filtersLabel({ ...either, ...indian, formats: either.formats })).toBe("Movies or Anime · Telugu or Hindi");
    expect(activeFilters({ ...either, languages: indian.languages })).toBe(2);
  });

  test("English keeps anime dubbed in it, once the list of dubs has arrived", () => {
    const frieren = { id: "kitsu:46474", type: "series" as const, year: "2023" };
    const titles = [
      { id: dune.id, genres: [], language: "en" }, { id: aot.id, genres: [], language: "ja", mal: 16498 }, { id: frieren.id, genres: [], language: "ja", mal: 52991 },
    ];
    const englishAnime = { ...NO_FILTERS, formats: ["anime" as const], languages: ["en"] };
    const english = { ...NO_FILTERS, languages: ["en"] };
    const dubbed = factsIndex(titles, new Set([16498]));
    expect([dune, aot, frieren].map(matchesFilters(englishAnime, dubbed))).toEqual([false, true, false]);
    expect([dune, aot, frieren].map(matchesFilters(english, dubbed))).toEqual([true, true, false]);
    expect(dubbed.get(aot.id)?.languages).toEqual(["ja", "en"]);
    // A dubbed anime is still Japanese.
    expect([dune, aot, frieren].map(matchesFilters({ ...NO_FILTERS, languages: ["ja"] }, dubbed))).toEqual([false, true, true]);
    // Before the list arrives, English is only what was made in it.
    expect([dune, aot, frieren].map(matchesFilters(english, factsIndex(titles)))).toEqual([true, false, false]);
  });

  test("a year range keeps the years at both ends, and unknown years drop out", () => {
    const range = { ...NO_FILTERS, years: { from: 2013, to: 2024 } };
    expect([dune, aot, { ...dune, year: "2025" }, { ...dune, year: undefined }].map(matchesFilters(range))).toEqual([true, true, false, false]);
    expect(filtersLabel(range)).toBe("2013–2024");
    expect(filtersLabel({ ...NO_FILTERS, years: { from: 1920, to: 1999 } })).toBe("Before 2000");
    // A title scored in Krida has no year in its entry, so its looked-up year stands in.
    const scored = { ...dune, year: undefined };
    expect(matchesFilters(range, factsIndex([{ id: dune.id, genres: [], year: 2021 }]))(scored)).toBe(true);
  });

  test("On TorBox keeps titles with a copy there, under either of an anime's ids", () => {
    const onTorbox = { ...NO_FILTERS, ready: true };
    const aotFromHome = { ...aot, imdb: "tt2560140" };
    const ready = new Set([dune.id, "tt2560140"]);
    expect([dune, aot, aotFromHome].map(matchesFilters(onTorbox, undefined, ready))).toEqual([true, false, true]);
    // Before the list arrives, nothing is on TorBox.
    expect(matchesFilters(onTorbox)(dune)).toBe(false);
    expect([dune, aot].map(matchesFilters(NO_FILTERS, undefined, ready))).toEqual([true, true]);
    expect(activeFilters({ ...onTorbox, formats: ["anime"] })).toBe(2);
    expect(filtersLabel({ ...onTorbox, formats: ["anime"], languages: ["en"] })).toBe("Anime · English · On TorBox");
  });

  test("the public rating floor is separate from your own score", () => {
    const index = factsIndex([{ id: dune.id, genres: [], rating: 8.1 }, { id: aot.id, genres: [], rating: 6.4 }]);
    const seven = { ...NO_FILTERS, rating: 7 };
    expect([dune, aot].map(matchesFilters(seven, index))).toEqual([true, false]);
    expect(matchesFilters({ ...seven, score: "unscored" }, index)(dune)).toBe(false);
    expect(filtersLabel({ ...seven, score: "high" })).toBe("Rated 7+ · Scored 8 and up");
  });
});
