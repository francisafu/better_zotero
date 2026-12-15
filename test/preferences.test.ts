import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindPreferencePane, type PreferencePaneBinding } from "../src/prefs/pane";
import {
  getStatsSummary,
  renderStatsSummary,
} from "../src/prefs/stats-view";
import {
  beginRequest,
  finishRequest,
  getStats,
  recordNotFound,
  recordUsage,
  resetStats,
  type RequestMetadata,
} from "../src/stats";

const prefix = "extensions.zotero.betterzotero.";
type Listener = (event: Event) => void;

class FakeEventTarget {
  private listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    let listeners = this.listeners.get(type);
    if (!listeners) {
      listeners = new Set();
      this.listeners.set(type, listeners);
    }
    listeners.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  fire(type: string): void {
    const event = {
      type,
      target: this,
      currentTarget: this,
    } as unknown as Event;
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
}

class FakeElement extends FakeEventTarget {
  id = "";
  type = "";
  value = "";
  checked = false;
  disabled = false;
  className = "";
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  ownerDocument: FakeDocument;
  private attributes = new Map<string, string>();
  private ownText = "";

  constructor(
    public tagName: string,
    ownerDocument?: FakeDocument,
  ) {
    super();
    this.ownerDocument = ownerDocument ?? (fakeDocument as FakeDocument);
  }

  get textContent(): string {
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    this.children = [];
    this.ownText = value;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === "id") this.id = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  appendChild(child: FakeElement): FakeElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const matches: FakeElement[] = [];
    for (const child of this.children) {
      if (
        (selector.startsWith("#") && child.id === selector.slice(1)) ||
        (selector === "[data-pref]" && child.getAttribute("data-pref") !== null)
      ) {
        matches.push(child);
      }
      matches.push(...child.querySelectorAll(selector));
    }
    return matches;
  }
}

class FakeDocument {
  defaultView = { openDialog: vi.fn() };

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }
}

const fakeDocument = new FakeDocument();

function asElement(element: FakeElement): Element {
  return element as unknown as Element;
}

function asHTMLElement(element: FakeElement): HTMLElement {
  return element as unknown as HTMLElement;
}

function append(
  root: FakeElement,
  id: string,
  tagName = "div",
): FakeElement {
  const element = new FakeElement(tagName);
  element.setAttribute("id", id);
  root.appendChild(element);
  return element;
}

function appendPref(
  root: FakeElement,
  id: string,
  key: string,
  type = "text",
  tagName = "input",
): FakeElement {
  const element = append(root, id, tagName);
  element.type = type;
  element.setAttribute("data-pref", key);
  if (type) element.setAttribute("type", type);
  return element;
}

function makePanel(): FakeElement {
  const root = new FakeElement("vbox");
  appendPref(root, "endpoint", "translate.endpoint");
  appendPref(root, "stream", "translate.stream", "checkbox");
  const prompt = appendPref(
    root,
    "prompt",
    "translate.prompt",
    "",
    "textarea",
  );
  prompt.setAttribute("data-error-id", "prompt-error");
  append(root, "prompt-error");
  const map = appendPref(
    root,
    "map",
    "style.journal.map",
    "",
    "textarea",
  );
  map.setAttribute("data-error-id", "map-error");
  append(root, "map-error");
  appendPref(root, "lang", "translate.langFrom", "", "select");
  appendPref(root, "count-mode", "style.collections.countMode", "", "select");
  append(root, "bz-glossary-settings", "button");
  append(root, "bz-stats-table");
  append(root, "bz-stats-reset", "button");
  append(root, "bz-stats-reset-status");
  append(root, "bz-journal-update", "button");
  append(root, "bz-journal-update-status");
  return root;
}

function byId(root: FakeElement, id: string): FakeElement {
  const element = root.querySelector(`#${id}`);
  if (!element) throw new Error(`Missing fake element ${id}`);
  return element;
}

const aiMeta: RequestMetadata = {
  service: "ai",
  operation: "translate",
  endpoint: "https://api.example.com/v1/chat/completions?key=secret",
  model: "test-model",
  purpose: "selection",
};

