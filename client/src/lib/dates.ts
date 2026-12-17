/*
 * Dates as the app writes them, in English like the rest of its texts, on
 * the browser's own Intl formatting.
 */

type DateInput = Date | string | number;

const MONTH_FIRST = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const MONTH_FIRST_WITH_TIME = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const DAY_FIRST_WITH_TIME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const RELATIVE = new Intl.RelativeTimeFormat("en", { numeric: "always" });

/** "Dec 14, 2026" */
export const formatDate = (date: DateInput) => MONTH_FIRST.format(new Date(date));

/** "Dec 14, 2026, 10:01 PM" */
export const formatDateAndTime = (date: DateInput) => MONTH_FIRST_WITH_TIME.format(new Date(date));

/** "14 Dec 2026, 22:01" */
export const formatDayAndTime = (date: DateInput) => DAY_FIRST_WITH_TIME.format(new Date(date));

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The largest unit that fits, each up to where the next one starts. */
const UNITS: [Intl.RelativeTimeFormatUnit, number, number][] = [
  ["minute", MINUTE, HOUR],
  ["hour", HOUR, DAY],
  ["day", DAY, 30 * DAY],
  ["month", 30 * DAY, 365 * DAY],
  ["year", 365 * DAY, Infinity],
];

/**
 * How long ago a moment was: "less than a minute ago", "5 minutes ago",
 * "3 days ago". A moment slightly ahead (two clocks that disagree) counts
 * as now.
 */
export function formatTimeAgo(date: DateInput, now: DateInput = Date.now()): string {
  const seconds = Math.max(0, (new Date(now).getTime() - new Date(date).getTime()) / 1000);
  if (seconds < MINUTE) return "less than a minute ago";
  const [unit, size] = UNITS.find(([, , until]) => seconds < until)!;
  return RELATIVE.format(-Math.floor(seconds / size), unit);
}
