import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runTranslation: vi.fn(),
  refreshJournals: vi.fn(),
  setExtraField: vi.fn(),
  registerMenu: vi.fn(),
  unregisterMenu: vi.fn(),
  refreshColumns: vi.fn(),
  getSortedItems: vi.fn(),
}));
vi.mock("../src/translate/task", () => ({ runTranslation: mocks.runTranslation }));
vi.mock("../src/style/journals", () => ({ refreshJournals: mocks.refreshJournals }));

import {
  registerMenus,
  translateTitles,
  unregisterMenus,
  updateJournalTags,
} from "../src/modules/menus";

function regularItem(id: number, title: string): Zotero.Item {
  return {
    id,
    isRegularItem: () => true,
    getField: (field: string) => field === "title" ? title : "",
  } as unknown as Zotero.Item;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("ztoolkit", {
    ExtraField: { setExtraField: mocks.setExtraField },
    ItemTree: { refresh: mocks.refreshColumns },
    log: vi.fn(),
  });
  vi.stubGlobal("Zotero", {
    ItemTreeManager: { refreshColumns: mocks.refreshColumns },
    MenuManager: {
      registerMenu: mocks.registerMenu,
      unregisterMenu: mocks.unregisterMenu,
    },
    getActiveZoteroPane: () => ({ getSortedItems: mocks.getSortedItems }),
    ProgressWindow: vi.fn(() => ({
      changeHeadline: vi.fn(),
      addDescription: vi.fn(),
      show: vi.fn(),
      startCloseTimer: vi.fn(),
    })),
  });
  mocks.runTranslation.mockResolvedValue({ text: "中文标题" });
  mocks.setExtraField.mockResolvedValue(undefined);
  mocks.refreshJournals.mockResolvedValue({ success: 2, notFound: 1, failure: 0 });
  mocks.registerMenu.mockReturnValue("betterzotero-library-item");
});

afterEach(() => {
  unregisterMenus();
  vi.unstubAllGlobals();
});

describe("library item menus", () => {
  it("translates regular item titles and writes titleTranslation", async () => {
    const first = regularItem(1, "First title");
    const second = regularItem(2, "Second title");
    await expect(translateTitles([first, second])).resolves.toEqual({ success: 2, failure: 0 });
    expect(mocks.runTranslation).toHaveBeenNthCalledWith(1, "First title", 1, { purpose: "title" });
    expect(mocks.runTranslation).toHaveBeenNthCalledWith(2, "Second title", 2, { purpose: "title" });
    expect(mocks.setExtraField).toHaveBeenCalledWith(first, "titleTranslation", "中文标题");
    expect(mocks.setExtraField).toHaveBeenCalledWith(second, "titleTranslation", "中文标题");
    expect(mocks.refreshColumns).toHaveBeenCalledOnce();
  });

  it("counts title translation failures without writing Extra", async () => {
    mocks.runTranslation.mockResolvedValue({ text: "", error: "offline" });
    await expect(translateTitles([regularItem(1, "Title")])).resolves.toEqual({ success: 0, failure: 1 });
    expect(mocks.setExtraField).not.toHaveBeenCalled();
    expect(mocks.refreshColumns).toHaveBeenCalledOnce();
  });

  it("forces journal refreshes for regular items", async () => {
    const items = [regularItem(1, "One"), regularItem(2, "Two")];
    await expect(updateJournalTags(items)).resolves.toEqual({ success: 2, notFound: 1, failure: 0 });
    expect(mocks.refreshJournals).toHaveBeenCalledWith(items, true);
  });

  it("registers both localized commands and falls back to the sorted list", async () => {
    registerMenus();
    registerMenus();
    expect(mocks.registerMenu).toHaveBeenCalledOnce();
    const options = mocks.registerMenu.mock.calls[0][0] as _ZoteroTypes.MenuManager.MenuOptions<"main/library/item">;
    expect(options.menus.map((menu) => menu.l10nID)).toEqual([
      "betterzotero-translate-title",
      "betterzotero-update-journal-tags",
    ]);
    const sorted = [regularItem(3, "Sorted")];
    mocks.getSortedItems.mockReturnValue(sorted);
    const context = { items: [] } as _ZoteroTypes.MenuManager.LibraryMenuContext;
    options.menus[1].onCommand?.(new Event("command"), context);
    await vi.waitFor(() => expect(mocks.refreshJournals).toHaveBeenCalledWith(sorted, true));
  });
});
