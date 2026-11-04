/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-04T20:00:00Z")); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

const NOW = new Date("2026-11-04T20:00:00Z").getTime();
const DOWN = { kind: "key", key: "down" } as const;

/** Two profiles; the first signed in on a TV and on a phone, the second on its own phone. */
async function fixture() {
  const t = convexTest(schema, modules);
  const owner = await t.mutation(internal.profiles.add, { name: "Remote-QA", hue: 145, password: "long-password" });
  const friend = await t.mutation(internal.profiles.add, { name: "Friend-QA", hue: 255, password: "other-password" });
  const signIn = async (profileId: typeof owner, password: string) => {
    const result = await t.mutation(api.profiles.signIn, { profileId, password });
    if (!result.ok) throw new Error(result.message);
    return result.token;
  };
  return { t, tv: await signIn(owner, "long-password"), phone: await signIn(owner, "long-password"), friendPhone: await signIn(friend, "other-password") };
}

test("a TV registers once and the same profile's phone sees it, without its presses", async () => {
  const { t, tv, phone, friendPhone } = await fixture();
  const screenId = await t.mutation(api.screens.register, { token: tv, name: "TV" });
  expect(await t.mutation(api.screens.register, { token: tv, screenId, name: "TV" })).toBe(screenId);
  expect(await t.query(api.screens.mine, { token: phone })).toEqual([
    { _id: screenId, name: "TV", lastSeen: NOW, state: { path: "/", title: "Krida", watching: false } },
  ]);
  expect(await t.query(api.screens.mine, { token: friendPhone })).toEqual([]);
  expect(await t.query(api.screens.mine, { token: "nobody" })).toEqual([]);
});

test("presses reach the TV in order, and only its own profile can send them", async () => {
  const { t, tv, phone, friendPhone } = await fixture();
  const screenId = await t.mutation(api.screens.register, { token: tv, name: "TV" });
  await t.mutation(api.screens.send, { token: phone, screenId, command: DOWN });
  await t.mutation(api.screens.send, { token: phone, screenId, command: { kind: "open", path: "/title/series/tt0903747", play: true } });
  expect(await t.query(api.screens.commands, { token: tv, screenId })).toEqual([
    { seq: 1, command: DOWN },
    { seq: 2, command: { kind: "open", path: "/title/series/tt0903747", play: true } },
  ]);
  await expect(t.mutation(api.screens.send, { token: friendPhone, screenId, command: DOWN })).rejects.toThrow(
    "That TV isn't signed in to your profile any more",
  );
  expect(await t.query(api.screens.commands, { token: friendPhone, screenId })).toBe(null);
});

test("a screen keeps its last 12 presses, numbered on from the last", async () => {
  const { t, tv, phone } = await fixture();
  const screenId = await t.mutation(api.screens.register, { token: tv, name: "TV" });
  for (let i = 0; i < 15; i++) await t.mutation(api.screens.send, { token: phone, screenId, command: DOWN });
  const kept = await t.query(api.screens.commands, { token: tv, screenId });
  expect(kept?.map((c) => c.seq)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
});

test("the TV's report is what the phone shows, and a TV signed in to another profile starts over", async () => {
  const { t, tv, phone, friendPhone } = await fixture();
  const screenId = await t.mutation(api.screens.register, { token: tv, name: "TV" });
  vi.setSystemTime(NOW + 60_000);
  const state = { path: "/watch/r1", title: "The Mentalist · S1 E1", watching: true, paused: false, position: 22, duration: 60 };
  await t.mutation(api.screens.report, { token: tv, screenId, state });
  expect(await t.query(api.screens.mine, { token: phone })).toEqual([{ _id: screenId, name: "TV", lastSeen: NOW + 60_000, state }]);
  // Someone else's phone can't change what it says.
  await t.mutation(api.screens.report, { token: friendPhone, screenId, state: { path: "/", title: "Krida", watching: false } });
  expect((await t.query(api.screens.mine, { token: phone }))[0]?.state).toEqual(state);

  const moved = await t.mutation(api.screens.register, { token: friendPhone, screenId, name: "TV" });
  expect(moved).not.toBe(screenId);
  expect(await t.query(api.screens.mine, { token: phone })).toEqual([]);
  expect((await t.query(api.screens.mine, { token: friendPhone })).map((s) => s._id)).toEqual([moved]);
});
