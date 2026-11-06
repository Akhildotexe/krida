#!/usr/bin/env node
// Gets Kausthubh's own video files onto TorBox, so Krida can stream them.
//
// A link TorBox can fetch itself (Google Drive, Mega, GoFile and ~150 other hosts) goes straight to TorBox. Any other
// link, or one TorBox got no video from (Drive's download limit), is relayed: this Mac downloads it, uploads it to
// GoFile (which TorBox can fetch), and deletes both copies once TorBox has the file. A file that fits on disk is
// downloaded first (resumable, and the next download runs while it uploads); one that doesn't is streamed from the
// site into GoFile without touching the disk.
//
// It runs unattended: stalled transfers are cut off, failures are retried for about a day, and a site that signed the
// window out waits for `krida-files session` instead of failing.
//
//   krida-files add <link>... [--name "Title.mkv"]   queue links, or a public Drive folder (each video in it)
//   krida-files status                              what's queued, moving and done
//   krida-files retry <id> | forget <id>            try a failed item again | drop it from the list
//   krida-files session                             download as the sign-in window (Chrome, profile browser/)
//   krida-files run                                 the job itself (LaunchAgent box.krida-files)
//
// Runs on the Mac mini from the main checkout (LaunchAgent box.krida-files, ~/box/jobs/krida-files/run.sh). Its state
// lives in ~/box/jobs/krida-files: ledger.json (written only by the job), inbox/ (where the commands leave requests),
// staging/ (downloads), cookies.txt and user-agent (the sign-in window's session), browser/ (that window's profile).
// Docs: docs/my-files.md.

import { spawn, spawnSync, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = process.env.KRIDA_FILES_HOME ?? path.join(os.homedir(), "box/jobs/krida-files");
const LEDGER = path.join(HOME, "ledger.json");
const INBOX = path.join(HOME, "inbox");
const STAGING = path.join(HOME, "staging");
const COOKIES = path.join(HOME, "cookies.txt");
const AGENT = path.join(HOME, "user-agent");
const API = "https://api.torbox.app/v1/api";
const GIB = 1024 ** 3;

/** Disk the Mac keeps free for everything else it runs (each emulator copy alone takes ~4 GB). */
const RESERVE = Number(process.env.KRIDA_FILES_RESERVE_GB ?? 15) * GIB;
/** Downloads to disk at once: two fill the home line; more only split it. */
const MAX_DOWNLOADS = 2;
/** Downloads stop running ahead once this much waits to be uploaded: uploads are the bottleneck, so more waiting on
 * disk gains nothing and takes space the Mac's other work needs. */
const BACKLOG = 12 * GIB;
/** Uploads (and streams, which are uploads) at once. GoFile takes one upload at ~29 Mbps of the line's ~68 (measured
 * November 2026), so two fill it. */
const MAX_UPLOADS = 2;
/** Items waiting on TorBox at once; past this TorBox queues them anyway. */
const MAX_FETCHING = 8;
/** Quick tries (5, 10, 15 min apart) before retries slow to hourly; past ATTEMPTS_LIMIT (about a day) it's failed. */
const QUICK_ATTEMPTS = 4;
const ATTEMPTS_LIMIT = 28;
/** A step running this long is stuck: it's stopped and tried again. */
const STEP_LIMIT_MS = 12 * 60 * 60_000;
/** curl gives up on a transfer slower than 20 kB/s for 5 minutes, so a stalled one is retried rather than waited on. */
const STALL = ["--speed-limit", "20000", "--speed-time", "300"];
/** TorBox stuck at the same progress this long counts as a failed fetch. */
const STALL_MS = 3 * 60 * 60_000;

const now = () => Date.now();
const log = (item, message) => console.log(`${new Date().toISOString()} ${item ? `[${item.id}] ` : ""}${message}`);
const fmt = (bytes) => (bytes == null ? "?" : bytes >= GIB ? `${(bytes / GIB).toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(0)} MB`);

// ---------- ledger ----------

function readLedger() {
  try {
    return JSON.parse(fs.readFileSync(LEDGER, "utf8"));
  } catch {
    return { next: 1, items: [] };
  }
}

function writeLedger(ledger) {
  fs.writeFileSync(`${LEDGER}.tmp`, JSON.stringify(ledger, null, 2));
  fs.renameSync(`${LEDGER}.tmp`, LEDGER);
}

function set(item, changes) {
  Object.assign(item, changes, { updatedAt: now() });
}

// ---------- TorBox and GoFile ----------

const torboxKey = () => execFileSync("security", ["find-generic-password", "-a", "dabot", "-s", "krida-torbox", "-w"]).toString().trim();

async function torbox(pathname, init = {}) {
  const res = await fetch(`${API}${pathname}`, { ...init, headers: { authorization: `Bearer ${torboxKey()}`, ...init.headers } });
  const body = await res.json().catch(() => null);
  return { ok: res.ok && body?.success === true, status: res.status, error: body?.error, detail: body?.detail, data: body?.data };
}

/**
 * TorBox takes 60 new web downloads an hour ("60 per 1 hour", found November 2026). The job keeps under that by its own
 * count, which outlives restarts (ledger.adds), and an answer of the limit pauses every add for 10 minutes. Either
 * way the answer is `limited`, which waits without counting as a failed try.
 */
const ADDS_PER_HOUR = 55;
let adds = [];
let addsPausedUntil = 0;

async function addToTorbox(link, name) {
  adds = adds.filter((at) => now() - at < 3_600_000);
  if (adds.length >= ADDS_PER_HOUR || now() < addsPausedUntil) return { ok: false, limited: true };
  adds.push(now());
  const form = new FormData();
  form.set("link", link);
  if (name) form.set("name", name);
  const res = await torbox("/webdl/createwebdownload", { method: "POST", body: form });
  if (!res.ok && (res.status === 429 || /per \d+ hour|rate limit|too many/i.test(`${res.error} ${res.detail}`))) {
    addsPausedUntil = now() + 10 * 60_000;
    log(null, `TorBox's limit on new downloads: ${res.detail ?? res.status}; adding again in 10 min`);
    return { ...res, limited: true };
  }
  return res;
}

const LIMITED = "waiting for TorBox's limit of 60 new downloads an hour";

function dropFromTorbox(id) {
  return torbox("/webdl/controlwebdownload", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ webdl_id: id, operation: "delete" }),
  });
}

