import { loadGlossary, saveGlossary } from "./store";
import type { GlossaryEntry } from "./terms";
import { getPref, setPref } from "../utils/prefs";

const SAVED_STATUS = "已保存到 Zotero 笔记，随 Zotero 同步";

export interface GlossaryDialogDependencies {
  loadGlossary: typeof loadGlossary;
  saveGlossary: typeof saveGlossary;
}

export interface GlossaryDialogBinding {
  ready: Promise<void>;
  cleanup: () => void;
}

const defaultDependencies: GlossaryDialogDependencies = {
  loadGlossary,
  saveGlossary,
};

function required<T extends Element>(root: Element, id: string): T {
  const element = root.querySelector(`#${id}`);
  if (!element) throw new Error(`术语库对话框缺少控件：${id}`);
  return element as T;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function bindGlossaryDialog(
  root: Element,
  overrides: Partial<GlossaryDialogDependencies> = {},
): GlossaryDialogBinding {
  const deps = { ...defaultDependencies, ...overrides };
  const doc = root.ownerDocument;
  const rows = required<HTMLTableSectionElement>(root, "bz-glossary-rows");
  const enabled = required<HTMLInputElement>(root, "bz-glossary-enabled");
  const addButton = required<HTMLButtonElement>(root, "bz-glossary-add");
  const saveButton = required<HTMLButtonElement>(root, "bz-glossary-save");
  const closeButton = required<HTMLButtonElement>(root, "bz-glossary-close");
  const count = required<HTMLElement>(root, "bz-glossary-count");
  const status = required<HTMLElement>(root, "bz-glossary-status");
  const cleanups: Array<() => void> = [];
  let entries: GlossaryEntry[] = [];
  let disposed = false;
  let revision = 0;

  function on(target: EventTarget, type: string, listener: EventListener): void {
    target.addEventListener(type, listener);
    cleanups.push(() => target.removeEventListener(type, listener));
  }

  function markDirty(): void {
    revision += 1;
    status.textContent = "有未保存的修改";
  }

  function render(): void {
    rows.textContent = "";
    entries.forEach((entry, index) => {
      const tr = doc.createElement("tr");
      for (const field of ["source", "target"] as const) {
        const td = doc.createElement("td");
        const input = doc.createElement("input");
        input.type = "text";
        input.value = entry[field];
        input.setAttribute(
          "aria-label",
          field === "source" ? `第 ${index + 1} 条原文` : `第 ${index + 1} 条译文`,
        );
        input.addEventListener("input", () => {
          entries[index][field] = input.value;
          markDirty();
        });
        td.appendChild(input);
        tr.appendChild(td);
      }
      const action = doc.createElement("td");
      const remove = doc.createElement("button");
      remove.type = "button";
      remove.textContent = "删除";
      remove.setAttribute("aria-label", `删除第 ${index + 1} 条术语`);
      remove.addEventListener("click", () => {
        entries.splice(index, 1);
        render();
        markDirty();
      });
      action.appendChild(remove);
      tr.appendChild(action);
      rows.appendChild(tr);
    });
    count.textContent = `当前条数：${entries.length}`;
  }

  on(addButton, "click", () => {
    entries.push({ source: "", target: "" });
    render();
    markDirty();
  });

  on(saveButton, "click", () => {
    if (saveButton.disabled) return;
    const saveRevision = revision;
    const values = entries.map((entry) => ({ ...entry }));
    saveButton.disabled = true;
    addButton.disabled = true;
    status.textContent = "正在保存…";
    void (async () => {
      try {
        await deps.saveGlossary(values);
        if (disposed) return;
        setPref("glossary.enabled", enabled.checked);
        status.textContent = saveRevision === revision
          ? SAVED_STATUS
          : "已保存；当前还有未保存的修改";
      } catch (error) {
        if (!disposed) status.textContent = `保存失败：${errorMessage(error)}`;
      } finally {
        if (!disposed) {
          saveButton.disabled = false;
          addButton.disabled = false;
        }
      }
    })();
  });

  on(closeButton, "click", () => {
    doc.defaultView?.close();
  });

  const ready = (async () => {
    try {
      const loaded = await deps.loadGlossary();
      if (disposed) return;
      entries = loaded.map((entry) => ({ ...entry }));
      enabled.checked = getPref<boolean>("glossary.enabled") === true;
      render();
      status.textContent = "修改后点击保存";
    } catch (error) {
      if (!disposed) status.textContent = `加载失败：${errorMessage(error)}`;
    } finally {
      if (!disposed) {
        addButton.disabled = false;
        saveButton.disabled = false;
      }
    }
  })();

  return {
    ready,
    cleanup: () => {
      if (disposed) return;
      disposed = true;
      for (const cleanup of cleanups.splice(0)) cleanup();
    },
  };
}

interface GlossaryDialogLoadOptions {
  waitUntil?: (promise: Promise<void>) => void;
}

const sessions = new Map<Element, GlossaryDialogBinding>();

export function onGlossaryLoad(
  root: Element,
  options: GlossaryDialogLoadOptions = {},
): void {
  sessions.get(root)?.cleanup();
  const binding = bindGlossaryDialog(root);
  sessions.set(root, binding);
  options.waitUntil?.(binding.ready);
}

export function onGlossaryUnload(root: Element): void {
  sessions.get(root)?.cleanup();
  sessions.delete(root);
}

export function shutdownGlossaryDialogs(): void {
  for (const binding of sessions.values()) binding.cleanup();
  sessions.clear();
}
