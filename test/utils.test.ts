import { describe, expect, it } from "vitest";
import { bytesToBase64 } from "../src/utils/base64";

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
