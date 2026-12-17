import { describe, expect, it } from "vitest";
import { pairingLink, pairingQrSvg } from "./pairingLink";

describe("pairing link", () => {
  it("encodes the server origin and the token as query parameters", () => {
    expect(pairingLink("https://gn.example:3000", "abc")).toBe(
      "groovenet://pair?server=https%3A%2F%2Fgn.example%3A3000&token=abc",
    );
  });
  it("escapes characters that would break the query", () => {
    const url = new URL(pairingLink("http://h", "a&b=c d"));
    expect(url.searchParams.get("token")).toBe("a&b=c d");
    expect(url.searchParams.get("server")).toBe("http://h");
  });
  it("renders an SVG QR", () => {
    expect(pairingQrSvg("http://h", "secret")).toMatch(/^<svg[\s\S]*<\/svg>$/);
  });
});
