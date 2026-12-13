import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import {
  ArrowLeftIcon, CaretDownIcon, CaretLeftIcon, CaretRightIcon, CaretUpIcon,
  HouseIcon, MagnifyingGlassIcon, PauseIcon, PlayIcon, TelevisionSimpleIcon,
} from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../data/session";
import { enterPlayerLandscape, leavePlayerLandscape } from "../../ui/fullscreen";
import { currentScreen } from "../../ui/screen";
import { formatTime } from "../../ui/format";
import { Button, IconButton } from "../../ui/ui";
import { toast } from "../../ui/toast";
import { mediaLabel, useParty, useServerNow } from "../party";
import { TvList } from "./Picker";
import { destination, type Command, type Destination, type Tv, usePress, useTvs } from "./televisions";

const input = "min-w-0 flex-1 rounded-full bg-surface px-4 py-3 text-body";
const failed = () => toast.error("Couldn’t reach the TV. Open Krida there and try again.");

function Playback({ target, video, title }: {
  target: Destination; video: Pick<NonNullable<Tv["state"]["video"]>, "paused" | "duration" | "position">; title: string;
}) {
  const press = usePress();
  const send = (command: Command) => void press(target, command).catch(failed);
  return (
    <section className="flex flex-col gap-4 rounded-sheet bg-surface p-5">
      <h2 className="text-subhead font-semibold">{title}</h2>
      <div>
        <div className="h-1 overflow-hidden rounded-full bg-white/15">
          <div className="h-full bg-fg" style={{ width: Math.min(100, video.position / (video.duration || 1) * 100) + "%" }} />
        </div>
        <p className="mt-2 flex justify-between text-caption text-fg-muted tabular-nums">
          <span>{formatTime(video.position)}</span><span>{formatTime(video.duration)}</span>
        </p>
      </div>
      <div className="flex items-center justify-evenly">
        <Button variant="ghost" aria-label="Back 10 seconds" onClick={() => send({ kind: "seek", by: -10 })}>−10 s</Button>
        <Button variant="primary" size="lg" aria-label={video.paused ? "Resume" : "Pause"} onClick={() => send({ kind: "pause", paused: !video.paused })}>
          {video.paused ? <PlayIcon weight="fill" /> : <PauseIcon weight="fill" />}
        </Button>
        <Button variant="ghost" aria-label="Forward 10 seconds" onClick={() => send({ kind: "seek", by: 10 })}>+10 s</Button>
      </div>
    </section>
  );
}

function Owner({ tv, disconnect }: { tv: Tv; disconnect: () => void }) {
  const { token } = useAuthed();
  const party = useParty();
  const press = usePress();
  const rename = useMutation(api.televisions.rename);
  const create = useMutation(api.rooms.create);
  const navigate = useNavigate();
  const [name, setName] = useState(tv.name);
  const [editing, edit] = useState(/^Samsung TV [0-9A-F]{4}$/.test(tv.name));
  const [text, setText] = useState("");
  const [moving, move] = useState(false);
  const video = tv.state.video;
  const send = (command: Command) => void press(destination(tv), command).catch(failed);
  const key = (key: Extract<Command,{kind:"key"}>["key"]) => send({ kind: "key", key });
  async function take() {
    move(true);
    enterPlayerLandscape();
    try {
      const target = destination(tv);
      const result = await press(target, { kind: "take" });
      const paused = result?.tv.state.video;
      if (!paused || !result || paused.id !== target.video) throw new Error("Video changed");
      const room = await create({ token, media: paused.media, startAt: paused.position, screen: currentScreen() });
      navigate("/watch/" + room, { state: { fromTv: { target, request: result.request } } });
    } catch { leavePlayerLandscape(); failed(); move(false); }
  }
  return (
    <>
      <div className="flex items-center gap-3">
        <TelevisionSimpleIcon size={28} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-title font-semibold">{tv.name}</h1>
          <p className="text-body text-fg-muted">{video ? video.paused ? "Paused" : "Playing" : tv.state.page}</p>
        </div>
        <Button variant="ghost" onClick={() => { setName(tv.name); edit(!editing); }}>Rename</Button>
      </div>
      {editing && (
        <form className="flex gap-2" onSubmit={e => {
          e.preventDefault();
          void rename({ token, id: tv.id, run: tv.run, name }).then(() => edit(false)).catch(failed);
        }}>
          <input className={input} aria-label="Room name" placeholder="Room name" maxLength={32} value={name} onFocus={e => e.currentTarget.select()} onChange={e => setName(e.target.value)} />
          <Button type="submit" disabled={!name.trim()}>Save</Button>
        </form>
      )}
      {video ? (
        <>
          <Playback video={video} title={mediaLabel(video.media)} target={destination(tv)} />
          {!party && <Button onClick={() => void take()} disabled={moving}>{moving ? "Moving playback…" : "Watch on this phone"}</Button>}
        </>
      ) : (
        <form className="flex gap-2" onSubmit={e => {
          e.preventDefault();
          send({ kind: "search", text: text.trim() });
        }}>
          <input type="search" className={input} placeholder="Search on TV" aria-label="Search on TV" maxLength={160}
            value={text} onChange={e => setText(e.target.value)} />
          <IconButton type="submit" label="Send search to TV" disabled={!text.trim()}><MagnifyingGlassIcon /></IconButton>
        </form>
      )}
      <div role="group" aria-label="Move around the TV" className="mx-auto grid aspect-square w-full max-w-64 grid-cols-3 grid-rows-3 place-items-center rounded-full bg-surface">
        <IconButton label="Up" size="lg" className="col-start-2" onClick={() => key("Up")}><CaretUpIcon /></IconButton>
        <IconButton label="Left" size="lg" className="col-start-1 row-start-2" onClick={() => key("Left")}><CaretLeftIcon /></IconButton>
        <Button className="row-start-2" size="lg" onClick={() => key("OK")}>OK</Button>
        <IconButton label="Right" size="lg" className="row-start-2" onClick={() => key("Right")}><CaretRightIcon /></IconButton>
        <IconButton label="Down" size="lg" className="col-start-2 row-start-3" onClick={() => key("Down")}><CaretDownIcon /></IconButton>
      </div>
      <div className="flex justify-between">
        <Button onClick={() => key("Back")}><ArrowLeftIcon />Back</Button>
        <Button onClick={() => key("Home")}><HouseIcon />Home</Button>
      </div>
      <Button variant="ghost" onClick={disconnect}>Disconnect</Button>
    </>
  );
}

