import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  RunTranslationOptions,
  RunTranslationResult,
} from "../src/translate/task";
import {
  isStashModifierHeld,
  runStashTranslation,
} from "../src/translate/selection";
import type { StashFragment } from "../src/addon";

const runTranslationMock = vi.hoisted(() =>
  vi.fn<
    (
      raw: string,
      itemId?: number,
      options?: RunTranslationOptions,
    ) => Promise<RunTranslationResult>
  >(),
);

vi.mock("../src/translate/task", () => ({
  runTranslation: runTranslationMock,
}));

beforeEach(() => {
  runTranslationMock.mockReset();
  runTranslationMock.mockResolvedValue({ text: "合并译文" });
  vi.stubGlobal("addon", {
    data: {
      stash: new Map<string, StashFragment[]>(),
      translate: { selectedText: "", lastTaskId: "" },
    },
  });
});

describe("selection stash modifier", () => {
  const keys = (altKey: boolean, ctrlKey: boolean, shiftKey: boolean) => ({
    altKey,
    ctrlKey,
    shiftKey,
  });

  it("uses only the configured modifier", () => {
    expect(isStashModifierHeld(keys(true, false, false), "alt")).toBe(true);
    expect(isStashModifierHeld(keys(false, true, false), "alt")).toBe(false);
    expect(isStashModifierHeld(keys(false, true, false), "ctrl")).toBe(true);
    expect(isStashModifierHeld(keys(false, false, true), "shift")).toBe(true);
    expect(isStashModifierHeld(keys(true, false, false), "shift")).toBe(false);
  });

  it("maps macOS Option through altKey", () => {
    expect(isStashModifierHeld(keys(true, false, false), "alt")).toBe(true);
  });
});

describe("stash translation", () => {
  it("merges only ordered stash fragments, never an ordinary selection", async () => {
    addon.data.stash.set("reader-1", [
      { text: "alpha beta", page: 1, itemId: 42 },
      { text: "beta gamma", page: 2, itemId: 42 },
    ]);
    addon.data.translate.selectedText = "ordinary selection must not be sent";

    await expect(runStashTranslation("reader-1")).resolves.toEqual({
      text: "合并译文",
    });
    expect(runTranslationMock).toHaveBeenCalledOnce();
    expect(runTranslationMock).toHaveBeenCalledWith(
      "alpha beta gamma",
      42,
      expect.objectContaining({ purpose: "selection" }),
    );
    const raw = runTranslationMock.mock.calls[0][0];
    expect(raw).not.toContain("ordinary selection");
  });

  it("uses current edited order and streams through the supplied callback", async () => {
    addon.data.stash.set("reader-1", [
      { text: "B", page: 2, itemId: 7 },
      { text: "A", page: 1, itemId: 7 },
    ]);
    const deltas: string[] = [];
    runTranslationMock.mockImplementation(async (_raw, _itemId, options) => {
      options?.onDelta?.("译");
      options?.onDelta?.("文");
      return { text: "译文" };
    });

    await runStashTranslation("reader-1", {
      onDelta: (delta) => deltas.push(delta),
    });
    expect(runTranslationMock.mock.calls[0][0]).toBe("B A");
    expect(deltas).toEqual(["译", "文"]);
  });

  it("does not request AI for an empty stash", async () => {
    await expect(runStashTranslation("missing")).resolves.toBeNull();
    expect(runTranslationMock).not.toHaveBeenCalled();
  });
});
