// Lets node run the picks scripts, which import server/ and shared/ code written for bundlers: "./cache.js" is
// really cache.ts, and convex/lib imports name no extension at all.
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (!specifier.startsWith(".")) throw error;
      if (specifier.endsWith(".js")) return next(specifier.replace(/\.js$/, ".ts"), context);
      if (!/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
      throw error;
    }
  },
});
