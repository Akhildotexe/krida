/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { sha256 } from "../convex/lib/auth";
import type { Id } from "../convex/_generated/dataModel";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const now = Date.parse("2026-10-07T20:00:00Z");
const MINUTE = 60_000;
const dune = { type: "movie" as const, imdbId: "tt15239678", videoId: "tt15239678", name: "Dune: Part Two" };

/** Kausthubh and Sahir, signed in, and nothing started yet. */
async function friends() {
  const t = convexTest(schema, modules);
  const profile = async (name: string, token: string) =>
    await t.run(async (ctx) => {
      const id = await ctx.db.insert("profiles", {
        name, hue: 145, passwordHash: "unused", salt: "unused", order: 0,
        failedAttempts: 0, prefs: { audioLang: "en", sounds: false },
      });
      await ctx.db.insert("sessions", { profileId: id, tokenHash: await sha256(token), createdAt: now });
      return id;
    });
  const host = await profile("Kausthubh", "host");
  const friend = await profile("Sahir", "friend");
  const member = (roomId: Id<"rooms">, profileId: Id<"profiles">) =>
    t.run((ctx) =>
      ctx.db
        .query("roomMembers")
        .withIndex("by_room_profile", (q) => q.eq("roomId", roomId).eq("profileId", profileId))
        .first(),
    );
  const room = (roomId: Id<"rooms">) => t.run((ctx) => ctx.db.get(roomId));
  const names = async (roomId: Id<"rooms">) =>
    (await t.query(api.rooms.get, { token: "host", roomId }))!.members.map((m) => m.name).sort();
  return { t, host, friend, profile, member, room, names };
}