describe("statistics view", () => {
  beforeEach(() => {
    vi.stubGlobal("Zotero", {
      Prefs: { get: vi.fn(() => undefined), set: vi.fn() },
    });
    resetStats();
  });

  afterEach(() => {
    resetStats();
    vi.clearAllTimers();
    vi.unstubAllGlobals();
  });

  it("summarizes AI input, output, and cache hit rate", () => {
    for (const usage of [
      { in: 120, out: 30, cached: 64 },
      { in: 80, out: 20, cached: 0 },
      null,
    ]) {
      const id = beginRequest(aiMeta);
      recordUsage(id, usage);
      finishRequest(id, "success");
    }

    expect(getStatsSummary(getStats())).toEqual({
      aiInputTokens: 200,
      aiOutputTokens: 50,
      aiCacheHitRate: 32,
      fullTextUploads: 0,
      journalQueries: 0,
    });
    expect(getStatsSummary({ version: 1, operations: {} }).aiCacheHitRate).toBeNull();
  });

  it("counts only DeepSeek document uploads and easyScholar queries", () => {
    const easy = beginRequest({
      service: "easyscholar",
      operation: "publicationRank",
      endpoint: "https://easyscholar.cc/open/getPublicationRank?secretKey=secret",
    });
    recordNotFound(easy);
    finishRequest(easy, "success");
    const upload = beginRequest({
      service: "deepseek",
      operation: "documentUpload",
      endpoint: "https://api.deepseek.com/files",
    });
    finishRequest(upload, "success");
    const stats = getStats();
    const ai = Object.values(stats.operations)[0];
    const legacyKey = JSON.stringify([
      "deepseek",
      "delete",
      "https://api.deepseek.com/files/file-api-old",
      null,
      null,
    ]);
    stats.operations[legacyKey] = { ...ai, requests: 99 };

    expect(getStatsSummary(stats)).toMatchObject({
      fullTextUploads: 1,
      journalQueries: 1,
    });
  });

  it("renders only the five requested statistics", () => {
    const id = beginRequest(aiMeta);
    recordUsage(id, { in: 195664, out: 2000, cached: 97832 });
    finishRequest(id, "success");
    const container = new FakeElement("div");
    renderStatsSummary(asHTMLElement(container), getStats());

    for (const label of [
      "AI 输入 Token",
      "AI 输出 Token",
      "AI 缓存命中率",
      "全文翻译上传数",
      "期刊信息查询数",
    ]) {
      expect(container.textContent).toContain(label);
    }
    expect(container.textContent).toContain("195,664");
    expect(container.textContent).toContain("2,000");
    expect(container.textContent).toContain("50.0%");
    expect(container.textContent).not.toContain("endpoint");
    expect(container.textContent).not.toContain("model");
    expect(container.textContent).not.toContain("首次请求");
    expect(container.textContent).not.toContain("最近请求");
    expect(container.textContent).not.toContain("secret");
  });
});