async function deleteGofile(gofile) {
  const res = await fetch("https://api.gofile.io/contents", {
    method: "DELETE",
    headers: { authorization: `Bearer ${gofile.guestToken}`, "content-type": "application/json" },
    body: JSON.stringify({ contentsId: gofile.folderId }),
  }).catch(() => null);
  return res?.ok ?? false;
}

// ---------- links and disk ----------

/**
 * A Drive file's real download. Drive limits how often a shared file is downloaded ("Quota exceeded", for up to a
 * day), and TorBox's tries use that up; signed in as its owner (the sign-in window's Google session) the limit doesn't
 * apply. A big file first gets a "can't scan this for viruses" page, whose form holds the link with a short-lived token.
 */
function downloadUrl(url) {
  const id = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:.*&)?id=)([\w-]+)/)?.[1];
  if (!id) return url;
  const direct = `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  const page = execFileSync("curl", ["-sL", "-m", "60", ...asBrowser(), "-r", "0-65535", direct], { encoding: "latin1" });
  if (!page.includes('id="download-form"')) return direct;
  const fields = [...page.matchAll(/<input type="hidden" name="(\w+)" value="([^"]*)"/g)].map(([, k, v]) => `${k}=${encodeURIComponent(v)}`);
  return `https://drive.usercontent.google.com/download?${fields.join("&")}`;
}

/** Status, size, type and name of what a link serves, following redirects, without downloading it. */
function probe(url) {
  // The first byte, not a HEAD: Drive answers HEAD with an empty web page (November 2026). A site that ignores the
  // range would send the whole file, so curl gives up on anything over a megabyte; the headers are read either way.
  const run = spawnSync("curl", ["-sL", "-m", "60", ...asBrowser(), "-r", "0-0", "--max-filesize", "1048576", "-D", "-", "-o", "/dev/null", url], { encoding: "utf8" });
  if (run.error || (run.status !== 0 && run.status !== 63)) throw new Error(run.stderr?.trim() || `curl ${run.status}`);
  const last = run.stdout.split(/\r?\n\r?\n/).filter((block) => /^HTTP\//.test(block.trim())).pop() ?? "";
  const header = (name) => last.match(new RegExp(`^${name}:\\s*(.+)$`, "im"))?.[1].trim();
  const length = Number(header("content-range")?.match(/\/(\d+)$/)?.[1] ?? header("content-length"));
  const disposition = header("content-disposition") ?? "";
  const named = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1] ?? disposition.match(/filename="?([^";]+)"?/i)?.[1];
  return {
    status: Number(last.match(/^HTTP\/[\d.]+ (\d+)/)?.[1]) || 0,
    size: length > 0 ? length : undefined,
    type: header("content-type") ?? "",
    // Sites encode spaces in the name as "+" as often as "%20".
    name: named ? decoded(named.replace(/\+/g, " ")) : undefined,
  };
}

/**
 * curl dressed as the sign-in window (`krida-files session`): its cookies and its user agent, so a site that wants an
 * account (EPorner's legal age check) serves the file. Without a session, a plain browser user agent.
 */
function asBrowser() {
  const agent = fs.existsSync(AGENT) ? fs.readFileSync(AGENT, "utf8").trim() : "Mozilla/5.0";
  return ["-A", agent, ...(fs.existsSync(COOKIES) ? ["-b", COOKIES] : [])];
}

