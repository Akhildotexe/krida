import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useAction, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../data/session";
import { logProblem } from "../../data/log";
import { toast } from "../../ui/toast";
import { currentScreen } from "../../ui/screen";
import { enterPlayerLandscape } from "../../ui/fullscreen";
import { useParty } from "../party";
import { errorMessage, type Media } from "./play";

export type YouTubeUpload = NonNullable<FunctionReturnType<typeof api.youtube.find>>;

// The server keeps what it found for days; within a visit, asking again would only repeat it.
const found = new Map<string, YouTubeUpload | null>();

/** A film's full-length upload on YouTube, looked for once `wanted` (nothing on TorBox to play). Films only. */
export function useYouTubeUpload(media: Pick<Media, "type" | "imdbId"> | undefined, wanted: boolean) {
  const { token } = useAuthed();
  const find = useAction(api.youtube.find);
  const id = media?.type === "movie" && wanted ? media.imdbId : undefined;
  const [answer, setAnswer] = useState<{ id: string; upload: YouTubeUpload | null }>();
  useEffect(() => {
    if (!id || found.has(id)) return;
    let live = true;
    find({ token, imdbId: id })
      .then((upload) => {
        found.set(id, upload);
        if (live) setAnswer({ id, upload });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id, token, find]);
  if (!id) return undefined;
  return found.get(id) ?? (answer?.id === id ? answer.upload : undefined);
}

/** Watch on YouTube: in the party you're in, for everyone, or in a room of your own. */
export function usePlayYouTube() {
  const { token } = useAuthed();
  const party = useParty();
  const navigate = useNavigate();
  const playYouTube = useMutation(api.rooms.playYouTube);
  return useCallback(
    async (media: Media, upload: YouTubeUpload, startAt = 0) => {
      enterPlayerLandscape();
      try {
        const roomId = await playYouTube({ token, roomId: party?._id, media, upload, startAt: startAt > 5 ? startAt : 0, screen: currentScreen() });
        navigate(`/watch/${roomId}`);
      } catch (error) {
        logProblem("play", `Couldn't start YouTube ${upload.videoId} for ${media.videoId}: ${String(error)}`, { party: !!party });
        toast.error(errorMessage(error, "Couldn't start it. Try again."));
      }
    },
    [token, party, playYouTube, navigate],
  );
}
