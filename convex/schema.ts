import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const mediaValidator = v.object({
  type: v.union(v.literal("movie"), v.literal("series")),
  imdbId: v.string(),
  // Stremio video id: "tt123" for movies, "tt123:1:2" for episodes
  videoId: v.string(),
  season: v.optional(v.number()),
  episode: v.optional(v.number()),
  name: v.string(),
  episodeTitle: v.optional(v.string()),
  poster: v.optional(v.string()),
  background: v.optional(v.string()),
  logo: v.optional(v.string()),
  year: v.optional(v.string()),
  // For anime (Kitsu ids): the same episode on IMDb, which IntroDB and subtitles understand.
  ref: v.optional(v.object({ imdbId: v.string(), season: v.optional(v.number()), episode: v.optional(v.number()) })),
});

export const prefsValidator = v.object({
  audioLang: v.string(),
  subLang: v.optional(v.string()),
  sounds: v.boolean(),
  // Home rows this profile hid, and its own order for them (row keys).
  hiddenRows: v.optional(v.array(v.string())),
  rowOrder: v.optional(v.array(v.string())),
});

/** A title as catalogs and the recommender see it: display fields plus the features used to compare. */
export const catalogItemValidator = v.object({
  id: v.string(),
  type: v.union(v.literal("movie"), v.literal("series")),
  name: v.string(),
  poster: v.optional(v.string()),
  background: v.optional(v.string()),
  logo: v.optional(v.string()),
  year: v.optional(v.string()),
  description: v.optional(v.string()),
  rating: v.optional(v.number()),
  popularity: v.optional(v.number()),
  genres: v.array(v.string()),
  cast: v.array(v.string()),
  director: v.array(v.string()),
  writer: v.array(v.string()),
});

export const recItemValidator = v.object({
  id: v.string(),
  type: v.union(v.literal("movie"), v.literal("series")),
  name: v.string(),
  poster: v.optional(v.string()),
  background: v.optional(v.string()),
  logo: v.optional(v.string()),
  year: v.optional(v.string()),
  description: v.optional(v.string()),
  rating: v.optional(v.number()),
  genres: v.array(v.string()),
  reason: v.optional(v.string()),
});

export const queueItemValidator = v.object({
  id: v.string(),
  media: mediaValidator,
  addedBy: v.id("profiles"),
  addedAt: v.number(),
});

export const introValidator = v.object({ start: v.number(), end: v.number(), source: v.string() });

export const sourceSummaryValidator = v.object({
  addon: v.string(),
  resolution: v.optional(v.string()),
  quality: v.optional(v.string()),
  size: v.optional(v.number()),
  filename: v.optional(v.string()),
});

