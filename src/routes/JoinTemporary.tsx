import { useState } from "react";
import { useNavigate } from "react-router";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { api } from "../../convex/_generated/api";
import { useSession } from "../lib/session";
import { errorMessage } from "../lib/play";
import { Avatar, Button, ButtonLink, Spinner } from "../components/ui";
import { Wordmark } from "../components/nav";

export function JoinTemporary() {
  // Keep the secret out of request URLs and referrers.
  const [code] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("code") ?? "");
  const invite = useQuery(api.profiles.temporaryInvite, code ? { code } : "skip");
  const join = useMutation(api.profiles.joinTemporary);
  const { me, setToken } = useSession();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await join({ code });
      setToken(result.token);
      navigate(`/watch/${result.roomId}`, { replace: true });
    } catch (e) {
      setError(errorMessage(e, "Couldn't join. Try again."));
      setBusy(false);
    }
  };

  return (
    <main className="grid min-h-dvh place-items-center px-6 py-16">
      <div className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
        <Wordmark className="text-display" />
        {code && invite === undefined ? <Spinner /> : invite ? (
          <>
            <Avatar name={invite.name} hue={invite.hue} size={80} />
            <h1 className="max-w-full break-words text-title font-semibold">Join {invite.host}'s party</h1>
            <p className="text-body text-fg-muted">
              You'll join as {invite.name}. This temporary profile expires {new Date(invite.expiresAt).toLocaleString()}.
            </p>
            {me && <p className="text-body text-fg-muted">This switches you from {me.name} to {invite.name} on this device.</p>}
            <Button onClick={() => void accept()} loading={busy} disabled={busy} size="lg">Join party</Button>
          </>
        ) : (
          <>
            <h1 className="text-title font-semibold">This join link is unavailable</h1>
            <p className="text-body text-fg-muted">It may have expired, been used, or the party may have ended. Ask the host for a new link.</p>
            <ButtonLink to="/">Back to Krida</ButtonLink>
          </>
        )}
        <p role="alert" className="text-body text-danger">{error}</p>
      </div>
    </main>
  );
}
