import { config } from "../../package.json";
import { runReaderFullText } from "./run";

export type OcrReader = Pick<
  _ZoteroTypes.ReaderInstance,
  "_instanceID" | "itemID"
>;

export interface OcrPane {
  root: HTMLDivElement;
  resizer: HTMLDivElement;
  body: HTMLDivElement;
  status: HTMLSpanElement;
  rerunButton: HTMLButtonElement;
  abortButton: HTMLButtonElement;
}

interface OcrPaneOptions {
  title: string;
  onRerun: () => void | Promise<void>;
  onAbort?: () => void | Promise<void>;
}

interface ReaderUi {
  reader: OcrReader;
  doc: Document;
  pane: OcrPane | null;
  message: HTMLElement | null;
  fallback: boolean;
  stopDragging: (() => void) | null;
  stopReadingThemeSync: (() => void) | null;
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
  position: relative;
  z-index: 3;
  flex: 1;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--bz-reader-background, transparent);
  color: var(--bz-reader-foreground, inherit);
  flex-direction: column;
  pointer-events: auto;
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
  flex: 1 1 0;
  position: relative;
  height: 0;
  min-height: 0;
  overflow-y: scroll;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  touch-action: pan-y;
  pointer-events: auto;
  -webkit-overflow-scrolling: touch;
  padding: 24px;
  background: var(--bz-reader-background, transparent);
  color: var(--bz-reader-foreground, inherit);
  font-family: Georgia, "Songti SC", "Noto Serif CJK SC", serif;
  line-height: 1.7;
  font-size: 16px;
}
.bz-ocr-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-left: auto;
}
.bz-ocr-button-primary {
  background: var(--accent, #2ea44f) !important;
  border-color: var(--accent, #2ea44f) !important;
  color: var(--accent-contrast, #fff) !important;
  font-weight: 600;
}
.bz-ocr-body p { margin: 0 0 0.6em; }
.bz-ocr-body table { border-collapse: collapse; width: 100%; margin: 0.6em 0; }
.bz-ocr-body td, .bz-ocr-body th { border: 1px solid #bbb; padding: 4px 6px; }
.bz-ocr-body img { max-width: 100%; }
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
      stopReadingThemeSync: null,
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
  button.style.cursor = "pointer";
  button.style.font = "inherit";
  button.style.fontSize = "12px";
  button.style.lineHeight = "1.4";
  button.style.padding = "5px 10px";
  button.style.borderRadius = "5px";
  button.style.border = "1px solid var(--border-secondary, #d4d4d4)";
  button.style.background = "var(--material-button, transparent)";
  button.style.color = "inherit";
  button.style.pointerEvents = "auto";
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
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

function pdfFrameFor(doc: Document): HTMLIFrameElement | null {
  return doc.querySelector(".primary-view, #primary-view")?.querySelector("iframe") ?? null;
}

interface ReaderTheme {
  background?: unknown;
  foreground?: unknown;
}

interface ReaderThemeState {
  colorScheme?: unknown;
  lightTheme?: ReaderTheme | null;
  darkTheme?: ReaderTheme | null;
}

function applyReadingColors(
  state: ReaderUi,
  background: unknown,
  foreground: unknown,
): void {
  if (!state.pane) return;
  state.pane.root.style.setProperty(
    "--bz-reader-background",
    typeof background === "string" && background ? background : "#FFFFFF",
  );
  state.pane.root.style.setProperty(
    "--bz-reader-foreground",
    typeof foreground === "string" && foreground ? foreground : "#000000",
  );
}

function syncReadingTheme(state: ReaderUi): void {
  if (!state.pane) return;
  // zotero-types omits ReaderInstance's private state, forwarded by its runtime Proxy.
  const readerWithInternals = state.reader as unknown as {
    _internalReader?: { _state?: ReaderThemeState };
  };
  const readerState = readerWithInternals._internalReader?._state;
  if (readerState) {
    const forcedScheme = readerState.colorScheme;
    const scheme = forcedScheme === "light" || forcedScheme === "dark"
      ? forcedScheme
      : state.doc.defaultView?.matchMedia("(prefers-color-scheme: dark)")?.matches === true
        ? "dark"
        : "light";
    const theme = scheme === "dark" ? readerState.darkTheme : readerState.lightTheme;
    applyReadingColors(state, theme?.background, theme?.foreground);
    return;
  }

  const frame = pdfFrameFor(state.doc);
  const pdfRoot = frame?.contentDocument?.documentElement;
  const background = pdfRoot?.style.getPropertyValue("--background-color").trim();
  if (!background) return;
  // PDFView exposes its selected theme on the same-origin iframe window.
  const frameWindow = frame?.contentWindow as unknown as {
    theme?: ReaderTheme | null;
  } | undefined;
  applyReadingColors(state, background, frameWindow?.theme?.foreground);
}

function watchReadingTheme(state: ReaderUi): void {
  state.stopReadingThemeSync?.();
  state.stopReadingThemeSync = null;
  syncReadingTheme(state);
  const frame = pdfFrameFor(state.doc);
  if (!frame) return;

  const Observer = state.doc.defaultView?.MutationObserver;
  let observer: MutationObserver | null = null;
  const observe = () => {
    observer?.disconnect();
    observer = null;
    syncReadingTheme(state);
    const pdfRoot = frame.contentDocument?.documentElement;
    if (pdfRoot && Observer) {
      observer = new Observer(syncReadingTheme.bind(null, state));
      observer.observe(pdfRoot, {
        attributes: true,
        attributeFilter: ["style", "data-color-scheme"],
      });
    }
  };
  frame.addEventListener("load", observe);
  observe();
  state.stopReadingThemeSync = () => {
    observer?.disconnect();
    frame.removeEventListener("load", observe);
  };
}

export function closeOcrPane(readerId: string): void {
  const state = readerUis.get(readerId);
  if (!state) return;
  state.stopDragging?.();
  state.stopReadingThemeSync?.();
  state.stopReadingThemeSync = null;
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
  if (state.pane) {
    syncReadingTheme(state);
    return state.pane;
  }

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
  const rerunButton = createButton(doc, "重新翻译", () => {
    Promise.resolve()
      .then(options.onRerun)
      .catch((error) => {
        showOcrError(reader, doc, errorMessage(error), true);
        ztoolkit.log(error);
      });
  });
  const abortButton = createButton(doc, "中止", () => {
    Promise.resolve()
      .then(options.onAbort)
      .catch((error) => {
        showOcrError(reader, doc, errorMessage(error), true);
        ztoolkit.log(error);
      });
  });
  abortButton.hidden = true;
  abortButton.className = "bz-ocr-button-primary";
  rerunButton.className = "bz-ocr-button-primary";
  const closeButton = createButton(doc, "关闭", () => {
    closeOcrPane(reader._instanceID);
  });
  closeButton.className = "bz-ocr-button-primary";
  const actions = doc.createElement("div");
  actions.className = "bz-ocr-actions";
  actions.append(rerunButton, abortButton, closeButton);
  header.append(title, status, actions);

  const body = doc.createElement("div");
  body.className = "bz-ocr-body";
  body.tabIndex = 0;
  root.append(header, body);
  splitView.primary.insertAdjacentElement("afterend", resizer);
  resizer.insertAdjacentElement("afterend", root);
  doc.body.classList.add("bz-ocr-split");
  doc.body.style.setProperty("--bz-ocr-left", "50%");
  installResizer(state, splitView.split, resizer);

  state.pane = {
    root,
    resizer,
    body,
    status,
    rerunButton,
    abortButton,
  };
  watchReadingTheme(state);
  showOcrProgress(reader, doc, "准备全文翻译…");
  return state.pane;
}

export function setOcrRunning(
  reader: OcrReader,
  doc: Document,
  running: boolean,
): void {
  const state = stateFor(reader, doc);
  if (!state.pane) return;
  state.pane.abortButton.hidden = !running;
  state.pane.rerunButton.hidden = running;
}

export function showOcrProgress(
  reader: OcrReader,
  doc: Document,
  message: string,
): void {
  const state = stateFor(reader, doc);
  setStatus(state, message);
  setOcrRunning(reader, doc, true);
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
): void {
  const state = stateFor(reader, doc);
  syncReadingTheme(state);
  setStatus(state, "翻译完成，等待自动保存");
  setOcrRunning(reader, doc, false);
  if (!state.pane) return;
  state.pane.body.innerHTML = html;
}

export function showOcrError(
  reader: OcrReader,
  doc: Document,
  message: string,
  preserveContent = false,
): void {
  const state = stateFor(reader, doc);
  setStatus(state, message);
  setOcrRunning(reader, doc, false);
  if (!state.pane || preserveContent) return;
  const error = doc.createElement("p");
  error.className = "bz-ocr-error";
  error.textContent = message;
  state.pane.body.replaceChildren(error);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const FULL_TEXT_ICON = `
  <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"
    stroke-linejoin="round" aria-hidden="true" focusable="false">
    <path d="m5 8 6 6" />
    <path d="m4 14 6-6 2-3" />
    <path d="M2 5h12" />
    <path d="M7 2h1" />
    <path d="m22 22-5-10-5 10" />
    <path d="M14 18h6" />
  </svg>`;

export const handleOcrToolbar: _ZoteroTypes.Reader.EventHandler<
  "renderToolbar"
> = (event) => {
  let button = event.doc.querySelector<HTMLButtonElement>(".bz-fulltext-button");
  if (!button) {
    button = event.doc.createElement("button");
    button.type = "button";
    button.className = "toolbar-button bz-fulltext-button";
    button.title = "全文翻译";
    button.setAttribute("aria-label", "全文翻译");
    button.style.display = "inline-flex";
    button.style.alignItems = "center";
    button.style.justifyContent = "center";
    button.style.padding = "5px 7px";
    button.innerHTML = FULL_TEXT_ICON;
    button.addEventListener("click", () => {
      void runReaderFullText(event.reader, event.doc).catch((error) => {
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
    state.doc.querySelectorAll(".bz-fulltext-button").forEach((button) => {
      button.remove();
    });
  }
  readerUis.clear();
}