/** Saves the sign-in window's cookies and user agent for the downloads (Chrome on port 9333, profile in browser/). */
async function saveSession() {
  const version = await fetch("http://127.0.0.1:9333/json/version").then((r) => r.json()).catch(() => null);
  if (!version) return console.log("The sign-in window isn't open. Start it with:\n  open -na \"Google Chrome\" --args --user-data-dir=" + path.join(HOME, "browser") + " --remote-debugging-port=9333");
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  const { result } = await new Promise((resolve) => {
    ws.addEventListener("message", (e) => resolve(JSON.parse(e.data)));
    ws.send(JSON.stringify({ id: 1, method: "Storage.getCookies" }));
  });
  ws.close();
  // curl's cookie file format: domain, subdomains too, path, https only, expiry, name, value.
  const lines = result.cookies.map((c) =>
    [c.domain, c.domain.startsWith(".") ? "TRUE" : "FALSE", c.path, c.secure ? "TRUE" : "FALSE", Math.max(0, Math.round(c.expires)), c.name, c.value].join("\t"),
  );
  fs.writeFileSync(COOKIES, `# Netscape HTTP Cookie File\n${lines.join("\n")}\n`, { mode: 0o600 });
  fs.writeFileSync(AGENT, version["User-Agent"]);
  const sites = [...new Set(result.cookies.map((c) => c.domain.replace(/^\.|^www\./, "")))];
  console.log(`Saved ${lines.length} cookies (${sites.join(", ")}). Downloads now go as the sign-in window.`);
}

/** A name as sites encode it, or as it is when it only looks encoded ("D%@m" has a % that encodes nothing). */
function decoded(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function nameFrom(url) {
  const last = decoded(new URL(url).pathname.split("/").filter(Boolean).pop() ?? "");
  return /\.\w{2,4}$/.test(last) ? last : undefined;
}

function freeBytes() {
  const s = fs.statfsSync(STAGING);
  return s.bavail * s.bsize;
}

const sizeOnDisk = (file) => (file && fs.existsSync(file) ? fs.statSync(file).size : 0);

// ---------- the job ----------

const running = new Map(); // item id -> what's doing its current step, with kill()
const slots = (ledger) => ({
  downloads: MAX_DOWNLOADS - ledger.items.filter((i) => i.state === "downloading").length,
  uploads: MAX_UPLOADS - ledger.items.filter((i) => i.state === "uploading" || i.state === "streaming" || i.keep === "uploading").length,
  fetching: MAX_FETCHING - ledger.items.filter((i) => i.state === "fetching").length,
});

/** New links and commands left by `add`, `retry` and `forget`. */
function ingest(ledger) {
  for (const file of fs.readdirSync(INBOX).sort()) {
    const full = path.join(INBOX, file);
    const request = JSON.parse(fs.readFileSync(full, "utf8"));
    fs.unlinkSync(full);
    if (request.forget) {
      const item = ledger.items.find((i) => i.id === request.forget);
      if (!item) continue;
      running.get(item.id)?.kill();
      if (item.local) fs.rmSync(item.local, { force: true });
      if (item.gofile && !item.gofile.deleted) deleteGofile(item.gofile);
      ledger.items = ledger.items.filter((i) => i !== item);
      log(item, "forgotten (anything already on TorBox stays there)");
      continue;
    }
    if (request.retry) {
      const item = ledger.items.find((i) => i.id === request.retry);
      if (item?.state === "failed" || item?.state === "queued") set(item, { state: "queued", attempts: 0, error: undefined, waitUntil: undefined, signIn: undefined, note: undefined });
      if (item) log(item, "trying again");
      continue;
    }
    if (ledger.items.some((i) => i.url === request.url)) {
      log(null, `already on the list: ${request.url}`);
      continue;
    }
    const item = { id: `f${ledger.next++}`, url: request.url, name: request.name, state: "queued", attempts: 0, addedAt: now(), updatedAt: now() };
    ledger.items.push(item);
    log(item, `queued ${item.url}`);
  }
}

/** A step went wrong: try again later from `retryState`, soon at first, then hourly, until about a day has passed. */
function trouble(item, message, retryState = "queued") {
  item.attempts += 1;
  if (item.attempts >= ATTEMPTS_LIMIT) {
    set(item, { state: "failed", error: message });
    log(item, `failed after ${item.attempts} tries: ${message}`);
  } else {
    const minutes = item.attempts < QUICK_ATTEMPTS ? item.attempts * 5 : 60;
    set(item, { state: retryState, error: message, waitUntil: now() + minutes * 60_000 });
    log(item, `${message}; trying again in ${minutes} min`);
  }
}

const later = (item, note, ms = 60_000) => set(item, { state: "queued", note, waitUntil: now() + ms });

const VIDEO_NAME = /\.(mkv|mp4|webm|mov|avi|m4v|ts)$/i;

/** A public Drive folder's videos, subfolders included, from Drive's embeddable folder view (no sign-in needed). */
async function driveFolderVideos(folderId, seen = new Set()) {
  if (seen.has(folderId)) return [];
  seen.add(folderId);
  const page = await fetch(`https://drive.google.com/embeddedfolderview?id=${folderId}`).then((r) => r.text());
  const videos = [];
  for (const [, href, title] of page.matchAll(/class="flip-entry".*?<a href="([^"]+)".*?<div class="flip-entry-title">(.*?)<\/div>/gs)) {
    const name = title.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
    const sub = href.match(/\/drive\/folders\/([\w-]+)/)?.[1];
    const file = href.match(/\/file\/d\/([\w-]+)/)?.[1];
    if (sub) videos.push(...(await driveFolderVideos(sub, seen)));
    else if (file && VIDEO_NAME.test(name)) videos.push({ url: `https://drive.google.com/file/d/${file}/view`, name });
  }
  return videos;
}

