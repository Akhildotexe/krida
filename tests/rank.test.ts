import { describe, expect, test } from "vitest";
import { contextFor, mismatchOf, rankSources, sourceKey } from "../convex/lib/rank";

const listing = (filename: string, { cached = true, size = 2e9, addon = "Addon" } = {}) => ({
  name: `${cached ? "⚡" : ""}${addon} 1080p`,
  description: "",
  filename,
  size,
});

describe("contextFor", () => {
  test("keeps season 0, the specials", () => {
    expect(contextFor("series", "tt123:0:2")).toEqual({ type: "series", season: 0, episode: 2 });
    expect(contextFor("series", "tt123:1:7")).toEqual({ type: "series", season: 1, episode: 7 });
  });

  test("Kitsu ids have an episode and no season", () => {
    expect(contextFor("series", "kitsu:12:7")).toEqual({ type: "series", episode: 7 });
    expect(contextFor("movie", "tt123")).toEqual({ type: "movie" });
  });
});

describe("mismatchOf", () => {
  const kitsu = contextFor("series", "kitsu:12:7");

  test("Kitsu episodes catch other episode numbers either way", () => {
    expect(mismatchOf("Show.S01E08.1080p.mkv", kitsu)).toBe("Episode 8");
    expect(mismatchOf("Show.S01E07.1080p.mkv", kitsu)).toBeUndefined();
    expect(mismatchOf("[Group] Show - 09 [1080p].mkv", kitsu)).toBe("Episode 9");
    expect(mismatchOf("[Group] Show - 05 [1080p].mkv", kitsu)).toBe("Episode 5");
    expect(mismatchOf("[Group] Show - 07 [1080p].mkv", kitsu)).toBeUndefined();
  });

  test("later seasons may count on from the first, so only lower numbers are wrong there", () => {
    const s2 = { type: "series" as const, season: 2, episode: 3 };
    expect(mismatchOf("[Group] Show - 15 [1080p].mkv", s2)).toBeUndefined();
    expect(mismatchOf("[Group] Show - 02 [1080p].mkv", s2)).toBe("Episode 2");
  });

  test("season 0 files are specials and OADs by name, not spin-offs", () => {
    const special = contextFor("series", "tt123:0:2");
    expect(mismatchOf("Show.S00E02.Special.1080p.mkv", special)).toBeUndefined();
    expect(mismatchOf("Show.S00E02.OVA.1080p.mkv", special)).toBeUndefined();
    expect(mismatchOf("Show.S01E02.1080p.mkv", special)).toBe("Season 1");
    expect(mismatchOf("Show.S01E02.Special.1080p.mkv", { type: "series", season: 1, episode: 2 })).toBe("Special");
  });
});

describe("rankSources", () => {
  const ctx = { type: "series" as const, season: 1, episode: 2 };

  test("the same file from MediaFusion and Comet keeps both provider links", () => {
    const items = [
      listing("Dorothy 2026 2160p ÑF WEB DL DDP5.1 MULTi DV HDR H265-XDMovies", { size: 18_459_921_278, addon: "MediaFusion" }),
      listing("Dorothy 2026 2160p NF WEB DL DDP5.1 MULTi DV HDR H265-XDMovies.mkv", { size: 18_459_921_278, addon: "Comet" }),
      listing("Dorothy 2026 2160p NF WEB DL DDP5.1 MULTi DV HDR H265-XDMovies.mkv", { size: 19_000_000_000 }),
    ];
    const { options } = rankSources(items, { type: "movie" });
    expect(options.map(o => o.indices)).toEqual([[0, 1], [2]]);
  });

  test("a merged file plays its cached copy and keeps the others as fallbacks", () => {
    const items = [
      listing("Show.S01E02.1080p.mkv", { cached: false, addon: "First" }),
      listing("Show.S01E03.1080p.mkv"),
      listing("Show.S01E02.1080p.mkv", { cached: true, addon: "Second" }),
      listing("Show.S01E02.1080p.mkv", { cached: false, addon: "Third" }),
    ];
    const { options, pick } = rankSources(items, ctx);
    const merged = options.find((o) => o.filename === "Show.S01E02.1080p.mkv")!;
    expect(merged.cached).toBe(true);
    expect(merged.index).toBe(2);
    expect(merged.indices).toEqual([2, 0, 3]);
    expect(merged.key).toBe(sourceKey(items[2]));
    expect(merged.keys).toEqual([2, 0, 3].map((i) => sourceKey(items[i])));
    expect(pick?.index).toBe(2);
  });

  test("keys follow the file, not its position", () => {
    const a = listing("Show.S01E02.1080p.mkv");
    const b = listing("Show.S01E02.2160p.mkv", { size: 9e9 });
    const before = rankSources([a, b], ctx).options;
    const after = rankSources([b, a], ctx).options;
    expect(after.find((o) => o.key === before[0].key)?.filename).toBe(a.filename);
    expect(sourceKey(a)).not.toBe(sourceKey(b));
  });
});

