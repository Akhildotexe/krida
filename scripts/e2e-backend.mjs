// End-to-end backend check: sign in, list sources, prepare a stream, fetch the proxied playlist.
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync(".env.local","utf8").split("\n").filter(l=>l.includes("=")&&!l.startsWith("#")).map(l=>{const i=l.indexOf("=");return [l.slice(0,i).trim(), l.slice(i+1).split("#")[0].trim()]}));
const url = process.env.CONVEX_URL || env.VITE_CONVEX_URL, site = process.env.CONVEX_SITE || env.VITE_CONVEX_SITE_URL;
const c = new ConvexHttpClient(url); const api = anyApi;
const [name, password, type, videoId] = process.argv.slice(2);
const profiles = await c.query(api.profiles.list, {});
const p = profiles.find(x=>x.name===name);
const bad = await c.mutation(api.profiles.signIn, { profileId: p._id, password: "wrong" });
console.log("wrong password ->", bad);
const { token } = await c.mutation(api.profiles.signIn, { profileId: p._id, password });
console.log("signed in", !!token);
let t = Date.now();
const sources = await c.action(api.sources.list, { token, type, videoId });
console.log("sources", sources.length, "in", Date.now()-t, "ms; first:", JSON.stringify(sources[0]));
console.log("leaks url?", JSON.stringify(sources).includes("playback") || JSON.stringify(sources).includes("stremio/"));
t = Date.now();
const imdbId = videoId.split(":")[0];
const roomId = await c.mutation(api.rooms.create, { token, media: { type, imdbId, videoId, name: "test" } });
let room, last;
while (true) {
  room = await c.query(api.rooms.get, { token, roomId });
  if (room.step !== last) { console.log(`  ${((Date.now()-t)/1000).toFixed(1)}s ${room.status} ${room.step ?? ""}`); last = room.step; }
  if (room.status === "ready" || room.status === "error") break;
  await new Promise(r=>setTimeout(r,500));
}
console.log("room", room.status, room.error ?? "", JSON.stringify(room.source), "audios", room.stream?.audios?.map(a=>a.language).join(","), "duration", room.stream?.duration);
if (room.status !== "ready") process.exit(1);
const a = Math.max(0, room.stream.audios.findIndex(x=>x.language==="eng"));
const pl = `${site}/hls/playlist.m3u8?s=${room.stream._id}&a=${a}&t=${token}`;
const res = await fetch(pl); const text = await res.text();
console.log("playlist", res.status, res.headers.get("content-type"), text.split("\n").filter(l=>l&&!l.startsWith("#")).length, "segments; key leaked:", (process.env.TORBOX_API_KEY ? text.includes(process.env.TORBOX_API_KEY) : "set TORBOX_API_KEY to check"));
console.log("first seg:", text.split("\n").find(l=>l&&!l.startsWith("#")).replace(/stream\/[^/]+/,"stream/<pt>"));
const noauth = await fetch(`${site}/hls/playlist.m3u8?s=${room.stream._id}&a=0&t=nope`); console.log("no-auth playlist ->", noauth.status);

await c.mutation(api.rooms.leave, { token, roomId });
await c.mutation(api.profiles.signOut, { token });
