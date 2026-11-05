export const title = "Krida's player and YouTube's, through the iframe";
const yt = { playing: "YouTube playing", paused: "YouTube paused", loading: "YouTube loading" };
export const state = (v) => ({
  Krida: v.kPaused ? (v.waiting ? "Krida paused, Play pressed" : "Krida paused") : "Krida playing",
  YouTube: yt[v.yt],
});
export const step = (a, f, t) => ({
  PressPlay: "you press Play",
  PressPause: "you press Pause",
  PressSkip: "you skip 10 s",
  PlayTimesOut: "4 s pass with no picture",
  YouTubeTakes: "YouTube acts on Krida's command",
  DataComes: "the video data arrives",
  Hears: "Krida hears YouTube's report",
  Done: null,
  AsksAgain: "Krida asks for the pause again",
  StopsByItself: "YouTube stops by itself",
})[a] ?? null;
