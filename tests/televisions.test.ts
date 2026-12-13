/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
const remote = api.televisions;
const media = { name: "Dune", type: "movie" as const, videoId: "tt1160419", imdbId: "tt1160419" };
const video = { id: "film", media, position: 100, duration: 300, paused: false };
const state = { page: "Video", video };
const pause = { kind: "pause" as const, paused: true };

async function fixture() {
  const t = convexTest(schema, modules);
  async function signIn(name: string) {
    const password = "QA-password";
    const profileId = await t.mutation(internal.profiles.add, { name, hue: 90, password });
    const session = await t.mutation(api.profiles.signIn, { profileId, password });
    if (!session.ok) throw new Error("Missing session");
    return session.token;
  }
  const token = await signIn("Owner-QA");
  const other = await signIn("Guest-QA");
  const secret = "a".repeat(64);
  const { id, run } = await t.mutation(remote.open, { token, secret, name: "Samsung" });
  const receiver = { id, run, token, secret };
  await t.mutation(remote.report, { ...receiver, state, through: 0 });
  const phone = { id, run, token };
  const press = { ...phone, video: "film", request: "one", sent: Date.now(), command: pause };
  const share = { ...receiver, video: "film" };
  return { t, token, other, receiver, phone, press, share };
}

test("a phone can rename one TV and press pause without touching the other", async () => {
  const { t, token, phone, receiver, press } = await fixture();
  const secret = "b".repeat(64);
  const second = await t.mutation(remote.open, { token, secret, name: "Bedroom" });
  await t.mutation(remote.rename, { ...phone, name: "Living room" });
  await t.mutation(remote.press, press);
  const tv = await t.query(remote.inbox, receiver);
  expect(tv?.name).toBe("Living room");
  expect(tv?.presses.map(p => p.command)).toEqual([pause]);
  expect((await t.query(remote.inbox, { token, secret, id: second.id, run: second.run }))?.presses).toEqual([]);
  expect(await t.query(remote.inbox, { ...receiver, secret })).toBeNull();
  await t.mutation(remote.report, { ...receiver, state, through: 1 });
  expect((await t.query(remote.inbox, receiver))?.presses).toEqual([]);
  const next = await t.mutation(remote.open, { token, secret: receiver.secret, name: "Samsung" });
  expect(next.id).toBe(phone.id);
  expect((await t.query(remote.mine, { token })).find(row => row.id === next.id)?.name).toBe("Living room");
  await expect(t.mutation(remote.press, press)).rejects.toThrow("no longer available");
});

test("a one-use guest code needs TV approval and grants only playback on this video", async () => {
  const { t, other, receiver, phone, press, share } = await fixture();
  const guest = { ...phone, token: other };
  const command = { ...press, token: other };
  expect(await t.query(remote.mine, { token: other })).toEqual([]);
  const code = await t.mutation(remote.share, { ...share, action: "invite" });
  expect(await t.mutation(remote.join, { token: other, code: code! })).toEqual({ id: phone.id, run: phone.run });
  expect(await t.mutation(remote.join, { token: other, code: code! })).toBeNull();
  await expect(t.mutation(remote.press, command)).rejects.toThrow("no longer available");
  expect((await t.query(remote.shared, guest))?.video ?? null).toBeNull();
  await t.mutation(remote.share, { ...share, action: "approve" });
  expect((await t.query(remote.shared, guest))?.video).toEqual({ id: "film", title: "Dune", position: 100, duration: 300, paused: false });
  await t.mutation(remote.press, command);
  await expect(t.mutation(remote.press, { ...command, command: { kind: "key", key: "OK" } })).rejects.toThrow("no longer available");
  await expect(t.mutation(remote.press, { ...command, command: { kind: "cast", media, position: 0 } })).rejects.toThrow("no longer available");
  await t.mutation(remote.report, { ...receiver, state: { ...state, video: { ...video, id: "new" } }, through: 0 });
  expect((await t.query(remote.inbox, receiver))?.presses).toEqual([]);
  expect(await t.query(remote.shared, guest)).toBeNull();
  await expect(t.mutation(remote.press, { ...command, video: "new" })).rejects.toThrow("no longer available");
});

test("the owner can revoke a guest and closing the app invalidates unsent presses", async () => {
  const { t, token, other, receiver, phone, press, share } = await fixture();
  const code = await t.mutation(remote.share, { ...share, action: "invite" });
  await t.mutation(remote.join, { token: other, code: code! });
  await t.mutation(remote.share, { ...share, action: "approve" });
  await t.mutation(remote.press, { ...press, token: other });
  await t.mutation(remote.share, { ...share, action: "remove" });
  expect((await t.query(remote.inbox, receiver))?.presses).toEqual([]);
  expect(await t.query(remote.shared, { ...phone, token: other })).toBeNull();
  await expect(t.mutation(remote.press, { ...press, token: other })).rejects.toThrow("no longer available");
  await t.mutation(remote.report, { ...receiver, state, through: 0, close: true });
  expect(await t.query(remote.mine, { token })).toEqual([]);
  expect(await t.mutation(remote.report, { ...receiver, state, through: 0 })).toBe(false);
  await expect(t.mutation(remote.press, press)).rejects.toThrow("no longer available");
});

test("a viewer change, a different video and an expired press all invalidate an old target", async () => {
  const { t, other, receiver, press, token } = await fixture();
  await expect(t.mutation(remote.press, { ...press, sent: Date.now()-30000 })).rejects.toThrow("no longer available");
  await expect(t.mutation(remote.press, { ...press, video: "", command: { kind: "cast", media, position: 20 } })).rejects.toThrow("no longer available");
  await t.mutation(remote.open, { token: other, secret: receiver.secret, name: "Bedroom" });
  expect(await t.query(remote.mine, { token })).toEqual([]);
  expect(await t.query(remote.inbox, receiver)).toBeNull();
  expect(await t.mutation(remote.report, { ...receiver, state, through: 0 })).toBe(false);
});
