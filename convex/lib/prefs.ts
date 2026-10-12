import { v, type Infer } from "convex/values";
import type { prefsValidator } from "../schema";

type Prefs = Infer<typeof prefsValidator>;

/** Some of a profile's settings. `subLang: null` turns subtitles off (an absent field means "unchanged"). */
export const prefsPatchValidator = v.object({
  audioLang: v.optional(v.string()),
  subLang: v.optional(v.union(v.string(), v.null())),
  sounds: v.optional(v.boolean()),
  hiddenRows: v.optional(v.array(v.string())),
  rowOrder: v.optional(v.array(v.string())),
  skipIntro: v.optional(v.boolean()),
  skipRecap: v.optional(v.boolean()),
  autoNext: v.optional(v.boolean()),
  trailers: v.optional(v.boolean()),
  private: v.optional(v.boolean()),
});
export type PrefsPatch = Infer<typeof prefsPatchValidator>;

/** Shared by the server and the client's optimistic update, so both land on the same settings. */
export function mergePrefs<P extends Prefs>(prefs: P, patch: PrefsPatch): P {
  const { subLang, ...rest } = patch;
  const merged = { ...prefs };
  for (const [key, value] of Object.entries(rest)) if (value !== undefined) Object.assign(merged, { [key]: value });
  if (subLang === null) delete merged.subLang;
  else if (subLang !== undefined) merged.subLang = subLang;
  return merged;
}
