export type PresenceStatus = "here" | "watching" | "browsing" | "buffering" | "away";
export type Presence = { id: string; name: string; isMe: boolean; status: PresenceStatus };

function names(list: string[]) {
  return list.length <= 2 ? list.join(" and ") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

/** Who's in the party and what they're doing, as one line: "You and Sahir are watching". */
export function presenceLine(people: Presence[]) {
  const sorted = [...people].sort((a, b) => Number(b.isMe) - Number(a.isMe));
  if (sorted.length === 1 && sorted[0].isMe) return sorted[0].status === "away" ? "You’re away" : "Just you so far";
  const groups = new Map<PresenceStatus, Presence[]>();
  for (const p of sorted) groups.set(p.status, [...(groups.get(p.status) ?? []), p]);
  return [...groups]
    .map(([status, group]) => {
      if (group.length > 1) return `${names(group.map((p) => (p.isMe ? "You" : p.name)))} are ${status}`;
      return group[0].isMe ? `You’re ${status}` : `${group[0].name} is ${status}`;
    })
    .join(" · ");
}
