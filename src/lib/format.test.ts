import { expect, it } from "vitest";
import { monthYear, timeAgo } from "./format";

const now = Date.UTC(2026, 11, 10, 12);
const ago = (minutes: number) => timeAgo(new Date(now - minutes * 60_000), now);

it("describes recent times relatively", () => {
  expect(ago(0)).toBe("just now");
  expect(ago(5)).toBe("5 min ago");
  expect(ago(60)).toBe("1 hour ago");
  expect(ago(60 * 24 * 3)).toBe("3 days ago");
});

it("never reports a time in the future", () => {
  expect(ago(-10)).toBe("just now");
});

it("falls back to month and year in UTC", () => {
  expect(ago(60 * 24 * 90)).toBe("Sept 2026");
  expect(monthYear(new Date("2026-01-31T23:30:00Z"))).toBe("Jan 2026");
});
