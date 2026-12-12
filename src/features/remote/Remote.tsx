// The phone as the TV's remote: what the TV shows, a pad for its focus, and the player's buttons while a film plays.
import { useState, type ReactNode } from "react";
import {
  ArrowCounterClockwiseIcon,
  ArrowClockwiseIcon,
  ArrowLeftIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CaretUpIcon,
  HouseIcon,
  MagnifyingGlassIcon,
  PauseIcon,
  PlayIcon,
  TelevisionSimpleIcon,
} from "@phosphor-icons/react";
import { tick } from "../../ui/haptics";
import { cx } from "../../ui/ui";
import { type ScreenCommand, useTargetScreen, useSendToScreen } from "./screens";
import { toast } from "../../ui/toast";

/**
 * Remote, from Home or Settings. It drives the TV chosen on this phone: the pad
 * moves the TV's focus and OK presses, as its own remote does, and while a film plays the player's buttons show
 * under it. Presses go through Krida's backend, so the phone can be on any network.
 */
export function RemotePage() {
  const { screen, screens, choose } = useTargetScreen();
  const send = useSendToScreen();
  const [query, setQuery] = useState("");
  // Shows the press at once; the TV's own report comes a moment later and takes over once it differs from the one
  // the press was made on.
  const [pressed, setPressed] = useState<{ paused: boolean; on: boolean | undefined } | null>(null);
  const paused = pressed && pressed.on === screen?.state.paused ? pressed.paused : screen?.state.paused;

  if (screens === undefined) return <main className="min-h-[60dvh]" />;
  const picker = screens.length > 1 || (screens.length === 1 && !screen) ? (
    <select aria-label="Choose TV" value={screen?._id ?? ""} onChange={(e) => { setPressed(null); choose(e.target.value); }}
      className="h-12 w-full rounded-control bg-raised px-4 text-body">
      <option disabled value="">Choose TV</option>
      {screens.map((s) => <option key={s._id} value={s._id}>{s.name} · {describe(s.state.path, s.state.title)} · {s._id.slice(-4)}</option>)}
    </select>
  ) : null;
  if (!screen && picker) return <main className="mx-auto max-w-sm px-6 pt-24">{picker}</main>;
  if (!screen)
    return (
      <main className="mx-auto flex min-h-[70dvh] max-w-sm flex-col items-center justify-center gap-3 px-6 text-center">
        <TelevisionSimpleIcon aria-hidden size={40} className="text-fg-faint" />
        <h1 className="text-title font-semibold">No TV is on</h1>
        <p className="text-body text-fg-muted">Turn on your TV and open Krida there, signed in to your profile. It shows up here in a few seconds.</p>
      </main>
    );

  const press = (command: ScreenCommand) => {
    tick();
    void send(screen._id, command).catch(() => {
      setPressed(null);
      toast.error("Couldn’t reach the TV. Open Krida there and try again.");
    });
  };
  const { state } = screen;

  return (
    <main className="mx-auto flex min-h-[80dvh] w-full max-w-sm flex-col items-center gap-6 px-6 pt-20 pb-10">
      {picker}
      <header className="flex w-full items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-raised text-fg">
          <TelevisionSimpleIcon aria-hidden size={22} />
        </span>
        <div className="min-w-0">
          <h1 className="text-subhead font-semibold">{screen.name}</h1>
          <p className="truncate text-body text-fg-muted">{state.watching ? `Watching ${state.title}` : `On ${describe(state.path, state.title)}`}</p>
        </div>
      </header>

      {!state.watching && (
        <form className="flex w-full items-center gap-2 rounded-full bg-raised pl-5 pr-1" onSubmit={(event) => {
          event.preventDefault();
          if (query.trim().length < 2) return;
          press({ kind: "open", path: "/search?q=" + encodeURIComponent(query.trim()), play: false });
          event.currentTarget.querySelector("input")?.blur();
        }}>
          <input type="search" className="h-13 min-w-0 flex-1 bg-transparent text-body" aria-label="Search on TV"
            placeholder="Search on TV" maxLength={160} value={query} onChange={(event) => setQuery(event.target.value)} />
          <button aria-label="Send search to TV" className="press grid size-11 place-items-center rounded-full bg-accent text-on-accent disabled:opacity-40"
            disabled={query.trim().length < 2}>
            <MagnifyingGlassIcon size={22} />
          </button>
        </form>
      )}

      {state.watching && state.duration ? (
        <div className="w-full" aria-hidden>
          <div className="h-1 overflow-hidden rounded-full bg-white/15">
            <div className="h-full rounded-full bg-fg" style={{ width: `${Math.min(100, ((state.position ?? 0) / state.duration) * 100)}%` }} />
          </div>
          <div className="mt-1.5 flex justify-between text-caption text-fg-faint tabular-nums">
            <span>{clock(state.position ?? 0)}</span>
            <span>−{clock(state.duration - (state.position ?? 0))}</span>
          </div>
        </div>
      ) : null}

      <div role="group" aria-label="Move around the TV" className="relative size-[min(78vw,300px)] rounded-full bg-raised shadow-raised">
        <PadButton label="Up" className="top-2 left-1/2 -translate-x-1/2" onPress={() => press({ kind: "key", key: "up" })}>
          <CaretUpIcon weight="bold" />
        </PadButton>
        <PadButton label="Down" className="bottom-2 left-1/2 -translate-x-1/2" onPress={() => press({ kind: "key", key: "down" })}>
          <CaretDownIcon weight="bold" />
        </PadButton>
        <PadButton label="Left" className="top-1/2 left-2 -translate-y-1/2" onPress={() => press({ kind: "key", key: "left" })}>
          <CaretLeftIcon weight="bold" />
        </PadButton>
        <PadButton label="Right" className="top-1/2 right-2 -translate-y-1/2" onPress={() => press({ kind: "key", key: "right" })}>
          <CaretRightIcon weight="bold" />
        </PadButton>
        <button
          type="button"
          aria-label="OK"
          onClick={() => press({ kind: "key", key: "ok" })}
          className="press absolute inset-[30%] grid place-items-center rounded-full bg-overlay text-subhead font-semibold text-fg"
        >
          OK
        </button>
      </div>

      <div className="flex w-full justify-between">
        <RoundButton label="Back" onPress={() => press({ kind: "key", key: "back" })}>
          <ArrowLeftIcon />
        </RoundButton>
        {state.watching && (
          <>
            <RoundButton label="Back 10 seconds" onPress={() => press({ kind: "seek", by: -10 })}>
              <ArrowCounterClockwiseIcon />
            </RoundButton>
            <RoundButton
              label={paused ? "Play" : "Pause"}
              primary
              onPress={() => {
                setPressed({ paused: !paused, on: state.paused });
                press({ kind: "playPause" });
              }}
            >
              {paused ? <PlayIcon weight="fill" /> : <PauseIcon weight="fill" />}
            </RoundButton>
            <RoundButton label="Forward 10 seconds" onPress={() => press({ kind: "seek", by: 10 })}>
              <ArrowClockwiseIcon />
            </RoundButton>
          </>
        )}
        <RoundButton label="Home" onPress={() => press({ kind: "key", key: "home" })}>
          <HouseIcon />
        </RoundButton>
      </div>
    </main>
  );
}

function PadButton({ label, className, onPress, children }: { label: string; className: string; onPress: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} onClick={onPress} className={cx("press absolute grid size-16 place-items-center rounded-full text-[26px] text-fg-muted active:text-fg", className)}>
      {children}
    </button>
  );
}

function RoundButton({ label, primary, onPress, children }: { label: string; primary?: boolean; onPress: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onPress}
      className={cx(
        "press grid size-14 place-items-center rounded-full text-[22px]",
        primary ? "bg-accent text-on-accent" : "bg-raised text-fg shadow-raised",
      )}
    >
      {children}
    </button>
  );
}

/** Where the TV is, in a few words. */
function describe(path: string, title: string) {
  if (path === "/tv") return "TV home";
  if (path === "/") return "Home";
  if (path.startsWith("/search")) return "Search";
  if (path.startsWith("/library")) return "Library";
  if (path.startsWith("/settings")) return "Settings";
  return title && title !== "Krida" ? title : "Krida";
}

function clock(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}
