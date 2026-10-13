// Settings → Home: which rows show and in what order.
import { useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, EyeIcon, EyeSlashIcon } from "@phosphor-icons/react";
import { useAuthed } from "../../data/session";
import { useUpdateProfile } from "../../data/profile";
import { Button, cx, IconButton, Spinner } from "../../ui/ui";
import { allRowsInOrder, useHome } from "../home";

/** Which rows Home shows for this profile, and in what order. */
export function HomeRows() {
  const { token } = useAuthed();
  const home = useHome(token);
  const update = useUpdateProfile();
  const [all, setAll] = useState(false);
  if (!home)
    return (
      <div className="grid h-24 place-items-center">
        <Spinner className="text-fg-faint" />
      </div>
    );
  const rows = allRowsInOrder(
    [
      { key: "continue", title: "Continue watching" },
      { key: "mylist", title: "Plan to watch" },
      ...home.rows.map((r) => ({ key: r.key, title: r.title })),
      ...home.friends.map((r) => ({ key: r.key, title: r.title })),
    ],
    home.order,
  );
  const hidden = new Set(home.hidden);
  const save = (patch: { hiddenRows?: string[]; rowOrder?: string[] }) =>
    void update({ token, prefsPatch: patch });
  const move = (i: number, by: number) => {
    const keys = rows.map((r) => r.key);
    const [k] = keys.splice(i, 1);
    keys.splice(i + by, 0, k);
    save({ rowOrder: keys });
  };
  const FOLD = 8;
  const visible = all ? rows : rows.slice(0, FOLD);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-body text-fg-muted">
        Picks and “Because you watched” update as you watch. Hidden rows stay hidden; new rows appear at the end.
      </p>
      <ul className="-mx-2 flex flex-col">
        {visible.map((r, i) => {
          const off = hidden.has(r.key);
          return (
            <li key={r.key} className="flex min-h-12 items-center gap-1 rounded-control px-2 hover:bg-white/4">
              <span className={cx("min-w-0 flex-1 truncate text-body", off ? "text-fg-faint line-through decoration-fg-faint/60" : "text-fg")}>
                {r.title}
              </span>
              <IconButton size="sm" label={`Move ${r.title} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUpIcon />
              </IconButton>
              <IconButton size="sm" label={`Move ${r.title} down`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
                <ArrowDownIcon />
              </IconButton>
              <IconButton
                size="sm"
                label={off ? `Show ${r.title}` : `Hide ${r.title}`}
                aria-pressed={off}
                onClick={() => save({ hiddenRows: off ? home.hidden.filter((k) => k !== r.key) : [...home.hidden, r.key] })}
              >
                {off ? <EyeSlashIcon /> : <EyeIcon />}
              </IconButton>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        {rows.length > FOLD && (
          <Button variant="ghost" className="-ml-3" onClick={() => setAll((a) => !a)}>
            {all ? "Show fewer" : `Show all ${rows.length} rows`}
          </Button>
        )}
        {(home.hidden.length > 0 || home.order.length > 0) && (
          <Button variant="ghost" className={cx(rows.length <= FOLD && "-ml-3")} onClick={() => save({ hiddenRows: [], rowOrder: [] })}>
            Reset to the default rows
          </Button>
        )}
      </div>
    </div>
  );
}