describe("the screen it plays on", () => {
  const file = (filename: string, resolution: string) => ({ name: `⚡Addon ${resolution}`, description: "", filename, size: 8e9 });
  const hdr4k = file("Movie.2021.2160p.BluRay.HDR.x265.mkv", "2160p");
  const sdr1080 = file("Movie.2021.1080p.BluRay.x264.mkv", "1080p");
  const movie = { type: "movie" as const };
  const picked = (screen?: "sdr" | "hdr") => rankSources([hdr4k, sdr1080], { ...movie, screen }).pick?.filename;

  test("an SDR screen gets an SDR copy over a sharper HDR one, which the browser would show dark", () => {
    expect(picked("sdr")).toBe(sdr1080.filename);
  });

  test("an HDR screen, or one that hasn't said, keeps the sharper HDR file", () => {
    expect(picked("hdr")).toBe(hdr4k.filename);
    expect(picked(undefined)).toBe(hdr4k.filename);
  });

  test("an HDR screen prefers HDR between copies that are otherwise alike", () => {
    const sdr4k = file("Movie.2021.2160p.BluRay.x265.mkv", "2160p");
    expect(rankSources([sdr4k, hdr4k], { ...movie, screen: "hdr" }).pick?.filename).toBe(hdr4k.filename);
    expect(rankSources([hdr4k, sdr4k], { ...movie, screen: "sdr" }).pick?.filename).toBe(sdr4k.filename);
  });

  test("HLG counts as HDR", () => {
    const [hlg] = rankSources([file("Show.S01E01.2160p.iP.WEB-DL.HLG.HEVC.mkv", "2160p")], movie).options;
    expect(hlg.hdr).toEqual(["HLG"]);
  });
});

describe("Samsung AVPlay", () => {
  const movie = { type: "movie" as const, screen: "samsung" as const };
  test("a compatible HD original beats a 4K file likely to force conversion", () => {
    const file = (tags: string) => ({ name: "⚡Addon", description: "📦 12 GB (16 Mbps)", filename: `Film.${tags}.mkv` });
    const hd = file("1080p.WEB-DL.H264.AAC");
    for (const tag of ["DV.DDP.Atmos", "HDR10.TrueHD.Atmos", "HDR.DTS-HD"]) {
      const disc = file("2160p.BluRay.REMUX." + tag);
      expect(rankSources([disc, hd], movie).pick?.filename).toBe(hd.filename);
      expect(rankSources([disc], movie).pick?.filename).toBe(disc.filename);
    }
  });
  const pick = (...tags: string[]) => rankSources(tags.map(tag => ({
    name: "⚡Addon 2160p", description: "📦 16 GB (18 Mbps)", filename: `Movie.2160p.WEB-DL.${tag}.mkv`,
  })), movie).pick?.filename;

  test("prefers an HDR10 base to Dolby Vision alone, including hybrid files", () => {
    expect(pick("DV.DDP.Atmos", "DV.HDR10+.DDP")).toBe("Movie.2160p.WEB-DL.DV.HDR10+.DDP.mkv");
    expect(pick("DV.HEVC", "HEVC")).toBe("Movie.2160p.WEB-DL.HEVC.mkv");
  });

  test("prefers Dolby Digital Plus Atmos over stereo, TrueHD Atmos and DTS", () => {
    expect(pick("HDR.AAC", "HDR.TrueHD.Atmos", "HDR.DTS-HD", "HDR.DDP5.1.Atmos")).toBe("Movie.2160p.WEB-DL.HDR.DDP5.1.Atmos.mkv");
    expect(pick("HDR.TrueHD.Atmos", "HDR.AAC")).toBe("Movie.2160p.WEB-DL.HDR.AAC.mkv");
    expect(pick("HDR.TrueHD.Atmos.DDP", "HDR.DDP.Atmos")).toBe("Movie.2160p.WEB-DL.HDR.DDP.Atmos.mkv");
  });
});

