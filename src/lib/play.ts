import { useCallback } from "react";
import { useNavigate } from "react-router";
import { useMutation } from "convex/react";
import { toast } from "sonner";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useAuthed } from "./session";
import { useParty } from "./party";
import type { Meta, Video } from "./cinemeta";
import { episodeTitle, nextEpisode } from "./cinemeta";
import { playAdd } from "./sound";

export type Media = {
  type: "movie" | "series";
  imdbId: string;
  videoId: string;
  season?: number;
  episode?: number;
  name: string;
  episodeTitle?: string;
  poster?: string;
  background?: string;
  logo?: string;
  year?: string;
  ref?: { imdbId: string; season?: number; episode?: number };
};

export function mediaFor(meta: Meta, video?: Video): Media {
  return {
    type: meta.type,
    imdbId: meta.id,
    videoId: video ? video.id : meta.id,
    season: video?.season,
    episode: video?.episode,
    name: meta.name,
    episodeTitle: video ? episodeTitle(video) : undefined,
    ref: video?.imdb_id ? { imdbId: video.imdb_id, season: video.imdbSeason, episode: video.imdbEpisode } : undefined,
    poster: meta.poster,
    background: meta.background,
    logo: meta.logo,
    year: meta.releaseInfo ?? meta.year,
  };
}

export function errorMessage(error: unknown, fallback: string) {
  if (error instanceof ConvexError) return (error.data as { message?: string })?.message ?? fallback;
  return fallback;
}

/**
 * Start watching. Inside a party, Play switches what the party is watching, asking first if someone
 * is mid-watch; outside one, it opens a room just for you (which a friend can still join).
 */
export function usePlay() {
  const { token } = useAuthed();
  const party = useParty();
  const navigate = useNavigate();
  const create = useMutation(api.rooms.create);
  const requestSwitch = useMutation(api.rooms.requestSwitch);
  const playNow = useMutation(api.rooms.playNow);

  return useCallback(
    async (media: Media, options: { startAt?: number; sourceIndex?: number; sourceKey?: string } = {}) => {
      const startAt = options.startAt && options.startAt > 5 ? options.startAt : 0;
      const { sourceIndex, sourceKey } = options;
      try {
        if (party) {
          // A specific source is a deliberate choice: just do it.
          if (sourceIndex !== undefined)
            await playNow({ token, roomId: party._id, media, startAt, sourceIndex, sourceKey });
          else await requestSwitch({ token, roomId: party._id, media, startAt });
          navigate(`/watch/${party._id}`);
        } else {
          const roomId = await create({ token, media, startAt, sourceIndex, sourceKey });
          navigate(`/watch/${roomId}`);
        }
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't start playback. Try again."));
      }
    },
    [token, party, create, requestSwitch, playNow, navigate],
  );
}

/**
 * Start a watch party and invite people to it. With something picked it starts playing and opens
 * the player; an empty party is picked from wherever you are, so it stays put and returns the id.
 */
export function useStartParty() {
  const { token } = useAuthed();
  const navigate = useNavigate();
  const createParty = useMutation(api.rooms.createParty);
  return useCallback(
    async (inviteIds: Id<"profiles">[], media?: Media, startAt?: number) => {
      try {
        const roomId = await createParty({ token, inviteIds, media, startAt: startAt && startAt > 5 ? startAt : 0 });
        if (media) navigate(`/watch/${roomId}`);
        return roomId;
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't start the party. Try again."));
        return null;
      }
    },
    [token, createParty, navigate],
  );
}

/** Put something on the party's table: it starts once everyone here is in. */
export function useSuggest() {
  const { token } = useAuthed();
  const party = useParty();
  const suggest = useMutation(api.rooms.suggest);
  return useCallback(
    async (media: Media) => {
      if (!party) return;
      playAdd();
      try {
        await suggest({ token, roomId: party._id, media });
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't suggest that"));
      }
    },
    [token, party, suggest],
  );
}

/** "Watch after this" in the party you're in: the one thing lined up after the current title. */
export function useWatchAfter() {
  const { token } = useAuthed();
  const party = useParty();
  const setNext = useMutation(api.rooms.setNext);
  return useCallback(
    async (media: Media, roomId?: Id<"rooms">) => {
      const target = roomId ?? party?._id;
      if (!target) return;
      try {
        await setNext({ token, roomId: target, media });
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't line that up"));
      }
    },
    [token, party, setNext],
  );
}

export type ProgressItem = {
  videoId: string;
  season?: number;
  episode?: number;
  position: number;
  duration: number;
  finished: boolean;
  updatedAt: number;
};

/**
 * What "Play" should do for a title right now: resume here, the next episode here, or (for a show
 * you were watching elsewhere) the episode Simkl says comes next.
 */
export function playTarget(meta: Meta, progress: ProgressItem[] | undefined, simklNext?: { season: number; episode: number } | null) {
  const target = kridaTarget(meta, progress);
  if (meta.type === "movie" || !simklNext || (target.row && !target.row.finished)) return target;
  // Watched further somewhere else (Simkl knows): carry on from there.
  const episodes = (meta.videos ?? []).filter((v) => v.season > 0);
  const next = episodes.find((v) => v.season === simklNext.season && v.episode === simklNext.episode);
  if (!next || (next.released && new Date(next.released).getTime() > Date.now())) return target;
  const at = (v?: Video) => (v ? episodes.indexOf(v) : -1);
  return at(next) > at(target.video) ? { video: next, row: undefined } : target;
}

function kridaTarget(meta: Meta, progress: ProgressItem[] | undefined) {
  if (meta.type === "movie") {
    const row = progress?.[0];
    if (row && !row.finished && row.position > 60) return { video: undefined, row };
    return { video: undefined, row: undefined };
  }
  const episodes = (meta.videos ?? []).filter((v) => v.season > 0);
  const latest = progress?.[0];
  if (latest) {
    const current = episodes.find((v) => v.id === latest.videoId);
    if (current && !latest.finished) return { video: current, row: latest };
    const next = nextEpisode(meta, latest.videoId);
    if (next) return { video: next, row: undefined };
  }
  return { video: episodes[0], row: undefined };
}