/** TorBox takes no Drive folders, so a folder becomes one item per video in it. */
async function openFolder(item, ledger, folderId) {
  const videos = await driveFolderVideos(folderId);
  const fresh = videos.filter((v) => !ledger.items.some((i) => i.url === v.url));
  for (const video of fresh) {
    const added = { id: `f${ledger.next++}`, url: video.url, name: video.name, state: "queued", attempts: 0, addedAt: now(), updatedAt: now() };
    ledger.items.push(added);
    log(added, `queued ${video.name} from folder ${item.id}`);
  }
  set(item, { state: "opened", name: `Drive folder (${videos.length} videos)`, error: undefined, note: undefined });
  log(item, `opened: ${videos.length} videos, ${fresh.length} new`);
}

const DRIVE_LIMIT = "Google's download limit on this Drive file; trying again every 2 hours (it lifts within a day)";

/** Takes a queued item one step: to TorBox on the first try, else to a download or a stream when there's room. */
async function start(item, ledger) {
  const folder = item.url.match(/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)/)?.[1];
  if (folder) return openFolder(item, ledger, folder);
  if (item.route === "copy") return copyInDrive(item);
  const free = slots(ledger);
  // A site TorBox refused once is relayed straight away: asking again would spend one of its 60 adds an hour.
  const host = new URL(item.url).hostname.replace(/^www\./, "");
  if (!item.route && ledger.unsupported?.includes(host)) set(item, { route: "relay" });
  if (item.route !== "relay") {
    if (free.fetching <= 0) return;
    const res = await addToTorbox(item.url, item.name);
    if (res.limited) return set(item, { state: "queued", note: LIMITED, waitUntil: now() + 2 * 60_000 });
    if (res.ok) {
      set(item, { route: "torbox", state: "fetching", torbox: { id: res.data.webdownload_id, since: now() }, error: undefined, note: undefined });
      return log(item, `TorBox is fetching it itself (web download ${res.data.webdownload_id})`);
    }
    // Drive's download limit ("quota exceeded") holds TorBox for up to a day, but not this Mac signed in as the owner.
    if (/quota/i.test(`${res.detail}`)) {
      if (driveReady() && /\/file\/d\//.test(item.url)) {
        set(item, { route: "copy" });
        return copyInDrive(item);
      }
      set(item, { route: "relay" });
      log(item, "Drive's download limit stops TorBox, so this Mac will relay it");
    } else if (res.error !== "UNSUPPORTED_SITE") return trouble(item, `TorBox wouldn't take the link: ${res.detail ?? res.status}`);
    else {
      set(item, { route: "relay" });
      ledger.unsupported = [...new Set([...(ledger.unsupported ?? []), host])];
      log(item, `TorBox can't fetch ${host}, so this Mac will relay it (and every link from there)`);
    }
  }
  if (free.downloads <= 0 && free.uploads <= 0) return;

  let source, info;
  try {
    // A locked Drive file's copy (copyInDrive) is downloaded in its place.
    source = downloadUrl(item.drive?.id ? `https://drive.google.com/file/d/${item.drive.id}/view` : item.url);
    info = probe(source);
  } catch (error) {
    return trouble(item, `couldn't reach the link: ${String(error.message).split("\n")[0]}`);
  }
  if (info.status < 200 || info.status >= 300) return trouble(item, `the link answered ${info.status || "nothing"}`);
  if (/text\/html/i.test(info.type)) {
    // Drive answering a page is its download limit, which holds even signed in and lifts within a day: wait it out
    // without spending tries. (Fetching it in pieces got 192 MB before the limit closed those too, November 2026.)
    if (source.includes("drive.usercontent.google.com"))
      return set(item, { state: "queued", note: DRIVE_LIMIT, signIn: undefined, waitUntil: now() + 2 * 60 * 60_000 });
    // A site the window is signed in to answering a page means the sign-in ran out: wait for a new one.
    const host = new URL(source).hostname.replace(/^www\./, "");
    const signedIn = fs.existsSync(COOKIES) && fs.readFileSync(COOKIES, "utf8").includes(host.split(".").slice(-2).join("."));
    if (!signedIn) return set(item, { state: "failed", error: "the link opens a web page, not a file" });
    return set(item, { state: "queued", note: `${host} wants you signed in again: sign in in the sign-in window, then run krida-files session`, signIn: host, waitUntil: now() + 30 * 60_000 });
  }
  if (item.signIn) set(item, { signIn: undefined, note: undefined });
  set(item, { source, size: info.size, name: item.name ?? info.name ?? nameFrom(source) ?? `${item.id}.mkv` });

  // Disk the other relays will still fill, and disk they hold now that comes back once they've uploaded.
  const relays = ledger.items.filter((i) => i !== item && i.mode === "disk" && i.local);
  const coming = relays.filter((i) => i.state === "downloading").reduce((s, i) => s + Math.max(0, (i.size ?? 0) - sizeOnDisk(i.local)), 0);
  const held = relays.reduce((s, i) => s + sizeOnDisk(i.local), 0);
  const mine = sizeOnDisk(path.join(STAGING, `${item.id}.part`));
  const room = freeBytes() + mine - RESERVE;
  const fitsNow = info.size !== undefined && info.size <= room - coming;
  const fitsEver = info.size !== undefined && info.size <= room + held;

  // Only what still has to reach TorBox holds new downloads back; a file waiting to be kept in Drive (the owner's lowest
  // priority) is held back by the disk reserve alone.
  const backlog = relays.filter((i) => i.state === "downloaded" || i.state === "uploading").reduce((s, i) => s + sizeOnDisk(i.local), 0);
  if (fitsNow && backlog >= BACKLOG) return later(item, `waiting for uploads to catch up (${fmt(backlog)} to go)`);
  if (fitsNow) return free.downloads > 0 ? download(item) : later(item, "waiting for a download slot", 30_000);
  if (fitsEver) return later(item, `waiting for ${fmt(info.size)} of disk`);
  return free.uploads > 0 ? stream(item) : later(item, "too big for the disk; waiting to stream it", 30_000);
}

