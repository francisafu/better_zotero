import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { flushStats } from "../src/stats";
import {
  getTagColors,
  journalDataProvider,
  registerStyleColumns,
  renderJournalCell,
  titleTranslationProvider,
  unregisterStyleColumns,
} from "../src/style/columns";
import {
  colorFor,
  DEFAULT_MAP,
  DEFAULT_SORT_BY,
  resolveField,
} from "../src/style/journals";

const prefix = "extensions.zotero.betterzotero.";

class FakeElement {
  tagName: string;
  style: Record<string, string> = {};
  childNodes: FakeElement[] = [];
  textContent = "";

  constructor(tagName: string) {
    this.tagName = tagName;
  }

  appendChild(child: FakeElement): FakeElement {
    this.childNodes.push(child);
    return child;
  }
}

const fakeDocument = {
  createElement: (tagName: string) => new FakeElement(tagName),
} as unknown as Document;

function journalItem(title = "Column Journal"): Zotero.Item {
  return {
    getField: (field: string) =>
      field === "publicationTitle" ? title : "",
  } as Zotero.Item;
}

interface Registration {
  key: string;
  label: string;
  getField: (
    field: string,
    unformatted: boolean,
    includeBaseMapped: boolean,
    item: Zotero.Item,
  ) => string;
  options: {
    zoteroPersist: Set<string>;
    renderCellHook?: (index: number, data: string, column: { dataKey: string }) => HTMLElement;
  };
}