describe("Krida for Windows, which plays the original file", () => {
  const file = (filename: string, description: string) => ({ name: "⚡Addon 2160p", description, filename, size: undefined });
  const remux = file("Movie.2021.2160p.UHD.BluRay.REMUX.DV.HDR.HEVC.TrueHD.Atmos.mkv", "📦 58 GB (55 Mbps)");
  const encode = file("Movie.2021.2160p.WEB-DL.DDP5.1.HDR.x265.mkv", "📦 16 GB (18 Mbps)");
  const heavy = file("Movie.2021.2160p.UHD.BluRay.REMUX.DV.HDR.HEVC.TrueHD.Atmos.HEAVY.mkv", "📦 80 GB (75 Mbps)");
  const movie = { type: "movie" as const };
  const picked = (screen: "sdr" | "hdr" | "app", items = [encode, remux]) => rankSources(items, { ...movie, screen }).pick?.filename;

  test("the app gets the Dolby Vision remux the browser would struggle to convert", () => {
    expect(picked("app")).toBe(remux.filename);
    expect(picked("hdr")).toBe(encode.filename);
    expect(picked("sdr")).toBe(encode.filename);
  });

  test("in the app a file is as fast as the connection, not the conversion", () => {
    const [r, e] = rankSources([remux, encode], { ...movie, screen: "app" }).options;
    expect([r.speed, e.speed]).toEqual(["smooth", "smooth"]);
    expect(rankSources([remux], { ...movie, screen: "hdr" }).options[0].speed).toBe("buffer");
  });

  test("a file over 60 Mbps may buffer in the app, so a lighter remux wins", () => {
    expect(rankSources([heavy], { ...movie, screen: "app" }).options[0].speed).toBe("buffer");
    expect(picked("app", [heavy, remux])).toBe(remux.filename);
  });

  test("Dolby Vision alone costs nothing in the app, which reads its color data", () => {
    const dvOnly = file("Movie.2021.2160p.WEB-DL.DV.HEVC.mkv", "📦 16 GB (18 Mbps)");
    const hdr10 = file("Movie.2021.2160p.WEB-DL.HDR.HEVC.mkv", "📦 16 GB (18 Mbps)");
    expect(picked("app", [dvOnly, hdr10])).toBe(dvOnly.filename);
    expect(picked("hdr", [dvOnly, hdr10])).toBe(hdr10.filename);
  });

  test("your audio language still comes before picture", () => {
    const italian = file("Movie.2021.2160p.UHD.BluRay.REMUX.DV.HDR.HEVC.TrueHD.Atmos.ITA.mkv", "🌎 Italian\n📦 58 GB (55 Mbps)");
    const english = file("Movie.2021.2160p.WEB-DL.DDP5.1.HDR.x265.ENG.mkv", "🌎 English\n📦 16 GB (18 Mbps)");
    expect(rankSources([italian, english], { ...movie, screen: "app", audioLang: "eng" }).pick?.filename).toBe(english.filename);
  });
});

