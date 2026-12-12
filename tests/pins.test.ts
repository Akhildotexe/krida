/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { PIN_LOCK_MS } from "../convex/profiles";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-11-04T20:00:00Z")); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllEnvs(); });

const PROD = "https://marvelous-hare-564.convex.cloud";
const WRONG = { ok: false, message: "Wrong PIN. Try again." };

/** Two profiles, the first with the PIN 4821, and a browser that signed in to it with the password once. */
async function fixture() {
  const t = convexTest(schema, modules);
  const owner = await t.mutation(internal.profiles.add, { name: "Pin-QA", hue: 145, password: "long-password" });
  const friend = await t.mutation(internal.profiles.add, { name: "Friend-QA", hue: 255, password: "other-password" });
  await t.mutation(internal.profiles.setPinFor, { name: "Pin-QA", pin: "4821" });
  const first = await t.mutation(api.profiles.signIn, { profileId: owner, password: "long-password" });
  if (!first.ok) throw new Error(first.message);
  return { t, owner, friend, session: first.token, device: first.deviceToken };
}

async function signedInAs(t: Awaited<ReturnType<typeof fixture>>["t"], result: { ok: boolean; token?: string }) {
  if (!result.ok || !result.token) return null;
  return (await t.query(api.profiles.me, { token: result.token }))?.name ?? null;
}

test("shared viewers need a trusted device and never change a personal profile", async () => {
  const { t, owner, device } = await fixture();
  expect(await t.mutation(internal.profiles.addSharedViewers, {})).toEqual(["Changal", "Guest"]);
  expect(await t.mutation(internal.profiles.addSharedViewers, {})).toEqual([]);
  const viewers = (await t.query(api.profiles.list, {})).filter(p => p.sharedViewer);
  expect(viewers.map(p => [p.name, p.sharedViewer, p.hasPin])).toEqual([["Changal", "family", false], ["Guest", "guest", false]]);
  for (const viewer of viewers) {
    const args = { profileId: viewer._id, password: "" };
    for (const deviceToken of [undefined, "unknown"]) {
      await expect(t.mutation(api.profiles.signIn, { ...args, deviceToken })).rejects.toThrow("Sign in with a personal profile");
    }
    const result = await t.mutation(api.profiles.signIn, { ...args, deviceToken: device });
    if (!result.ok) throw new Error(result.message);
    const { token } = result;
    const me = await t.query(api.profiles.me, { token });
    expect([me?.name, me?.owner, me?.prefs.private]).toEqual([viewer.name, false, true]);
    await expect(t.mutation(api.profiles.setPin, { token, pin: "1234" })).rejects.toThrow("Shared profiles don't use a PIN");
    await expect(t.mutation(api.profiles.update, { token, name: "Owner" })).rejects.toThrow("Shared profiles keep their names");
    await t.mutation(api.profiles.signOut, { token });
    expect(await t.query(api.profiles.me, { token })).toBeNull();
  }
  const personal = await t.mutation(api.profiles.signIn, { profileId: owner, password: "", deviceToken: device });
  expect(personal.ok).toBe(false);
  expect(await signedInAs(t, await t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "4821", deviceToken: device }))).toBe("Pin-QA");
});

test("a matching personal name aborts shared setup without creating or unlocking a profile", async () => {
  const { t } = await fixture();
  await t.mutation(internal.profiles.add, { name: "guest", hue: 10, password: "long-password" });
  await expect(t.mutation(internal.profiles.addSharedViewers, {})).rejects.toThrow("A personal profile already uses that name");
  expect((await t.query(api.profiles.list, {})).map(p => p.name)).toEqual(["Pin-QA", "Friend-QA", "guest"]);
});

test("a PIN signs in only with a device token a password sign-in issued", async () => {
  const { t, owner, device } = await fixture();
  expect(device).toMatch(/^[0-9a-f]{64}$/);
  await expect(t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "4821", deviceToken: "" }))
    .rejects.toThrow("Sign in with your password once on this device to use your PIN");
  await expect(t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "4821", deviceToken: "f".repeat(64) }))
    .rejects.toThrow("Sign in with your password once on this device to use your PIN");
  // @ts-expect-error: a browser with no token can't even ask.
  await expect(t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "4821" })).rejects.toThrow(/deviceToken/);
  expect(await t.run(async (ctx) => (await ctx.db.get(owner))?.pinFailedAttempts)).toBe(0);

  const result = await t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "4821", deviceToken: device });
  expect(result.ok).toBe(true);
  expect(await signedInAs(t, result)).toBe("Pin-QA");
  expect(await t.run(async (ctx) => (await ctx.db.query("sessions").collect()).length)).toBe(2);
});

test("a browser keeps its one device token across password sign-ins, for any profile", async () => {
  const { t, owner, friend, device } = await fixture();
  const again = await t.mutation(api.profiles.signIn, { profileId: friend, password: "other-password", deviceToken: device });
  expect(again.ok && again.deviceToken).toBe(device);
  const elsewhere = await t.mutation(api.profiles.signIn, { profileId: owner, password: "long-password" });
  expect(elsewhere.ok && elsewhere.deviceToken).toMatch(/^[0-9a-f]{64}$/);
  expect(elsewhere.ok && elsewhere.deviceToken).not.toBe(device);
  const wrong = await t.mutation(api.profiles.signIn, { profileId: owner, password: "nope", deviceToken: device });
  expect(wrong).toEqual({ ok: false, message: "Wrong password. Check it and try again." });
  expect(await t.run(async (ctx) => (await ctx.db.query("devices").collect()).length)).toBe(2);
});

