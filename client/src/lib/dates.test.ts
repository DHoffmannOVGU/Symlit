import assert from "node:assert/strict";
import test from "node:test";
import { formatDate, formatDateAndTime, formatDayAndTime, formatTimeAgo } from "./dates";

// Local time, as the formats show it.
const moment = new Date(2026, 11, 4, 22, 1, 30);

test("dates are written in English, whatever the browser's language", () => {
  assert.equal(formatDate(moment), "Dec 4, 2026");
  assert.equal(formatDayAndTime(moment), "4 Dec 2026, 22:01");
  // Some versions put a narrow space before PM.
  assert.match(formatDateAndTime(moment), /^Dec 4, 2026, 10:01\sPM$/u);
  assert.equal(formatDate(moment.toISOString()), "Dec 4, 2026");
  assert.equal(formatDate(moment.getTime()), "Dec 4, 2026");
  assert.equal(formatDayAndTime(new Date(2026, 0, 9, 7, 5)), "9 Jan 2026, 07:05");
});

test("how long ago takes the largest unit that fits", () => {
  const now = moment.getTime();
  const ago = (seconds: number) => formatTimeAgo(now - seconds * 1000, now);
  assert.equal(ago(0), "less than a minute ago");
  assert.equal(ago(59), "less than a minute ago");
  assert.equal(ago(60), "1 minute ago");
  assert.equal(ago(119), "1 minute ago");
  assert.equal(ago(59 * 60 + 59), "59 minutes ago");
  assert.equal(ago(60 * 60), "1 hour ago");
  assert.equal(ago(23 * 3600 + 3599), "23 hours ago");
  assert.equal(ago(24 * 3600), "1 day ago");
  assert.equal(ago(29 * 86400), "29 days ago");
  assert.equal(ago(30 * 86400), "1 month ago");
  assert.equal(ago(364 * 86400), "12 months ago");
  assert.equal(ago(365 * 86400), "1 year ago");
  assert.equal(ago(800 * 86400), "2 years ago");
});

test("a moment slightly ahead counts as now", () => {
  const now = moment.getTime();
  assert.equal(formatTimeAgo(now + 5000, now), "less than a minute ago");
});
