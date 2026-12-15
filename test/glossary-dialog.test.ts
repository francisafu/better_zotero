import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bindGlossaryDialog,
  onGlossaryLoad,
  onGlossaryUnload,
  type GlossaryDialogBinding,
} from "../src/glossary/dialog";

type Listener = (event: Event) => void;

class FakeElement {
  id = "";
  type = "";
  value = "";
  checked = false;
  disabled = false;
  children: FakeElement[] = [];
  ownerDocument: FakeDocument;
  private listeners = new Map<string, Set<Listener>>();
  private ownText = "";

  constructor(public tagName: string, ownerDocument: FakeDocument) {
    this.ownerDocument = ownerDocument;
  }

  get textContent(): string {
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    this.ownText = value;
    this.children = [];
  }

  setAttribute(name: string, value: string): void {
    if (name === "id") this.id = value;
  }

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
    const event = { type, target: this, currentTarget: this } as unknown as Event;
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }

  appendChild(child: FakeElement): FakeElement {
    this.children.push(child);
    return child;
  }

  querySelector(selector: string): FakeElement | null {
    if (!selector.startsWith("#")) return null;
    const id = selector.slice(1);
    for (const child of this.children) {
      if (child.id === id) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }
}

class FakeDocument {
  defaultView = { close: vi.fn() };

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }
}

function append(root: FakeElement, id: string, tagName = "div"): FakeElement {
  const element = root.ownerDocument.createElement(tagName);
  element.setAttribute("id", id);
  root.appendChild(element);
  return element;
}

function makeDialog(doc: FakeDocument): FakeElement {
  const root = new FakeElement("dialog", doc);
  append(root, "bz-glossary-rows", "tbody");
  const enabled = append(root, "bz-glossary-enabled", "input");
  enabled.type = "checkbox";
  append(root, "bz-glossary-add", "button");
  append(root, "bz-glossary-save", "button");
  append(root, "bz-glossary-close", "button");
  append(root, "bz-glossary-count");
  append(root, "bz-glossary-status");
  return root;
}

function byId(root: FakeElement, id: string): FakeElement {
  const element = root.querySelector(`#${id}`);
  if (!element) throw new Error(`Missing fake element ${id}`);
  return element;
}

const prefix = "extensions.zotero.betterzotero.";
let binding: GlossaryDialogBinding | undefined;
let preferences: Map<string, boolean>;

beforeEach(() => {
  preferences = new Map([[`${prefix}glossary.enabled`, false]]);
  vi.stubGlobal("Zotero", {
    debug: vi.fn(),
    Libraries: { userLibraryID: 1 },
    Search: class {
      addCondition = vi.fn();
      search = vi.fn(async () => []);
    },
    Prefs: {
      get: vi.fn((key: string) => preferences.get(key)),
      set: vi.fn((key: string, value: boolean) => preferences.set(key, value)),
    },
  });
});

afterEach(() => {
  binding?.cleanup();
  binding = undefined;
  vi.unstubAllGlobals();
});

describe("standalone glossary dialog", () => {
  it("adds, edits, deletes, and explicitly saves terms with the enabled setting", async () => {
    const doc = new FakeDocument();
    const root = makeDialog(doc);
    const saveGlossary = vi.fn(async () => undefined);
    binding = bindGlossaryDialog(root as unknown as Element, {
      loadGlossary: async () => [{ source: "LLM", target: "大语言模型" }],
      saveGlossary,
    });
    await binding.ready;

    expect(byId(root, "bz-glossary-count").textContent).toBe("当前条数：1");
    byId(root, "bz-glossary-add").fire("click");
    const secondRow = byId(root, "bz-glossary-rows").children[1];
    const source = secondRow.children[0].children[0];
    const target = secondRow.children[1].children[0];
    source.value = "OCR";
    source.fire("input");
    target.value = "文字识别";
    target.fire("input");
    const firstRow = byId(root, "bz-glossary-rows").children[0];
    firstRow.children[2].children[0].fire("click");

    expect(byId(root, "bz-glossary-count").textContent).toBe("当前条数：1");
    expect(saveGlossary).not.toHaveBeenCalled();
    expect(preferences.get(`${prefix}glossary.enabled`)).toBe(false);

    byId(root, "bz-glossary-enabled").checked = true;
    byId(root, "bz-glossary-save").fire("click");
    await vi.waitFor(() => expect(saveGlossary).toHaveBeenCalledOnce());

    expect(saveGlossary).toHaveBeenCalledWith([
      { source: "OCR", target: "文字识别" },
    ]);
    expect(preferences.get(`${prefix}glossary.enabled`)).toBe(true);
    expect(byId(root, "bz-glossary-status").textContent).toContain("已保存到 Zotero 笔记");
  });

  it("initializes from the explicitly supplied window root", async () => {
    const doc = new FakeDocument();
    const root = makeDialog(doc);
    let ready: Promise<void> | undefined;

    onGlossaryLoad(root as unknown as Element, {
      waitUntil: (promise) => {
        ready = promise;
      },
    });
    await ready;

    expect(byId(root, "bz-glossary-status").textContent).toBe("修改后点击保存");
    expect(byId(root, "bz-glossary-add").disabled).toBe(false);
    expect(byId(root, "bz-glossary-save").disabled).toBe(false);
    onGlossaryUnload(root as unknown as Element);
  });

  it("closes without saving uncommitted edits", async () => {
    const doc = new FakeDocument();
    const root = makeDialog(doc);
    const saveGlossary = vi.fn(async () => undefined);
    binding = bindGlossaryDialog(root as unknown as Element, {
      loadGlossary: async () => [],
      saveGlossary,
    });
    await binding.ready;

    byId(root, "bz-glossary-add").fire("click");
    byId(root, "bz-glossary-close").fire("click");

    expect(doc.defaultView.close).toHaveBeenCalledOnce();
    expect(saveGlossary).not.toHaveBeenCalled();
  });
});
