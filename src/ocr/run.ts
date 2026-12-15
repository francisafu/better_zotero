import type { OcrCacheEntry } from "../addon";
import { ensureDir, joinPath } from "../utils/paths";
import {
  extractBodyHtml,
  retitleDocumentHtml,
  wrapDocumentHtml,
} from "./assemble";
import { uploadDeepSeekPdf, translateDeepSeekDocument } from "./deepseek";
import { sanitizeDeepSeekHtml } from "./deepseek-html";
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

const OCR_NOTE_PATTERN =
  /<!--\s*better-zotero:ocr\s+source=([A-Z0-9]+)\s+engine=deepseek\s+version=2\s*-->/;
const OCR_NOTE_REPLACE_PATTERN =
  /\n?<!--\s*better-zotero:ocr\s+source=[A-Z0-9]+\s+engine=deepseek\s+version=2\s*-->\n?/g;

interface ActiveOperation {
  promise: Promise<unknown>;
  controller: AbortController;
}

const activeRuns = new Map<string, ActiveOperation>();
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

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function openPane(reader: OcrReader, doc: Document, title: string): void {
  openOcrPane(reader, doc, {
    title,
    onRerun: () => runReaderFullText(reader, doc, true),
    onAbort: () => {
      activeRuns.get(reader._instanceID)?.controller.abort();
      showOcrStatus(reader, doc, "正在中止…");
    },
  });
}

function topLevelFor(attachment: Zotero.Item): Zotero.Item {
  return Zotero.Items.getTopLevel([attachment])[0] ?? attachment;
}

function ocrSourceKey(attachment: Zotero.Item): string | undefined {
  return attachment.getNote().match(OCR_NOTE_PATTERN)?.[1];
}

export function findFullTextAttachment(
  attachment: Zotero.Item,
): Zotero.Item | undefined {
  if (!attachment.isAttachment()) return undefined;
  const topLevel = topLevelFor(attachment);
  for (const itemID of topLevel.getAttachments()) {
    const candidate = Zotero.Items.get(itemID);
    if (!candidate || candidate.attachmentContentType !== "text/html") continue;
    if (ocrSourceKey(candidate) === attachment.key) return candidate;
  }
  return undefined;
}

async function writeMetadata(
  savedAttachment: Zotero.Item,
  attachment: Zotero.Item,
): Promise<void> {
  const note = savedAttachment.getNote().replace(OCR_NOTE_REPLACE_PATTERN, "").trim();
  const marker = `<!-- better-zotero:ocr source=${attachment.key} engine=deepseek version=2 -->`;
  savedAttachment.setNote(note ? `${note}\n${marker}` : marker);
  savedAttachment.setField("title", translationTitle(attachment));
  await savedAttachment.saveTx();
}

export async function saveFullTextAttachment(
  attachment: Zotero.Item,
  entry: OcrCacheEntry,
): Promise<void> {
  const directory = await ensureDir(`fulltext/${attachment.key}`);
  const htmlPath = joinPath(directory, "index.html");
  await Zotero.File.putContentsAsync(htmlPath, entry.html);

  let savedAttachment: Zotero.Item | undefined;
  if (
    entry.savedAttachmentID !== undefined &&
    Zotero.Items.exists(entry.savedAttachmentID)
  ) {
    savedAttachment = Zotero.Items.get(entry.savedAttachmentID) || undefined;
  } else {
    savedAttachment = findFullTextAttachment(attachment);
  }

  if (savedAttachment) {
    const savedPath = await savedAttachment.getFilePathAsync();
    if (!savedPath) throw new Error("找不到已保存的全文翻译附件文件");
    await Zotero.File.putContentsAsync(savedPath, entry.html);
    await writeMetadata(savedAttachment, attachment);
    entry.savedAttachmentID = savedAttachment.id;
    Zotero.debug(`[Better Zotero] 已覆盖全文翻译附件：${savedAttachment.id}`);
    return;
  }

  const imported = await Zotero.Attachments.importFromFile({
    file: htmlPath,
    parentItemID: topLevelFor(attachment).id,
    title: translationTitle(attachment),
    contentType: "text/html",
    charset: "utf-8",
  });
  entry.savedAttachmentID = imported.id;
  await writeMetadata(imported, attachment);
  if (!Zotero.Items.exists(imported.id)) {
    throw new Error("全文翻译附件写入 Zotero 数据库失败");
  }
  Zotero.debug(`[Better Zotero] 已创建全文翻译附件：${imported.id}`);
}

