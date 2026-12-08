import { config } from "../../package.json";
import { runReaderOcr } from "./run";

export type OcrReader = Pick<
  _ZoteroTypes.ReaderInstance,
  "_instanceID" | "itemID"
>;

export interface OcrPane {
  root: HTMLDivElement;
  resizer: HTMLDivElement;
  body: HTMLDivElement;
  status: HTMLSpanElement;
  retryButton: HTMLButtonElement;
}

interface OcrPaneOptions {
  title: string;
  onRerun: () => void | Promise<void>;
  onRetry: () => void | Promise<void>;
}

interface ReaderUi {
  reader: OcrReader;
  doc: Document;
  pane: OcrPane | null;
  message: HTMLElement | null;
  fallback: boolean;
  stopDragging: (() => void) | null;
}

const STYLE_ID = "bz-ocr-reader-style";
const UNSUPPORTED_MESSAGE = "当前阅读器不支持分屏";
const readerUis = new Map<string, ReaderUi>();
let registered = false;

const READER_CSS = `
body.bz-ocr-split .split-view > .primary-view,
body.bz-ocr-split #split-view > .primary-view {
  flex: 0 0 var(--bz-ocr-left, 50%);
  width: var(--bz-ocr-left, 50%);
}
body.bz-ocr-split .split-view > .secondary-view,
body.bz-ocr-split #split-view > .secondary-view { display: none !important; }
body.bz-ocr-split .split-view > .bz-ocr-resizer,
body.bz-ocr-split #split-view > .bz-ocr-resizer {
  flex: 0 0 6px;
  cursor: col-resize;
  background: var(--color-panedivider);
  z-index: 2;
}
body.bz-ocr-split .split-view > .bz-ocr-pane,
body.bz-ocr-split #split-view > .bz-ocr-pane {
  display: flex;
  flex: 1;
  min-width: 0;
  overflow: auto;
  background: var(--material-sidepane);
  flex-direction: column;
}
.bz-ocr-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border-secondary);
  flex: 0 0 auto;
}
.bz-ocr-title { font-weight: 600; margin-right: auto; }
.bz-ocr-status { flex-basis: 100%; opacity: 0.75; font-size: 0.9em; }
.bz-ocr-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 24px;
  font-family: Georgia, "Songti SC", "Noto Serif CJK SC", serif;
  line-height: 1.7;
  font-size: 16px;
}
.bz-ocr-body section.page { border-bottom: 1px dashed #bbb; padding: 20px 0; }
.bz-ocr-body p { margin: 0 0 0.6em; }
.bz-ocr-body table { border-collapse: collapse; width: 100%; margin: 0.6em 0; }
.bz-ocr-body td, .bz-ocr-body th { border: 1px solid #bbb; padding: 4px 6px; }
.bz-ocr-body img { max-width: 100%; }
.bz-ocr-failures { color: var(--fill-error); }
.bz-ocr-message { margin-left: 8px; color: var(--fill-error); }
`;

function stateFor(reader: OcrReader, doc: Document): ReaderUi {
  let state = readerUis.get(reader._instanceID);
  if (!state) {
    state = {
      reader,
      doc,
      pane: null,
      message: null,
      fallback: false,
      stopDragging: null,
    };
    readerUis.set(reader._instanceID, state);
  } else {
    state.reader = reader;
    state.doc = doc;
  }
  return state;
}

function createButton(
  doc: Document,
  label: string,
  onClick: () => void,
): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

function ensureStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = READER_CSS;
  (doc.head ?? doc.body).appendChild(style);
}

function ensureMessage(state: ReaderUi): HTMLElement | null {
  if (state.message?.isConnected) return state.message;
  const message = state.doc.createElement("span");
  message.className = "bz-ocr-message";
  message.setAttribute("role", "status");
  const toolbar = state.doc.querySelector(".toolbar");
  (toolbar ?? state.doc.body)?.appendChild(message);
  state.message = message;
  return message;
}

