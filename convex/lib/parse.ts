export type SourceInfo = {
  addon: string;
  cached: boolean;
  resolution?: string;
  quality?: string;
  codec?: string;
  hdr: string[];
  audio: string[];
  channels?: string;
  seeders?: number;
  languages: string[];
  size?: number;
  bitrate?: number;
  filename?: string;
  indexer?: string;
};

const first = (text: string, pairs: [RegExp, string][]) => pairs.find(([re]) => re.test(text))?.[1];

export function parseSource(
  name: string,
  description: string,
  filename: string | undefined,
  size: number | undefined,
): SourceInfo {
  const text = `${name}\n${description}\n${filename ?? ""}`;

  const resolution = first(text, [
    [/\b(2160p|4k|uhd)\b/i, "2160p"],
    [/\b1440p\b/i, "1440p"],
    [/\b1080p\b/i, "1080p"],
    [/\b720p\b/i, "720p"],
    [/\b(576p|480p|sd)\b/i, "SD"],
  ]);
  const quality = first(text, [
    [/remux/i, "Remux"],
    [/blu-?ray|bdrip|brrip|\bbd\b/i, "BluRay"],
    [/web-?dl/i, "WEB-DL"],
    [/web-?rip/i, "WEBRip"],
    [/\bweb\b/i, "WEB"],
    [/hdtv/i, "HDTV"],
    [/dvd/i, "DVD"],
    [/\b(cam|hdcam|telesync|hdts)\b/i, "CAM"],
  ]);
  const codec = first(text, [
    [/\b(hevc|x265|h\.?265)\b/i, "HEVC"],
    [/\bav1\b/i, "AV1"],
    [/\bvp9\b/i, "VP9"],
    [/\b(avc|x264|h\.?264)\b/i, "H.264"],
  ]);

  const hdr: string[] = [];
  if (/\b(dv|dovi|dolby.?vision)\b/i.test(text)) hdr.push("DV");
  if (/hdr10\+|hdr10plus/i.test(text)) hdr.push("HDR10+");
  else if (/\bhdr(10)?\b/i.test(text)) hdr.push("HDR");

  const audio: string[] = [];
  if (/atmos/i.test(text)) audio.push("Atmos");
  if (/truehd/i.test(text)) audio.push("TrueHD");
  if (/dts-?hd|dts-?x/i.test(text)) audio.push("DTS-HD");
  else if (/\bdts\b/i.test(text)) audio.push("DTS");
  if (/dd\+|ddp|e-?ac-?3/i.test(text)) audio.push("DD+");
  else if (/\b(dd|ac-?3)\b/i.test(text)) audio.push("DD");
  if (audio.length === 0 && /\baac\b/i.test(text)) audio.push("AAC");
  const channels = /\b7\.1\b/.test(text) ? "7.1" : /\b5\.1\b/.test(text) ? "5.1" : undefined;

  const seeders = Number(/👥\s*(\d+)/u.exec(text)?.[1]) || undefined;
  const indexer = /🔍\s*([^|\n🌎📝]+)/u.exec(text)?.[1]?.trim();
  const languages =
    /🌎\s*([^\n📝]+)/u
      .exec(text)?.[1]
      ?.split("|")
      .map((s) => s.trim())
      .filter(Boolean) ?? [];

  let bytes = size;
  if (!bytes) {
    const m = /📦\s*([\d.]+)\s*(TB|GB|MB)/iu.exec(text);
    if (m) bytes = Number(m[1]) * { TB: 1e12, GB: 1e9, MB: 1e6 }[m[2].toUpperCase() as "TB" | "GB" | "MB"];
  }

  const bitrate = Number(/([\d.]+)\s*Mbps/i.exec(text)?.[1]) || undefined;

  const firstLine = name.split("\n")[0] ?? name;
  const addon =
    firstLine
      .replace(/\[[^\]]*\]/g, "")
      .replace(/🔑/gu, "")
      .replace(/\b(2160p|4k|1440p|1080p|720p|576p|480p|sd|uhd)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim() || "Source";

  return {
    addon,
    cached: /⚡/u.test(name),
    resolution,
    quality,
    codec,
    hdr,
    audio,
    channels,
    seeders,
    languages,
    size: bytes,
    bitrate,
    filename,
    indexer,
  };
}

export function parseDuration(value: unknown): number | undefined {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return undefined;
  const parts = value.split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return undefined;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}
