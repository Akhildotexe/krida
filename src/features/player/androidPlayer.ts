// The player inside Krida's Android app: what the phone does for it (src/ui/android.ts). Nothing here runs in a
// browser.
import { useEffect, useState } from "react";
import { android, onAndroid } from "../../ui/android";
import { chosenScreenBrightness, type TouchLevel } from "./touch";

/**
 * Tells the app the player is open and whether it plays: the screen stays on while it does, leaving the app shrinks
 * it into the small picture-in-picture window, and the phone's brightness comes back as the player closes. The
 * small window's play button and closing it reach the player as `togglePlay`, so in a party they move everyone, as
 * the buttons on screen do. Returns the small window (null outside the app), shown with only the picture in it.
 */
export function useAndroidPlayer({ video, paused, togglePlay }: { video: HTMLVideoElement | null; paused: boolean; togglePlay: () => void }) {
  const [pip, setPip] = useState(false);

  useEffect(() => {
    if (!android) return;
    android.setPlayer(true);
    // A brightness you chose carries on to the next episode, whose player is a new one.
    const chosen = chosenScreenBrightness();
    if (chosen !== null) android.setBrightness(chosen);
    return () => android?.setPlayer(false);
  }, []);

  useEffect(() => {
    android?.setPlaying(!paused);
  }, [paused]);

  useEffect(() => {
    if (!android || !video) return;
    const size = () => {
      if (video.videoWidth) android?.setVideoSize(video.videoWidth, video.videoHeight);
    };
    size();
    video.addEventListener("loadedmetadata", size);
    video.addEventListener("resize", size);
    return () => {
      video.removeEventListener("loadedmetadata", size);
      video.removeEventListener("resize", size);
    };
  }, [video]);

  useEffect(() => {
    if (!android) return;
    return onAndroid((e) => {
      if (e.type === "pip") setPip(e.on);
      else if (e.type === "media" && (e.action === "toggle" || (video && !video.paused))) togglePlay();
    });
  }, [video, togglePlay]);

  // The small window shows the picture alone (styles.css hides the rest under html[data-pip]).
  useEffect(() => {
    if (!pip) return;
    document.documentElement.dataset.pip = "";
    return () => {
      delete document.documentElement.dataset.pip;
    };
  }, [pip]);

  return android?.canPictureInPicture() ? { on: pip, toggle: () => android?.enterPictureInPicture() } : null;
}

/** The phone's volume keys, in the player: the phone's volume moves, and Krida's own meter shows where it is. */
export function useAndroidVolumeKeys(showLevel: (level: TouchLevel, linger: boolean) => void) {
  useEffect(() => {
    if (!android) return;
    return onAndroid((e) => {
      if (e.type === "volume") showLevel({ kind: "volume", value: e.value }, true);
    });
  }, [showLevel]);
}
