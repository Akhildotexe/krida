/*
 * TorBox from Vercel, for reading a film's own file (server/mkv.ts). TorBox's file links carry the account key, so they
 * stay here: the browser gets keyframes, never a link.
 */
import type { Read } from "./mkv.js";

declare const process: { env: Record<string, string | undefined> };

const api = () => process.env.TORBOX_API_URL ?? "https://api.torbox.app/v1/api";

function key() {
  const k = process.env.TORBOX_API_KEY;
  if (!k) throw new Error("TORBOX_API_KEY isn't set");
  return k;
}

async function torbox(path: string) {
  const res = await fetch(`${api()}${path}`, { headers: { authorization: `Bearer ${key()}` } });
  const body = (await res.json().catch(() => null)) as { success?: boolean; data?: unknown } | null;
  if (!res.ok || !body?.success) throw new Error(`TorBox answered ${res.status}`);
  return body.data;
}

// What this instance has looked up lately: which torrent holds a file of a given size, and its link.
const files = new Map<number, { torrentId: number; fileId: number }>();
const links = new Map<number, { url: string; until: number }>();
const LINK_MS = 60 * 60_000;

/**
 * The file in the account's torrents that is exactly `size` bytes. A film's size picks out its file: two different
 * multi-GB files of the same size don't happen. Null when no torrent has it.
 */
async function findFile(size: number) {
  const known = files.get(size);
  if (known) return known;
  for (const bypass of [false, true]) {
    const list = (await torbox(`/torrents/mylist?bypass_cache=${bypass}`)) as { id: number; files?: { id: number; size: number }[] }[];
    for (const t of list ?? []) for (const f of t.files ?? []) files.set(f.size, { torrentId: t.id, fileId: f.id });
    if (files.has(size)) return files.get(size)!;
  }
  return null;
}

/** Reads `from` to `to` (exclusive) of the file that is `size` bytes, or null when the account doesn't have it. */
export async function fileReader(size: number): Promise<Read | null> {
  let link = links.get(size);
  if (!link || link.until < Date.now()) {
    const file = await findFile(size);
    if (!file) return null;
    const url = String(await torbox(`/torrents/requestdl?token=${key()}&torrent_id=${file.torrentId}&file_id=${file.fileId}&zip_link=false&redirect=false`));
    link = { url, until: Date.now() + LINK_MS };
    links.set(size, link);
  }
  const url = link.url;
  return async (from, to) => {
    const end = Math.min(to, size) - 1;
    if (end < from) return new Uint8Array(0);
    const res = await fetch(url, { headers: { range: `bytes=${from}-${end}` } });
    // Anything but the range asked for (a 200 would be the whole film) is stopped and refused.
    if (res.status !== 206) {
      await res.body?.cancel();
      links.delete(size);
      throw new Error(`The file answered ${res.status}`);
    }
    return new Uint8Array(await res.arrayBuffer());
  };
}
