/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";
import { sha256 } from "../convex/lib/auth";
import { fullUploads, uploadsIn, type Upload } from "../convex/lib/youtube";

const upload = (title: string, minutes: number, channel = "Mango Videos"): Upload => ({ videoId: title.slice(0, 11).padEnd(11, "x"), title, channel, minutes });

describe("fullUploads", () => {
  const godavari = { name: "Godavari", minutes: 157, language: "te" };

  test("keeps the film itself: its name, about its length", () => {
    const uploads = [
      upload("Godavari Full Length Movie || Sumanth || Kamalini Mukharjee", 153, "TeluguOne"),
      upload("Godavari Movie Songs Jukebox", 48),
      upload("Godavari Full Movie Part 1", 70),
      upload("Godavari Climax Scene", 12),
      upload("Godavari Trailer", 2),
      upload("Something Else Full Movie", 157),
    ];
    expect(fullUploads(uploads, godavari).map((u) => u.channel)).toEqual(["TeluguOne"]);
  });

  test("drops dubs, and puts uploads that name the film's own language first, then the closest in length", () => {
    const uploads = [
      upload("Khaleja Full Movie", 150),
      upload("Bhadra (Khaleja) Tamil Full Movie | Mahesh Babu", 163),
      upload("Khaleja Hindi Dubbed Full Movie", 163),
      upload("Khaleja Full Movie 4K", 162),
      upload("Khaleja Telugu Full Movie | Mahesh Babu", 160),
    ];
    expect(fullUploads(uploads, { name: "Khaleja", minutes: 163, language: "te" }).map((u) => u.title)).toEqual([
      "Khaleja Telugu Full Movie | Mahesh Babu",
      "Khaleja Full Movie 4K",
      "Khaleja Full Movie",
    ]);
  });

  test("an upload more than a tenth shorter or longer than the film isn't it", () => {
    const uploads = [upload("Hello Telugu Full HD Movie", 115), upload("Hello Telugu Full Movie", 125)];
    expect(fullUploads(uploads, { name: "Hello!", minutes: 131, language: "te" }).map((u) => u.minutes)).toEqual([125]);
  });
});

test("uploadsIn reads the videos out of YouTube's search answer, wherever they sit", () => {
  const answer = {
    contents: {
      sectionListRenderer: {
        contents: [
          { itemSectionRenderer: { contents: [
            { videoRenderer: { videoId: "k_-PvLgr1c0", title: { runs: [{ text: "Godavari Full Length Movie" }] }, ownerText: { runs: [{ text: "TeluguOne" }] }, lengthText: { simpleText: "2:33:30" } } },
            { channelRenderer: { title: { simpleText: "Godavari fans" } } },
            // A live stream has no length: not a film.
            { videoRenderer: { videoId: "live0000000", title: { runs: [{ text: "Godavari live" }] }, ownerText: { runs: [{ text: "Live" }] } } },
          ] } },
        ],
      },
    },
  };
  expect(uploadsIn(answer)).toEqual([{ videoId: "k_-PvLgr1c0", title: "Godavari Full Length Movie", channel: "TeluguOne", minutes: 153.5 }]);
});

describe("Watch on YouTube in a room", () => {
  const media = { type: "movie" as const, imdbId: "tt0813548", videoId: "tt0813548", name: "Godavari" };
  const film = { videoId: "k_-PvLgr1c0", title: "Godavari Full Length Movie", channel: "TeluguOne", minutes: 153.5 };

  async function signedIn() {
    const t = convexTest(schema, import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]));
    const token = "yt-token";
    await t.run(async (ctx) => {
      const profileId = await ctx.db.insert("profiles", {
        name: "YouTube test", hue: 145, passwordHash: "unused", salt: "unused", order: 0, failedAttempts: 0, prefs: { audioLang: "tel", sounds: false },
      });
      await ctx.db.insert("sessions", { profileId, tokenHash: await sha256(token), createdAt: Date.now() });
    });
    return { t, token };
  }

  test("is ready at once, with no TorBox job, and the room says what plays", async () => {
    const { t, token } = await signedIn();
    const roomId = await t.mutation(api.rooms.playYouTube, { token, media, upload: film });
    const room = await t.query(api.rooms.get, { token, roomId });
    expect([room?.status, room?.youtube, room?.stream, room?.playback.action, room?.playback.playing]).toEqual(["ready", film, null, "ready", false]);
    const jobs = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).map((j) => j.name));
    expect(jobs.filter((name) => name.includes("engine"))).toEqual([]);
  });

  test("playing a file in the same room afterwards leaves YouTube behind", async () => {
    const { t, token } = await signedIn();
    const roomId = await t.mutation(api.rooms.playYouTube, { token, media, upload: film });
    await t.mutation(api.rooms.playNow, { token, roomId, media });
    const room = await t.query(api.rooms.get, { token, roomId });
    expect([room?.status, room?.youtube]).toEqual(["preparing", undefined]);
  });

  test("refuses something that isn't a YouTube video id", async () => {
    const { t, token } = await signedIn();
    await expect(t.mutation(api.rooms.playYouTube, { token, media, upload: { ...film, videoId: "../../evil" } })).rejects.toThrow(
      "That isn’t a YouTube video",
    );
  });
});
