import hooks from "./hooks";
import { config } from "../package.json";
import { createZToolkit } from "./utils/ztoolkit";
import type { Block } from "./ocr/blocks";
import type { ZToolkit } from "./utils/ztoolkit";

export interface StashFragment {
  text: string;
  page: number;
  itemId: number;
}

export interface OcrCacheEntry {
  attachmentKey: string;
  blocks: Block[];
  html: string;
  savedAttachmentID?: number;
}

class Addon {
  public data: {
    config: typeof config;
    alive: boolean;
    env: "development" | "production";
    ztoolkit: ZToolkit;
    translate: { selectedText: string; lastTaskId: string };
    stash: Map<string, StashFragment[]>;
    stats: unknown;
    glossary: unknown;
    ocrCache: Map<string, OcrCacheEntry>;
  };
  public hooks: typeof hooks;

  constructor() {
    this.data = {
      config,
      alive: true,
      env: __env__,
      ztoolkit: createZToolkit(),
      translate: { selectedText: "", lastTaskId: "" },
      stash: new Map(),
      stats: null,
      glossary: null,
      ocrCache: new Map(),
    };
    this.hooks = hooks;
  }
}

export default Addon;
