import { afterEach, describe, expect, it, vi } from "vitest";
import { joinPath } from "../src/utils/paths";

afterEach(() => vi.unstubAllGlobals());

describe("platform-safe data paths", () => {
  it("uses forward slashes on POSIX", () => {
    vi.stubGlobal("Zotero", { isWin: false });
    expect(joinPath("/data", "betterzotero", "ocr", "KEY", "index.html")).toBe(
      "/data/betterzotero/ocr/KEY/index.html",
    );
  });

  it("normalizes every separator on Windows", () => {
    vi.stubGlobal("Zotero", { isWin: true });
    expect(
      joinPath("C:\\Users\\franc\\Zotero", "betterzotero", "ocr", "KEY", "index.html"),
    ).toBe(
      "C:\\Users\\franc\\Zotero\\betterzotero\\ocr\\KEY\\index.html",
    );
  });
});