function setStatus(state: ReaderUi, message: string): void {
  const displayed =
    state.fallback && message !== UNSUPPORTED_MESSAGE
      ? `${UNSUPPORTED_MESSAGE}；${message}`
      : message;
  if (state.pane) state.pane.status.textContent = displayed;
  if (state.fallback) {
    const element = ensureMessage(state);
    if (element) element.textContent = displayed;
  }
}

function clearFallbackMessage(state: ReaderUi): void {
  state.fallback = false;
  state.message?.remove();
  state.message = null;
}

function findSplitView(doc: Document): {
  split: HTMLElement;
  primary: HTMLElement;
} | null {
  const split = doc.querySelector<HTMLElement>(
    ".split-view, #split-view",
  );
  if (!split) return null;
  const primary = split.querySelector<HTMLElement>(
    ":scope > .primary-view, :scope > .view",
  );
  return primary ? { split, primary } : null;
}

export function clampSplitPercentage(value: number): number {
  return Math.max(25, Math.min(75, value));
}

function installResizer(
  state: ReaderUi,
  split: HTMLElement,
  resizer: HTMLDivElement,
): void {
  const doc = state.doc;
  const onPointerMove = (event: PointerEvent) => {
    const rect = split.getBoundingClientRect();
    if (!rect.width) return;
    const percentage = clampSplitPercentage(
      ((event.clientX - rect.left) / rect.width) * 100,
    );
    doc.body.style.setProperty("--bz-ocr-left", `${percentage}%`);
  };
  const stopDragging = () => {
    doc.removeEventListener("pointermove", onPointerMove);
    doc.removeEventListener("pointerup", stopDragging);
    if (state.stopDragging === stopDragging) state.stopDragging = null;
  };
  resizer.addEventListener("mousedown", (event) => {
    event.preventDefault();
    state.stopDragging?.();
    state.stopDragging = stopDragging;
    doc.addEventListener("pointermove", onPointerMove);
    doc.addEventListener("pointerup", stopDragging);
  });
  resizer.addEventListener("dblclick", () => {
    doc.body.style.setProperty("--bz-ocr-left", "50%");
  });
}

export function closeOcrPane(readerId: string): void {
  const state = readerUis.get(readerId);
  if (!state) return;
  state.stopDragging?.();
  state.doc.body.classList.remove("bz-ocr-split");
  state.doc.body.style.removeProperty("--bz-ocr-left");
  state.pane?.root.remove();
  state.pane?.resizer.remove();
  state.pane = null;
}

export function isOcrPaneOpen(readerId: string): boolean {
  return readerUis.get(readerId)?.pane != null;
}

export function openOcrPane(
  reader: OcrReader,
  doc: Document,
  options: OcrPaneOptions,
): OcrPane | null {
  const state = stateFor(reader, doc);
  if (state.pane) return state.pane;

  const splitView = findSplitView(doc);
  if (!splitView) {
    state.pane = null;
    state.fallback = true;
    setStatus(state, UNSUPPORTED_MESSAGE);
    return null;
  }
  clearFallbackMessage(state);
  ensureStyle(doc);

  const resizer = doc.createElement("div");
  resizer.className = "bz-ocr-resizer";
  resizer.title = "拖动调整宽度；双击恢复 50%";
  const root = doc.createElement("div");
  root.className = "bz-ocr-pane";

  const header = doc.createElement("div");
  header.className = "bz-ocr-header";
  const title = doc.createElement("span");
  title.className = "bz-ocr-title";
  title.textContent = options.title;
  const status = doc.createElement("span");
  status.className = "bz-ocr-status";
  status.setAttribute("role", "status");
  const rerunButton = createButton(doc, "重新 OCR", () => {
    Promise.resolve()
      .then(options.onRerun)
      .catch((error) => {
        showOcrError(reader, doc, errorMessage(error), true);
        ztoolkit.log(error);
      });
  });
  const retryButton = createButton(doc, "重试失败块", () => {
    Promise.resolve()
      .then(options.onRetry)
      .catch((error) => {
        showOcrError(reader, doc, errorMessage(error), true);
        ztoolkit.log(error);
      });
  });
  retryButton.hidden = true;
  const closeButton = createButton(doc, "关闭", () => {
    closeOcrPane(reader._instanceID);
  });
  header.append(title, status, rerunButton, retryButton, closeButton);

  const body = doc.createElement("div");
  body.className = "bz-ocr-body";
  root.append(header, body);
  splitView.primary.insertAdjacentElement("afterend", resizer);
  resizer.insertAdjacentElement("afterend", root);
  doc.body.classList.add("bz-ocr-split");
  doc.body.style.setProperty("--bz-ocr-left", "50%");
  installResizer(state, splitView.split, resizer);

  state.pane = { root, resizer, body, status, retryButton };
  showOcrProgress(reader, doc, "准备 OCR…");
  return state.pane;
}

