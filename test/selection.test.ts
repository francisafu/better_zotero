import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  handleTextSelectionPopup,
  preferredPopupWidth,
  unregisterSelection,
} from "../src/translate/selection";

const runTranslationMock = vi.hoisted(() => vi.fn(async () => ({ text: "译文" })));
vi.mock("../src/translate/task", () => ({
  runTranslation: runTranslationMock,
}));

class FakeNode {
  style: Record<string, string> = {};
  textContent = "";
  value = "";
  scrollHeight = 0;
  childNodes: FakeNode[] = [];
  listeners = new Map<string, Array<() => void>>();

  constructor(public tagName: string) {}

  append(...nodes: FakeNode[]): void {
    this.childNodes.push(...nodes);
  }

  addEventListener(type: string, listener: () => void): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  click(): void {
    for (const listener of this.listeners.get("click") ?? []) listener();
  }
}

class FakeDocument {
  documentElement = { clientWidth: 800 };
  defaultView = {
    navigator: {},
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };

  createElement(tagName: string): FakeNode {
    return new FakeNode(tagName);
  }

  querySelector(): null {
    return null;
  }
}

function buttons(root: FakeNode): FakeNode[] {
  const result: FakeNode[] = [];
  for (const child of root.childNodes) {
    if (child.tagName === "button") result.push(child);
    result.push(...buttons(child));
  }
  return result;
}

beforeEach(() => {
  runTranslationMock.mockClear();
  vi.stubGlobal("addon", {
    data: { translate: { selectedText: "", lastTaskId: "" } },
  });
  vi.stubGlobal("Zotero", {
    Prefs: {
      get: vi.fn((key: string) => {
        if (key.endsWith("autoTranslate")) return false;
        if (key.endsWith("fontSize")) return "1.2";
        if (key.endsWith("lineHeight")) return "1.5";
        return undefined;
      }),
      set: vi.fn(),
    },
    Utilities: { Internal: {} },
  });
});

describe("popup layout", () => {
  it.each([
    [1920, 680],
    [1000, 629],
    [800, 499],
    [400, 320],
    [320, 288],
  ])("fits the reader viewport width %i", (viewport, expected) => {
    expect(preferredPopupWidth(viewport)).toBe(expected);
  });
});

describe("ordinary selection translation", () => {
  it("shows only translation actions and translates the current selection", async () => {
    let popup: FakeNode | undefined;
    handleTextSelectionPopup({
      reader: { _instanceID: "reader-1", itemID: 42 },
      doc: new FakeDocument() as unknown as Document,
      params: { annotation: { text: "selected source", position: { pageIndex: 0 } } },
      append: (node: FakeNode) => {
        popup = node;
      },
      type: "renderTextSelectionPopup",
    } as unknown as _ZoteroTypes.Reader.EventParams<"renderTextSelectionPopup">);

    const actions = buttons(popup!).map((button) => button.textContent);
    expect(actions).toEqual(["翻译", "复制译文", "复制原文"]);
    expect(actions.some((label) => label.includes("暂存"))).toBe(false);
    buttons(popup!)[0].click();
    await vi.waitFor(() => expect(runTranslationMock).toHaveBeenCalledWith(
      "selected source",
      42,
      expect.objectContaining({ purpose: "selection" }),
    ));
    unregisterSelection();
  });
});
