import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  registerCollectionCounts,
  unregisterCollectionCounts,
} from "../src/style/collections";

class FakeElement {
  style: Record<string, string> = {};
  className = "";
  innerHTML = "";
  childNodes: FakeElement[] = [];
  ownerDocument = fakeDocument;

  constructor(public tagName: string) {}

  appendChild<T extends FakeElement>(child: T): T {
    this.childNodes.push(child);
    return child;
  }

  querySelector(selector: string): FakeElement | null {
    if (selector === ".primary") {
      return this.childNodes.find((child) => child.className.split(" ").includes("primary")) ?? null;
    }
    if (selector === "span.number") {
      return this.childNodes.find(
        (child) => child.tagName === "span" && child.className.split(" ").includes("number"),
      ) ?? null;
    }
    return null;
  }
}

const fakeDocument = {
  createElement: (tagName: string) => new FakeElement(tagName),
} as unknown as Document;

interface FakeCollection {
  id: number;
  key: string;
  getChildItems: () => Promise<unknown[]>;
  hasChildCollections: () => boolean;
  getChildCollections: () => FakeCollection[];
}

function collection(id: number, direct: number, children: FakeCollection[] = []): FakeCollection {
  return {
    id,
    key: `collection-${id}`,
    getChildItems: vi.fn(async () => Array.from({ length: direct }, () => ({}))),
    hasChildCollections: () => children.length > 0,
    getChildCollections: () => children,
  };
}

function viewFor(collections: FakeCollection[]) {
  const rows = collections.map((ref) => ({
    ref,
    isCollection: () => true,
  }));
  const view = {
    renderItem: vi.fn((_index, _selection, _oldDiv) => {
      const div = new FakeElement("div");
      const primary = new FakeElement("span");
      primary.className = "cell label primary";
      div.appendChild(primary);
      return div;
    }),
    getRow: vi.fn((index: number) => rows[index]),
  };
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", fakeDocument);
  vi.stubGlobal("window", { setTimeout: globalThis.setTimeout });
  vi.stubGlobal("Zotero", {
    Prefs: { get: vi.fn((key: string) => key.endsWith("countMode") ? "2" : undefined) },
  });
  vi.stubGlobal("ztoolkit", {
    log: vi.fn(),
    patch: vi.fn((target, funcSign, _key, patcher) => {
      target[funcSign] = patcher(target[funcSign]);
    }),
    UI: {
      appendElement: vi.fn((spec, parent) => {
        const element = new FakeElement(spec.tag);
        element.className = spec.classList.join(" ");
        Object.assign(element.style, spec.styles ?? {});
        parent.appendChild(element);
        return element;
      }),
    },
  });
});

afterEach(() => {
  unregisterCollectionCounts();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Style collection count port", () => {
  it("adds the direct and recursive total after the native primary cell", async () => {
    const child = collection(2, 3);
    const root = collection(1, 2, [child]);
    const view = viewFor([root, root]);
    vi.stubGlobal("ZoteroPane", { collectionsView: view });
    registerCollectionCounts();
    expect(ztoolkit.patch).toHaveBeenCalledOnce();
    const div = view.renderItem(1, {}, null, []) as unknown as FakeElement;

    await vi.runAllTimersAsync();
    expect(ztoolkit.log).not.toHaveBeenCalled();
    expect(ztoolkit.UI.appendElement).toHaveBeenCalledTimes(2);
    const numberNode = ztoolkit.UI.appendElement.mock.results[1].value as FakeElement;
    expect(numberNode.innerHTML).toBe(
      '<span style="opacity: 0.5; margin-right: 6px;">2</span>5',
    );
    expect(root.getChildItems).toHaveBeenCalledTimes(2);
    expect(child.getChildItems).toHaveBeenCalledOnce();
  });

  it("replaces the render function already captured by the virtualized tree", async () => {
    const root = collection(1, 2);
    const view = viewFor([root, root]);
    const nativeRenderItem = view.renderItem;
    const invalidate = vi.fn();
    const tree = { props: { renderItem: nativeRenderItem }, invalidate };
    Object.assign(view, { tree });
    vi.stubGlobal("ZoteroPane", { collectionsView: view });

    registerCollectionCounts();

    expect(tree.props.renderItem).not.toBe(nativeRenderItem);
    const div = tree.props.renderItem?.(1, {}, null, []) as unknown as FakeElement;
    await vi.runAllTimersAsync();
    const numberNode = ztoolkit.UI.appendElement.mock.results[1].value as FakeElement;
    expect(numberNode.innerHTML).toBe("2");
    expect(invalidate).toHaveBeenCalledOnce();
  });

  it("does not add counts to the library root row", async () => {
    const root = collection(1, 2);
    const view = viewFor([root]);
    vi.stubGlobal("ZoteroPane", { collectionsView: view });
    registerCollectionCounts();
    const div = view.renderItem(0, {}, null, []) as unknown as FakeElement;
    expect(div.querySelector("span.number")).toBeNull();
  });

  it("logs patch failures", async () => {
    const error = new Error("patch failed");
    vi.stubGlobal("ZoteroPane", { collectionsView: viewFor([]) });
    vi.mocked(ztoolkit.patch).mockImplementation(() => {
      throw error;
    });
    registerCollectionCounts();
    expect(ztoolkit.log).toHaveBeenCalledWith(error);
  });
});
