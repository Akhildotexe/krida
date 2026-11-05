// What a file's name says about it. The owner's files come from download sites, so their names carry the site, an id
// and the quality ("EPORNER.COM - [PlzrLLnwW6D] Name (2160).mp4", "SpankBang.com_name+here_4k.mp4").

export type FileFacts = { title: string; quality?: string; vr: boolean };

const QUALITY: [RegExp, string][] = [
  [/\b(4320p?|8k)\b/i, "8K"],
  [/\b(2160p?|4k|uhd)\b/i, "4K"],
  [/\b1440p?\b/i, "1440p"],
  [/\b1080p?\b/i, "1080p"],
  [/\b720p?\b/i, "720p"],
];

// Words VR studios and uploaders put in the name: 180°/360° video, side by side or over-under, and studio codes.
const VR = /\b(vr|180|360|sbs|3dh|kiwvr\d*|vrph\d*|mdvr|vrkm|dsvr)\b|vr\d{2,}|\d{2,}vr\b/i;

// TorBox drops brackets and parentheses from names, so its copy of that one reads "EPORNER.COM - PlzrLLnwW6D Name 2160".
// The site's id is a word of mixed case or digits; a plain capitalised word ("Masterpiece") isn't one.
const SITE = /^[\w-]+\.(com|net|io|org)\s*[-_]\s*/i;
const SITE_ID = /^(\[[^\]]*\]|(?=\w*([0-9]|[a-z][A-Z]))\w{8,14})\s+/;

export function fileFacts(name: string): FileFacts {
  const bare = name.replace(/\.(mkv|mp4|webm|mov|avi|m4v|ts)$/i, "");
  const plain = (SITE.test(bare) ? bare.replace(SITE, "").replace(SITE_ID, "") : bare).replace(/[+_]/g, " ");
  const quality = QUALITY.find(([pattern]) => pattern.test(plain))?.[1];
  const title = plain
    .replace(/\(\s*\d{3,4}p?\s*\)/g, "")
    .replace(/\b(4320|2160|1440|1080|720)\s*$/, "")
    .replace(/\b(4320p|2160p|1440p|1080p|720p|4k|8k)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return { title: title || name, quality, vr: VR.test(plain) };
}
