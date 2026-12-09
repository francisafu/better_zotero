import { config } from "../../package.json";
import { getPref } from "../utils/prefs";
import { runTranslation } from "./task";

interface ReaderState {
  generation: number;
  cleanup: () => void;
}

const readerStates = new WeakMap<Document, ReaderState>();
const activeStates = new Set<ReaderState>();
let registered = false;

export function preferredPopupWidth(viewportWidth: number): number {
  const available = Math.max(0, viewportWidth - 32);
  return Math.min(680, available, Math.max(320, Math.round(available * 0.65)));
}

function createPopup(
  doc: Document,
  title: string,
  controls: HTMLDivElement,
): HTMLDivElement {
  const popup = doc.createElement("div");
  popup.className = "bz-popup";
  popup.style.boxSizing = "border-box";
  popup.style.width = `${preferredPopupWidth(doc.documentElement.clientWidth || 800)}px`;
  popup.style.padding = "12px";
  popup.style.border = "1px solid var(--border-secondary, #d4d4d4)";
  popup.style.borderRadius = "8px";
  popup.style.background = "var(--material-sidepane, #fff)";
  popup.style.color = "var(--fill-primary, #202124)";
  popup.style.boxShadow =
    "0 1px 2px rgba(0,0,0,.028), 0 3.4px 6.7px rgba(0,0,0,.042), 0 15px 30px rgba(0,0,0,.07)";
  popup.style.fontFamily = "inherit";

  const header = doc.createElement("div");
  header.style.display = "flex";
  header.style.flexWrap = "wrap";
  header.style.rowGap = "6px";
  header.style.alignItems = "center";
  header.style.gap = "6px";
  header.style.marginBottom = "8px";
  header.style.fontSize = "12px";
  header.style.fontWeight = "600";
  header.style.letterSpacing = "0.02em";
  const marker = doc.createElement("span");
  marker.style.width = "6px";
  marker.style.height = "6px";
  marker.style.borderRadius = "50%";
  marker.style.background = "var(--accent, #2ea44f)";
  const label = doc.createElement("span");
  label.textContent = title;
  label.style.marginRight = "auto";
  header.append(marker, label, controls);
  popup.append(header);
  return popup;
}

function resizeTextarea(textarea: HTMLTextAreaElement): void {
  textarea.style.height = "0px";
  textarea.style.height = `${textarea.scrollHeight}px`;
}

function configureTextarea(textarea: HTMLTextAreaElement): void {
  textarea.readOnly = true;
  textarea.rows = 1;
  textarea.style.boxSizing = "border-box";
  textarea.style.width = "100%";
  textarea.style.overflowY = "auto";
  textarea.style.maxHeight = "min(360px, 55vh)";
  textarea.style.minHeight = "3.2em";
  textarea.style.resize = "none";
  textarea.style.padding = "10px";
  textarea.style.border = "1px solid var(--border-secondary, #d4d4d4)";
  textarea.style.borderRadius = "6px";
  textarea.style.background = "var(--fill-quaternary, rgba(127,127,127,.08))";
  textarea.style.color = "inherit";
  textarea.style.fontFamily = "inherit";
  textarea.style.fontSize = `${getPref<string>("translate.fontSize")}em`;
  textarea.style.lineHeight = getPref<string>("translate.lineHeight");
}

function setTextareaValue(
  textarea: HTMLTextAreaElement,
  value: string,
): void {
  textarea.value = value;
  resizeTextarea(textarea);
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
  button.addEventListener("click", onClick);
  return button;
}

async function copyText(text: string, doc: Document): Promise<void> {
  const internal = Zotero.Utilities.Internal;
  if (typeof internal.copyTextToClipboard === "function") {
    internal.copyTextToClipboard(text);
    return;
  }
  const clipboard = doc.defaultView?.navigator.clipboard ?? navigator.clipboard;
  await clipboard.writeText(text);
}

