declare const _globalThis: {
  [key: string]: unknown;
  Zotero: _ZoteroTypes.Zotero;
  crypto: Crypto;
  TextEncoder: typeof TextEncoder;
  ztoolkit: ZToolkit;
  addon: typeof addon;
};

declare type ZToolkit = import("../src/utils/ztoolkit").ZToolkit;
declare const ztoolkit: ZToolkit;
declare const rootURI: string;
declare const addon: import("../src/addon").default;
declare const __env__: "production" | "development";

declare module "color-rna" {
  export default class ColorRNA {
    constructor(color: string);
    rgb(): number[];
    HSL(): number[];
    HSL(value: number[]): ColorRNA;
    getHex(): string;
  }
}

declare class MozXULElement {
  static parseXULToFragment(xul: string): DocumentFragment;
  static insertFTLIfNeeded(ftl: string): void;
}

declare namespace Zotero {
  const BetterZotero: import("../src/addon").default;
}
