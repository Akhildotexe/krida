/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as catalogs from "../catalogs.js";
import type * as crons from "../crons.js";
import type * as engine from "../engine.js";
import type * as feedback from "../feedback.js";
import type * as http from "../http.js";
import type * as invites from "../invites.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_episodes from "../lib/episodes.js";
import type * as lib_imdb from "../lib/imdb.js";
import type * as lib_libraryViews from "../lib/libraryViews.js";
import type * as lib_mdblist from "../lib/mdblist.js";
import type * as lib_parse from "../lib/parse.js";
import type * as lib_prefs from "../lib/prefs.js";
import type * as lib_providers from "../lib/providers.js";
import type * as lib_rank from "../lib/rank.js";
import type * as lib_ratings from "../lib/ratings.js";
import type * as lib_recsJob from "../lib/recsJob.js";
import type * as lib_simkl from "../lib/simkl.js";
import type * as lib_stats from "../lib/stats.js";
import type * as lib_statsCache from "../lib/statsCache.js";
import type * as lib_statsShape from "../lib/statsShape.js";
import type * as lib_tags from "../lib/tags.js";
import type * as lib_tmdb from "../lib/tmdb.js";
import type * as lib_unwatched from "../lib/unwatched.js";
import type * as lib_watchStatus from "../lib/watchStatus.js";
import type * as lib_youtube from "../lib/youtube.js";
import type * as library from "../library.js";
import type * as messages from "../messages.js";
import type * as preview from "../preview.js";
import type * as profiles from "../profiles.js";
import type * as progress from "../progress.js";
import type * as ratings from "../ratings.js";
import type * as recs from "../recs.js";
import type * as rooms from "../rooms.js";
import type * as simkl from "../simkl.js";
import type * as sources from "../sources.js";
import type * as titles from "../titles.js";
import type * as trailers from "../trailers.js";
import type * as wrapped from "../wrapped.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  catalogs: typeof catalogs;
  crons: typeof crons;
  engine: typeof engine;
  feedback: typeof feedback;
  http: typeof http;
  invites: typeof invites;
  "lib/auth": typeof lib_auth;
  "lib/episodes": typeof lib_episodes;
  "lib/imdb": typeof lib_imdb;
  "lib/libraryViews": typeof lib_libraryViews;
  "lib/mdblist": typeof lib_mdblist;
  "lib/parse": typeof lib_parse;
  "lib/prefs": typeof lib_prefs;
  "lib/providers": typeof lib_providers;
  "lib/rank": typeof lib_rank;
  "lib/ratings": typeof lib_ratings;
  "lib/recsJob": typeof lib_recsJob;
  "lib/simkl": typeof lib_simkl;
  "lib/stats": typeof lib_stats;
  "lib/statsCache": typeof lib_statsCache;
  "lib/statsShape": typeof lib_statsShape;
  "lib/tags": typeof lib_tags;
  "lib/tmdb": typeof lib_tmdb;
  "lib/unwatched": typeof lib_unwatched;
  "lib/watchStatus": typeof lib_watchStatus;
  "lib/youtube": typeof lib_youtube;
  library: typeof library;
  messages: typeof messages;
  preview: typeof preview;
  profiles: typeof profiles;
  progress: typeof progress;
  ratings: typeof ratings;
  recs: typeof recs;
  rooms: typeof rooms;
  simkl: typeof simkl;
  sources: typeof sources;
  titles: typeof titles;
  trailers: typeof trailers;
  wrapped: typeof wrapped;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
