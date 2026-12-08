import { config } from "../../package.json";
import type { StashFragment } from "../addon";
import { getPref } from "../utils/prefs";
import { mergeFragments } from "./stash";
import {
  runTranslation,
  type RunTranslationOptions,
  type RunTranslationResult,
} from "./task";

interface ModifierKeys {
  altKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}

interface ReaderState {
  doc: Document;
  readerId: string;
  modifierHeld: boolean;
  pendingStash: boolean;
  expanded: boolean;
  translating: boolean;
  result: string;
  popupGeneration: number;
  stashGeneration: number;
  dragIndex: number | null;
  dropIndex: number | null;
  card: HTMLDivElement | null;
  resultTextarea: HTMLTextAreaElement | null;
  cleanup: () => void;
}

const readerStates = new WeakMap<Document, ReaderState>();
const activeStates = new Set<ReaderState>();
let registered = false;

export function isStashModifierHeld(
  event: ModifierKeys,
  modifier: string,
): boolean {
  switch (modifier) {
    case "ctrl":
      return event.ctrlKey;
    case "shift":
      return event.shiftKey;
    default:
      return event.altKey;
  }
}

function configuredModifier(): string {
  return getPref<string>("selection.stashModifier");
}

function resizeTextarea(textarea: HTMLTextAreaElement): void {
  textarea.style.height = "0px";
  textarea.style.height = `${textarea.scrollHeight}px`;
}

