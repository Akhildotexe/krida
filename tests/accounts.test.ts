/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { sha256 } from "../convex/lib/auth";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

async function fixture() {
  const t = convexTest(schema, modules);
  async function add(name: string, account?: string) {
    const password = "qa-password";
    const profileId = await t.mutation(internal.profiles.add, { name, account, password, hue: 42 });
    const session = await t.mutation(api.profiles.signIn, { profileId, password });
    if (!session.ok) throw new Error(session.message);
    return { profileId, token: session.token, deviceToken: session.deviceToken };
  }
  const home = await add("Home-QA");
  const friend = await add("Friend-QA", "Friends");
  return { t, home, friend };
}

test("account devices open unlocked profiles and check PINs without granting account management", async () => {
  const { t, home, friend } = await fixture();
  const { token, deviceToken } = home;
  const profileId = await t.mutation(api.profiles.addProfile, { token, name: "Family", pin: "0123" });
  await expect(t.mutation(api.profiles.addProfile, { token, name: " family " })).rejects.toThrow(/already has a profile/);
  await expect(t.mutation(api.profiles.addProfile, { token, name: "Other", pin: "123" })).rejects.toThrow(/four-digit/);
  await expect(t.mutation(api.profiles.signIn, { profileId, deviceToken, password: "" })).rejects.toThrow(/personal profile/);
  await expect(t.mutation(api.profiles.signInWithPin, { profileId, deviceToken: friend.deviceToken, pin: "0123" }))
    .rejects.toThrow(/this account/);
  expect(await t.mutation(api.profiles.beginTvLogin, { profileId })).toBeNull();
  const member = await t.mutation(api.profiles.signInWithPin, { profileId, deviceToken, pin: "0123" });
  if (!member.ok) throw new Error(member.message);
  await expect(t.query(api.profiles.devices, { token: member.token })).rejects.toThrow(/personal profile/);
  await expect(t.mutation(api.profiles.addProfile, { token: member.token, name: "Other" })).rejects.toThrow(/personal profile/);
  await t.mutation(api.profiles.unlockMode, { token: member.token, oneTap: true });
  expect((await t.mutation(api.profiles.signIn, { profileId, deviceToken, password: "" })).ok).toBe(true);
  await expect(t.mutation(api.profiles.signIn, { profileId, deviceToken: friend.deviceToken, password: "" })).rejects.toThrow(/personal profile/);
  await expect(t.mutation(api.profiles.signIn, { profileId, password: "" })).rejects.toThrow(/personal profile/);
});

test("a personal profile must opt in to one tap and setting a PIN turns it back off", async () => {
  const { t, home, friend } = await fixture();
  const { token, profileId, deviceToken } = home;
  const open = { profileId, password: "", deviceToken };
  expect((await t.mutation(api.profiles.signIn, open)).ok).toBe(false);
  await t.mutation(api.profiles.unlockMode, { token, oneTap: true });
  expect((await t.mutation(api.profiles.signIn, open)).ok).toBe(true);
  await expect(t.mutation(api.profiles.signIn, { ...open, deviceToken: friend.deviceToken })).rejects.toThrow(/personal profile/);
  await t.mutation(api.profiles.setPin, { token, pin: "1234" });
  expect((await t.mutation(api.profiles.signIn, open)).ok).toBe(false);
  await t.mutation(api.profiles.unlockMode, { token, oneTap: false });
  expect((await t.query(api.profiles.me, { token }))?.hasPin).toBe(false);
  expect((await t.mutation(api.profiles.signIn, open)).ok).toBe(false);
  await t.mutation(api.profiles.forgetDevice, { deviceToken });
  expect(await t.query(api.profiles.me, { token })).toBeNull();
  expect(await t.query(api.profiles.trustedAccount, { deviceToken })).toBeNull();
});

