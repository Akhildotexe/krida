import { lazy, StrictMode, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Outlet, Route, Routes } from "react-router";
import { ConvexProvider, ConvexReactClient, useConvex, useMutation } from "convex/react";
import { api } from "../convex/_generated/api";
import { MotionConfig } from "motion/react";
import { Toaster } from "sonner";
import "./styles.css";
import { SessionProvider, useSession } from "./lib/session";
import { MineProvider } from "./lib/mine";
import { SyncProvider } from "./lib/sync";
import { useRecsRefresh } from "./features/home/recsRefresh";
import { ConvexQueryCacheProvider } from "convex-helpers/react/cache/provider";
import { useScrollMemory } from "./lib/scroll";
import { setSoundsEnabled, unlockAudioOnFirstGesture } from "./lib/sound";
import { startRefraction } from "./lib/refraction";
import { applySurfaces } from "./lib/surfaces";
import { startKeyboardRepair } from "./lib/keyboard";
import { ProfileGate } from "./features/settings/ProfileGate";
import { JoinTemporary } from "./features/party/JoinTemporary";
import { Search } from "./features/search/Search";
import { Title } from "./features/title/Title";
import { Settings } from "./features/settings/Settings";
import { ConnectSimkl } from "./features/settings/ConnectSimkl";
import { NotFound } from "./routes/NotFound";
import { BottomEdge, BottomNav, NavDock, TopNav } from "./components/nav";
import { SearchDraftProvider } from "./features/search/components/draft";
import { useSearchShortcut } from "./features/search/components/shortcut";
import { useFullscreenShortcut } from "./lib/fullscreen";
import { useMedia } from "./lib/media";
import { InviteListener } from "./features/party/invites";
import { PartyUIProvider } from "./features/party/partyEntry";
import { PartyProvider } from "./features/party/party";
import { PartyDock } from "./features/party/Dock";
import { Spinner } from "./components/ui";
import { CONVEX_URL } from "./lib/backend";
import { warmPlace } from "./lib/prefetch";
import { keptPlace } from "./lib/places";
import { Pages } from "./routes/Pages";

// The player (and hls.js) loads only when someone starts watching.
const Watch = lazy(() => import("./features/player/Watch").then((m) => ({ default: m.Watch }), reloadOntoNewBuild));

/**
 * A tab opened before a deploy still asks for the old build's chunks, which are gone, so the import
 * fails and the page goes blank. Reload onto the new build instead, at most once a minute so a real
 * outage can't loop.
 */
function reloadOntoNewBuild(error: unknown): Promise<never> {
  const key = "krida:reloaded-for-build";
  if (Date.now() - Number(sessionStorage.getItem(key) ?? 0) < 60_000) throw error;
  sessionStorage.setItem(key, String(Date.now()));
  location.reload();
  // Keep showing the loading screen until the reload takes over.
  return new Promise(() => {});
}

const convex = new ConvexReactClient(CONVEX_URL);
unlockAudioOnFirstGesture();
applySurfaces();
startRefraction();
startKeyboardRepair();

function Gate() {
  const { token, me, setToken } = useSession();
  // Opening on Home or the Library, its first queries go out with the session check rather than after it.
  const convex = useConvex();
  useEffect(() => {
    const opened = keptPlace(location.pathname);
    if (token && opened) warmPlace(convex, token, opened);
  }, [convex, token]);
  // A token the server no longer knows (signed out elsewhere, password changed) goes back to the gate.
  useEffect(() => {
    if (token && me === null) setToken(null);
  }, [token, me, setToken]);
  useEffect(() => {
    setSoundsEnabled(me?.prefs.sounds ?? true);
  }, [me?.prefs.sounds]);
  // Opening Krida, or coming back to it, catches up with Simkl. The server decides whether it's due
  // (at most every ten minutes); this only avoids asking more than once a minute.
  const touchSimkl = useMutation(api.simkl.touch);
  const signedIn = !!me;
  useEffect(() => {
    if (!token || !signedIn) return;
    let last = 0;
    const touch = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 60_000) return;
      last = Date.now();
      void touchSimkl({ token }).catch(() => {});
    };
    touch();
    document.addEventListener("visibilitychange", touch);
    window.addEventListener("focus", touch);
    return () => {
      document.removeEventListener("visibilitychange", touch);
      window.removeEventListener("focus", touch);
    };
  }, [token, signedIn, touchSimkl]);

  if (!token) return <ProfileGate />;
  if (me === undefined)
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner className="text-fg-faint" />
      </div>
    );
  if (me === null) return <ProfileGate />;
  return (
    <PartyProvider>
      <PartyUIProvider>
        <InviteListener />
        <SyncProvider key={token}>
          <MineProvider>
            <RecsRefresh />
            <Outlet />
          </MineProvider>
        </SyncProvider>
      </PartyUIProvider>
    </PartyProvider>
  );
}

/** Keeps this profile's picks up to date while it's signed in. */
function RecsRefresh() {
  useRecsRefresh();
  return null;
}

function Shell() {
  useScrollMemory();
  useSearchShortcut();
  useFullscreenShortcut();
  // Only the nav this screen shows is mounted: a hidden one would still measure and re-render on every page.
  const wide = useMedia("(min-width: 768px)");
  return (
    <SearchDraftProvider>
      <TopNav />
      {/* The docked Party panel sets --dock-width, so the page makes room beside it. The bottom keeps
          clear of the floating dock (the tab bar on phones). */}
      <div className="pr-(--dock-width) pb-[calc(88px+env(safe-area-inset-bottom))] md:pb-24">
        <Pages />
      </div>
      <PartyDock />
      <BottomEdge />
      {wide ? <NavDock /> : <BottomNav />}
    </SearchDraftProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConvexProvider client={convex}>
      {/* Pages keep their queries for a few minutes after you leave them, so going back is instant. */}
      <ConvexQueryCacheProvider expiration={3 * 60_000}>
        <SessionProvider>
          <MotionConfig reducedMotion="user">
            <BrowserRouter>
              <Routes>
                <Route path="/join" element={<JoinTemporary />} />
                <Route element={<Gate />}>
                  <Route
                    path="/watch/:roomId"
                    element={
                      <Suspense fallback={<div className="h-dvh bg-black" />}>
                        <Watch />
                      </Suspense>
                    }
                  />
                  <Route element={<Shell />}>
                    {/* Home and Library are drawn by Pages, which keeps them; these only claim their paths. */}
                    <Route index element={null} />
                    <Route path="search" element={<Search />} />
                    <Route path="title/:type/:id" element={<Title />} />
                    <Route path="library" element={null} />
                    <Route path="settings" element={<Settings />} />
                    <Route path="connect/simkl" element={<ConnectSimkl />} />
                    <Route path="*" element={<NotFound />} />
                  </Route>
                </Route>
              </Routes>
            </BrowserRouter>
            <Toaster
              theme="dark"
              position="bottom-right"
              offset={{ bottom: 96, right: "calc(24px + var(--dock-width, 0px))" }}
              mobileOffset={{ bottom: "calc(88px + env(safe-area-inset-bottom))" }}
              toastOptions={{
                className: "glass-thick! text-fg! border-0! rounded-[20px]! font-sans!",
              }}
            />
          </MotionConfig>
        </SessionProvider>
      </ConvexQueryCacheProvider>
    </ConvexProvider>
  </StrictMode>,
);