function configureTextarea(
  textarea: HTMLTextAreaElement,
  readOnly: boolean,
): void {
  textarea.readOnly = readOnly;
  textarea.rows = 1;
  textarea.style.boxSizing = "border-box";
  textarea.style.width = "100%";
  textarea.style.overflowY = "hidden";
  textarea.style.resize = "none";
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

function fragmentsFor(readerId: string): StashFragment[] {
  return addon.data.stash.get(readerId) ?? [];
}

export async function runStashTranslation(
  readerId: string,
  options: Pick<RunTranslationOptions, "onDelta" | "onRetry"> = {},
): Promise<RunTranslationResult | null> {
  const fragments = fragmentsFor(readerId);
  if (!fragments.length) return null;
  const merged = mergeFragments(fragments.map((fragment) => fragment.text));
  if (!merged) return null;
  return runTranslation(merged, fragments[0].itemId, {
    purpose: "selection",
    onDelta: options.onDelta,
    onRetry: options.onRetry,
  });
}

function invalidateStashTranslation(state: ReaderState): void {
  state.stashGeneration += 1;
  state.translating = false;
}

function updateCardResult(state: ReaderState, value: string): void {
  state.result = value;
  if (state.resultTextarea?.isConnected) {
    setTextareaValue(state.resultTextarea, value);
  } else {
    renderStashCard(state);
  }
}

async function translateStash(state: ReaderState): Promise<void> {
  if (state.translating || !fragmentsFor(state.readerId).length) return;
  const generation = ++state.stashGeneration;
  state.translating = true;
  state.result = "翻译中…";
  addon.data.translate.lastTaskId = `${state.readerId}:stash:${generation}`;
  renderStashCard(state);
  let translated = "";

  const result = await runStashTranslation(state.readerId, {
    onDelta: (delta) => {
      if (state.stashGeneration !== generation) return;
      translated += delta;
      updateCardResult(state, translated);
    },
    onRetry: () => {
      if (state.stashGeneration !== generation) return;
      translated = "";
      updateCardResult(state, "重试中…");
    },
  });
  if (state.stashGeneration !== generation) return;

  state.translating = false;
  if (!result) state.result = "";
  else if (result.error) {
    state.result = `翻译失败：${result.error}`;
  } else {
    state.result = result.text;
    addon.data.stash.delete(state.readerId);
    state.expanded = false;
  }
  renderStashCard(state);
}

function mutateStash(state: ReaderState): void {
  invalidateStashTranslation(state);
  state.result = "";
  state.resultTextarea?.remove();
  state.resultTextarea = null;
  const translateButton = state.card?.querySelector<HTMLButtonElement>(
    ".bz-stash-translate",
  );
  if (translateButton) translateButton.disabled = false;
}

function clearStash(state: ReaderState): void {
  mutateStash(state);
  addon.data.stash.delete(state.readerId);
  state.expanded = false;
  renderStashCard(state);
}

function createFragmentRow(
  state: ReaderState,
  fragment: StashFragment,
  index: number,
): HTMLDivElement {
  const doc = state.doc;
  const row = doc.createElement("div");
  row.className = "bz-stash-fragment";
  row.draggable = true;
  row.style.display = "grid";
  row.style.gridTemplateColumns = "auto auto 1fr auto";
  row.style.gap = "6px";
  row.style.alignItems = "start";
  row.style.padding = "6px 0";
  row.style.borderTop = "1px solid transparent";
  row.style.borderBottom = "1px solid transparent";

  const handle = doc.createElement("span");
  handle.textContent = "≡";
  handle.title = "拖拽排序";
  handle.style.cursor = "grab";
  handle.style.userSelect = "none";

  const page = doc.createElement("span");
  page.textContent = `第 ${fragment.page} 页`;
  page.style.whiteSpace = "nowrap";
  page.style.opacity = "0.7";

  const textarea = doc.createElement("textarea");
  configureTextarea(textarea, false);
  setTextareaValue(textarea, fragment.text);
  textarea.addEventListener("input", () => {
    fragment.text = textarea.value;
    mutateStash(state);
  });

  const remove = createButton(doc, "删除", () => {
    const fragments = fragmentsFor(state.readerId);
    fragments.splice(index, 1);
    mutateStash(state);
    renderStashCard(state);
  });

  row.append(handle, page, textarea, remove);
  row.addEventListener("dragstart", (event) => {
    state.dragIndex = index;
    state.dropIndex = index;
    event.dataTransfer?.setData("text/plain", String(index));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  });
  row.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const after = event.clientY >= row.getBoundingClientRect().top +
      row.getBoundingClientRect().height / 2;
    state.dropIndex = index + (after ? 1 : 0);
    row.style.borderTopColor = after ? "transparent" : "var(--color-accent)";
    row.style.borderBottomColor = after ? "var(--color-accent)" : "transparent";
  });
  row.addEventListener("drop", (event) => {
    event.preventDefault();
    const transferred = Number(event.dataTransfer?.getData("text/plain"));
    const source = state.dragIndex ??
      (Number.isInteger(transferred) ? transferred : -1);
    const fragments = fragmentsFor(state.readerId);
    if (source < 0 || source >= fragments.length) return;
    let target = state.dropIndex ?? index;
    const [moved] = fragments.splice(source, 1);
    if (source < target) target -= 1;
    target = Math.max(0, Math.min(target, fragments.length));
    fragments.splice(target, 0, moved);
    state.dragIndex = null;
    state.dropIndex = null;
    state.expanded = true;
    mutateStash(state);
    renderStashCard(state);
  });
  row.addEventListener("dragend", () => {
    state.dragIndex = null;
    state.dropIndex = null;
    row.style.borderTopColor = "transparent";
    row.style.borderBottomColor = "transparent";
  });
  return row;
}

