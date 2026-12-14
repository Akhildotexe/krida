import { useState } from "react";
import { useMutation } from "convex/react";
import { useQuery } from "convex-helpers/react/cache/hooks";
import { DesktopIcon, DeviceMobileIcon, TelevisionSimpleIcon, UserPlusIcon } from "@phosphor-icons/react";
import { api } from "../../../convex/_generated/api";
import { deviceToken } from "../../data/device";
import { useAuthed, useSession } from "../../data/session";
import { Avatar, Button, Spinner } from "../../ui/ui";
import { toast } from "../../ui/toast";
import { errorMessage } from "../play";
import { Field, Group, inputClass } from "./settingsParts";
import { PasswordForm } from "./profileFields";

function AddProfile() {
  const { token } = useAuthed();
  const add = useMutation(api.profiles.addProfile);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  function close() {
    setName("");
    setPin("");
    setError("");
    setOpen(false);
  }
  if (!open) return <div><Button icon={<UserPlusIcon />} onClick={() => setOpen(true)}>Add profile</Button></div>;
  return (
    <form className="flex flex-col gap-4" onSubmit={async e => {
      e.preventDefault();
      if (busy) return;
      setBusy(true);
      try {
        await add({ token, name, pin: pin || undefined });
        toast(`${name.trim()} can now watch on any device signed in to this account.`);
        close();
      } catch (err) {
        setError(errorMessage(err, "Couldn't add this profile. Try again."));
      } finally { setBusy(false); }
    }}>
      <Field label="Profile name" htmlFor="new-profile">
        <input id="new-profile" autoFocus required maxLength={24} className={inputClass} value={name} onChange={e => setName(e.target.value)} />
      </Field>
      <Field label="Four-digit PIN (optional)" htmlFor="new-pin">
        <input id="new-pin" type="password" inputMode="numeric" autoComplete="new-password" maxLength={4} pattern="[0-9]{4}"
          className={inputClass} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ""))} />
      </Field>
      <p className="text-body text-fg-muted">Without a PIN, anyone on a signed-in device can open this profile.</p>
      {error && <p role="alert" className="text-body text-danger">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy}>Create profile</Button>
        <Button variant="ghost" disabled={busy} onClick={close}>Cancel</Button>
      </div>
    </form>
  );
}

function Devices() {
  const { token } = useAuthed();
  const profiles = useQuery(api.profiles.list);
  const devices = useQuery(api.profiles.devices, { token, deviceToken: deviceToken() ?? undefined });
  const revoke = useMutation(api.profiles.revoke);
  const signOutOthers = useMutation(api.profiles.signOutOthers);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  if (!devices) return <Spinner />;
  const hasOthers = devices.some(d => !d.current);
  const confirmation = (message: string, action: () => Promise<unknown>) => (
    <>
      <p className="text-body text-fg-muted">{message}</p>
      <div className="flex flex-wrap gap-2">
        <Button loading={busy} onClick={async () => {
          setBusy(true);
          try {
            await action();
            setConfirm("");
            toast("Signed out.");
          } catch (err) { toast.error(errorMessage(err, "Couldn’t sign out. Try again.")); }
          finally { setBusy(false); }
        }}>Confirm sign out</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setConfirm("")}>Cancel</Button>
      </div>
    </>
  );
  return <Group>
    {devices.map(d => {
      const Icon = d.label === "Samsung TV" ? TelevisionSimpleIcon : /iPhone|iPad|Android/.test(d.label) ? DeviceMobileIcon : DesktopIcon;
      const profile = profiles?.find(p => p._id === d.profileId);
      const date = new Date(d.lastUsedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
      return <div key={d.id} className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <Icon aria-hidden size={24} className="shrink-0 text-fg-muted" />
          <div className="min-w-0 flex-1">
            <p className="break-words text-body font-medium">{d.label}{d.current && <span className="text-fg-muted"> · This device</span>}</p>
            <p className="mt-1 break-words text-caption text-fg-muted">{profile && profile.name + " · "}{date}</p>
          </div>
          {!d.current && confirm !== d.id && <Button aria-label={`Sign out ${d.label}`} onClick={() => setConfirm(d.id)}>Sign out</Button>}
        </div>
        {confirm === d.id && confirmation(
          d.label === "Earlier sign-in" ? "End this older session? Its device may still be trusted." :
            "Sign out every profile on this device? It will need a password or a new phone approval.",
          () => revoke({ token, id: d.id }),
        )}
      </div>;
    })}
    {hasOthers && <div className="flex flex-col items-start gap-3">
      {confirm === "others" ? confirmation(
        "This signs out every other device on this account, including older TV and browser sessions. This device stays signed in.",
        () => signOutOthers({ token, deviceToken: deviceToken() ?? undefined }),
      ) : <Button onClick={() => setConfirm("others")}>Sign out other devices</Button>}
    </div>}
  </Group>;
}

export function AccountSection() {
  const { me } = useAuthed();
  const { switchProfile } = useSession();
  const profiles = useQuery(api.profiles.list)?.filter(p => !p.temporary && p.account === me.account);
  return <div className="flex flex-col gap-8">
    <section>
      <h2 className="mb-3 text-subhead font-semibold">Profiles on {me.account ?? "Krida"}</h2>
      <Group>
        {profiles?.map(p => <div key={p._id} className="flex items-center gap-3">
          <Avatar {...p} size={36} />
          <span className="min-w-0 flex-1 truncate text-body font-medium">{p.name}{p._id === me._id && " (you)"}</span>
          <span className="text-caption text-fg-muted">{p.hasPin ? "PIN" : p.sharedViewer || p.managed || p.oneTap ? "One tap" : "Password"}</span>
        </div>)}
        <div className="flex flex-wrap items-center gap-2 has-[form]:flex-col has-[form]:items-stretch">
          <AddProfile />
          <Button variant="ghost" onClick={() => void switchProfile()}>Switch profile</Button>
        </div>
      </Group>
    </section>
    <section>
      <h2 className="text-subhead font-semibold">Signed-in devices</h2>
      <p className="mt-1 mb-3 text-body text-fg-muted">Each device shows the last profile to sign in and when.</p>
      <Devices />
    </section>
    <section>
      <h2 className="text-subhead font-semibold">Your password</h2>
      <p className="mt-1 mb-3 text-body text-fg-muted">Changing it ends your other sessions and turns off PIN and one-tap access for your profile.</p>
      <Group><PasswordForm /></Group>
    </section>
  </div>;
}