function download(item) {
  const local = path.join(STAGING, `${item.id}.part`);
  set(item, { state: "downloading", mode: "disk", local, note: undefined, startedAt: now(), doneAtStart: sizeOnDisk(local) });
  log(item, `downloading ${item.name} (${fmt(item.size)}) to disk`);
  const child = spawn("curl", ["-sSL", ...asBrowser(), ...STALL, "-C", "-", "--retry", "5", "--retry-delay", "10", "-o", local, item.source]);
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  running.set(item.id, child);
  child.on("exit", (code) => {
    running.delete(item.id);
    if (item.state !== "downloading") return; // forgotten
    const got = sizeOnDisk(local);
    // A web page in place of the file must not stay: the next try would resume after it, and a file starting with a
    // page comes out the right size but broken. Drive's download limit sends one even after the probe's first byte got
    // through (November 2026).
    if (got > 0 && got < 1024 ** 2 && /^\s*</.test(fs.readFileSync(local, "utf8").slice(0, 64))) {
      fs.rmSync(local, { force: true });
      if (item.source.includes("drive.usercontent.google.com")) return set(item, { state: "queued", note: DRIVE_LIMIT, waitUntil: now() + 2 * 60 * 60_000 });
      return trouble(item, "the site sent a web page instead of the file");
    }
    if (code === 0 && (!item.size || got === item.size)) {
      set(item, { state: "downloaded", size: item.size ?? got, done: got });
      return log(item, `downloaded ${fmt(got)}`);
    }
    // 33: the site can't resume, so the part already here is useless.
    if (code === 33) fs.rmSync(local, { force: true });
    trouble(item, `download stopped at ${fmt(got)} (curl ${code}${stderr ? `: ${stderr.trim()}` : ""})`);
  });
}

/** curl uploading to GoFile: from a file on disk, or (no file) from its stdin. */
function gofileUpload(item, file) {
  const filename = item.name.replace(/[;",]/g, "_");
  const args = file ? ["-sS", ...STALL, "-F", `file=@${file};filename=${filename}`] : ["-sS", ...STALL, "-H", "Transfer-Encoding: chunked", "-F", `file=@-;filename=${filename}`];
  return spawn("curl", [...args, "https://upload.gofile.io/uploadfile"], { stdio: [file ? "ignore" : "pipe", "pipe", "pipe"] });
}

/** When an upload ends: hand GoFile's link to TorBox, or go back a step. */
function whenUploaded(item, child, failState) {
  let out = "";
  let stderr = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (stderr += d));
  child.on("exit", async (code) => {
    running.delete(item.id);
    if (item.state !== "uploading" && item.state !== "streaming") return; // forgotten
    let body = null;
    try {
      body = JSON.parse(out);
    } catch {}
    if (code !== 0 || body?.status !== "ok") {
      return trouble(item, `GoFile upload failed (${body?.status ?? `curl ${code}`}${stderr ? `: ${stderr.trim()}` : ""})`, failState);
    }
    set(item, {
      state: "uploaded",
      gofile: { page: body.data.downloadPage, folderId: body.data.parentFolder, guestToken: body.data.guestToken },
      size: item.size ?? body.data.size,
      done: body.data.size,
      waitUntil: undefined,
    });
    log(item, `on GoFile (${item.gofile.page})`);
  });
}

function sendFromDisk(item) {
  set(item, { state: "uploading", startedAt: now(), via: "gofile" });
  log(item, `uploading ${item.name} to GoFile`);
  const child = gofileUpload(item, item.local);
  running.set(item.id, child);
  whenUploaded(item, child, "downloaded");
}

// ---------- the owner's Drive (rclone remote `gdrive:`, the 5 TB account) ----------
//
// What the Mac relays is kept there once TorBox has it, in vr/<where it came from> (vr/eporner…), using upload time
// TorBox no longer needs. TorBox itself goes through GoFile: in November 2026 it failed on every Drive link, a fresh
// copy included ("Expecting value"). A file from the owner's Drive folder that Google's download limit locks is copied
// inside Google (seconds, none of the home connection) to vr/drive-folder; the copy has a limit of its own, so the Mac
// downloads that and relays it. Those originals are already in vr/, so nothing more is kept for them.

const DRIVE = "gdrive:";

let driveChecked = { at: 0, ok: false };
/** Whether rclone has the owner's Drive, asked again every 10 minutes. */
function driveReady() {
  if (now() - driveChecked.at > 10 * 60_000) {
    let ok = false;
    try {
      ok = execFileSync("rclone", ["listremotes"], { encoding: "utf8" }).split("\n").includes(DRIVE);
    } catch {}
    driveChecked = { at: now(), ok };
  }
  return driveChecked.ok;
}

const rclone = (args) =>
  new Promise((resolve, reject) => {
    const child = spawn("rclone", ["--log-level", "ERROR", ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim().split("\n").pop() || `rclone ${code}`))));
    child.on("error", reject);
  });