function renderStashCard(state: ReaderState): void {
  const card = state.card;
  if (!card) return;
  const fragments = fragmentsFor(state.readerId);
  card.replaceChildren();
  state.resultTextarea = null;
  if (!fragments.length && !state.result && !state.translating) {
    card.hidden = true;
    return;
  }
  card.hidden = false;

  if (state.expanded && fragments.length) {
    const list = state.doc.createElement("div");
    list.className = "bz-stash-list";
    list.style.position = "absolute";
    list.style.bottom = "100%";
    list.style.left = "0";
    list.style.width = "360px";
    list.style.maxWidth = "calc(100vw - 24px)";
    list.style.maxHeight = "40vh";
    list.style.overflow = "auto";
    list.style.padding = "0 8px";
    list.style.boxSizing = "border-box";
    list.style.background = "var(--fill-quaternary)";
    list.style.border = "1px solid var(--border-secondary)";
    list.style.color = "var(--fill-primary)";
    fragments.forEach((fragment, index) => {
      list.append(createFragmentRow(state, fragment, index));
    });
    card.append(list);
  }

  const header = state.doc.createElement("div");
  header.style.display = "flex";
  header.style.alignItems = "center";
  header.style.gap = "6px";

  const title = state.doc.createElement("span");
  title.textContent = `跨页暂存 (${fragments.length})`;
  title.style.flex = "1";
  title.style.cursor = fragments.length ? "pointer" : "default";
  title.style.userSelect = "none";
  title.addEventListener("pointerdown", () => {
    if (!fragments.length) return;
    state.expanded = !state.expanded;
    renderStashCard(state);
  });

  const translate = createButton(state.doc, "翻译全部", () => {
    void translateStash(state);
  });
  translate.className = "bz-stash-translate";
  translate.disabled = state.translating || !fragments.length;
  translate.addEventListener("pointerdown", (event) => event.stopPropagation());
  const clear = createButton(state.doc, "清空", () => clearStash(state));
  clear.addEventListener("pointerdown", (event) => event.stopPropagation());
  header.append(title, translate, clear);
  card.append(header);

  if (!state.expanded && fragments.length) {
    const pending = state.doc.createElement("div");
    pending.textContent = `有 ${fragments.length} 段未翻译`;
    pending.style.marginTop = "4px";
    pending.style.opacity = "0.75";
    card.append(pending);
  }

  if (state.result || state.translating) {
    const result = state.doc.createElement("textarea");
    result.className = "bz-stash-result";
    configureTextarea(result, true);
    result.style.marginTop = "6px";
    setTextareaValue(result, state.result);
    state.resultTextarea = result;
    card.append(result);
  }
}

function ensureCard(state: ReaderState): void {
  if (state.card || !state.doc.body) return;
  const card = state.doc.createElement("div");
  card.className = "bz-stash";
  card.hidden = true;
  card.style.position = "fixed";
  card.style.left = "12px";
  card.style.bottom = "12px";
  card.style.maxWidth = "360px";
  card.style.zIndex = "9999";
  card.style.padding = "8px";
  card.style.borderRadius = "6px";
  card.style.background = "var(--fill-quaternary)";
  card.style.border = "1px solid var(--border-secondary)";
  card.style.color = "var(--fill-primary)";
  state.doc.body.append(card);
  state.card = card;
}

function cleanupReader(state: ReaderState): void {
  if (!activeStates.delete(state)) return;
  state.popupGeneration += 1;
  state.stashGeneration += 1;
  state.cleanup();
  state.card?.remove();
  state.card = null;
  state.resultTextarea = null;
  addon.data.stash.delete(state.readerId);
  readerStates.delete(state.doc);
}

function readerState(
  doc: Document,
  readerId: string,
): ReaderState {
  const existing = readerStates.get(doc);
  if (existing) {
    ensureCard(existing);
    return existing;
  }

  const state = {} as ReaderState;
  const onKeyDown = (event: KeyboardEvent) => {
    state.modifierHeld = isStashModifierHeld(event, configuredModifier());
    if (
      event.key === "Enter" &&
      state.modifierHeld &&
      fragmentsFor(readerId).length
    ) {
      event.preventDefault();
      void translateStash(state);
    }
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (isStashModifierHeld(event, configuredModifier())) return;
    state.modifierHeld = false;
  };
  const onMouseDown = (event: MouseEvent) => {
    state.pendingStash = false;
    state.modifierHeld = isStashModifierHeld(event, configuredModifier());
  };
  const onMouseUp = (event: MouseEvent) => {
    state.modifierHeld = isStashModifierHeld(event, configuredModifier());
    if (state.modifierHeld) state.pendingStash = true;
  };
  const onBlur = () => {
    state.modifierHeld = false;
  };
  const onUnload = () => cleanupReader(state);
  const view = doc.defaultView;

  state.doc = doc;
  state.readerId = readerId;
  state.modifierHeld = false;
  state.pendingStash = false;
  state.expanded = false;
  state.translating = false;
  state.result = "";
  state.popupGeneration = 0;
  state.stashGeneration = 0;
  state.dragIndex = null;
  state.dropIndex = null;
  state.card = null;
  state.resultTextarea = null;
  state.cleanup = () => {
    doc.removeEventListener("keydown", onKeyDown);
    doc.removeEventListener("keyup", onKeyUp);
    doc.removeEventListener("mousedown", onMouseDown);
    doc.removeEventListener("mouseup", onMouseUp);
    view?.removeEventListener("blur", onBlur);
    view?.removeEventListener("unload", onUnload);
  };

  doc.addEventListener("keydown", onKeyDown);
  doc.addEventListener("keyup", onKeyUp);
  doc.addEventListener("mousedown", onMouseDown);
  doc.addEventListener("mouseup", onMouseUp);
  view?.addEventListener("blur", onBlur);
  view?.addEventListener("unload", onUnload);
  readerStates.set(doc, state);
  activeStates.add(state);
  ensureCard(state);
  return state;
}

