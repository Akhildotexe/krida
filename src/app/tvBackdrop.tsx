// The TV's picture behind its rows.
import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { art } from "../data/cinemeta";
import { tv } from "../ui/tv";

/**
 * The picture behind a page of rows on a TV: the focused card's backdrop, faint, fading in as focus moves, as Google
 * TV's home does. Title pages and the player bring their own picture.
 */
export function TvBackdrop() {
  const [src, setSrc] = useState<string | null>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    if (!tv) return;
    const onFocus = (e: FocusEvent) => {
      const link = (e.target as Element | null)?.closest?.("[data-card] a[href]");
      const id = link && /\/title\/[a-z]+\/(tt\d+)/.exec(link.getAttribute("href") ?? "")?.[1];
      if (id) setSrc(art.background(id) ?? null);
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
  }, []);
  if (!tv || !src || pathname.startsWith("/title/") || pathname.startsWith("/watch/")) return null;
  return (
    <div aria-hidden className="tv-backdrop">
      <img key={src} src={src} alt="" decoding="async" />
    </div>
  );
}