test("desktop approval binds a revocable device, including every profile session on it", async () => {
  const { t, home, friend } = await fixture();
  const { profileId, token } = home;
  const request = await t.mutation(api.profiles.beginTvLogin, { profileId, desktop: true });
  if (!request) throw new Error("No request");
  const { code } = request;
  expect(await t.query(api.profiles.tvLoginStatus, { code, token })).toBe("desktop");
  expect(await t.mutation(api.profiles.approveTvLogin, { code, token: friend.token })).toBe(false);
  expect(await t.mutation(api.profiles.approveTvLogin, { code, token })).toBe(true);
  const desktop = await t.mutation(api.profiles.finishTvLogin, request);
  if (!desktop) throw new Error("No session");
  const id = await t.mutation(api.profiles.addProfile, { token, name: "Family" });
  const second = await t.mutation(api.profiles.signIn, { profileId: id, deviceToken: desktop.deviceToken, password: "" });
  if (!second.ok) throw new Error(second.message);
  const devices = await t.query(api.profiles.devices, { token });
  expect(devices.map(d => [d.label, d.current, d.profileId])).toEqual([["Browser", true, profileId], ["Desktop", false, id]]);
  expect((await t.query(api.profiles.devices, { token: friend.token })).map(d => d.profileId)).toEqual([friend.profileId]);
  await t.mutation(api.profiles.revoke, { token: friend.token, id: devices[1].id });
  expect((await t.query(api.profiles.me, { token: desktop.token }))?._id).toBe(profileId);
  await t.mutation(api.profiles.revoke, { token, id: devices[1].id });
  for (const ended of [desktop, second]) expect(await t.query(api.profiles.me, { token: ended.token })).toBeNull();
  expect(await t.query(api.profiles.trustedAccount, { deviceToken: desktop.deviceToken })).toBeNull();
  expect((await t.query(api.profiles.me, { token }))?._id).toBe(profileId);
});

test("older sessions can be listed and ended without revoking another account", async () => {
  const { t, home, friend } = await fixture();
  const id = await t.run(async ctx => ctx.db.insert("sessions", {
    tokenHash: await sha256("legacy"), profileId: home.profileId, createdAt: 100,
  }));
  const devices = await t.query(api.profiles.devices, { token: home.token });
  expect(devices[1]).toEqual({ id, profileId: home.profileId, lastUsedAt: 100, label: "Earlier sign-in", current: false });
  await t.mutation(api.profiles.revoke, { token: friend.token, id });
  expect((await t.query(api.profiles.me, { token: "legacy" }))?._id).toBe(home.profileId);
  await t.mutation(api.profiles.revoke, { token: home.token, id });
  expect(await t.query(api.profiles.me, { token: "legacy" })).toBeNull();
});

test("sign out others keeps this device and other accounts, and removes legacy sessions", async () => {
  const { t, home, friend } = await fixture();
  const { token, profileId } = home;
  const other = await t.mutation(api.profiles.signIn, { profileId, password: "qa-password" });
  if (!other.ok) throw new Error(other.message);
  await t.run(async ctx => ctx.db.insert("sessions", {
    tokenHash: await sha256("old-tv"), profileId, createdAt: 10,
  }));
  await t.mutation(api.profiles.signOutOthers, { token });
  expect((await t.query(api.profiles.devices, { token })).map(d => d.current)).toEqual([true]);
  expect(await t.query(api.profiles.me, { token: "old-tv" })).toBeNull();
  expect(await t.query(api.profiles.me, { token: other.token })).toBeNull();
  expect(await t.query(api.profiles.trustedAccount, { deviceToken: other.deviceToken })).toBeNull();
  expect((await t.query(api.profiles.me, { token: friend.token }))?._id).toBe(friend.profileId);
});

test("a party can include profiles from this account and another, with their own memberships", async () => {
  const { t, home, friend } = await fixture();
  const profileId = await t.mutation(api.profiles.addProfile, { token: home.token, name: "Family" });
  const family = await t.mutation(api.profiles.signIn, { profileId, password: "", deviceToken: home.deviceToken });
  if (!family.ok) throw new Error(family.message);
  const token = home.token;
  const roomId = await t.mutation(api.rooms.createParty, { token, inviteIds: [profileId, friend.profileId] });
  for (const invitee of [family, friend]) {
    const auth = { token: invitee.token };
    const invites = await t.query(api.invites.mine, auth);
    expect(invites.map(i => i.roomId)).toEqual([roomId]);
    await t.mutation(api.invites.respond, { ...auth, inviteId: invites[0]._id, accept: true });
    await t.mutation(api.rooms.join, { ...auth, roomId });
  }
  const room = await t.query(api.rooms.get, { roomId, token });
  expect(room?.members.map(m => m.name).sort()).toEqual(["Family", "Friend-QA", "Home-QA"]);
});
