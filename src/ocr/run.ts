import type { OcrCacheEntry } from "../addon";
import { ensureDir } from "../utils/paths";
import { buildBodyHtml, buildDocumentHtml } from "./assemble";
import { runOcr } from "./paddleocr";
import { parseDocument } from "./blocks";
import { downloadImages } from "./images";
import {
  closeOcrPane,
  isOcrPaneOpen,
  openOcrPane,
  showOcrError,
  showOcrProgress,
  showOcrResult,
  showOcrStatus,
  type OcrReader,
} from "./reader";
import {
  translateBlocks,
  translateFailedBlocks as translateFailedBlockItems,
} from "./translate";

const activeRuns = new Map<string, Promise<void>>();
const activeRetries = new Map<string, Promise<number>>();
const successfullySaved = new WeakSet<OcrCacheEntry>();

function attachmentFor(reader: OcrReader): Zotero.Item | undefined {
  if (reader.itemID == null) return undefined;
  return Zotero.Items.get(reader.itemID) || undefined;
}

function translationTitle(attachment: Zotero.Item | undefined): string {
  return `全文翻译 — ${attachment?.attachmentFilename || "附件"}`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failedCount(entry: OcrCacheEntry): number {
  return entry.blocks.filter((block) => block.error).length;
}

function openPane(reader: OcrReader, doc: Document, title: string): void {
  openOcrPane(reader, doc, {
    title,
    onRerun: () => runReaderOcr(reader, doc, true),
    onRetry: async () => {
      await retryFailedBlocks(reader, doc);
    },
  });
}

export async function saveOcrAttachment(
  attachment: Zotero.Item,
  entry: OcrCacheEntry,
): Promise<void> {
  const directory = await ensureDir(`ocr/${attachment.key}`);
  const htmlPath = OS.Path.join(directory, "index.html");
  await Zotero.File.putContentsAsync(htmlPath, entry.html);

  if (
    entry.savedAttachmentID !== undefined &&
    Zotero.Items.exists(entry.savedAttachmentID)
  ) {
    const savedAttachment = Zotero.Items.get(entry.savedAttachmentID);
    if (!savedAttachment) throw new Error("找不到已保存的全文翻译附件");
    const savedPath = await savedAttachment.getFilePathAsync();
    if (!savedPath) {
      throw new Error("找不到已保存的全文翻译附件文件");
    }
    await Zotero.File.putContentsAsync(savedPath, entry.html);
    return;
  }

  const topLevelItem = Zotero.Items.getTopLevel([attachment])[0] ?? attachment;
  const imported = await Zotero.Attachments.importFromFile({
    file: htmlPath,
    parentItemID: topLevelItem.id,
    title: translationTitle(attachment),
    contentType: "text/html",
    charset: "utf-8",
  });
  entry.savedAttachmentID = imported.id;
}

async function executeReaderOcr(
  reader: OcrReader,
  doc: Document,
): Promise<void> {
  const attachment = attachmentFor(reader);
  const title = translationTitle(attachment);
  try {
    openPane(reader, doc, title);
    if (
      !attachment?.isAttachment() ||
      attachment.attachmentContentType !== "application/pdf"
    ) {
      showOcrError(reader, doc, "当前阅读器不是 PDF");
      return;
    }

    showOcrProgress(reader, doc, "上传 OCR / 识别中…");
    const documentJson = await runOcr(attachment);
    const blocks = parseDocument(documentJson);

    showOcrProgress(reader, doc, "下载图片…");
    await downloadImages(blocks);

    showOcrProgress(reader, doc, "翻译中…");
    await translateBlocks(blocks, (completed, total) => {
      showOcrProgress(reader, doc, `翻译中（批次 ${completed}/${total}）`);
    });

    const previous = addon.data.ocrCache.get(reader._instanceID);
    const entry: OcrCacheEntry = {
      attachmentKey: attachment.key,
      blocks,
      html: buildDocumentHtml(blocks, title),
      savedAttachmentID:
        previous?.attachmentKey === attachment.key
          ? previous.savedAttachmentID
          : undefined,
    };
    addon.data.ocrCache.set(reader._instanceID, entry);
    const failures = failedCount(entry);
    showOcrResult(reader, doc, buildBodyHtml(blocks), failures);

    showOcrStatus(reader, doc, "自动保存…");
    await saveOcrAttachment(attachment, entry);
    successfullySaved.add(entry);
    showOcrStatus(
      reader,
      doc,
      failures > 0
        ? `已自动保存为附件；${failures} 个块翻译失败`
        : "已自动保存为附件",
    );
  } catch (error) {
    showOcrError(reader, doc, errorMessage(error), true);
    ztoolkit.log(error);
  }
}

function reopenCachedResult(
  reader: OcrReader,
  doc: Document,
  attachment: Zotero.Item | undefined,
): boolean {
  const entry = addon.data.ocrCache.get(reader._instanceID);
  if (!entry || !attachment || entry.attachmentKey !== attachment.key) {
    return false;
  }
  openPane(reader, doc, translationTitle(attachment));
  showOcrResult(
    reader,
    doc,
    buildBodyHtml(entry.blocks),
    failedCount(entry),
  );
  showOcrStatus(
    reader,
    doc,
    successfullySaved.has(entry)
      ? "已自动保存为附件"
      : "自动保存失败；翻译结果已保留",
  );
  return true;
}

export function runReaderOcr(
  reader: OcrReader,
  doc: Document,
  force = false,
): Promise<void> {
  if (force && isOcrPaneOpen(reader._instanceID)) {
    closeOcrPane(reader._instanceID);
  }
  if (!force && isOcrPaneOpen(reader._instanceID)) {
    closeOcrPane(reader._instanceID);
    return Promise.resolve();
  }

  const attachment = attachmentFor(reader);
  const running = activeRuns.get(reader._instanceID);
  if (running) {
    openPane(reader, doc, translationTitle(attachment));
    showOcrStatus(reader, doc, "OCR 与翻译处理中…");
    return running;
  }
  if (!force && reopenCachedResult(reader, doc, attachment)) {
    return Promise.resolve();
  }

  const promise = executeReaderOcr(reader, doc).finally(() => {
    if (activeRuns.get(reader._instanceID) === promise) {
      activeRuns.delete(reader._instanceID);
    }
  });
  activeRuns.set(reader._instanceID, promise);
  return promise;
}

export function retryFailedBlocks(
  reader: OcrReader,
  doc: Document,
): Promise<number> {
  const existing = activeRetries.get(reader._instanceID);
  if (existing) return existing;

  const entry = addon.data.ocrCache.get(reader._instanceID);
  if (!entry) return Promise.resolve(0);
  const attachment = attachmentFor(reader);
  openPane(reader, doc, translationTitle(attachment));
  if (!failedCount(entry)) return Promise.resolve(0);

  const promise = (async (): Promise<number> => {
    try {
      if (
        !attachment?.isAttachment() ||
        attachment.attachmentContentType !== "application/pdf" ||
        attachment.key !== entry.attachmentKey
      ) {
        showOcrError(reader, doc, "当前阅读器不是原 PDF", true);
        return failedCount(entry);
      }

      showOcrStatus(reader, doc, "重试失败块…");
      const remaining = await translateFailedBlockItems(entry.blocks);
      entry.html = buildDocumentHtml(entry.blocks, translationTitle(attachment));
      showOcrResult(reader, doc, buildBodyHtml(entry.blocks), remaining);
      showOcrStatus(reader, doc, "自动保存…");
      await saveOcrAttachment(attachment, entry);
      showOcrStatus(
        reader,
        doc,
        remaining > 0
          ? `已自动保存为附件；仍有 ${remaining} 个失败块`
          : "已自动保存为附件",
      );
      return remaining;
    } catch (error) {
      showOcrError(reader, doc, errorMessage(error), true);
      ztoolkit.log(error);
      return failedCount(entry);
    }
  })().finally(() => {
    if (activeRetries.get(reader._instanceID) === promise) {
      activeRetries.delete(reader._instanceID);
    }
  });
  activeRetries.set(reader._instanceID, promise);
  return promise;
}