type GuestLink = Pick<Tv, "id" | "run">;
function Guest({ link, close }: { link: GuestLink; close: () => void }) {
  const { token } = useAuthed();
  const tv = useQuery(api.televisions.shared, { token, ...link });
  const leave = useMutation(api.televisions.leave);
  const now = useServerNow();
  if (tv === undefined) return <p>Checking with the TV…</p>;
  if (!tv || now - tv.seen > 65000 || (tv.expires && now >= tv.expires))
    return <><p>Sharing has ended.</p><Button onClick={close}>Choose TV</Button></>;
  return (
    <>
      <h1 className="break-words text-title font-semibold">{tv.name}</h1>
      {tv.video ? <Playback title={tv.video.title} target={{ ...link, video: tv.video.id }} video={tv.video} /> :
        <p>Waiting for approval on the TV…</p>}
      <Button variant="ghost" onClick={() => void leave({ token, ...link }).then(close).catch(failed)}>Disconnect</Button>
    </>
  );
}

export function RemotePage() {
  const [params, setParams] = useSearchParams();
  const { token, me } = useAuthed();
  const { selected, choose } = useTvs();
  const [code, setCode] = useState(params.get("code") ?? "");
  const [picking, setPicking] = useState(!!params.get("code"));
  const key = "remote.guest." + me._id;
  const [guest, setGuest] = useState<GuestLink | null>(() => params.get("code") ? null : JSON.parse(sessionStorage.getItem(key) ?? "null"));
  const join = useMutation(api.televisions.join);
  const [joining, setJoining] = useState(false);
  async function request() {
    setJoining(true);
    try {
      const link = await join({ token, code: code.trim().toLowerCase() });
      if (!link) { toast.error("Check the code or ask for a new one on the TV."); return; }
      choose(null);
      sessionStorage.setItem(key, JSON.stringify(link));
      setGuest(link);
      setParams({}, { replace: true });
      setCode("");
    } catch { failed(); } finally { setJoining(false); }
  }
  return (
    <main className="mx-auto flex w-full max-w-sm flex-col gap-5 px-5 pt-24 pb-36">
      {guest && !selected ? <Guest link={guest} close={() => { sessionStorage.removeItem(key); setGuest(null); setPicking(true); }} /> :
        selected && !picking ? (
          <>
            <Owner key={selected.run} tv={selected} disconnect={() => choose(null)} />
            <Button onClick={() => setPicking(true)}>Change TV</Button>
          </>
        ) : (
          <>
            <h1 className="text-title font-semibold">TV remote</h1>
            <TvList choose={tv => { choose(tv); setPicking(false); }} />
            <form className="mt-3 flex flex-col gap-3 border-t border-line pt-5" onSubmit={e => { e.preventDefault(); void request(); }}>
              <h2 className="text-subhead font-semibold">Share a remote</h2>
              <p className="text-body text-fg-muted">On the TV, open Settings while watching and choose Share remote.</p>
              <input className={input} aria-label="TV code" placeholder="TV code" value={code} onChange={e => setCode(e.target.value)} maxLength={8} />
              <Button type="submit" variant="primary" disabled={joining || code.trim().length !== 8}>{joining ? "Asking…" : "Ask to join"}</Button>
            </form>
          </>
        )}
    </main>
  );
}
