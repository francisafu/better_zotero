import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import {
  getPref,
  getPrefJSON,
  setPref,
  setPrefJSON,
} from "../src/utils/prefs";

const fullKey = "extensions.zotero.betterzotero.translate.model";

beforeEach(() => {
  vi.stubGlobal("Zotero", {
    Prefs: {
      get: vi.fn(() => "deepseek-flash"),
      set: vi.fn(),
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("global Zotero preferences", () => {
  it("reads and writes the full key on the global preference branch", () => {
    expect(getPref<string>("translate.model")).toBe("deepseek-flash");
    expect(Zotero.Prefs.get).toHaveBeenCalledWith(fullKey, true);
    setPref("translate.model", "new-model");
    expect(Zotero.Prefs.set).toHaveBeenCalledWith(fullKey, "new-model", true);
  });

  it("uses the global branch for JSON preferences too", () => {
    (Zotero.Prefs.get as Mock).mockReturnValue('{"version":1,"operations":{}}');
    expect(getPrefJSON("stats", { version: 1, operations: {} })).toEqual({
      version: 1,
      operations: {},
    });
    expect(Zotero.Prefs.get).toHaveBeenCalledWith(
      "extensions.zotero.betterzotero.stats",
      true,
    );
    setPrefJSON("stats", { version: 1, operations: {} });
    expect(Zotero.Prefs.set).toHaveBeenCalledWith(
      "extensions.zotero.betterzotero.stats",
      '{"version":1,"operations":{}}',
      true,
    );
  });
});
