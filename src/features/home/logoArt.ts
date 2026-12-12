import { useEffect, useSyncExternalStore } from "react";
import { art } from "../../data/cinemeta";

/**
 * Title logos for Samsung Home. Metahub centres each logo in a fixed transparent canvas, so drawn as it comes a
 * logo floats away from the corner it should sit in. Each one is trimmed to its ink once and kept for the session:
 * moving back to a title, or on to one its row warmed, shows the logo in the same frame.
 */
const logos = new Map<string, string | null>();
const pending = new Set<string>();
const watchers = new Set<() => void>();

function trimmed(image: HTMLImageElement) {
  const scale = Math.min(1, 640 / image.naturalWidth);
  const width = Math.round(image.naturalWidth * scale);
  const height = Math.round(image.naturalHeight * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 24) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < left) return null;
  const crop = document.createElement("canvas");
  crop.width = right - left + 1;
  crop.height = bottom - top + 1;
  crop.getContext("2d")!.drawImage(canvas, left, top, crop.width, crop.height, 0, 0, crop.width, crop.height);
  return crop.toDataURL("image/png");
}

/** A title's trimmed logo; null when it has none, undefined while that isn't known yet. */
export function logoOf(id: string) {
  const url = art.logo(id);
  return url ? logos.get(url) : null;
}

/** Load and trim a title's logo, once. */
export function warmLogo(id: string) {
  const url = art.logo(id);
  if (!url || logos.has(url) || pending.has(url)) return;
  pending.add(url);
  const image = new Image();
  const settle = (logo: string | null) => {
    logos.set(url, logo);
    pending.delete(url);
    for (const watcher of watchers) watcher();
  };
  image.crossOrigin = "anonymous";
  image.onload = () => {
    try {
      settle(trimmed(image));
    } catch {
      // A canvas the browser won't read back: draw the logo as it came.
      settle(url);
    }
  };
  image.onerror = () => settle(null);
  image.src = url;
}

const subscribe = (watcher: () => void) => {
  watchers.add(watcher);
  return () => { watchers.delete(watcher); };
};

/** The logo to draw for a title, loading it when it's first asked for. */
export function useLogo(id: string) {
  useEffect(() => warmLogo(id), [id]);
  return useSyncExternalStore(subscribe, () => logoOf(id));
}
