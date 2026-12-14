/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

async function fixture() {
  const t = convexTest(schema, modules);
  const profileId = await t.mutation(internal.profiles.add, { name: "Tv-QA", hue: 90, password: "test-password" });
  const signed = await t.mutation(api.profiles.signIn, { profileId, password: "test-password" });
  const request = await t.mutation(api.profiles.beginTvLogin, { profileId });
  if (!signed.ok || !request) throw new Error("Missing test session");
  return { t, profileId, request, deviceToken: signed.deviceToken, phone: { token: signed.token, code: request.code } };
}

test("a new TV learns the account only after a personal phone session approves", async () => {
  const { t, profileId, phone, deviceToken } = await fixture();
  const request = await t.mutation(api.profiles.beginDeviceLogin, {});
  if (!request) throw new Error("Missing device code");
  const approval = { code: request.code, token: phone.token };
  expect(await t.mutation(api.profiles.finishTvLogin, request)).toBeNull();
  expect(await t.query(api.profiles.tvLoginStatus, approval)).toBe("waiting");
  await t.mutation(internal.profiles.addSharedViewers, {});
  const guest = (await t.query(api.profiles.list, {})).find(p => p.sharedViewer === "guest")!;
  const shared = await t.mutation(api.profiles.signIn, { profileId: guest._id, password: "", deviceToken });
  if (!shared.ok) throw new Error("Missing guest session");
  const guestApproval = { ...approval, token: shared.token };
  expect(await t.query(api.profiles.tvLoginStatus, guestApproval)).toBe("mismatch");
  expect(await t.mutation(api.profiles.approveTvLogin, guestApproval)).toBe(false);
  expect(await t.mutation(api.profiles.approveTvLogin, approval)).toBe(true);
  expect(await t.mutation(api.profiles.approveTvLogin, approval)).toBe(false);
  const result = await t.mutation(api.profiles.finishTvLogin, request);
  expect(result?.profileId).toBe(profileId);
  expect(await t.mutation(api.profiles.finishTvLogin, request)).toBeNull();
});

test("the matching phone approves one independent session, redeemable only by that TV", async () => {
  const { t, request, phone } = await fixture();
  const other = await t.mutation(internal.profiles.add, { name: "Other-QA", hue: 25, password: "second-password" });
  const different = await t.mutation(api.profiles.beginTvLogin, { profileId: other });
  const mismatch = { ...phone, code: different!.code };
  expect(await t.query(api.profiles.tvLoginStatus, mismatch)).toBe("mismatch");
  expect(await t.mutation(api.profiles.approveTvLogin, mismatch)).toBe(false);
  expect(await t.mutation(api.profiles.finishTvLogin, request)).toBeNull();
  expect(await t.query(api.profiles.tvLoginStatus, phone)).toBe("waiting");
  expect(await t.mutation(api.profiles.approveTvLogin, phone)).toBe(true);
  expect(await t.mutation(api.profiles.approveTvLogin, phone)).toBe(false);
  expect(await t.mutation(api.profiles.finishTvLogin, { ...request, proof: "a".repeat(64) })).toBeNull();
  expect(await t.query(api.profiles.tvLoginStatus, { code: phone.code })).toBe("approved");
  const tv = await t.mutation(api.profiles.finishTvLogin, request);
  if (!tv) throw new Error("TV could not redeem");
  expect(tv.token === phone.token).toBe(false);
  expect(await t.mutation(api.profiles.finishTvLogin, request)).toBeNull();
  await t.mutation(api.profiles.signOut, { token: phone.token });
  expect((await t.query(api.profiles.me, { token: tv.token }))?.name).toBe("Tv-QA");
  await t.mutation(internal.profiles.setPinFor, { name: "Tv-QA", pin: "4567" });
  const pin = await t.mutation(api.profiles.signInWithPin, {
    profileId: (await t.query(api.profiles.me, { token: tv.token }))!._id, pin: "4567", deviceToken: tv.deviceToken,
  });
  expect(pin.ok).toBe(true);
});

test.each(["cancel", "expire", "revoke"])("%s prevents redemption after approval", async action => {
  const { t, request, phone } = await fixture();
  expect(await t.mutation(api.profiles.approveTvLogin, phone)).toBe(true);
  if (action === "cancel") await t.mutation(api.profiles.finishTvLogin, { ...request, cancel: true });
  if (action === "expire") vi.setSystemTime(Date.now() + 180_001);
  if (action === "revoke") await t.mutation(api.profiles.signOut, { token: phone.token });
  expect(await t.mutation(api.profiles.finishTvLogin, request)).toBeNull();
  expect(await t.query(api.profiles.tvLoginStatus, phone)).toBe("expired");
});

test("shared profiles cannot initiate pairing and pending codes are bounded", async () => {
  const { t, profileId } = await fixture();
  await t.mutation(internal.profiles.addSharedViewers, {});
  const shared = (await t.query(api.profiles.list, {})).filter(p => p.sharedViewer);
  expect(shared.length).toBe(2);
  for (const p of shared) expect(await t.mutation(api.profiles.beginTvLogin, { profileId: p._id })).toBeNull();
  for (let i = 1; i < 8; i++) await t.mutation(api.profiles.beginTvLogin, { profileId });
  expect(await t.mutation(api.profiles.beginTvLogin, { profileId })).toBeNull();
});
