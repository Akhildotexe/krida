// Settings → Profile and Account: the name, the password and the PIN.
import { useState } from "react";
import { useMutation } from "convex/react";
import { toast } from "../../ui/toast";
import { api } from "../../../convex/_generated/api";
import { useAuthed } from "../../data/session";
import { errorMessage } from "../play";
import { Button, cx } from "../../ui/ui";
import { Field, inputClass } from "./settingsParts";

export function NameField() {
  const { token, me } = useAuthed();
  const update = useMutation(api.profiles.update);
  const [name, setName] = useState(me.name);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const dirty = name.trim() !== me.name;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!dirty) return;
        setSaving(true);
        try {
          await update({ token, name });
          setError(null);
        } catch (err) {
          setError(errorMessage(err, "Couldn't save the name"));
        } finally {
          setSaving(false);
        }
      }}
    >
      <Field label="Name" htmlFor="name" error={error ?? undefined}>
        <div className="flex gap-2">
          <input
            id="name"
            value={name}
            maxLength={24}
            autoComplete="nickname"
            onChange={(e) => setName(e.target.value)}
            className={inputClass}
          />
          {dirty && (
            <Button type="submit" variant="primary" className="h-11" loading={saving}>
              Save
            </Button>
          )}
        </div>
      </Field>
    </form>
  );
}

export function PasswordForm() {
  const { token, me } = useAuthed();
  const change = useMutation(api.profiles.changePassword);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [errors, setErrors] = useState<{ current?: string; next?: string }>({});
  const [saving, setSaving] = useState(false);

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!current) return setErrors({ current: "Enter your current password" });
        if (next.length < 6) return setErrors({ next: "Use at least 6 characters" });
        setSaving(true);
        try {
          const result = await change({ token, current, next });
          if (result.ok) {
            setCurrent("");
            setNext("");
            // The PIN was hashed with the old password's salt, so the server removed it.
            toast(me.hasPin ? "Password changed. Other devices were signed out, and your PIN was removed." : "Password changed. Other devices were signed out.");
          } else setErrors({ [result.field]: result.message });
        } finally {
          setSaving(false);
        }
      }}
    >
      <input type="text" autoComplete="username" className="hidden" readOnly value="" aria-hidden tabIndex={-1} />
      <Field label="Current password" htmlFor="current" error={errors.current ?? null}>
        <input
          id="current"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => { setCurrent(e.target.value); setErrors({}); }}
          className={inputClass}
        />
      </Field>
      <Field label="New password" htmlFor="next" error={errors.next ?? null}>
        <input
          id="next"
          type="password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => { setNext(e.target.value); setErrors({}); }}
          className={inputClass}
        />
      </Field>
      <div>
        <Button type="submit" loading={saving}>
          Change password
        </Button>
      </div>
    </form>
  );
}

export function PinForm() {
  const { token, me } = useAuthed();
  const setPin = useMutation(api.profiles.setPin);
  const unlock = useMutation(api.profiles.unlockMode);
  const [confirm, setConfirm] = useState(false);
  const oneTap = !me.hasPin && (me.managed || me.oneTap);
  const [pin, setPinValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function changeAccess(open: boolean) {
    setSaving(true);
    try {
      await unlock({ token, oneTap: open });
      setConfirm(false);
      setPinValue("");
      setError(null);
      toast(open ? "Your profile opens in one tap." : "Your profile now requires your password.");
    } catch (err) {
      setError(errorMessage(err, "Couldn't change profile access."));
    } finally { setSaving(false); }
  }

  return (
    <>
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!/^\d{4}$/.test(pin)) return setError("Use exactly 4 digits");
        setSaving(true);
        try {
          const result = await setPin({ token, pin });
          if (result.ok) {
            setConfirm(false);
            setPinValue("");
            toast(me.hasPin ? "PIN changed." : "PIN set. Pick your profile on a device you've signed in on, and enter it.");
          } else setError(result.message);
        } catch (err) {
          setError(errorMessage(err, "Couldn't save the PIN"));
        } finally {
          setSaving(false);
        }
      }}
    >
      <Field
        label={me.hasPin ? "New PIN" : "PIN"}
        htmlFor="pin"
        error={error}
      >
        <input
          id="pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          value={pin}
          onChange={(e) => {
            setPinValue(e.target.value.replace(/\D/g, "").slice(0, 4));
            setError(null);
          }}
          className={cx(inputClass, "max-w-40 tracking-[0.4em]")}
        />
      </Field>
      <div>
        <Button type="submit" loading={saving}>
          {me.hasPin ? "Change PIN" : "Set PIN"}
        </Button>
      </div>
    </form>
    <div className="flex flex-col items-start gap-3">
      <p className="text-body font-medium">{me.hasPin ? "PIN required" : oneTap ? "One-tap access" : "Password required"}</p>
      {!oneTap && <p className="text-body text-fg-muted">One-tap access lets anyone on a signed-in device open your profile{me.hasPin ? " and removes your PIN" : ""}.</p>}
      <div className="flex flex-wrap gap-2">
        {!oneTap && <Button disabled={saving} onClick={() => confirm ? void changeAccess(true) : setConfirm(true)}>
          {confirm ? "Confirm one-tap access" : "Allow one-tap access"}
        </Button>}
        {confirm ? <Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button> :
          !me.managed && (me.hasPin || oneTap) && <Button disabled={saving} onClick={() => void changeAccess(false)}>
            {me.hasPin ? "Remove PIN and use password" : "Require password"}
          </Button>}
      </div>
    </div>
    </>
  );
}
