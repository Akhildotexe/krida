import { useCallback } from "react";
import { useNavigate } from "react-router";
import { useMutation } from "convex/react";
import { toast } from "sonner";
import { ConvexError } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { useAuthed } from "./session";
import type { Meta, Video } from "./cinemeta";
import { episodeTitle } from "./cinemeta";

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

/** Start watching: every playback happens in a room, so a friend can join at any point. */
export function usePlay() {
  const { token } = useAuthed();
  const navigate = useNavigate();
  const create = useMutation(api.rooms.create);
  const invite = useMutation(api.invites.send);

  return useCallback(
    async (
      media: Media,
      options: { startAt?: number; sourceIndex?: number; inviteIds?: Id<"profiles">[] } = {},
    ) => {
      try {
        const roomId = await create({
          token,
          media,
          startAt: options.startAt && options.startAt > 5 ? options.startAt : 0,
          sourceIndex: options.sourceIndex,
        });
        for (const toId of options.inviteIds ?? []) await invite({ token, roomId, toId });
        navigate(`/watch/${roomId}`);
      } catch (error) {
        toast.error(errorMessage(error, "Couldn't start playback. Try again."));
      }
    },
    [token, create, invite, navigate],
  );
}
