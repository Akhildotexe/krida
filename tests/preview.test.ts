/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob(["../convex/**/*.ts", "../convex/**/*.js", "!../convex/**/*.d.ts"]);
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test("preview setup creates usable separate profiles and preserves them on another run", async () => {
  vi.stubEnv("KRIDA_PREVIEW", "true");
  vi.stubEnv("KRIDA_PREVIEW_PASSWORD", "preview-test-password");
  const t = convexTest(schema, modules);
  await t.mutation(internal.preview.seed, {});
  const first = await t.query(api.profiles.list, {});
  expect(first.map((p) => p.name)).toEqual(["Preview one", "Preview two"]);
  await t.mutation(internal.preview.seed, {});
  expect(await t.query(api.profiles.list, {})).toEqual(first);
  const session = await t.mutation(api.profiles.signIn, { profileId: first[0]._id, password: "preview-test-password" });
  expect(session.token).toBeTruthy();
});

test("preview setup cannot seed production or a deployment without a password", async () => {
  const t = convexTest(schema, modules);
  vi.stubEnv("KRIDA_PREVIEW", "false");
  await expect(t.mutation(internal.preview.seed, {})).rejects.toThrow("Preview setup is disabled");
  vi.stubEnv("KRIDA_PREVIEW", "true");
  vi.stubEnv("KRIDA_PREVIEW_PASSWORD", "");
  await expect(t.mutation(internal.preview.seed, {})).rejects.toThrow("Set KRIDA_PREVIEW_PASSWORD");
  expect(await t.query(api.profiles.list, {})).toEqual([]);
});
