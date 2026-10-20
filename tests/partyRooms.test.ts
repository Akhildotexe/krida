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
