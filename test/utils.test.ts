import { describe, expect, it } from "vitest";
import {
  autoTextColor,
  hexToHsl,
  hexWithAlpha,
  hslToHex,
} from "../src/utils/color";
import { bytesToBase64 } from "../src/utils/base64";

describe("color utilities", () => {
  it("converts between hex and HSL", () => {
    expect(hexToHsl("#ff0000")).toEqual({ h: 0, s: 100, l: 50 });
    expect(hslToHex(120, 100, 50)).toBe("#00ff00");
    expect(hexWithAlpha("#ffe2dd", 0.3)).toBe("rgba(255, 226, 221, 0.3)");
  });

  it("keeps hue and saturation while fixing text lightness at 35%", () => {
    const source = hexToHsl("#ffe2dd");
    const text = hexToHsl(autoTextColor("#ffe2dd"));
    expect(text.l).toBe(35);
    expect(text.h).toBe(source.h);
    expect(text.s).toBe(source.s);
  });
});

describe("bytesToBase64", () => {
  it("encodes PDF signature bytes", () => {
    expect(bytesToBase64(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBe(
      "JVBERg==",
    );
  });

  it("encodes input across chunk boundaries", () => {
    const bytes = new Uint8Array(0x8001);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = index % 256;
    }
    expect(bytesToBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
  });
});