export function showOcrProgress(
  reader: OcrReader,
  doc: Document,
  message: string,
): void {
  const state = stateFor(reader, doc);
  setStatus(state, message);
  if (!state.pane) return;
  const progress = doc.createElement("p");
  progress.className = "bz-ocr-progress";
  progress.textContent = message;
  state.pane.body.replaceChildren(progress);
}

export function showOcrStatus(
  reader: OcrReader,
  doc: Document,
  message: string,
): void {
  setStatus(stateFor(reader, doc), message);
}

export function showOcrResult(
  reader: OcrReader,
  doc: Document,
  html: string,
  failedCount: number,
): void {
  const state = stateFor(reader, doc);
  setStatus(state, "翻译完成，等待自动保存");
  if (!state.pane) return;
  state.pane.body.innerHTML = html;
  state.pane.retryButton.hidden = failedCount === 0;
  state.pane.body.querySelector(".bz-ocr-failures")?.remove();
  if (failedCount > 0) {
    const summary = doc.createElement("p");
    summary.className = "bz-ocr-failures";
    summary.textContent = `翻译失败块：${failedCount}`;
    state.pane.body.appendChild(summary);
  }
}

export function showOcrError(
  reader: OcrReader,
  doc: Document,
  message: string,
  preserveContent = false,
): void {
  const state = stateFor(reader, doc);
  setStatus(state, message);
  if (!state.pane || preserveContent) return;
  const error = doc.createElement("p");
  error.className = "bz-ocr-error";
  error.textContent = message;
  state.pane.body.replaceChildren(error);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const handleOcrToolbar: _ZoteroTypes.Reader.EventHandler<
  "renderToolbar"
> = (event) => {
  let button = event.doc.querySelector<HTMLButtonElement>(".bz-ocr-button");
  if (!button) {
    button = event.doc.createElement("button");
    button.type = "button";
    button.className = "toolbar-button bz-ocr-button";
    button.title = "OCR 全文翻译";
    button.textContent = "OCR";
    button.addEventListener("click", () => {
      void runReaderOcr(event.reader, event.doc).catch((error) => {
        showOcrError(event.reader, event.doc, errorMessage(error));
        ztoolkit.log(error);
      });
    });
    let appended = false;
    if (typeof event.append === "function") {
      try {
        event.append(button);
        appended = true;
      } catch {
        appended = false;
      }
    }
    if (!appended) event.doc.querySelector(".toolbar")?.appendChild(button);
  }
  const attachment = event.reader.itemID == null
    ? null
    : Zotero.Items.get(event.reader.itemID);
  button.hidden = !attachment || attachment.attachmentContentType !== "application/pdf";
};

export function registerOcrToolbar(): void {
  if (registered) return;
  Zotero.Reader.registerEventListener(
    "renderToolbar",
    handleOcrToolbar,
    config.addonID,
  );
  registered = true;
}

export function unregisterOcrToolbar(): void {
  if (registered) {
    Zotero.Reader.unregisterEventListener("renderToolbar", handleOcrToolbar);
    registered = false;
  }
  for (const state of [...readerUis.values()]) {
    closeOcrPane(state.reader._instanceID);
    state.message?.remove();
    state.doc.getElementById(STYLE_ID)?.remove();
    state.doc.querySelectorAll(".bz-ocr-button").forEach((button) => {
      button.remove();
    });
  }
  readerUis.clear();
}
