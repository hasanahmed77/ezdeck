import "server-only";
import QRCode from "qrcode";

/**
 * G-01: a QR code for a folder link, as an SVG string. Generated on our server, so the link never
 * goes to a third-party QR service. Always dark modules on a white tile with a quiet zone: phone
 * scanners need that contrast, whatever the page's theme.
 */
export function qrSvg(url: string): Promise<string> {
  return QRCode.toString(url, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
    color: { dark: "#121212ff", light: "#ffffffff" },
  });
}
