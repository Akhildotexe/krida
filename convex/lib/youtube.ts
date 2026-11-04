/*
 * Finding a film's full-length upload on YouTube, for titles with no copy anyone shares (docs/youtube.md). Old Telugu
 * films are often up on their label's own channel (Mango, Sri Balaji, iDream…) long after their torrents died. The
 * rules are here, apart from the calls, so tests can hold them to exact answers.
 */

export type Upload = { videoId: string; title: string; channel: string; minutes: number };

/** Clips, songs, trailers and the like, which run long enough to pass for a film. */
const NOT_THE_FILM = /\b(dub|dubbed|scenes?|songs?|jukebox|trailer|teaser|climax|comedy|review|reaction|explained|making|interview|promo|best of|part[ -]?\d)\b/i;
/** Languages an upload names when it's a dub. A film in one of them, named in another, isn't the original. */
const LANGUAGES: Record<string, string> = {
  te: "telugu", ta: "tamil", hi: "hindi", ml: "malayalam", kn: "kannada", bn: "bengali", mr: "marathi", en: "english",
  ko: "korean", ja: "japanese",
};
/** A full upload runs within this share of the film's own length: some cut the credits, some add a logo. */
const RUNTIME_SLACK = 0.1;

const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 1);

/**
 * The uploads that are the film itself, best first: every word of its name in the title, about its length, not a
 * clip, and not a dub. Ones that name the film's own language come first, then the closest in length.
 */
export function fullUploads(uploads: Upload[], film: { name: string; minutes: number; language?: string }) {
  const name = words(film.name);
  const own = film.language ? LANGUAGES[film.language] : undefined;
  const others = Object.values(LANGUAGES).filter((l) => l !== own);
  return uploads
    .filter((u) => {
      const title = words(u.title);
      if (NOT_THE_FILM.test(u.title) || !name.every((w) => title.includes(w))) return false;
      if (Math.abs(u.minutes - film.minutes) / film.minutes > RUNTIME_SLACK) return false;
      return !others.some((l) => title.includes(l));
    })
    .sort((a, b) => {
      const named = (u: Upload) => (own && words(u.title).includes(own) ? 1 : 0);
      return named(b) - named(a) || Math.abs(a.minutes - film.minutes) - Math.abs(b.minutes - film.minutes);
    });
}

/** "2:34:12" as minutes. */
const minutesOf = (length?: string) => (length ?? "").split(":").map(Number).reduce((total, n) => total * 60 + n, 0) / 60;

/** The videos in a YouTube search answer, in its order. */
export function uploadsIn(answer: unknown): Upload[] {
  const out: Upload[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const video = (node as { videoRenderer?: VideoRenderer }).videoRenderer;
    if (video) {
      if (video.videoId && video.lengthText?.simpleText)
        out.push({
          videoId: video.videoId,
          title: video.title?.runs?.map((r) => r.text).join("") ?? "",
          channel: video.ownerText?.runs?.[0]?.text ?? "",
          minutes: minutesOf(video.lengthText.simpleText),
        });
      return;
    }
    for (const value of Object.values(node)) walk(value);
  };
  walk(answer);
  return out;
}

type VideoRenderer = {
  videoId?: string;
  title?: { runs?: { text: string }[] };
  ownerText?: { runs?: { text: string }[] };
  lengthText?: { simpleText?: string };
};

/**
 * YouTube's search, as its own web page asks it: no key and no daily quota, which the Data API's 100 searches a day
 * wouldn't cover. If YouTube changes it, the search finds nothing and the title page shows no YouTube button.
 */
export async function searchYouTube(query: string): Promise<Upload[]> {
  const response = await fetch("https://www.youtube.com/youtubei/v1/search?prettyPrint=false", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ context: { client: { clientName: "WEB", clientVersion: "2.20251101.00.00", hl: "en", gl: "IN" } }, query }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`YouTube search answered ${response.status}`);
  return uploadsIn(await response.json());
}

/** Whether YouTube lets the video play outside YouTube: its oEmbed answers 401 when the uploader turned that off. */
export async function embeddable(videoId: string) {
  const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  return response.ok;
}