export default defineSchema({
  profiles: defineTable({
    name: v.string(),
    hue: v.number(),
    passwordHash: v.string(),
    salt: v.string(),
    order: v.number(),
    failedAttempts: v.number(),
    lockedUntil: v.optional(v.number()),
    prefs: prefsValidator,
  }),

  // Catalog rows (AIOStreams catalogs, Cinemeta popular and genre rows), refreshed on a schedule so
  // the home screen reads them instantly.
  catalogCache: defineTable({
    key: v.string(),
    title: v.string(),
    type: v.union(v.literal("movie"), v.literal("series")),
    source: v.string(),
    items: v.array(catalogItemValidator),
    fetchedAt: v.number(),
  }).index("by_key", ["key"]),

  // Features for titles someone watched, to compare candidates against.
  metaCache: defineTable({
    item: catalogItemValidator,
    fetchedAt: v.number(),
  }).index("by_item_id", ["item.id"]),

  // Recommendation rows per profile, recomputed when what they watch changes.
  recs: defineTable({
    profileId: v.id("profiles"),
    kind: v.union(v.literal("picks"), v.literal("because"), v.literal("together"), v.literal("taste")),
    title: v.string(),
    seedId: v.optional(v.string()),
    genres: v.optional(v.array(v.string())),
    items: v.array(recItemValidator),
    order: v.number(),
    computedAt: v.number(),
  }).index("by_profile", ["profileId", "order"]),

  sessions: defineTable({
    profileId: v.id("profiles"),
    tokenHash: v.string(),
    createdAt: v.number(),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_profile", ["profileId"]),

  library: defineTable({
    profileId: v.id("profiles"),
    type: v.union(v.literal("movie"), v.literal("series")),
    imdbId: v.string(),
    name: v.string(),
    poster: v.optional(v.string()),
    year: v.optional(v.string()),
    addedAt: v.number(),
  })
    .index("by_profile", ["profileId", "addedAt"])
    .index("by_profile_imdb", ["profileId", "imdbId"]),

  progress: defineTable({
    profileId: v.id("profiles"),
    media: mediaValidator,
    position: v.number(),
    duration: v.number(),
    finished: v.boolean(),
    hidden: v.optional(v.boolean()),
    updatedAt: v.number(),
  })
    .index("by_profile_updated", ["profileId", "updatedAt"])
    .index("by_profile_video", ["profileId", "media.videoId"])
    .index("by_profile_imdb", ["profileId", "media.imdbId", "updatedAt"]),

  // Raw addon results stay on the server: their URLs carry account credentials.
  sourceLists: defineTable({
    key: v.string(),
    items: v.array(
      v.object({
        url: v.string(),
        name: v.string(),
        description: v.string(),
        filename: v.optional(v.string()),
        size: v.optional(v.number()),
      }),
    ),
    fetchedAt: v.number(),
  }).index("by_key", ["key"]),

  streams: defineTable({
    torrentId: v.number(),
    fileId: v.number(),
    hash: v.optional(v.string()),
    presignedToken: v.string(),
    domain: v.string(),
    duration: v.optional(v.number()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    videoCodec: v.optional(v.string()),
    size: v.optional(v.number()),
    osHash: v.optional(v.string()),
    intro: v.optional(introValidator),
    recap: v.optional(introValidator),
    outro: v.optional(introValidator),
    // What it was prepared for, so a queued title or the next episode can start instantly.
    videoId: v.optional(v.string()),
    sourceIndex: v.optional(v.number()),
    source: v.optional(sourceSummaryValidator),
    audios: v.array(
      v.object({
        language: v.optional(v.string()),
        title: v.optional(v.string()),
        codec: v.optional(v.string()),
        channels: v.optional(v.number()),
      }),
    ),
    createdAt: v.number(),
  }).index("by_videoId", ["videoId", "createdAt"]),

  rooms: defineTable({
    hostId: v.id("profiles"),
    // "solo": someone pressed Play. "party": a shared space that outlives any one title.
    kind: v.optional(v.union(v.literal("solo"), v.literal("party"))),
    // Empty while a party is still picking what to watch.
    media: v.optional(mediaValidator),
    queue: v.optional(v.array(queueItemValidator)),
    requestedBy: v.optional(v.id("profiles")),
    status: v.union(
      v.literal("idle"),
      v.literal("choosing"),
      v.literal("preparing"),
      v.literal("ready"),
      v.literal("error"),
    ),
    step: v.optional(v.string()),
    error: v.optional(v.string()),
    streamId: v.optional(v.id("streams")),
    source: v.optional(sourceSummaryValidator),
    sourceIndex: v.optional(v.number()),
    jobId: v.optional(v.number()),
    playback: v.object({
      playing: v.boolean(),
      position: v.number(),
      anchorAt: v.number(),
      seq: v.number(),
      by: v.optional(v.id("profiles")),
      action: v.optional(v.string()),
    }),
    createdAt: v.number(),
    lastActiveAt: v.number(),
    closedAt: v.optional(v.number()),
  }).index("by_lastActive", ["lastActiveAt"]),

  roomMembers: defineTable({
    roomId: v.id("rooms"),
    profileId: v.id("profiles"),
    joinedAt: v.number(),
    lastSeenAt: v.number(),
    buffering: v.boolean(),
    position: v.number(),
    // In the player right now, as opposed to browsing elsewhere in the app.
    watching: v.optional(v.boolean()),
    left: v.boolean(),
  })
    .index("by_room", ["roomId"])
    .index("by_room_profile", ["roomId", "profileId"])
    .index("by_profile", ["profileId", "lastSeenAt"]),

  invites: defineTable({
    roomId: v.id("rooms"),
    fromId: v.id("profiles"),
    toId: v.id("profiles"),
    status: v.union(
      v.literal("pending"),
      v.literal("accepted"),
      v.literal("declined"),
      v.literal("cancelled"),
    ),
    createdAt: v.number(),
  })
    .index("by_to_status", ["toId", "status"])
    .index("by_room", ["roomId"]),

  messages: defineTable({
    roomId: v.id("rooms"),
    profileId: v.id("profiles"),
    kind: v.union(v.literal("chat"), v.literal("reaction"), v.literal("event")),
    body: v.string(),
    createdAt: v.number(),
  }).index("by_room", ["roomId", "createdAt"]),
});