test("five wrong PINs lock that profile's PIN for 15 minutes, then it works again", async () => {
  const { t, owner, device } = await fixture();
  for (let i = 0; i < 4; i++)
    expect(await t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "0000", deviceToken: device })).toEqual(WRONG);
  expect(await t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "0000", deviceToken: device }))
    .toEqual({ ok: false, message: "Too many wrong PINs. Try again in 15 min, or use your password." });
  await expect(t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "4821", deviceToken: device }))
    .rejects.toThrow("Too many wrong PINs. Try again in 15 min, or use your password.");
  // The password still works while the PIN is locked.
  expect((await t.mutation(api.profiles.signIn, { profileId: owner, password: "long-password", deviceToken: device })).ok).toBe(true);

  vi.setSystemTime(Date.now() + PIN_LOCK_MS - 1000);
  await expect(t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "4821", deviceToken: device }))
    .rejects.toThrow("Too many wrong PINs. Try again in 1 min, or use your password.");
  vi.setSystemTime(Date.now() + 1000);
  const result = await t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "4821", deviceToken: device });
  expect(await signedInAs(t, result)).toBe("Pin-QA");
  // A success starts the count again.
  expect(await t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "0000", deviceToken: device })).toEqual(WRONG);
  expect(await t.run(async (ctx) => (await ctx.db.get(owner))?.pinFailedAttempts)).toBe(1);
});

test("a PIN is exactly 4 digits", async () => {
  const { t, owner, session, device } = await fixture();
  for (const pin of ["", "123", "12345", "12a4", " 1234", "１２３４"]) {
    expect(await t.mutation(api.profiles.setPin, { token: session, pin })).toEqual({ ok: false, message: "Use exactly 4 digits" });
    await expect(t.mutation(api.profiles.signInWithPin, { profileId: owner, pin, deviceToken: device })).rejects.toThrow("Enter 4 digits");
    await expect(t.mutation(internal.profiles.setPinFor, { name: "Pin-QA", pin })).rejects.toThrow("A PIN is exactly 4 digits");
  }
  // None of them replaced the PIN.
  expect(await signedInAs(t, await t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "4821", deviceToken: device }))).toBe("Pin-QA");
});

test("a signed-in profile sets and changes its own PIN", async () => {
  const { t, friend, device } = await fixture();
  const signedIn = await t.mutation(api.profiles.signIn, { profileId: friend, password: "other-password", deviceToken: device });
  if (!signedIn.ok) throw new Error(signedIn.message);
  await expect(t.mutation(api.profiles.signInWithPin, { profileId: friend, pin: "1111", deviceToken: device }))
    .rejects.toThrow("This profile has no PIN. Use your password.");
  expect(await t.mutation(api.profiles.setPin, { token: signedIn.token, pin: "1111" })).toEqual({ ok: true });
  expect(await t.mutation(api.profiles.setPin, { token: signedIn.token, pin: "2222" })).toEqual({ ok: true });
  expect(await t.mutation(api.profiles.signInWithPin, { profileId: friend, pin: "1111", deviceToken: device })).toEqual(WRONG);
  expect(await signedInAs(t, await t.mutation(api.profiles.signInWithPin, { profileId: friend, pin: "2222", deviceToken: device }))).toBe("Friend-QA");
  await expect(t.mutation(api.profiles.setPin, { token: "not-a-session", pin: "3333" })).rejects.toThrow("Sign in to continue");
});

test("list and me say whether a profile has a PIN, never the hash", async () => {
  const { t, owner, friend, session } = await fixture();
  expect(await t.query(api.profiles.list, {})).toEqual([
    { _id: owner, name: "Pin-QA", hue: 145, temporary: false, hasPin: true },
    { _id: friend, name: "Friend-QA", hue: 255, temporary: false, hasPin: false },
  ]);
  const me = await t.query(api.profiles.me, { token: session });
  expect(Object.keys(me ?? {}).sort()).toEqual(["_id", "hasPin", "hue", "name", "owner", "prefs", "temporary"]);
  expect(me?.hasPin).toBe(true);
});

test("changing the password removes the PIN, which was hashed with the old salt", async () => {
  const { t, owner, session, device } = await fixture();
  expect(await t.mutation(api.profiles.changePassword, { token: session, current: "long-password", next: "newer-password" })).toEqual({ ok: true });
  expect((await t.query(api.profiles.list, {}))[0].hasPin).toBe(false);
  await expect(t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "4821", deviceToken: device }))
    .rejects.toThrow("This profile has no PIN. Use your password.");
});

test("profiles:setPinFor refuses production without confirmProd", async () => {
  const { t, owner, device } = await fixture();
  vi.stubEnv("CONVEX_CLOUD_URL", PROD);
  await expect(t.mutation(internal.profiles.setPinFor, { name: "Pin-QA", pin: "9999" })).rejects.toThrow("profiles:setPinFor changes real data on production");
  expect(await t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "9999", deviceToken: device })).toEqual(WRONG);
  await t.mutation(internal.profiles.setPinFor, { name: "Pin-QA", pin: "9999", confirmProd: true });
  expect(await signedInAs(t, await t.mutation(api.profiles.signInWithPin, { profileId: owner, pin: "9999", deviceToken: device }))).toBe("Pin-QA");
});
