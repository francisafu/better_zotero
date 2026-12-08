import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import type { Block } from "../src/ocr/blocks";
import type { OcrCacheEntry } from "../src/addon";
import {
  retryFailedBlocks,
  runReaderOcr,
} from "../src/ocr/run";

const mocks = vi.hoisted(() => ({
  runOcr: vi.fn(),
  downloadImages: vi.fn(),
  translateBlocks: vi.fn(),
  translateFailedBlocks: vi.fn(),
  closeOcrPane: vi.fn(),
  isOcrPaneOpen: vi.fn(),
  openOcrPane: vi.fn(),
  showOcrError: vi.fn(),
  showOcrProgress: vi.fn(),
  showOcrResult: vi.fn(),
  showOcrStatus: vi.fn(),
}));

vi.mock("../src/ocr/paddleocr", () => ({ runOcr: mocks.runOcr }));
vi.mock("../src/ocr/images", () => ({
  downloadImages: mocks.downloadImages,
}));
vi.mock("../src/ocr/translate", () => ({
  translateBlocks: mocks.translateBlocks,
  translateFailedBlocks: mocks.translateFailedBlocks,
}));
vi.mock("../src/ocr/reader", () => ({
  closeOcrPane: mocks.closeOcrPane,
  isOcrPaneOpen: mocks.isOcrPaneOpen,
  openOcrPane: mocks.openOcrPane,
  showOcrError: mocks.showOcrError,
  showOcrProgress: mocks.showOcrProgress,
  showOcrResult: mocks.showOcrResult,
  showOcrStatus: mocks.showOcrStatus,
}));

const reader = { _instanceID: "reader-1", itemID: 10 };
const doc = {} as Document;
let attachment: Zotero.Item;
let savedAttachment: Zotero.Item;
let files: Map<string, string>;
let putContents: Mock;
let importFromFile: Mock;

function cachedEntry(): OcrCacheEntry {
  const entry = addon.data.ocrCache.get(reader._instanceID);
  if (!entry) throw new Error("OCR cache entry was not created");
  return entry;
}

