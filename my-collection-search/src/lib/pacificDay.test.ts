import { expect, it } from "vitest";
import { pacificDayStart } from "./pacificDay";

it("is 08:00 UTC in winter (PST)", () => {
  expect(pacificDayStart(new Date("2026-12-16T12:34:56Z")).toISOString()).toBe(
    "2026-12-16T08:00:00.000Z",
  );
});

it("is 07:00 UTC in summer (PDT)", () => {
  expect(pacificDayStart(new Date("2026-07-01T20:00:00Z")).toISOString()).toBe(
    "2026-07-01T07:00:00.000Z",
  );
});

it("belongs to the previous Pacific day before 08:00 UTC", () => {
  expect(pacificDayStart(new Date("2026-12-16T03:00:00Z")).toISOString()).toBe(
    "2026-12-15T08:00:00.000Z",
  );
});