function cleanupReader(state: ReaderState): void {
  if (!activeStates.delete(state)) return;
  state.generation += 1;
  state.cleanup();
}

function translationPopup(
  state: ReaderState,
  raw: string,
  itemId: number | undefined,
  doc: Document,
): HTMLDivElement {
  const controls = doc.createElement("div");
  controls.style.display = "flex";
  controls.style.flexWrap = "wrap";
  controls.style.gap = "6px";
  controls.style.marginLeft = "auto";
  const popup = createPopup(doc, "AI 翻译", controls);
  const textarea = doc.createElement("textarea");
  configureTextarea(textarea);
  popup.append(textarea);
  const autoTranslate = getPref<boolean>("translate.autoTranslate");
  let translated = "";

  async function startTranslation(): Promise<void> {
    const generation = ++state.generation;
    translated = "";
    addon.data.translate.lastTaskId = `selection:${generation}`;
    translateButton.textContent = "重新翻译";
    setTextareaValue(textarea, "翻译中…");
    const result = await runTranslation(raw, itemId, {
      purpose: "selection",
      onDelta: (delta) => {
        if (state.generation !== generation) return;
        translated += delta;
        setTextareaValue(textarea, translated);
      },
      onRetry: () => {
        if (state.generation !== generation) return;
        translated = "";
        setTextareaValue(textarea, "重试中…");
      },
    });
    if (state.generation !== generation) return;
    if (result.error) {
      translated = "";
      setTextareaValue(textarea, `翻译失败：${result.error}`);
    } else {
      translated = result.text;
      setTextareaValue(textarea, result.text);
    }
  }

  const translateButton = createButton(
    doc,
    autoTranslate ? "重新翻译" : "翻译",
    () => void startTranslation(),
  );
  translateButton.style.background = "var(--accent, #2ea44f)";
  translateButton.style.borderColor = "var(--accent, #2ea44f)";
  translateButton.style.color = "var(--accent-contrast, #fff)";
  translateButton.style.fontWeight = "600";
  const copyTranslation = createButton(doc, "复制译文", () => {
    void copyText(translated, doc);
  });
  const copyOriginal = createButton(doc, "复制原文", () => {
    void copyText(raw, doc);
  });
  controls.append(translateButton, copyTranslation, copyOriginal);
  addon.data.translate.selectedText = raw;
  setTextareaValue(textarea, autoTranslate ? "翻译中…" : "");
  if (autoTranslate) void startTranslation();
  return popup;
}

export const handleTextSelectionPopup: _ZoteroTypes.Reader.EventHandler<
  "renderTextSelectionPopup"
> = (event) => {
  const raw = event.params.annotation.text;
  if (!raw) return;
  const selectionPopup = event.doc.querySelector<HTMLElement>(".selection-popup");
  if (selectionPopup) selectionPopup.style.maxWidth = "none";
  const doc = event.doc;
  let state = readerStates.get(doc);
  if (!state) {
    state = { generation: 0, cleanup: () => undefined };
    const onUnload = () => cleanupReader(state!);
    state.cleanup = () => doc.defaultView?.removeEventListener("unload", onUnload);
    doc.defaultView?.addEventListener("unload", onUnload);
    readerStates.set(doc, state);
    activeStates.add(state);
  }
  state.generation += 1;
  event.append(translationPopup(state, raw, event.reader.itemID, doc));
};

export function registerSelection(): void {
  if (registered) return;
  Zotero.Reader.registerEventListener(
    "renderTextSelectionPopup",
    handleTextSelectionPopup,
    config.addonID,
  );
  registered = true;
}

export function unregisterSelection(): void {
  if (registered) {
    Zotero.Reader.unregisterEventListener(
      "renderTextSelectionPopup",
      handleTextSelectionPopup,
    );
    registered = false;
  }
  for (const state of [...activeStates]) cleanupReader(state);
}