describe("custom item tree columns", () => {
  let preferences: Map<string, string>;
  let refresh: Mock;
  let httpRequest: Mock;
  let registrations: Registration[];

  beforeEach(() => {
    preferences = new Map([
      [prefix + "style.journal.apiKey", "secret"],
      [prefix + "style.journal.fields", "sci, sciif"],
      [prefix + "style.journal.map", DEFAULT_MAP],
      [prefix + "style.journal.sortBy", DEFAULT_SORT_BY],
    ]);
    refresh = vi.fn(async () => undefined);
    httpRequest = vi.fn();
    registrations = [];
    vi.stubGlobal("document", fakeDocument);
    vi.stubGlobal("Zotero", {
      Prefs: {
        get: vi.fn((key: string) => preferences.get(key)),
        set: vi.fn((key: string, value: string) => preferences.set(key, value)),
      },
      HTTP: { request: httpRequest },
      DataDirectory: { dir: "/data" },
    });
    vi.stubGlobal("ztoolkit", {
      log: vi.fn(),
      ExtraField: { getExtraField: vi.fn(() => "中文标题") },
      ItemTree: {
        register: vi.fn(async (key, label, getField, options) => {
          registrations.push({ key, label, getField, options });
        }),
        unregister: vi.fn(async () => undefined),
        refresh,
      },
    });
    vi.stubGlobal("OS", {
      Path: { join: (...parts: string[]) => parts.join("/") },
    });
    Object.assign(Zotero, {
      File: {
        getContentsAsync: vi.fn(async () => {
          throw new Error("No cache file");
        }),
        putContentsAsync: vi.fn(async () => 1),
        createDirectoryIfMissingAsync: vi.fn(async () => undefined),
      },
    });
  });

  afterEach(async () => {
    await unregisterStyleColumns();
    await flushStats();
    vi.clearAllTimers();
    vi.unstubAllGlobals();
  });

  it("uses the Style toolkit registrations and its persisted column properties", async () => {
    await registerStyleColumns();

    expect(registrations.map(({ key, label }) => [key, label])).toEqual([
      ["bzTitleZh", "标题（中）"],
      ["bzTags", "期刊标签"],
    ]);
    expect(registrations[0].getField("bzTitleZh", false, false, journalItem())).toBe(
      "中文标题",
    );
    expect(registrations[0].options.renderCellHook).toBeUndefined();
    expect(registrations[1].options.renderCellHook).toBeTypeOf("function");
    for (const registration of registrations) {
      expect(registration.options.zoteroPersist).toEqual(
        new Set(["width", "ordinal", "hidden", "sortActive", "sortDirection"]),
      );
    }
    expect(titleTranslationProvider(journalItem())).toBe("中文标题");

    await unregisterStyleColumns();
    expect(ztoolkit.ItemTree.unregister.mock.calls.map(([key]) => key)).toEqual([
      "bzTitleZh",
      "bzTags",
    ]);
  });

  it("fetches missing journal data once, refreshes through Style, then provides sort key and JSON", async () => {
    const deferred = Promise.withResolvers<XMLHttpRequest>();
    httpRequest.mockReturnValue(deferred.promise);
    const item = journalItem();
    expect(journalDataProvider(item)).toBe("");
    await vi.waitFor(() => expect(httpRequest).toHaveBeenCalledTimes(1));
    expect(journalDataProvider(item)).toBe("");
    expect(httpRequest).toHaveBeenCalledTimes(1);

    deferred.resolve({
      status: 200,
      response: JSON.stringify({
        data: {
          officialRank: { all: { sci: "Q1", sciif: "4.8" } },
          customRank: { rank: [], rankInfo: [] },
        },
      }),
    } as XMLHttpRequest);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    await vi.waitFor(() => expect(Zotero.File.putContentsAsync).toHaveBeenCalled());

    const provided = journalDataProvider(item);
    expect(provided.split("\n")[0]).toBe("001000.095200");
    expect(JSON.parse(provided.split("\n")[1])).toEqual({
      sci: "Q1",
      sciif: "4.8",
    });
    expect(httpRequest).toHaveBeenCalledTimes(1);
  });

  it("matches the installed Style prefs: opaque pastel and auto text", () => {
    expect(getTagColors("#ffe2dd")).toEqual({
      backgroundColor: "rgba(255, 226, 221, 1)",
      color: "#CC1F00",
    });
    expect(getTagColors("#e8deee")).toEqual({
      backgroundColor: "rgba(232, 222, 238, 1)",
      color: "#6F4587",
    });
    expect(getTagColors("#dbeddb")).toEqual({
      backgroundColor: "rgba(219, 237, 219, 1)",
      color: "#448844",
    });
    expect(getTagColors("#fadec9")).toEqual({
      backgroundColor: "rgba(250, 222, 201, 1)",
      color: "#BB5B11",
    });
    expect(getTagColors("#e9e8e7")).toEqual({
      backgroundColor: "rgba(233, 232, 231, 1)",
      color: "#6A6662",
    });
    expect(getTagColors("#86dad1")).toEqual({
      backgroundColor: "rgba(134, 218, 209, 1)",
      color: "#309C91",
    });
  });

  it("renders Style inline tags with fixed colors and fields-only display ordering", () => {
    const data = `${DEFAULT_SORT_BY}\n${JSON.stringify({
      sciif: "4.83",
      sci: "Q1",
      ssci: "Q2",
    })}`;
    const cell = renderJournalCell(
      0,
      data,
      { dataKey: "bzTags" },
      null,
    ) as unknown as FakeElement;

    expect(cell.style).toMatchObject({ display: "block", width: "100%" });
    expect(cell.childNodes).toHaveLength(2);
    expect(cell.childNodes.map((tag) => tag.textContent)).toEqual(["Q1", "4.83"]);
    const impactFactorColor = colorFor(resolveField("sciif", "4.83").rank);
    expect(cell.childNodes[1].style).toMatchObject({
      ...getTagColors(impactFactorColor),
      padding: "0.05em 0.5em",
      borderRadius: "3px",
      margin: "0.2em",
    });

    preferences.set(prefix + "style.journal.fields", "sciif, sci");
    const reordered = renderJournalCell(
      0,
      data,
      { dataKey: "bzTags" },
      null,
    ) as unknown as FakeElement;
    expect(reordered.childNodes.map((tag) => tag.textContent)).toEqual(["4.83", "Q1"]);

    preferences.set(prefix + "style.journal.fields", "sci");
    preferences.set(prefix + "style.journal.map", "/^SCI$/=, /^Q1$/=");
    const empty = renderJournalCell(
      0,
      data,
      { dataKey: "bzTags" },
      null,
    ) as unknown as FakeElement;
    expect(empty.childNodes).toHaveLength(0);
    expect(empty.style.height).toBe("20px");
  });
});
