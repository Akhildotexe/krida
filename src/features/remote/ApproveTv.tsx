import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { CheckCircleIcon, DesktopIcon, TelevisionSimpleIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { useAuthed, useSession } from "../../data/session";
import { useOnline } from "../../ui/appStatus";
import { Avatar, Button } from "../../ui/ui";

export function ApproveTvPage() {
  const [params] = useSearchParams();
  const code = params.get("code") ?? "";
  return <Confirmation key={code} code={code} />;
}

function Confirmation({ code }: { code: string }) {
  const { token, me } = useAuthed();
  const { switchProfile } = useSession();
  const navigate = useNavigate();
  const online = useOnline();
  const [state, setState] = useState<"ready" | "sending" | "approved" | "expired" | "error">("ready");
  const valid = /^[a-f0-9]{40}$/.test(code);
  const status = useQuery(api.profiles.tvLoginStatus, valid ? { token, code } : "skip");
  const approve = useMutation(api.profiles.approveTvLogin);
  const sending = state === "sending";
  const done = state === "approved" || status === "approved";
  const expired = !valid || state === "expired" || status === "expired";
  const mismatch = status === "mismatch";
  const desktop = status === "desktop";
  const ready = !done && !expired && online && (status === "waiting" || desktop);
  const close = () => navigate("/", { replace: true });
  async function confirm() {
    if (!ready || sending) return;
    setState("sending");
    try { setState(await approve({ token, code }) ? "approved" : "expired"); }
    catch { setState("error"); }
  }

  const headline = done ? "Sign-in approved" : expired ? "This code has expired" : !online ? "You’re offline" :
    mismatch ? "Switch profile" : !status ? "Checking the code…" : desktop ? "Sign in on desktop?" : "Sign in on Samsung TV?";
  const detail = done ? "Keep Krida open on the other screen while it signs in." :
    expired ? "Get a new code on the other screen and scan it again." :
    !online ? "Reconnect to approve this device." :
    mismatch ? "Use a personal profile. If you chose one on the other screen, use that same profile here." :
    ready ? "Only approve if the code matches your screen. Anyone on that device can open unlocked profiles and use profile PINs." : "";
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-5 px-6 py-12 text-center">
      {done ? <CheckCircleIcon size={56} aria-hidden /> : desktop ? <DesktopIcon size={56} aria-hidden /> : <TelevisionSimpleIcon size={56} aria-hidden />}
      <h1 className="text-title font-semibold">{headline}</h1>
      <div className="flex max-w-full items-center gap-2"><Avatar {...me} /><span className="truncate font-medium">{me.name}</span></div>
      {ready && <strong className="rounded-control bg-raised px-5 py-3 font-mono text-3xl tracking-widest">{code.slice(0, 6).toUpperCase()}</strong>}
      <p role="status" className="text-body text-fg-muted">{detail}</p>
      {ready && state === "error" && <p role="alert">Couldn’t reach Krida. Try again.</p>}
      <div className="mt-2 flex w-full flex-col gap-2">
        {ready && <Button variant="primary" size="lg" disabled={sending} onClick={confirm}>{sending ? "Approving…" : desktop ? "Sign in on desktop" : "Sign in on TV"}</Button>}
        {mismatch && online && <Button variant="primary" size="lg" onClick={() => void switchProfile()}>Switch profile</Button>}
        <Button size="lg" onClick={close} disabled={sending}>{done || expired ? "Done" : "Cancel"}</Button>
      </div>
    </main>
  );
}
