import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeOcrPane,
  handleOcrToolbar,
  openOcrPane,
  registerOcrToolbar,
  unregisterOcrToolbar,
} from "../src/ocr/reader";

type Listener = (event: Record<string, unknown>) => void;

class FakeEventTarget {
  listeners = new Map<string, Set<Listener>>();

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

  fire(type: string, init: Record<string, unknown> = {}): void {
    const event = {
      type,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      ...init,
    };
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event);
    }
  }
}

class FakeElement extends FakeEventTarget {
  id = "";
  className = "";
  title = "";
  type = "";
  hidden = false;
  parentElement: FakeElement | null = null;
  children: FakeElement[] = [];
  ownerDocument: FakeDocument;
  rect = { left: 0, width: 500 };
  style: Record<string, string> & {
    setProperty: (key: string, value: string) => void;
    getPropertyValue: (key: string) => string;
    removeProperty: (key: string) => void;
  };
  classList: {
    add: (name: string) => void;
    remove: (name: string) => void;
    contains: (name: string) => boolean;
  };
  private ownText = "";
  private html = "";

  constructor(
    public tagName: string,
    ownerDocument: FakeDocument,
  ) {
    super();
    this.ownerDocument = ownerDocument;
    this.style = {
      setProperty(key, value) {
        this[key] = value;
      },
      getPropertyValue(key) {
        return this[key] ?? "";
      },
      removeProperty(key) {
        delete this[key];
      },
    };
    this.classList = {
      add: (name) => {
        if (!this.classList.contains(name)) {
          this.className = `${this.className} ${name}`.trim();
        }
      },
      remove: (name) => {
        this.className = this.className
          .split(/\s+/)
          .filter((part) => part && part !== name)
          .join(" ");
      },
      contains: (name) => this.className.split(/\s+/).includes(name),
    };
  }

  get isConnected(): boolean {
    let root: FakeElement = this;
    while (root.parentElement) root = root.parentElement;
    return root === this.ownerDocument.body || root === this.ownerDocument.head;
  }

  get textContent(): string {
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value: string) {
    this.children = [];
    this.ownText = value;
  }

  get innerHTML(): string {
    return this.html;
  }

  set innerHTML(value: string) {
    this.children = [];
    this.html = value;
  }

  setAttribute(name: string, value: string): void {
    if (name === "id") this.id = value;
  }

  appendChild(child: FakeElement): FakeElement {
    child.parentElement?.children.splice(
      child.parentElement.children.indexOf(child),
      1,
    );
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  append(...children: FakeElement[]): void {
    for (const child of children) this.appendChild(child);
  }

  replaceChildren(...children: FakeElement[]): void {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...children);
  }

  insertAdjacentElement(
    position: "afterend",
    element: FakeElement,
  ): FakeElement | null {
    if (position !== "afterend" || !this.parentElement) return null;
    const siblings = this.parentElement.children;
    const index = siblings.indexOf(this);
    element.parentElement = this.parentElement;
    siblings.splice(index + 1, 0, element);
    return element;
  }

  remove(): void {
    if (!this.parentElement) return;
    const siblings = this.parentElement.children;
    const index = siblings.indexOf(this);
    if (index >= 0) siblings.splice(index, 1);
    this.parentElement = null;
  }

  getBoundingClientRect(): { left: number; width: number } {
    return this.rect;
  }

