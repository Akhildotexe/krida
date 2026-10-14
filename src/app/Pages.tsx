import { Activity, Suspense, useState, type ReactNode } from "react";
import { Outlet, useLocation } from "react-router";
import { keptPlace } from "./places";
import { Home } from "../features/home";
import { Library } from "../features/library";

/**
 * The page. Home and Library stay mounted once visited and are only hidden (<Activity>) while you're elsewhere,
 * so going back shows them as you left them at once instead of building every row again. Hidden, their effects
 * are cleaned up: trailers stop and their queries rest in the cache. Every other page is routed as usual.
 *
 * Switching is instant, like a tab bar; the dock's lens carries the movement. A fade over the whole page
 * composites every glass surface on it for each frame, and dropped frames on every switch.
 */
export function Pages() {
  const { pathname } = useLocation();
  const kept = keptPlace(pathname);
  const [visited, setVisited] = useState<string[]>([]);
  if (kept && !visited.includes(kept)) setVisited([...visited, kept]);
  const keep = (id: string, page: ReactNode) =>
    visited.includes(id) && (
      <Activity mode={kept === id ? "visible" : "hidden"}>
        <Suspense>{page}</Suspense>
      </Activity>
    );
  // Pages other than Home load their code after start-up (lazyPage); one opened first draws once it arrives.
  return (
    <>
      {keep("home", <Home />)}
      {keep("library", <Library />)}
      {!kept && (
        <Suspense>
          <Outlet />
        </Suspense>
      )}
    </>
  );
}
