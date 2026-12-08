import QRCode from "qrcode";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { qrSvg } = await import("./qr");

describe("folder QR codes", () => {
  it("are an SVG with dark modules on white", async () => {
    const svg = await qrSvg("https://ezdeck.vercel.app/zary/thesis-defense");
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toContain('stroke="#121212"');
  });

  it("encode exactly the folder link", async () => {
    const url = "https://ezdeck.vercel.app/zary/thesis-defense";
    const qr = QRCode.create(url, { errorCorrectionLevel: "M" });
    const data = qr.segments
      .map((s) => ("data" in s ? Buffer.from(s.data as Uint8Array).toString() : ""))
      .join("");
    expect(data).toBe(url);
    // Same symbol size as what qrSvg draws.
    const svg = await qrSvg(url);
    expect(svg).toContain(`viewBox="0 0 ${qr.modules.size + 4} ${qr.modules.size + 4}"`);
  });
});