  private matches(selector: string, scope: FakeElement): boolean {
    const childPrefix = ":scope > ";
    if (selector.startsWith(childPrefix)) {
      return (
        this.parentElement === scope &&
        this.matches(selector.slice(childPrefix.length), scope)
      );
    }
    if (selector.startsWith("#")) return this.id === selector.slice(1);
    if (selector.startsWith(".")) {
      return this.classList.contains(selector.slice(1));
    }
    return this.tagName.toLowerCase() === selector.toLowerCase();
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const selectors = selector.split(",").map((part) => part.trim());
    const matches: FakeElement[] = [];
    const visit = (node: FakeElement) => {
      for (const child of node.children) {
        if (selectors.some((part) => child.matches(part, this))) {
          matches.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return matches;
  }
}

class FakeDocument extends FakeEventTarget {
  head: FakeElement;
  body: FakeElement;

  constructor() {
    super();
    this.head = new FakeElement("head", this);
    this.body = new FakeElement("body", this);
  }

  createElement(tagName: string): FakeElement {
    return new FakeElement(tagName, this);
  }

  querySelector(selector: string): FakeElement | null {
    return (
      this.head.querySelector(selector) ?? this.body.querySelector(selector)
    );
  }

  querySelectorAll(selector: string): FakeElement[] {
    return [
      ...this.head.querySelectorAll(selector),
      ...this.body.querySelectorAll(selector),
    ];
  }

  getElementById(id: string): FakeElement | null {
    return this.querySelector(`#${id}`);
  }
}

const reader = { _instanceID: "reader-dom", itemID: 10 };
let fakeDoc: FakeDocument;
let doc: Document;
let toolbar: FakeElement;
let split: FakeElement;
let primary: FakeElement;
let contentType: string;

function toolbarEvent() {
  return {
    reader,
    doc,
    params: {},
    type: "renderToolbar",
    append: (node: Node) => toolbar.appendChild(node as unknown as FakeElement),
  } as Parameters<typeof handleOcrToolbar>[0];
}

beforeEach(() => {
  fakeDoc = new FakeDocument();
  doc = fakeDoc as unknown as Document;
  toolbar = fakeDoc.createElement("div");
  toolbar.className = "toolbar";
  split = fakeDoc.createElement("div");
  split.className = "split-view";
  primary = fakeDoc.createElement("div");
  primary.className = "primary-view";
  split.appendChild(primary);
  fakeDoc.body.append(toolbar, split);
  contentType = "application/pdf";
  vi.stubGlobal("Zotero", {
    Items: {
      get: vi.fn(() => ({ attachmentContentType: contentType })),
    },
    Reader: {
      registerEventListener: vi.fn(),
      unregisterEventListener: vi.fn(),
    },
  });
  vi.stubGlobal("ztoolkit", { log: vi.fn() });
});

afterEach(() => {
  Object.assign(reader, { _internalReader: undefined });
  unregisterOcrToolbar();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("full-text toolbar", () => {
  it("adds one translation icon and hides it for non-PDF attachments", () => {
    handleOcrToolbar(toolbarEvent());
    const button = fakeDoc.querySelector(".bz-fulltext-button");

    expect(button?.title).toBe("全文翻译");
    expect(button?.innerHTML).toContain("<svg");
    expect(button?.innerHTML).toContain('width="22" height="22"');
    expect(button?.innerHTML).toContain('stroke-width="1.8"');
    expect(button?.innerHTML).not.toContain("<text");
    expect(button?.hidden).toBe(false);

    contentType = "text/plain";
    handleOcrToolbar(toolbarEvent());
    expect(fakeDoc.querySelectorAll(".bz-fulltext-button")).toHaveLength(1);
    expect(fakeDoc.querySelectorAll(".bz-ocr-button")).toHaveLength(0);
    expect(fakeDoc.querySelectorAll(".bz-deepseek-button")).toHaveLength(0);
    expect(button?.hidden).toBe(true);
  });

  it("registers the toolbar listener only once", () => {
    registerOcrToolbar();
    registerOcrToolbar();

    expect(Zotero.Reader.registerEventListener).toHaveBeenCalledOnce();
    expect(Zotero.Reader.registerEventListener).toHaveBeenCalledWith(
      "renderToolbar",
      handleOcrToolbar,
      "better_zotero@FrancisFu",
    );
  });
});

describe("full-text split view", () => {
  it("inserts an independently scrolling pane and restores the PDF on close", () => {
    const pane = openOcrPane(reader, doc, {
      title: "全文翻译 — paper.pdf",
      onRerun: vi.fn(),
    });

    expect(pane).not.toBeNull();
    expect(split.children.map((child) => child.className)).toEqual([
      "primary-view",
      "bz-ocr-resizer",
      "bz-ocr-pane",
    ]);
    expect(fakeDoc.body.classList.contains("bz-ocr-split")).toBe(true);
    const styles = fakeDoc.getElementById("bz-ocr-reader-style")?.textContent;
    expect(styles).toContain("overflow: hidden");
    expect(styles).toContain("overflow-y: scroll");
    expect(styles).toContain("pointer-events: auto");
    expect(styles).toContain("var(--bz-reader-background, transparent)");
    expect(styles).toContain("var(--bz-reader-foreground, inherit)");
    expect(styles).not.toContain("background: #fff");
    expect(styles).not.toContain("color: #1f2328");
    const actionButtons = pane?.root.querySelectorAll("button") ?? [];
    expect(actionButtons.map((button) => button.textContent)).toEqual([
      "重新翻译",
      "中止",
      "关闭",
    ]);
    expect(actionButtons.every((button) => button.classList.contains("bz-ocr-button-primary"))).toBe(true);

    closeOcrPane(reader._instanceID);
    expect(fakeDoc.body.classList.contains("bz-ocr-split")).toBe(false);
    expect(split.children).toEqual([primary]);
  });

  it("syncs the actual PDF reading theme and follows theme changes", () => {
    let observerCallback: MutationCallback | undefined;
    const disconnect = vi.fn();
    class FakeMutationObserver {
      constructor(callback: MutationCallback) {
        observerCallback = callback;
      }
      observe = vi.fn();
      disconnect = disconnect;
    }
    Object.assign(fakeDoc, {
      defaultView: { MutationObserver: FakeMutationObserver },
    });
    const pdfRoot = fakeDoc.createElement("html");
    const readerState = {
      colorScheme: "dark",
      darkTheme: { background: "#F4ECD8", foreground: "#5B4636" },
      lightTheme: null,
    };
    Object.assign(reader, { _internalReader: { _state: readerState } });
    const frame = fakeDoc.createElement("iframe");
    Object.assign(frame, {
      contentDocument: { documentElement: pdfRoot },
      contentWindow: {},
    });
    primary.appendChild(frame);

    const pane = openOcrPane(reader, doc, {
      title: "全文翻译 — paper.pdf",
      onRerun: vi.fn(),
    });

    expect(pane?.root.style["--bz-reader-background"]).toBe("#F4ECD8");
    expect(pane?.root.style["--bz-reader-foreground"]).toBe("#5B4636");
    expect(observerCallback).toBeDefined();

    readerState.darkTheme = { background: "#2E3440", foreground: "#D8DEE9" };
    observerCallback?.([], {} as MutationObserver);

    expect(pane?.root.style["--bz-reader-background"]).toBe("#2E3440");
    expect(pane?.root.style["--bz-reader-foreground"]).toBe("#D8DEE9");
    closeOcrPane(reader._instanceID);
    expect(disconnect).toHaveBeenCalled();
  });

  it("clamps dragging to 25–75% and resets to 50% on double click", () => {
    openOcrPane(reader, doc, {
      title: "全文翻译 — paper.pdf",
      onRerun: vi.fn(),
    });
    const resizer = split.querySelector(".bz-ocr-resizer");
    if (!resizer) throw new Error("Missing resizer");

    resizer.fire("mousedown");
    fakeDoc.fire("pointermove", { clientX: 1000 });
    expect(fakeDoc.body.style["--bz-ocr-left"]).toBe("75%");
    fakeDoc.fire("pointermove", { clientX: -100 });
    expect(fakeDoc.body.style["--bz-ocr-left"]).toBe("25%");
    resizer.fire("dblclick");
    expect(fakeDoc.body.style["--bz-ocr-left"]).toBe("50%");
    fakeDoc.fire("pointerup");

    const closeButton = split
      .querySelectorAll("button")
      .find((button) => button.textContent === "关闭");
    closeButton?.fire("pointerdown");
    expect(split.querySelector(".bz-ocr-pane")).toBeNull();
  });

  it("reports unsupported split DOM without throwing", () => {
    split.remove();

    const pane = openOcrPane(reader, doc, {
      title: "全文翻译 — paper.pdf",
      onRerun: vi.fn(),
    });

    expect(pane).toBeNull();
    expect(fakeDoc.querySelector(".bz-ocr-message")?.textContent).toContain(
      "当前阅读器不支持分屏",
    );
    expect(fakeDoc.body.classList.contains("bz-ocr-split")).toBe(false);
  });
});
