import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import type { OcrCacheEntry } from "../src/addon";
import {
  abortAllOcrRuns,
  runReaderFullText,
} from "../src/ocr/run";

const mocks = vi.hoisted(() => ({
  uploadDeepSeekPdf: vi.fn(),
  translateDeepSeekDocument: vi.fn(),
  sanitizeDeepSeekHtml: vi.fn(),
  closeOcrPane: vi.fn(),
  isOcrPaneOpen: vi.fn(),
  openOcrPane: vi.fn(),
  showOcrError: vi.fn(),
  showOcrProgress: vi.fn(),
  showOcrResult: vi.fn(),
  showOcrStatus: vi.fn(),
}));

vi.mock("../src/ocr/deepseek", () => ({
  uploadDeepSeekPdf: mocks.uploadDeepSeekPdf,
  translateDeepSeekDocument: mocks.translateDeepSeekDocument,
}));
vi.mock("../src/ocr/deepseek-html", () => ({
  sanitizeDeepSeekHtml: mocks.sanitizeDeepSeekHtml,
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
  if (!entry) throw new Error("Full-text cache entry was not created");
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
    setField: vi.fn(),
    getField: vi.fn(() => "全文翻译 — paper.pdf"),
    getNote: vi.fn(() => "<p>用户备注</p>"),
    setNote: vi.fn(),
    saveTx: vi.fn(async () => undefined),
  } as unknown as Zotero.Item;
  const topLevelItem = {
    id: 1,
    getAttachments: vi.fn(() => []),
  };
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
  vi.stubGlobal("Zotero", {
    DataDirectory: { dir: "/data" },
    debug: vi.fn(),
    logError: vi.fn(),
    File: {
      putContentsAsync: putContents,
      getContentsAsync: vi.fn(),
      getBinaryContentsAsync: vi.fn(async () => "%PDF"),
      createDirectoryIfMissingAsync: vi.fn(async () => undefined),
    },
    Items: {
      get: vi.fn((id: number) => items.get(id)),
      exists: vi.fn((id: number) => items.has(id)),
      getTopLevel: vi.fn(() => [topLevelItem]),
    },
    Attachments: { importFromFile },
  });

  mocks.openOcrPane.mockReturnValue({
    root: {},
    body: {},
    status: {},
    rerunButton: {},
    abortButton: {},
  });
  mocks.isOcrPaneOpen.mockReturnValue(false);
  mocks.uploadDeepSeekPdf.mockResolvedValue("file-api-test");
  mocks.translateDeepSeekDocument.mockResolvedValue(
    "<h2>引言</h2><p>DeepSeek 译文</p>",
  );
  mocks.sanitizeDeepSeekHtml.mockReturnValue(
    "<h2>引言</h2><p>DeepSeek 译文</p>",
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("DeepSeek full-text translation and attachments", () => {
  it("automatically saves and overwrites the same attachment on rerun", async () => {
    await runReaderFullText(reader, doc, true);

    expect(mocks.uploadDeepSeekPdf).toHaveBeenCalledWith(
      attachment,
      expect.any(AbortSignal),
    );
    expect(mocks.translateDeepSeekDocument).toHaveBeenCalledOnce();
    expect(importFromFile).toHaveBeenCalledOnce();
    expect(importFromFile.mock.calls[0][0]).toMatchObject({
      parentItemID: 1,
      title: "全文翻译 — paper.pdf",
      contentType: "text/html",
    });
    expect(cachedEntry().savedAttachmentID).toBe(99);
    expect(savedAttachment.setNote).toHaveBeenLastCalledWith(
      "<p>用户备注</p>\n<!-- better-zotero:ocr source=PDFKEY engine=deepseek version=2 -->",
    );
    expect(savedAttachment.saveTx).toHaveBeenCalled();
    expect(files.get("/data/betterzotero/fulltext/PDFKEY/index.html")).toContain(
      "DeepSeek 译文",
    );

    await runReaderFullText(reader, doc, true);

    expect(mocks.uploadDeepSeekPdf).toHaveBeenCalledTimes(2);
    expect(importFromFile).toHaveBeenCalledOnce();
    expect(cachedEntry().savedAttachmentID).toBe(99);
    expect(savedAttachment.getFilePathAsync).toHaveBeenCalledOnce();
    expect(files.get("/storage/full-translation.html")).toContain("DeepSeek 译文");
  });

  it("reopens a cached result without another request or save", async () => {
    await runReaderFullText(reader, doc, true);
    const writes = putContents.mock.calls.length;

    await runReaderFullText(reader, doc);

    expect(mocks.uploadDeepSeekPdf).toHaveBeenCalledOnce();
    expect(mocks.translateDeepSeekDocument).toHaveBeenCalledOnce();
    expect(importFromFile).toHaveBeenCalledOnce();
    expect(putContents).toHaveBeenCalledTimes(writes);
    expect(mocks.showOcrResult).toHaveBeenCalledTimes(2);
  });

  it("restores a saved DeepSeek attachment without uploading again", async () => {
    const restored = {
      id: 100,
      attachmentContentType: "text/html",
      getFilePathAsync: vi.fn(async () => "/storage/deepseek.html"),
      getNote: vi.fn(
        () => "<!-- better-zotero:ocr source=PDFKEY engine=deepseek version=2 -->",
      ),
      getField: vi.fn(() => "DeepSeek 全文翻译 — old.pdf"),
      setNote: vi.fn(),
      setField: vi.fn(),
      saveTx: vi.fn(async () => undefined),
    } as unknown as Zotero.Item;
    vi.mocked(Zotero.Items.getTopLevel([])[0].getAttachments).mockReturnValue([100]);
    vi.mocked(Zotero.Items.get).mockImplementation((id: unknown) => {
      if (id === 100) return restored;
      if (id === 10) return attachment;
      return savedAttachment;
    });
    vi.mocked(Zotero.File.getContentsAsync).mockResolvedValue(
      "<!doctype html><html><body><h1>DeepSeek 全文翻译 — old.pdf</h1><p>已保存译文</p></body></html>",
    );

    await runReaderFullText(reader, doc);

    expect(mocks.uploadDeepSeekPdf).not.toHaveBeenCalled();
    expect(mocks.translateDeepSeekDocument).not.toHaveBeenCalled();
    expect(importFromFile).not.toHaveBeenCalled();
    expect(mocks.showOcrResult).toHaveBeenCalledWith(
      reader,
      doc,
      expect.stringContaining("已保存译文"),
    );
    expect(restored.setField).toHaveBeenCalledWith("title", "全文翻译 — paper.pdf");
    expect(files.get("/storage/deepseek.html")).toContain("全文翻译 — paper.pdf");
  });

  it("does not restore an old PaddleOCR attachment", async () => {
    const paddleAttachment = {
      id: 100,
      attachmentContentType: "text/html",
      getNote: vi.fn(
        () => "<!-- better-zotero:ocr source=PDFKEY engine=paddle version=2 -->",
      ),
    } as unknown as Zotero.Item;
    vi.mocked(Zotero.Items.getTopLevel([])[0].getAttachments).mockReturnValue([100]);
    vi.mocked(Zotero.Items.get).mockImplementation((id: unknown) => {
      if (id === 100) return paddleAttachment;
      if (id === 10) return attachment;
      return savedAttachment;
    });

    await runReaderFullText(reader, doc);

    expect(mocks.uploadDeepSeekPdf).toHaveBeenCalledOnce();
    expect(importFromFile).toHaveBeenCalledOnce();
  });

  it("aborts the active run without saving a partial attachment", async () => {
    const pending = Promise.withResolvers<string>();
    mocks.uploadDeepSeekPdf.mockImplementation((_attachment, signal: AbortSignal) => {
      signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        pending.reject(error);
      });
      return pending.promise;
    });

    const running = runReaderFullText(reader, doc, true);
    abortAllOcrRuns();
    await running;

    expect(mocks.showOcrError).toHaveBeenCalledWith(
      reader,
      doc,
      "已中止，未保存新结果",
      true,
    );
    expect(importFromFile).not.toHaveBeenCalled();
  });

  it("rejects non-PDF readers before making a request", async () => {
    attachment.attachmentContentType = "text/plain";

    await runReaderFullText(reader, doc, true);

    expect(mocks.showOcrError).toHaveBeenCalledWith(reader, doc, "当前阅读器不是 PDF");
    expect(mocks.uploadDeepSeekPdf).not.toHaveBeenCalled();
  });
});
