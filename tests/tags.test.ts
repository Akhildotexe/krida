import { describe, expect, test } from "vitest";
import { formatTags, parseTags, tagsTitle, thisYear } from "../shared/tags";

describe("search tags", () => {
  test("languages add up instead of the last one winning", () => {
    expect(parseTags("telugu hindi comedy")).toEqual({ languages: ["te", "hi"], genres: ["Comedy"] });
    expect(parseTags("telugu or tamil action movies")).toEqual({ languages: ["te", "ta"], genres: ["Action"], type: "movie" });
    expect(tagsTitle(parseTags("telugu hindi tamil comedy")!)).toBe("Popular Telugu, Hindi or Tamil comedy movies and shows");
  });

  test("two years in a row are a range, in either order", () => {
    expect(parseTags("2015-2020 horror")?.years).toEqual({ from: 2015, to: 2020 });
    expect(parseTags("horror 2020 to 2015")?.years).toEqual({ from: 2015, to: 2020 });
    // A year elsewhere in the query starts again rather than joining up.
    expect(parseTags("2015 horror 2020")?.years).toEqual({ from: 2020, to: 2020 });
    expect(tagsTitle(parseTags("2015-2020 horror movies")!)).toBe("Popular horror movies from 2015 to 2020");
    expect(tagsTitle({ languages: ["ko"], genres: [], years: { from: 2018, to: thisYear() } })).toBe("Popular Korean movies and shows since 2018");
  });

  test("rated 7+ is a lowest rating, and a rating alone isn't a tag search", () => {
    expect(parseTags("telugu thrillers rated 7+")).toEqual({ languages: ["te"], genres: ["Thriller"], rating: 7 });
    expect(parseTags("rated 8")).toBeNull();
    expect(tagsTitle(parseTags("best korean dramas rated 8+")!)).toBe("Best Korean drama movies and shows rated 8+");
  });

  test("every mix reads back as the same tags", () => {
    for (const q of ["best korean thrillers", "90s horror movies", "sci-fi shows", "telugu hindi 2015-2020 action rated 7+", "malayalam crime 1920-1989"]) {
      expect(parseTags(formatTags(parseTags(q)!))).toEqual(parseTags(q));
    }
    expect(formatTags(parseTags("rated 7+ 2015 to 2020 hindi telugu action movies")!)).toBe("2015-2020 hindi telugu action movies rated 7+");
  });

  test("single words still search titles", () => {
    for (const q of ["2012", "1917", "new girl", "christopher nolan"]) expect(parseTags(q)).toBeNull();
  });
});
