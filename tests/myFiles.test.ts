import { describe, expect, test } from "vitest";
import { fileFacts } from "../src/features/files/names";

describe("My files names", () => {
  test("a download site's name loses the site and its id, and keeps the quality", () => {
    expect(fileFacts("EPORNER.COM - [PlzrLLnwW6D] Some Title (2160).mp4")).toEqual({ title: "Some Title", quality: "4K", vr: false });
  });

  test("TorBox's copy of the same name, with brackets and parentheses dropped, reads the same", () => {
    expect(fileFacts("EPORNER.COM - CgvM2A3oOf9 Mia Piper X Hazel Grace VR 2160.mp4")).toEqual({ title: "Mia Piper X Hazel Grace VR", quality: "4K", vr: true });
    expect(fileFacts("EPORNER.COM - bONYlbiSCxA Fifty Shades Of Victoria VR 1080.mp4")).toEqual({ title: "Fifty Shades Of Victoria VR", quality: "1080p", vr: true });
  });

  test("a capitalised first word isn't taken for the site's id", () => {
    expect(fileFacts("EPORNER.COM - Masterpiece Theatre 1440.mp4")).toEqual({ title: "Masterpiece Theatre", quality: "1440p", vr: false });
  });

  test("underscores and pluses are spaces, and studio codes mark VR", () => {
    expect(fileFacts("SpankBang.com_kiwvr+460+3_1080p.mp4")).toEqual({ title: "kiwvr 460 3", quality: "1080p", vr: true });
    expect(fileFacts("kiwvr-454-1.mp4")).toEqual({ title: "kiwvr-454-1", quality: undefined, vr: true });
  });

  test("a plain name stays as it is", () => {
    expect(fileFacts("day-with-your-agent_2026-10-14_23-40-54.mp4")).toEqual({ title: "day-with-your-agent 2026-10-14 23-40-54", quality: undefined, vr: false });
  });
});
