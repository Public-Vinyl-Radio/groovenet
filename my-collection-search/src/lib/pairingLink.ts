import { renderSVG } from "uqr";

/** The link the iOS app pairs from: `groovenet://pair?server=<origin>&token=<secret>`. */
export function pairingLink(origin: string, token: string): string {
  const params = new URLSearchParams({ server: origin, token });
  return `groovenet://pair?${params.toString()}`;
}

/** The QR as an SVG string. Drawn in the browser; the secret never leaves it. */
export function pairingQrSvg(origin: string, token: string): string {
  return renderSVG(pairingLink(origin, token), {
    ecc: "M",
    border: 2,
    whiteColor: "#ffffff",
    blackColor: "#000000",
  });
}
