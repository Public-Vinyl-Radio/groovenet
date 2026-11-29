import { describe, expect, it } from "vitest";
import {
  differingPressingYear,
  displayYear,
  parseOriginalYearInput,
  parseStoredYear,
  yearWithPressing,
} from "../albumYear";

describe("parseStoredYear", () => {
  it("reads four-digit years, as text or number", () => {
    expect(parseStoredYear("1974")).toBe(1974);
    expect(parseStoredYear(" 1998 ")).toBe(1998);
    expect(parseStoredYear(2024)).toBe(2024);
  });

  it('treats "0", blanks and anything else as unknown', () => {
    for (const value of ["0", "0000", "", "197", "1974a", "19-74", null, undefined]) {
      expect(parseStoredYear(value)).toBeNull();
    }
  });
});

describe("album years (#1338)", () => {
  const reissue = { year: "2024", original_year: 1959 };

  it("shows the original year, else the pressing year", () => {
    expect(displayYear(reissue)).toBe(1959);
    expect(displayYear({ year: "1998", original_year: null })).toBe(1998);
    expect(displayYear({ year: "0", original_year: 1944 })).toBe(1944);
    expect(displayYear({ year: "0" })).toBeNull();
  });

  it("names the pressing only when it differs and is known", () => {
    expect(differingPressingYear(reissue)).toBe(2024);
    expect(differingPressingYear({ year: "1974", original_year: 1974 })).toBeNull();
    expect(differingPressingYear({ year: "0", original_year: 1944 })).toBeNull();
    expect(differingPressingYear({ year: "1998" })).toBeNull();
  });

  it('words both: "1959 · this pressing 2024"', () => {
    expect(yearWithPressing(reissue)).toBe("1959 · this pressing 2024");
    expect(yearWithPressing({ year: "1974", original_year: 1974 })).toBe("1974");
    expect(yearWithPressing({ year: "0", original_year: 1944 })).toBe("1944");
    expect(yearWithPressing({ year: "0" })).toBe("");
  });
});

describe("parseOriginalYearInput", () => {
  it("is null when empty, the year when four digits, undefined otherwise", () => {
    expect(parseOriginalYearInput("  ")).toBeNull();
    expect(parseOriginalYearInput("1974")).toBe(1974);
    expect(parseOriginalYearInput("74")).toBeUndefined();
    expect(parseOriginalYearInput("0000")).toBeUndefined();
  });
});
