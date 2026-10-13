/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
afterEach(() => { vi.unstubAllEnvs(); });

const PROD = "https://marvelous-hare-564.convex.cloud";
const DEV = "https://bold-stingray-467.convex.cloud";

async function withProfile() {
  const t = convexTest(schema, modules);
  const profileId = await t.mutation(internal.profiles.add, { name: "Guard-QA", hue: 145, password: "old-password" });
  return { t, profileId };
}

test("profiles:remove refuses production without confirmProd and keeps the profile", async () => {
  vi.stubEnv("CONVEX_CLOUD_URL", PROD);
  const { t } = await withProfile();
  await expect(t.mutation(internal.profiles.remove, { name: "Guard-QA" })).rejects.toThrow("profiles:remove changes real data on production");
  expect((await t.query(api.profiles.list, {})).map((p) => p.name)).toEqual(["Guard-QA"]);
  await t.mutation(internal.profiles.remove, { name: "Guard-QA", confirmProd: true });
  expect(await t.query(api.profiles.list, {})).toEqual([]);
});

test("profiles:remove runs on dev without confirmProd", async () => {
  vi.stubEnv("CONVEX_CLOUD_URL", DEV);
  const { t } = await withProfile();
  await t.mutation(internal.profiles.remove, { name: "Guard-QA" });
  expect(await t.query(api.profiles.list, {})).toEqual([]);
});

test("profiles:resetPassword refuses production without confirmProd and keeps the old password", async () => {
  vi.stubEnv("CONVEX_CLOUD_URL", PROD);
  const { t, profileId } = await withProfile();
  await expect(t.mutation(internal.profiles.resetPassword, { name: "Guard-QA", password: "new-password" })).rejects.toThrow("profiles:resetPassword changes real data on production");
  const session = await t.mutation(api.profiles.signIn, { profileId, password: "old-password" });
  expect(session.token).toMatch(/^[0-9a-f]{32,}$/);
});

test("profiles:resetPassword on dev replaces the password", async () => {
  vi.stubEnv("CONVEX_CLOUD_URL", DEV);
  const { t, profileId } = await withProfile();
  await t.mutation(internal.profiles.resetPassword, { name: "Guard-QA", password: "new-password" });
  expect(await t.mutation(api.profiles.signIn, { profileId, password: "old-password" })).toEqual({ ok: false, message: "Wrong password. Check it and try again." });
  const session = await t.mutation(api.profiles.signIn, { profileId, password: "new-password" });
  expect(session.token).toMatch(/^[0-9a-f]{32,}$/);
});

test("admin:resetActivity refuses production without confirmProd and clears sessions on dev", async () => {
  vi.stubEnv("CONVEX_CLOUD_URL", PROD);
  const { t, profileId } = await withProfile();
  await t.mutation(api.profiles.signIn, { profileId, password: "old-password" });
  await expect(t.mutation(internal.admin.resetActivity, {})).rejects.toThrow("admin:resetActivity changes real data on production");
  expect(await t.run((ctx) => ctx.db.query("sessions").collect())).toHaveLength(1);
  vi.stubEnv("CONVEX_CLOUD_URL", DEV);
  const counts = await t.mutation(internal.admin.resetActivity, {});
  expect(counts.sessions).toBe(1);
  expect(await t.run((ctx) => ctx.db.query("sessions").collect())).toEqual([]);
});
