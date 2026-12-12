import { expect, test } from "vitest";
import { samsungAudio } from "../src/features/player/samsungVideo";

test("Samsung keeps the chosen dub and prefers a compatible Atmos mix to TrueHD or commentary", () => {
  const tracks = [
    { language: "eng", codec: "truehd", channels: 8 },
    { language: "eng", codec: "eac3", channels: 6, title: "Commentary" },
    { language: "jpn", codec: "aac", channels: 2 },
    { language: "eng", codec: "ac3", channels: 6 },
    { language: "eng", codec: "eac3", channels: 6, title: "Atmos" },
  ];
  expect(samsungAudio(tracks, 0)).toBe(4);
  expect(samsungAudio(tracks, 2)).toBe(2);
  expect(samsungAudio(tracks.slice(0, 4), 0)).toBe(3);
  expect(samsungAudio([{ codec: "aac" }, { codec: "eac3" }], 0)).toBe(0);
});