/** The Drive folder for an item: vr/ and where it came from (a Drive file's copy goes in vr/drive-folder). */
function driveFolder(item) {
  const host = new URL(item.url).hostname.replace(/^www\./, "");
  if (/(^|\.)google\.com$/.test(host)) return "vr/drive-folder";
  // The site's own name: eporner.com is "eporner", test-videos.co.uk "test-videos".
  const parts = host.split(".");
  const site = parts.length > 2 && parts.at(-1).length === 2 && parts.at(-2).length <= 3 ? parts.at(-3) : parts.at(-2);
  return `vr/${site || "other"}`;
}

const driveName = (item) => item.name.replace(/[\/]/g, "_");

/** Shares a file in the owner's Drive by link, so TorBox can fetch it, and hands that over next. */
async function shareInDrive(item, folder, name) {
  const link = (await rclone(["link", `${DRIVE}${folder}/${name}`])).trim();
  const id = link.match(/id=([\w-]+)/)?.[1];
  if (!id) throw new Error(`Drive gave no link for ${folder}/${name}`);
  set(item, { drive: { id, path: `${folder}/${name}` }, waitUntil: undefined, error: undefined });
}

/** Keeps a relayed file in the owner's Drive once TorBox has it, then frees the disk. */
async function keepInDrive(item) {
  const [folder, name] = [driveFolder(item), driveName(item)];
  // Gone from the disk: a restart between the copy finishing and the job writing it down leaves it in Drive already.
  if (!fs.existsSync(item.local)) {
    set(item, { keep: "checking" });
    const there = await rclone(["lsf", `${DRIVE}${folder}/${name}`]).then((out) => out.trim().length > 0, () => false);
    set(item, { keep: there ? "done" : "lost", drive: there ? { ...item.drive, kept: `${folder}/${name}` } : item.drive });
    delete item.local;
    return log(item, there ? `already kept in Drive as ${folder}/${name}` : "its copy left the disk before it was kept in Drive");
  }
  set(item, { keep: "uploading", keepStartedAt: now() });
  log(item, `keeping it in Drive (${folder})`);
  const child = spawn("rclone", ["--log-level", "ERROR", "copyto", item.local, `${DRIVE}${folder}/${name}`, "--drive-chunk-size", "128M"], { stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  child.stderr.on("data", (d) => (err += d));
  running.set(item.id, child);
  child.on("exit", (code) => {
    running.delete(item.id);
    if (item.keep !== "uploading") return; // forgotten
    if (code !== 0) {
      set(item, { keep: "waiting", keepTries: (item.keepTries ?? 0) + 1, keepWait: now() + 30 * 60_000 });
      return log(item, `couldn't keep it in Drive (${err.trim().split("\n").pop() || `rclone ${code}`}); trying again in 30 min`);
    }
    set(item, { keep: "done", drive: { ...item.drive, kept: `${folder}/${name}` } });
    log(item, `kept in Drive as ${folder}/${name}`);
    fs.rmSync(item.local, { force: true });
    delete item.local;
  });
}

/** A Drive file TorBox can't get for Google's download limit: a copy in the owner's Drive has its own limit. */
async function copyInDrive(item) {
  const id = item.url.match(/\/file\/d\/([\w-]+)/)?.[1];
  if (!id || !driveReady()) return set(item, { route: "relay", state: "queued" });
  const folder = driveFolder(item);
  set(item, { state: "copying", startedAt: now() });
  log(item, `copying it inside Drive to ${folder}`);
  try {
    await rclone(["backend", "copyid", DRIVE, id, `${DRIVE}${folder}/`]);
    await shareInDrive(item, folder, driveName(item));
    // TorBox can't fetch from Drive for now, so this Mac relays the copy.
    set(item, { route: "relay", state: "queued", note: undefined });
    log(item, `copied in Drive as ${folder}/${driveName(item)}; this Mac will relay the copy`);
  } catch (error) {
    set(item, { route: "relay", state: "queued", error: `couldn't copy it in Drive (${error.message}), so this Mac will relay it` });
    log(item, item.error);
  }
}

/** Hands an uploaded item's GoFile link to TorBox. */
async function handOver(item, ledger) {
  if (slots(ledger).fetching <= 0) return;
  const res = await addToTorbox(item.gofile.page, item.name);
  if (res.limited) return set(item, { note: LIMITED, waitUntil: now() + 2 * 60_000 });
  if (!res.ok) return trouble(item, `TorBox wouldn't take the GoFile link: ${res.detail ?? res.status}`, "uploaded");
  set(item, { state: "fetching", torbox: { id: res.data.webdownload_id, since: now() }, error: undefined });
  log(item, `TorBox is fetching it from GoFile (web download ${res.data.webdownload_id})`);
}

/** TorBox's copy is no good: delete it, and relay a host link through this Mac, or hand GoFile's link over again. */
async function fetchFailed(item, web, reason) {
  await dropFromTorbox(web.id);
  if (item.route !== "torbox") return trouble(item, reason, "uploaded");
  set(item, { route: "relay", state: "queued", error: `${reason}, so this Mac will relay it` });
  log(item, item.error);
}

/** Checks every item TorBox is fetching; a finished one becomes ready and its temporary copies are deleted. */
async function followTorbox(ledger) {
  const fetching = ledger.items.filter((i) => i.state === "fetching");
  if (fetching.length === 0) return;
  const res = await torbox("/webdl/mylist?bypass_cache=true");
  if (!res.ok) return log(null, `couldn't read TorBox's list: ${res.detail ?? res.status}`);
  for (const item of fetching) {
    const back = item.route === "torbox" ? "queued" : "uploaded";
    const web = (res.data ?? []).find((w) => w.id === item.torbox.id);
    if (!web) {
      // A new download takes a little while to show up in TorBox's list.
      if (now() - (item.torbox.since ?? 0) > 5 * 60_000) trouble(item, "TorBox dropped the download", back);
      continue;
    }
    const progress = Number(web.progress) || 0;
    if (progress !== item.torbox.progress || !item.torbox.movedAt) item.torbox = { ...item.torbox, progress, movedAt: now() };
    // Finished but still processing (a 50 GB GoFile folder sat a while with no files listed): not done, and not failed.
    if (web.download_finished && !(web.files ?? []).length && !/fail|error/i.test(web.download_state ?? "")) continue;
    if (web.download_finished) {
      // TorBox can "finish" with a host's error page saved as the file (archive.org did, as 170 bytes of HTML).
      // A short clip can be under a megabyte, so a file TorBox calls a video counts from 10 kB.
      const isVideo = (f) =>
        /^video\//.test(f.mimetype ?? "") ? f.size >= 10_000 : f.size >= 1024 ** 2 && !/^text\//.test(f.mimetype ?? "") && VIDEO_NAME.test(f.short_name ?? "");
      const file = [...(web.files ?? [])].filter(isVideo).sort((a, b) => b.size - a.size)[0];
      if (!file) {
        const got = (web.files ?? []).map((f) => `${f.short_name}, ${fmt(f.size)} ${f.mimetype}`).join("; ");
        await fetchFailed(item, web, `TorBox got no video (${got || "no files"})`);
        continue;
      }
      set(item, { state: "ready", name: file.short_name, size: file.size, torbox: { ...item.torbox, fileId: file.id, hash: web.hash }, readyAt: now(), error: undefined });
      log(item, `ready on TorBox: ${item.name} (${fmt(item.size)})`);
      if (item.gofile && !item.gofile.deleted && (await deleteGofile(item.gofile))) item.gofile = { page: item.gofile.page, deleted: true };
      // A relayed file is kept in Drive before the disk lets it go; one copied from the owner's Drive is there already.
      if (item.local && fs.existsSync(item.local) && !item.drive && !/drive\.google\.com/.test(item.url) && driveReady()) set(item, { keep: "waiting" });
      else {
        if (item.local) fs.rmSync(item.local, { force: true });
        delete item.local;
      }
    } else if (/fail|error/i.test(web.download_state ?? "")) {
      await fetchFailed(item, web, `TorBox couldn't fetch it (${web.download_state})`);
    } else if (now() - item.torbox.movedAt > STALL_MS) {
      await dropFromTorbox(web.id);
      trouble(item, `TorBox sat at ${Math.round(progress * 100)}% for 3 hours`, back);
    }
  }
}

/** Every few seconds: take new requests, move each item as far as the limits allow, and follow TorBox. */
async function run() {
  fs.mkdirSync(INBOX, { recursive: true });
  fs.mkdirSync(STAGING, { recursive: true });
  const ledger = readLedger();
  // Steps that were running when the job stopped start over; a download to disk resumes where it was.
  for (const item of ledger.items) {
    if (["downloading", "streaming", "starting", "copying"].includes(item.state)) set(item, { state: "queued" });
    if (item.state === "uploading") set(item, { state: "downloaded" });
    if (item.keep === "uploading" || item.keep === "checking") set(item, { keep: "waiting" });
  }
  adds = ledger.adds ?? [];
  log(null, `started with ${ledger.items.length} items and ${fmt(freeBytes())} free`);
  let lastTorbox = 0;
  for (;;) {
    try {
      ingest(ledger);
      const due = (state) => ledger.items.filter((i) => i.state === state && (!i.waitUntil || i.waitUntil <= now()));
      for (const item of due("uploaded")) await handOver(item, ledger);
      for (const item of due("downloaded")) if (slots(ledger).uploads > 0) sendFromDisk(item);
      // Keeping in Drive takes an upload slot only when TorBox's uploads leave one.
      for (const item of ledger.items.filter((i) => i.keep === "waiting" && (!i.keepWait || i.keepWait <= now()) && i.local))
        if (slots(ledger).uploads > 0 && !ledger.items.some((i) => i.state === "downloaded")) void keepInDrive(item);
      for (const item of due("queued")) {
        set(item, { state: "starting" });
        await start(item, ledger).catch((error) => trouble(item, String(error.message ?? error)));
        if (item.state === "starting") set(item, { state: "queued" });
      }
      if (now() - lastTorbox > 30_000) {
        lastTorbox = now();
        await followTorbox(ledger);
      }
      for (const item of ledger.items) if (item.state === "downloading") item.done = sizeOnDisk(item.local);
      for (const item of ledger.items) {
        if (!running.has(item.id) || now() - (item.startedAt ?? now()) < STEP_LIMIT_MS) continue;
        running.get(item.id).kill();
        log(item, `stopped after ${STEP_LIMIT_MS / 3_600_000} hours ${item.state}`);
      }
      ledger.adds = adds;
      writeLedger(ledger);
    } catch (error) {
      log(null, `pass failed: ${error.stack ?? error}`);
    }
    await new Promise((r) => setTimeout(r, 5_000));
  }
}

// ---------- commands ----------

function request(body) {
  fs.mkdirSync(INBOX, { recursive: true });
  fs.writeFileSync(path.join(INBOX, `${now()}-${Math.random().toString(36).slice(2, 8)}.json`), JSON.stringify(body));
}

function add(args) {
  const at = args.indexOf("--name");
  const name = at >= 0 ? args.splice(at, 2)[1] : undefined;
  const links = args.flatMap((a) => a.split(/\s+/)).filter((a) => /^https?:\/\//.test(a));
  if (links.length === 0) return console.log("Give one or more links (http or https).");
  for (const url of links) request({ url, name: links.length === 1 ? name : undefined });
  console.log(`Queued ${links.length} link${links.length === 1 ? "" : "s"}. \`krida-files status\` shows how they're doing.`);
}

function status() {
  const { items } = readLedger();
  const minutes = (ms) => `${Math.max(1, Math.round(ms / 60_000))} min`;
  const rows = items.map((i) => {
    const moving = ["downloading", "streaming"].includes(i.state) && i.startedAt && i.size && i.done;
    const rate = moving ? (i.done - (i.doneAtStart ?? 0)) / ((now() - i.startedAt) / 1000) : 0;
    const detail = [
      i.state === "fetching" && `TorBox ${Math.round((i.torbox?.progress ?? 0) * 100)}%`,
      moving && `${Math.round((i.done / i.size) * 100)}%`,
      rate > 0 && `${((rate * 8) / 1e6).toFixed(0)} Mbps, ${minutes(((i.size - i.done) / rate) * 1000)} left`,
      i.state === "uploading" && `${minutes(now() - i.startedAt)} so far`,
      i.keep === "waiting" && "waiting to be kept in Drive",
      i.keep === "uploading" && `keeping it in Drive, ${minutes(now() - i.keepStartedAt)} so far`,
      i.keep === "done" && `kept in Drive: ${i.drive.kept}`,
      (i.state === "queued" || i.state === "uploaded") && i.note,
      i.error,
    ].filter(Boolean);
    return `${i.id.padEnd(5)} ${i.state.padEnd(11)} ${fmt(i.size).padStart(8)}  ${(i.name ?? i.url).slice(0, 56).padEnd(56)}  ${detail.join(" · ")}`;
  });
  console.log(rows.length ? rows.join("\n") : "Nothing yet. Add links with `krida-files add <link>`.");
  const signIn = [...new Set(items.filter((i) => i.signIn).map((i) => i.signIn))];
  if (signIn.length) console.log(`\nNEEDS YOU: ${signIn.join(", ")} signed the window out. Sign in again there (dashboard → Desktop), then run krida-files session.`);
  const pending = fs.existsSync(INBOX) ? fs.readdirSync(INBOX).length : 0;
  fs.mkdirSync(STAGING, { recursive: true });
  console.log(`\n${pending ? `${pending} request(s) not picked up yet · ` : ""}${fmt(freeBytes())} free on this Mac (keeps ${fmt(RESERVE)} free)`);
}

const [command, ...rest] = process.argv.slice(2);
if (command === "run") run();
else if (command === "add") add(rest);
else if (command === "retry") request({ retry: rest[0] });
else if (command === "session") saveSession();
else if (command === "forget") request({ forget: rest[0] });
else status();
