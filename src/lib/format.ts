/**
 * Dates for the UI. `toLocaleString()` on the server prints the server's
 * timezone and locale, which is wrong for nearly every member, so the UI uses
 * relative times and month-level dates instead.
 */
export function timeAgo(date: Date, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - date.valueOf()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.round(hours / 24);
  if (days < 45) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return monthYear(date);
}

export function monthYear(date: Date) {
  return new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}