beforeEach(() => {
  vi.clearAllMocks();
  files = new Map();
  attachment = {
    id: 10,
    key: "PDFKEY",
    attachmentFilename: "paper.pdf",
    attachmentContentType: "application/pdf",
    isAttachment: () => true,
  } as unknown as Zotero.Item;
  savedAttachment = {
    id: 99,
    getFilePathAsync: vi.fn(async () => "/storage/full-translation.html"),
  } as unknown as Zotero.Item;
  const items = new Map<number, Zotero.Item>([
    [10, attachment],
    [99, savedAttachment],
  ]);
  putContents = vi.fn(async (path: string, contents: string) => {
    files.set(path, contents);
  });
  importFromFile = vi.fn(async () => savedAttachment);

  vi.stubGlobal("addon", { data: { ocrCache: new Map() } });
  vi.stubGlobal("ztoolkit", { log: vi.fn() });
  vi.stubGlobal("OS", {
    Path: {
      join: (...parts: string[]) => parts.join("/").replaceAll("//", "/"),
    },
  });
  vi.stubGlobal("IOUtils", { makeDirectory: vi.fn(async () => {}) });
  vi.stubGlobal("Zotero", {
    DataDirectory: { dir: "/data" },
    File: { putContentsAsync: putContents },
    Items: {
      get: vi.fn((id: number) => items.get(id)),
      exists: vi.fn((id: number) => items.has(id)),
      getTopLevel: vi.fn(() => [{ id: 1 }]),
    },
    Attachments: { importFromFile },
  });

  mocks.openOcrPane.mockReturnValue({
    root: {},
    body: {},
    status: {},
    retryButton: {},
  });
  mocks.isOcrPaneOpen.mockReturnValue(false);
  mocks.runOcr.mockResolvedValue(JSON.stringify({
    result: {
      layoutParsingResults: [{
        markdown: { text: "Source text", images: {} },
      }],
    },
  }));
  mocks.downloadImages.mockResolvedValue(undefined);
  mocks.translateBlocks.mockImplementation(async (blocks: Block[]) => {
    for (const block of blocks) {
      if (block.kind === "text") block.text = "译文";
    }
  });
  mocks.translateFailedBlocks.mockImplementation(async (blocks: Block[]) => {
    for (const block of blocks) {
      if (!block.error) continue;
      block.text = "重试译文";
      delete block.error;
    }
    return 0;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OCR execution and automatic attachment saving", () => {
  it("automatically saves and overwrites the same child attachment on rerun", async () => {
    await runReaderOcr(reader, doc, true);

    expect(mocks.runOcr).toHaveBeenCalledWith(attachment);
    expect(mocks.downloadImages).toHaveBeenCalledOnce();
    expect(mocks.translateBlocks).toHaveBeenCalledOnce();
    expect(importFromFile).toHaveBeenCalledOnce();
    expect(importFromFile.mock.calls[0][0]).toMatchObject({
      parentItemID: 1,
      title: "全文翻译 — paper.pdf",
      contentType: "text/html",
    });
    expect(cachedEntry().savedAttachmentID).toBe(99);
    expect(files.get("/data/betterzotero/ocr/PDFKEY/index.html")).toContain(
      "译文",
    );

    await runReaderOcr(reader, doc, true);

    expect(mocks.runOcr).toHaveBeenCalledTimes(2);
    expect(importFromFile).toHaveBeenCalledOnce();
    expect(cachedEntry().savedAttachmentID).toBe(99);
    expect(savedAttachment.getFilePathAsync).toHaveBeenCalledOnce();
    expect(files.get("/storage/full-translation.html")).toContain("译文");
  });

  it("reopens a cached result without OCR, translation, or another save", async () => {
    await runReaderOcr(reader, doc, true);
    const writes = putContents.mock.calls.length;

    await runReaderOcr(reader, doc);

    expect(mocks.runOcr).toHaveBeenCalledOnce();
    expect(mocks.translateBlocks).toHaveBeenCalledOnce();
    expect(importFromFile).toHaveBeenCalledOnce();
    expect(putContents).toHaveBeenCalledTimes(writes);
    expect(mocks.showOcrResult).toHaveBeenCalledTimes(2);
  });

  it("retries only failed blocks and saves over the same attachment", async () => {
    await runReaderOcr(reader, doc, true);
    const entry = cachedEntry();
    entry.blocks[0].sourceText = "Source text";
    entry.blocks[0].text = "[翻译失败]";
    entry.blocks[0].error = "network";
    const writes = putContents.mock.calls.length;

    await expect(retryFailedBlocks(reader, doc)).resolves.toBe(0);

    expect(mocks.translateFailedBlocks).toHaveBeenCalledOnce();
    expect(mocks.translateFailedBlocks).toHaveBeenCalledWith(entry.blocks);
    expect(mocks.runOcr).toHaveBeenCalledOnce();
    expect(entry.savedAttachmentID).toBe(99);
    expect(importFromFile).toHaveBeenCalledOnce();
    expect(putContents.mock.calls.length).toBeGreaterThan(writes);
    expect(putContents.mock.calls.at(-1)?.[0]).toBe(
      "/storage/full-translation.html",
    );
    expect(files.get("/storage/full-translation.html")).toContain("重试译文");
  });

  it("rejects non-PDF readers before making an OCR request", async () => {
    Object.defineProperty(attachment, "attachmentContentType", {
      value: "text/plain",
    });

    await runReaderOcr(reader, doc, true);

    expect(mocks.showOcrError).toHaveBeenCalledWith(
      reader,
      doc,
      "当前阅读器不是 PDF",
    );
    expect(mocks.runOcr).not.toHaveBeenCalled();
    expect(importFromFile).not.toHaveBeenCalled();
  });

  it("still completes and saves when split-screen DOM is unavailable", async () => {
    mocks.openOcrPane.mockReturnValue(null);

    await expect(runReaderOcr(reader, doc, true)).resolves.toBeUndefined();

    expect(mocks.runOcr).toHaveBeenCalledOnce();
    expect(mocks.translateBlocks).toHaveBeenCalledOnce();
    expect(importFromFile).toHaveBeenCalledOnce();
    expect(cachedEntry().html).toContain("译文");
  });
});