describe("preference pane", () => {
  let preferences: Map<string, string | boolean>;
  let binding: PreferencePaneBinding | undefined;
  let refreshJournals: (
    items: Zotero.Item[],
    force?: boolean,
  ) => Promise<{ success: number; notFound: number; failure: number }>;
  let selectedItems: Zotero.Item[];

  beforeEach(() => {
    preferences = new Map([
      [prefix + "translate.endpoint", "https://api.deepseek.com"],
      [prefix + "translate.stream", true],
      [prefix + "translate.prompt", "Translate ${sourceText}"],
      [prefix + "style.journal.map", "/^SCI$/="],
      [prefix + "translate.langFrom", "auto"],
      [prefix + "style.collections.countMode", "2"],
      [prefix + "glossary.enabled", false],
    ]);
    selectedItems = [];
    refreshJournals = vi.fn(async () => ({ success: 1, notFound: 2, failure: 3 }));
    vi.stubGlobal("Zotero", {
      Prefs: {
        get: vi.fn((key: string) => preferences.get(key)),
        set: vi.fn((key: string, value: string | boolean) =>
          preferences.set(key, value),
        ),
      },
    });
    resetStats();
    fakeDocument.defaultView.openDialog.mockClear();
  });
  afterEach(() => {
    binding?.cleanup();
    binding = undefined;
    resetStats();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function bind(
    root: FakeElement,
    useDefaultItems = false,
  ): PreferencePaneBinding {
    binding = bindPreferencePane(asElement(root), {
      refreshJournals,
      ...(useDefaultItems ? {} : { getSelectedItems: () => selectedItems }),
    });
    return binding;
  }

  it("loads and saves string, checkbox, and select preferences", async () => {
    const root = makePanel();
    bind(root);
    await binding!.ready;
    expect(byId(root, "endpoint").value).toBe("https://api.deepseek.com");
    expect(byId(root, "stream").checked).toBe(true);
    expect(byId(root, "lang").value).toBe("auto");
    expect(byId(root, "count-mode").value).toBe("2");

    byId(root, "endpoint").value = "https://new.example.com/v1";
    byId(root, "endpoint").fire("change");
    byId(root, "stream").checked = false;
    byId(root, "stream").fire("change");
    byId(root, "lang").value = "en";
    byId(root, "lang").fire("change");
    byId(root, "count-mode").value = "3";
    byId(root, "count-mode").fire("change");

    expect(preferences.get(prefix + "translate.endpoint")).toBe(
      "https://new.example.com/v1",
    );
    expect(preferences.get(prefix + "translate.stream")).toBe(false);
    expect(preferences.get(prefix + "translate.langFrom")).toBe("en");
    expect(preferences.get(prefix + "style.collections.countMode")).toBe("3");
  });

  it("keeps old prompt and map preferences when validation fails", async () => {
    const root = makePanel();
    bind(root);
    await binding!.ready;
    const map = byId(root, "map");
    map.value = "SCI=";
    map.fire("change");
    expect(preferences.get(prefix + "style.journal.map")).toBe("/^SCI$/=");
    expect(byId(root, "map-error").textContent).toContain("第 1 条规则无效");
    expect(byId(root, "map-error").textContent).toContain("旧设置已保留");

    map.value = "/^SCI$/=Q";
    map.fire("change");
    expect(preferences.get(prefix + "style.journal.map")).toBe("/^SCI$/=Q");
    expect(byId(root, "map-error").textContent).toBe("");

    const prompt = byId(root, "prompt");
    prompt.value = "No source token";
    prompt.fire("change");
    expect(preferences.get(prefix + "translate.prompt")).toBe(
      "Translate ${sourceText}",
    );
    expect(byId(root, "prompt-error").textContent).toContain("${sourceText}");
  });

  it("opens the standalone glossary dialog without loading terms in the preferences page", async () => {
    const root = makePanel();
    bind(root);
    await binding!.ready;

    byId(root, "bz-glossary-settings").fire("click");

    expect(fakeDocument.defaultView.openDialog).toHaveBeenCalledWith(
      "chrome://betterzotero/content/glossary.xhtml",
      "betterzotero-glossary",
      "chrome,dialog,centerscreen,resizable=yes,width=780,height=580",
      {
        onLoad: expect.any(Function),
        onUnload: expect.any(Function),
      },
    );
    expect(root.querySelector("#bz-glossary-rows")).toBeNull();
    expect(root.querySelector("#glossary-enabled")).toBeNull();
  });

  it("refreshes every item in the current list and reports all counts", async () => {
    const root = makePanel();
    selectedItems = [{ id: 1 } as Zotero.Item, { id: 2 } as Zotero.Item];
    Zotero.getActiveZoteroPane = vi.fn(() => ({
      getSortedItems: () => selectedItems,
      getSelectedItems: vi.fn(() => []),
    })) as unknown as typeof Zotero.getActiveZoteroPane;
    bind(root, true);
    await binding!.ready;
    byId(root, "bz-journal-update").fire("click");
    await Promise.resolve();
    await Promise.resolve();
    expect(refreshJournals).toHaveBeenCalledWith(selectedItems, true);
    expect(byId(root, "bz-journal-update-status").textContent).toContain(
      "成功 1，未收录 2，失败 3",
    );
  });

  it("refreshes statistics immediately and unsubscribes on cleanup", async () => {
    const root = makePanel();
    bind(root);
    await binding!.ready;
    const initial = byId(root, "bz-stats-table").textContent;
    const first = beginRequest(aiMeta);
    recordUsage(first, { in: 1, out: 1, cached: null });
    finishRequest(first, "success");
    expect(byId(root, "bz-stats-table").textContent).not.toBe(initial);

    binding!.cleanup();
    const afterCleanup = byId(root, "bz-stats-table").textContent;
    const second = beginRequest(aiMeta);
    recordUsage(second, { in: 1, out: 1, cached: null });
    finishRequest(second, "success");
    expect(byId(root, "bz-stats-table").textContent).toBe(afterCleanup);
  });
});