async function executeReaderFullText(
  reader: OcrReader,
  doc: Document,
  controller: AbortController,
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

    showOcrProgress(reader, doc, "DeepSeek 上传与图文解析中…");
    const fileId = await uploadDeepSeekPdf(attachment, controller.signal);
    showOcrProgress(reader, doc, "DeepSeek 全文翻译中…");
    let received = 0;
    let lastUpdate = 0;
    const rawHtml = await translateDeepSeekDocument(
      fileId,
      (delta) => {
        received += delta.length;
        const now = Date.now();
        if (now - lastUpdate >= 500) {
          showOcrStatus(reader, doc, `DeepSeek 全文翻译中…已接收 ${received} 字符`);
          lastUpdate = now;
        }
      },
      controller.signal,
    );
    const bodyHtml = sanitizeDeepSeekHtml(rawHtml, doc);
    if (!bodyHtml) throw new Error("DeepSeek 未返回可显示的译文");

    if (controller.signal.aborted) {
      showOcrError(reader, doc, "已中止，未保存新结果", true);
      return;
    }

    const previous = addon.data.ocrCache.get(reader._instanceID);
    const entry: OcrCacheEntry = {
      attachmentKey: attachment.key,
      html: wrapDocumentHtml(bodyHtml, title),
      savedAttachmentID: previous?.attachmentKey === attachment.key
        ? previous.savedAttachmentID
        : undefined,
    };
    addon.data.ocrCache.set(reader._instanceID, entry);
    showOcrResult(reader, doc, bodyHtml);

    showOcrStatus(reader, doc, "自动保存…");
    await saveFullTextAttachment(attachment, entry);
    successfullySaved.add(entry);
    showOcrStatus(reader, doc, "已自动保存为附件");
  } catch (error) {
    showOcrError(
      reader,
      doc,
      isAbort(error) ? "已中止，未保存新结果" : errorMessage(error),
      true,
    );
    if (!isAbort(error)) {
      Zotero.logError(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

function reopenCachedResult(
  reader: OcrReader,
  doc: Document,
  attachment: Zotero.Item | undefined,
): boolean {
  const entry = addon.data.ocrCache.get(reader._instanceID);
  if (!entry || !attachment || entry.attachmentKey !== attachment.key) return false;
  openPane(reader, doc, translationTitle(attachment));
  showOcrResult(reader, doc, extractBodyHtml(entry.html));
  showOcrStatus(
    reader,
    doc,
    successfullySaved.has(entry)
      ? "已恢复已保存附件"
      : "自动保存失败；翻译结果已保留",
  );
  return true;
}

async function restoreSavedResult(
  reader: OcrReader,
  doc: Document,
  attachment: Zotero.Item | undefined,
): Promise<boolean> {
  if (!attachment) return false;
  const savedAttachment = findFullTextAttachment(attachment);
  if (!savedAttachment) return false;
  const savedPath = await savedAttachment.getFilePathAsync();
  if (!savedPath) return false;

  const originalHtml = await Zotero.File.getContentsAsync(savedPath);
  if (typeof originalHtml !== "string") {
    throw new Error("无法读取已保存的全文翻译 HTML");
  }
  const title = translationTitle(attachment);
  const html = retitleDocumentHtml(originalHtml, title);
  if (html !== originalHtml) {
    await Zotero.File.putContentsAsync(savedPath, html);
  }
  if (savedAttachment.getField("title") !== title) {
    await writeMetadata(savedAttachment, attachment);
  }

  const entry: OcrCacheEntry = {
    attachmentKey: attachment.key,
    html,
    savedAttachmentID: savedAttachment.id,
  };
  addon.data.ocrCache.set(reader._instanceID, entry);
  successfullySaved.add(entry);
  openPane(reader, doc, title);
  showOcrResult(reader, doc, extractBodyHtml(html));
  showOcrStatus(reader, doc, "已恢复已保存附件");
  return true;
}

export function runReaderFullText(
  reader: OcrReader,
  doc: Document,
  force = false,
): Promise<void> {
  if (isOcrPaneOpen(reader._instanceID)) {
    closeOcrPane(reader._instanceID);
    if (!force) return Promise.resolve();
  }

  const running = activeRuns.get(reader._instanceID);
  if (running) {
    const attachment = attachmentFor(reader);
    openPane(reader, doc, translationTitle(attachment));
    showOcrStatus(reader, doc, "DeepSeek 解析与翻译处理中…");
    return running.promise as Promise<void>;
  }

  const controller = new AbortController();
  const promise = (async () => {
    try {
      if (!force && reopenCachedResult(reader, doc, attachmentFor(reader))) return;
      if (!force && (await restoreSavedResult(reader, doc, attachmentFor(reader)))) return;
      await executeReaderFullText(reader, doc, controller);
    } catch (error) {
      showOcrError(reader, doc, errorMessage(error), true);
      if (!isAbort(error)) {
        Zotero.logError(error instanceof Error ? error : new Error(String(error)));
      }
    }
  })().finally(() => {
    if (activeRuns.get(reader._instanceID)?.promise === promise) {
      activeRuns.delete(reader._instanceID);
    }
  });
  activeRuns.set(reader._instanceID, { promise, controller });
  return promise;
}

export function abortAllOcrRuns(): void {
  for (const operation of activeRuns.values()) operation.controller.abort();
}