describe("a file naming another show", () => {
  // Monster (2004), episode 1, as TMDB names it. Comet searches by name, so its list was mostly other shows
  // (December 2026), and Play picked Monster: The Ed Gein Story.
  const monster = {
    ...contextFor("series", "tt0434706:1:1"),
    name: "Monster",
    names: ["Monster", "MONSTER", "モンスター", "Naoki Urasawa's Monster"],
    year: "2004",
  };

  test("other shows with the name in theirs are marked", () => {
    for (const file of [
      "Monster.The.Ed.Gein.Story.S01E01.2160p.NF.WEB-DL.HDR.MULTi[Ben The Men].mp4",
      "Re.Monster.S01E01.1080p.BluRay.Dual-Audio.Opus.2.0.x265-ZeroBuild.mkv",
      "Monarch.Legacy.of.Monsters.S01E01.2160p.HDR.mkv",
      "Dahmer - S01E01 - Bad Meat.mkv",
      "[Gecko] Monster Eater - S01E01 [CTHP.WEB-DL 1080P AVC, AAC, M-SUB][B706C303].mkv",
      "Monster High_S01E01_The Monstering.mkv",
      "[Judas] Watashi wo Tabetai - S01E01v2.mkv",
      "The Gilgo Beach Killer House of Secrets S01E01 Monster Among Us 2160p AMZN WEB-DL DDP5 1 H 265-RAWR.mkv",
    ])
      expect(mismatchOf(file, monster)).toBe("Another show");
  });

  test("the same name from another year is another show", () => {
    expect(mismatchOf("Monster (2022) - S01E01 - Bad Meat (1080p NF WEB-DL x265 Ghost).mkv", monster)).toBe("Another show");
    expect(mismatchOf("Monster.2017.S01E01.1080p.AMZN.WEB-DL.DDP2.0.H.264-NTb.mkv", monster)).toBe("Another show");
    expect(mismatchOf("Monster 2022 S01 DUAL 1080p WEBRip Spa Eng", monster)).toBe("Another show");
  });

  test("the show's own files pass, however they're named", () => {
    for (const file of [
      "Monster - S01E01 - Herr Dr. Tenma - 1080p BluRay REMUX AVC [German DTS-HDMA 5.1 + Japanese DTS-HDMA 2.0 + English DD 2.0] - B00BA.mkv",
      "Monster (2004) - S01E01 - Herr Dr. Tenma [Bluray-720p][Opus 2.0][AV1]-BlackRabbit.mkv",
      "[TACHiKEN] Monster - 01 - Herr Dr. Tenma (BDRip 1920x1080p x264 FLAC) [8B9A64C1].mkv",
      "Monster.2004.S01E01.Herr.Dr.Tenma.1080p.BluRay.DUAL.FLAC.2.0.x264-Kitsune.mkv",
      "[hugoCC] MONSTER(2004) - Ep - 01 [1080P][Ai].mkv",
      "Monster -Part01.E01- Herr Dr. Tenma.mp4",
      "[CBM]_Monster_-_01_-_Herr_Dr._Tenma_[5CBB3C92].mkv",
      "Naoki.Urasawas.Monster.S01E01.1080p.mkv",
    ])
      expect(mismatchOf(file, monster)).toBeUndefined();
  });

  test("a file that names no show could be this one", () => {
    expect(mismatchOf("S01E01-The Centaur of the Arena.mkv", monster)).toBeUndefined();
    expect(mismatchOf("Monster - Chapter 74 - The Real Monster.mkv", monster)).toBeUndefined();
  });

  test("other names, a country, a cut, a site, a second name in brackets", () => {
    const titan = { ...contextFor("series", "tt2560140:2:3"), names: ["Attack on Titan", "Shingeki no Kyojin", "Attack on Titan: The Final Season"], year: "2013" };
    expect(mismatchOf("[Moozzi2] Shingeki no Kyojin S2 - 03 [ 28 ] (BD 3840x2160 x265-10Bit Flac).mkv", titan)).toBeUndefined();
    expect(mismatchOf("www.Torrenting.com - Attack.on.Titan.S02E03.DUBBED.1080p.HEVC.x265-MeGusta.mkv", titan)).toBeUndefined();
    expect(mismatchOf("Ataque a los Titanes (Attack on Titan) S02E03 Hacia el sudoeste.mkv", titan)).toBeUndefined();
    expect(mismatchOf("Shingeki No Kyojin (L'Attaque des Titans) (2013) S02E03 MULTi VFF 1080p.mkv", titan)).toBeUndefined();
    const office = { ...contextFor("series", "tt0386676:2:4"), names: ["The Office", "The Office (US)"], year: "2005" };
    expect(mismatchOf("The.Office.US.S02E04.1080p.BluRay.REMUX.AVC.DTS-HD.MA.5.1-NOGRP.mkv", office)).toBeUndefined();
    expect(mismatchOf("The.Office.Extended.Cut.S02E04.Fire.720p.10bit.WEBRip.x265-budgetbits.mkv", office)).toBeUndefined();
    expect(mismatchOf("The.Office.Movers.S02E04.1080p.HEVC.x265-MeGusta.mkv", office)).toBe("Another show");
    const frieren = { ...contextFor("series", "tt22248376:1:5"), names: ["Frieren: Beyond Journey's End"], year: "2023" };
    expect(mismatchOf("Frieren.Beyond.Journey`s.End.S01E05.Phantoms.of.the.Dead.1080p.BluRay.REMUX.mkv", frieren)).toBeUndefined();
    expect(mismatchOf("Frieren.S01E05.1080p.WEB.mkv", frieren)).toBeUndefined();
  });

  test("without the show's names, nothing is ruled out by name", () => {
    const { names: _names, year: _year, ...nameOnly } = monster;
    expect(mismatchOf("Monster.The.Ed.Gein.Story.S01E01.2160p.NF.WEB-DL.HDR.MULTi[Ben The Men].mp4", nameOnly)).toBeUndefined();
  });

  test("Play picks the show's own file over another show's sharper one", () => {
    const items = [
      { name: "⚡Comet 2160p", description: "", filename: "Monster.The.Ed.Gein.Story.S01E01.2160p.NF.WEB-DL.HDR.MULTi[Ben The Men].mp4", size: 9e9 },
      { name: "⚡Comet 1080p", description: "", filename: "Monster - S01E01 - Herr Dr. Tenma - 1080p BluRay REMUX AVC - B00BA.mkv", size: 6e9 },
    ];
    expect(rankSources(items, { ...monster, screen: "hdr" }).pick?.filename).toBe(items[1].filename);
  });
});
