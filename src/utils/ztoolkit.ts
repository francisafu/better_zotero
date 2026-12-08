import {
  BasicTool,
  ExtraFieldTool,
  UITool,
  unregister,
} from "zotero-plugin-toolkit";
import { ItemTreeManager as LegacyItemTreeManager } from "zotero-plugin-toolkit-v2/dist/managers/itemTree";
import { config } from "../../package.json";

type FunctionsOf<T> = {
  [K in keyof T as T[K] extends Function ? K : never]: T[K];
};

interface AppliedPatch {
  unpatch(): void;
}

export class BetterZoteroToolkit extends BasicTool {
  UI: UITool;
  ExtraField: ExtraFieldTool;
  ItemTree: LegacyItemTreeManager;
  private appliedPatches: AppliedPatch[] = [];

  constructor() {
    super();
    this.UI = new UITool(this);
    this.ExtraField = new ExtraFieldTool(this);
    this.ItemTree = new LegacyItemTreeManager();
    this.basicOptions.log.prefix = `[${config.addonName}]`;
    this.basicOptions.log.disableConsole = __env__ === "production";
    this.basicOptions.api.pluginID = config.addonID;
  }

  patch<T, K extends keyof FunctionsOf<T>>(
    target: T,
    funcSign: K,
    patchKey: string,
    patcher: (origin: T[K]) => T[K],
  ): void {
    const original = target[funcSign];
    const patched = patcher(original);
    const marked = patched as unknown as Record<string, unknown>;
    if (marked[patchKey]) throw new Error(`${String(funcSign)} re-patched`);
    Object.defineProperty(marked, patchKey, { value: true });
    target[funcSign] = patched;
    this.appliedPatches.push({
      unpatch: () => {
        target[funcSign] = original;
      },
    });
  }

  unregisterAll() {
    this.ItemTree.unregisterAll();
    for (const patch of this.appliedPatches.splice(0)) patch.unpatch();
    unregister(this);
  }
}

export type ZToolkit = BetterZoteroToolkit;

export function createZToolkit(): ZToolkit {
  return new BetterZoteroToolkit();
}
