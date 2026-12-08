import { config } from "../../package.json";
import { getPref } from "../utils/prefs";

interface CollectionRef {
  key?: string;
  id: number;
  getChildItems(): readonly unknown[] | Promise<readonly unknown[]>;
  hasChildCollections(): boolean;
  getChildCollections(): CollectionRef[];
}

interface CollectionTreeRow {
  ref: CollectionRef;
  isCollection(): boolean;
}

interface CollectionTreeView {
  renderItem(
    index: number,
    selection: object,
    oldDiv: HTMLDivElement | null,
    columns: unknown[],
  ): HTMLDivElement;
  getRow(index: number): CollectionTreeRow | undefined;
  tree?: {
    props?: { renderItem?: CollectionTreeView["renderItem"] };
    invalidate(): void;
  };
}

const countCache = new Map<string, string>();
let capturedTree: NonNullable<CollectionTreeView["tree"]> | undefined;
let previousTreeRenderItem: CollectionTreeView["renderItem"] | undefined;

async function getCollectionAllItemNumber(collection: CollectionRef): Promise<number> {
  let count = (await collection.getChildItems()).length;
  if (collection.hasChildCollections()) {
    for (const child of collection.getChildCollections()) {
      count += await getCollectionAllItemNumber(child);
    }
  }
  return count;
}

async function getCountText(collection: CollectionRef): Promise<string> {
  const direct = (await collection.getChildItems()).length;
  const total = await getCollectionAllItemNumber(collection);
  switch (Number(getPref<string>("style.collections.countMode"))) {
    case 0:
      return String(direct);
    case 1:
      return String(total);
    case 2:
      return direct === total
        ? String(direct)
        : `<span style="opacity: 0.5; margin-right: 6px;">${direct}</span>${total}`;
    case 3:
      return direct === total
        ? String(direct)
        : `<span style="opacity: 0.5; margin-right: 6px;">${total}</span>${direct}`;
    default:
      return "";
  }
}

/**
 * Port of Ethereal Style's `addNumberToCollectionTree`, with this plugin's
 * preference key and package namespace.
 */
export function registerCollectionCounts(): void {
  try {
    const collectionsView = ZoteroPane.collectionsView as unknown as CollectionTreeView;
    ztoolkit.patch(
      collectionsView,
      "renderItem",
      config.addonRef,
      (original) =>
        (index, selection, oldDiv, columns) => {
          const div = original.call(
            collectionsView,
            index,
            selection,
            oldDiv,
            columns,
          );
          const row = collectionsView.getRow(index);
          if (index <= 0 || !row?.isCollection()) return div;

          let key: string;
          try {
            key = `${JSON.stringify(row.ref.key ?? row.ref)}collection-add-number`;
          } catch {
            return div;
          }

          window.setTimeout(() => {
            void (async () => {
              const primary = div.querySelector<HTMLElement>(".primary");
              if (!primary) return;
              const cached = countCache.get(key);
              const text = cached ?? (await getCountText(row.ref));
              if (!text) return;
              countCache.set(key, text);

              let numberNode = primary.querySelector<HTMLElement>("span.number");
              if (!numberNode) {
                ztoolkit.UI.appendElement(
                  {
                    tag: "span",
                    classList: [config.addonRef],
                    styles: { display: "inline-block", flex: "1" },
                  },
                  primary,
                );
                numberNode = ztoolkit.UI.appendElement(
                  {
                    tag: "span",
                    classList: [config.addonRef, "number"],
                    styles: { marginRight: "6px" },
                  },
                  primary,
                ) as HTMLElement;
              }
              numberNode.innerHTML = text;
            })().catch((error: unknown) => ztoolkit.log(error));
          });
          return div;
        },
    );
    const tree = collectionsView.tree;
    if (tree?.props) {
      previousTreeRenderItem = tree.props.renderItem;
      tree.props.renderItem = collectionsView.renderItem;
      capturedTree = tree;
      tree.invalidate();
    }
  } catch (error) {
    ztoolkit.log(error);
  }
}

export function unregisterCollectionCounts(): void {
  countCache.clear();
  if (capturedTree?.props && previousTreeRenderItem) {
    capturedTree.props.renderItem = previousTreeRenderItem;
  }
  capturedTree = undefined;
  previousTreeRenderItem = undefined;
}
