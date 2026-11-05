const who = (v, c) => {
  const p = v.page[c];
  if (p.at === "closed") return "outside the player";
  const role = p.starter ? "will press Play" : "waits for the other";
  return `${p.at === "open" ? "opening" : "ready"}, ${role}`;
};
export const title = "Who presses Play when a party starts a YouTube film";
export const state = (v) => (v.playing ? { A: "Playing", B: "Playing" } : { A: who(v, "A"), B: who(v, "B") });
export const step = (action, from, to) => {
  const c = Object.keys(from.page).find((k) => JSON.stringify(from.page[k]) !== JSON.stringify(to.page[k]) || from.watching[k] !== to.watching[k] || JSON.stringify(from.seen[k]) !== JSON.stringify(to.seen[k])) ?? "";
  switch (action) {
    case "NotWatchingBeat": return `${c}'s page says not watching (still on the title page)`;
    case "OpenPlayer": return `${c} opens the player`;
    case "PlayerBeat": return `${c}'s player says watching`;
    case "SeePresence": return `${c} hears who's watching`;
    case "YouTubeReady": return `YouTube is ready for ${c}`;
    case "PressPlay": return "Play is pressed for everyone";
    default: return null;
  }
};