/** A party Kausthubh started with Sahir in it. */
async function party() {
  const f = await friends();
  const roomId = await f.t.mutation(api.rooms.createParty, { token: "host", inviteIds: [f.friend] });
  await f.t.mutation(api.rooms.join, { token: "friend", roomId });
  return { ...f, roomId };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(now); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe("being in a party and watching alone at once", () => {
  test("a movie playing alone on the TV carries on when the same profile starts or joins a party on the phone", async () => {
    const { t, host, member, room } = await friends();
    const solo = await t.mutation(api.rooms.create, { token: "host", media: dune });

    // Starting a party on the phone.
    const mine = await t.mutation(api.rooms.createParty, { token: "host", inviteIds: [] });
    expect((await member(solo, host))?.left).toBe(false);

    // Joining Sahir's on the phone.
    const theirs = await t.mutation(api.rooms.createParty, { token: "friend", inviteIds: [host] });
    await t.mutation(api.rooms.join, { token: "host", roomId: theirs });
    expect((await member(solo, host))?.left).toBe(false);
    expect((await room(solo))?.closedAt).toBeUndefined();
    // The party left behind is still left behind; the header shows the party, not the movie.
    expect((await member(mine, host))?.left).toBe(true);
    expect((await t.query(api.rooms.mine, { token: "host" }))?._id).toBe(theirs);
  });
});

describe("rooms to drop into", () => {
  test("a friend's party shows however many ended rooms were active after it", async () => {
    const { t, friend } = await friends();
    const theirs = await t.mutation(api.rooms.createParty, { token: "friend", inviteIds: [] });
    await t.run(async (ctx) => {
      for (let i = 1; i <= 25; i++) {
        const roomId = await ctx.db.insert("rooms", {
          hostId: friend, kind: "party", status: "idle", jobId: 0, createdAt: now + i, lastActiveAt: now + i, closedAt: now + i,
          playback: { playing: false, position: 0, anchorAt: now, seq: 0 },
        });
        await ctx.db.insert("roomMembers", {
          roomId, profileId: friend, joinedAt: now, lastSeenAt: now + i, buffering: false, position: 0, left: true,
        });
      }
    });
    expect((await t.query(api.rooms.live, { token: "host" })).map((r) => r._id)).toEqual([theirs]);
  });
});

describe("back to picking", () => {
  test("drops what was lined up after the title, so it doesn't come back as Up next on the next one", async () => {
    const { t, roomId } = await party();
    const severance = { type: "series" as const, imdbId: "tt11280740", videoId: "tt11280740:1:1", name: "Severance", season: 1, episode: 1 };
    const arrival = { type: "movie" as const, imdbId: "tt2543164", videoId: "tt2543164", name: "Arrival" };
    await t.mutation(api.rooms.playNow, { token: "host", roomId, media: dune });
    await t.mutation(api.rooms.setNext, { token: "friend", roomId, media: severance });
    await t.mutation(api.rooms.stop, { token: "host", roomId });
    expect((await t.query(api.rooms.get, { token: "host", roomId }))?.next).toBeUndefined();
    expect((await t.query(api.rooms.mine, { token: "host" }))?.next).toBeUndefined();

    await t.mutation(api.rooms.playNow, { token: "host", roomId, media: arrival });
    const r = await t.query(api.rooms.get, { token: "friend", roomId });
    expect(r?.media?.videoId).toBe(arrival.videoId);
    expect(r?.next).toBeUndefined();
    expect(r?.queue).toEqual([]);
  });
});

describe("a laptop that slept through being counted as gone", () => {
  /** Kausthubh's laptop sleeps; Sahir keeps watching, and the sweep counts Kausthubh as gone. */
  async function swept() {
    const p = await party();
    vi.setSystemTime(now + 11 * MINUTE);
    await p.t.mutation(api.rooms.heartbeat, { token: "friend", roomId: p.roomId, watching: true });
    await p.t.mutation(internal.rooms.sweep, {});
    expect(await p.member(p.roomId, p.host)).toMatchObject({ left: true, swept: true });
    return p;
  }

  test("stays out of a party left behind for another one when it wakes", async () => {
    const { t, roomId, host, member, names } = await swept();
    const other = await t.mutation(api.rooms.createParty, { token: "host", inviteIds: [] });
    await t.mutation(api.rooms.heartbeat, { token: "host", roomId, watching: true });
    expect(await member(roomId, host)).toMatchObject({ left: true, swept: false });
    expect(await names(roomId)).toEqual(["Sahir"]);
    expect((await t.query(api.rooms.mine, { token: "host" }))?._id).toBe(other);
  });

  test("stays out after pressing Leave on another device", async () => {
    const { t, roomId, host, member, names } = await swept();
    await t.mutation(api.rooms.leave, { token: "host", roomId, announce: true });
    await t.mutation(api.rooms.heartbeat, { token: "host", roomId, watching: true });
    expect(await member(roomId, host)).toMatchObject({ left: true, swept: false });
    expect(await names(roomId)).toEqual(["Sahir"]);
  });

  test("stays out of a party that ended and was opened again", async () => {
    const { t, roomId, host, member, names } = await swept();
    await t.mutation(api.rooms.leave, { token: "friend", roomId });
    await t.mutation(internal.rooms.closeIfEmpty, { roomId });
    expect(await member(roomId, host)).toMatchObject({ left: true, swept: false });
    // Sahir comes back within the grace period, which opens the party again.
    await t.mutation(api.rooms.join, { token: "friend", roomId });
    await t.mutation(api.rooms.heartbeat, { token: "host", roomId, watching: true });
    expect(await names(roomId)).toEqual(["Sahir"]);
  });

  test("asleep for longer than a party lasts, it stays out of one that's still going", async () => {
    const { t, roomId, host, member, names } = await swept();
    vi.setSystemTime(now + 13 * 60 * MINUTE);
    await t.mutation(api.rooms.heartbeat, { token: "friend", roomId, watching: true });
    await t.mutation(api.rooms.heartbeat, { token: "host", roomId, watching: true });
    expect((await member(roomId, host))?.left).toBe(true);
    expect(await names(roomId)).toEqual(["Sahir"]);
  });

  test("still comes back to the party it was counted out of", async () => {
    const { t, roomId, host, member, names } = await swept();
    await t.mutation(api.rooms.heartbeat, { token: "host", roomId, watching: true });
    expect(await member(roomId, host)).toMatchObject({ left: false, swept: false });
    expect(await names(roomId)).toEqual(["Kausthubh", "Sahir"]);
  });
});