function stashPopup(
  state: ReaderState,
  raw: string,
  page: number,
  itemId: number,
): HTMLDivElement {
  const fragments = fragmentsFor(state.readerId);
  fragments.push({ text: raw, page, itemId });
  addon.data.stash.set(state.readerId, fragments);
  mutateStash(state);
  renderStashCard(state);

  const popup = state.doc.createElement("div");
  popup.className = "bz-popup";
  popup.style.width = "min(420px, 100%)";
  const textarea = state.doc.createElement("textarea");
  configureTextarea(textarea, true);
  setTextareaValue(
    textarea,
    `已暂存第 ${fragments.length} 段（第 ${page} 页）`,
  );
  const note = state.doc.createElement("div");
  note.textContent = "已加入左下角暂存区";
  note.style.marginTop = "4px";
  popup.append(textarea, note);
  return popup;
}

function translationPopup(
  state: ReaderState,
  raw: string,
  itemId: number | undefined,
): HTMLDivElement {
  const doc = state.doc;
  const popup = doc.createElement("div");
  popup.className = "bz-popup";
  popup.style.width = "min(420px, 100%)";
  const textarea = doc.createElement("textarea");
  configureTextarea(textarea, true);
  const autoTranslate = getPref<boolean>("translate.autoTranslate");
  setTextareaValue(textarea, autoTranslate ? "翻译中…" : "");

  const controls = doc.createElement("div");
  controls.style.display = "flex";
  controls.style.gap = "6px";
  controls.style.marginTop = "6px";
  let translated = "";
  const generation = ++state.popupGeneration;

  const startTranslation = async () => {
    const requestGeneration = ++state.popupGeneration;
    translated = "";
    addon.data.translate.lastTaskId =
      `${state.readerId}:popup:${requestGeneration}`;
    translateButton.textContent = "重新翻译";
    setTextareaValue(textarea, "翻译中…");
    const result = await runTranslation(raw, itemId, {
      purpose: "selection",
      onDelta: (delta) => {
        if (state.popupGeneration !== requestGeneration) return;
        translated += delta;
        setTextareaValue(textarea, translated);
      },
      onRetry: () => {
        if (state.popupGeneration !== requestGeneration) return;
        translated = "";
        setTextareaValue(textarea, "重试中…");
      },
    });
    if (state.popupGeneration !== requestGeneration) return;
    if (result.error) {
      translated = "";
      setTextareaValue(textarea, `翻译失败：${result.error}`);
    } else {
      translated = result.text;
      setTextareaValue(textarea, result.text);
    }
  };

  const translateButton = createButton(doc, autoTranslate ? "重新翻译" : "翻译", () => {
    void startTranslation();
  });
  const copyTranslation = createButton(doc, "复制译文", () => {
    void copyText(translated, doc);
  });
  const copyOriginal = createButton(doc, "复制原文", () => {
    void copyText(raw, doc);
  });
  controls.append(translateButton, copyTranslation, copyOriginal);
  popup.append(textarea, controls);
  addon.data.translate.selectedText = raw;

  if (autoTranslate) void startTranslation();
  return popup;
}

export const handleTextSelectionPopup: _ZoteroTypes.Reader.EventHandler<
  "renderTextSelectionPopup"
> = (event) => {
  const raw = event.params.annotation.text;
  if (!raw) return;
  const readerId = event.reader._instanceID;
  const state = readerState(event.doc, readerId);
  const stashRequested = state.pendingStash;
  state.pendingStash = false;
  const itemId = event.reader.itemID;
  const page = (event.params.annotation.position.pageIndex ?? 0) + 1;

  if (stashRequested) {
    state.popupGeneration += 1;
    event.append(stashPopup(state, raw, page, itemId ?? 0));
    return;
  }
  event.append(translationPopup(state, raw, itemId));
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
