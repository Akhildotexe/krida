export type Kind = "all" | "movie" | "series";

export const titleLink = (i: { type: "movie" | "series"; id: string }) => `/title/${i.type}/${i.id}`;

/** "about 2,660 hours", from minutes. */
export function hoursLabel(minutes: number) {
  const h = minutes / 60;
  return h < 1 ? `${Math.round(minutes)} minutes` : h < 10 ? `${Math.round(h * 10) / 10} hours` : `${Math.round(h).toLocaleString()} hours`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthName = (m: number) => MONTHS[m];
export function shortDate(t: number, now = Date.now()) {
  const d = new Date(t), n = new Date(now);
  if (d.toDateString() === n.toDateString()) return "today";
  return `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}${d.getFullYear() !== n.getFullYear() ? `, ${d.getFullYear()}` : ""}`;
}
