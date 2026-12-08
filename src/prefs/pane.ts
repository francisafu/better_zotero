import type { GlossaryEntry } from "../glossary/terms";
import { loadGlossary, saveGlossary } from "../glossary/store";
import { getStats, resetStats, subscribeStats } from "../stats";
import { refreshJournals } from "../style/journals";
import { parseMap } from "../style/journals";
import { validateTemplate } from "../translate/prompt";
import { getPref, setPref, type PrefValue } from "../utils/prefs";
import { renderStatsTable } from "./stats-view";

const GLOSSARY_SAVE_DELAY = 500;
const SAVED_STATUS = "已保存到 Zotero 笔记，随 Zotero 同步";
type GlossarySaveTimer = number | NodeJS.Timeout;

type PreferenceControl =
  | HTMLInputElement
  | HTMLTextAreaElement
  | HTMLSelectElement;

export interface PreferencePaneDependencies {
  loadGlossary: typeof loadGlossary;
  saveGlossary: typeof saveGlossary;
  refreshJournals: typeof refreshJournals;
  getSelectedItems: () => Zotero.Item[];
}

export interface PreferencePaneBinding {
  ready: Promise<void>;
  cleanup: () => void;
}

const defaultDependencies: PreferencePaneDependencies = {
  loadGlossary,
  saveGlossary,
  refreshJournals,
  getSelectedItems: () =>
    Zotero.getActiveZoteroPane()?.getSortedItems() ?? [],
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function required<T extends Element>(root: Element, id: string): T {
  const element = root.querySelector(`#${id}`);
  if (!element) throw new Error(`设置面板缺少控件：${id}`);
  return element as T;
}

export function bindPreferencePane(
  root: Element,
  overrides: Partial<PreferencePaneDependencies> = {},
): PreferencePaneBinding {
  const deps = { ...defaultDependencies, ...overrides };
  const cleanups: Array<() => void> = [];
  let disposed = false;

  function on(
    target: EventTarget,
    type: string,
    listener: EventListener,
  ): void {
    target.addEventListener(type, listener);
    cleanups.push(() => target.removeEventListener(type, listener));
  }

  function controlError(control: Element, message: string): void {
    const errorId = control.getAttribute("data-error-id");
    if (errorId) required<HTMLElement>(root, errorId).textContent = message;
  }

  for (const controlNode of root.querySelectorAll<PreferenceControl>("[data-pref]")) {
    if (!controlNode) continue;
    const control = controlNode as PreferenceControl;
    const key = control.getAttribute("data-pref");
    if (!key) continue;
    const checkbox = control.type === "checkbox";
    const value = getPref<PrefValue>(key);
    if (checkbox) (control as HTMLInputElement).checked = value === true;
    else control.value = value == null ? "" : String(value);

    on(control, "change", () => {
      const nextValue = checkbox
        ? (control as HTMLInputElement).checked
        : control.value;
      if (key === "translate.prompt" && !validateTemplate(String(nextValue))) {
        controlError(control, "提示词必须包含 ${sourceText}；旧设置已保留。");
        return;
      }
      if (key === "style.journal.map") {
        try {
          parseMap(String(nextValue));
        } catch (error) {
          controlError(control, `${errorMessage(error)}；旧设置已保留。`);
          return;
        }
      }
      controlError(control, "");
      setPref(key, nextValue);
    });
  }

  const statsContainer = required<HTMLElement>(root, "bz-stats-table");
  const renderStats = (): void => renderStatsTable(statsContainer, getStats());
  const unsubscribeStats = subscribeStats(renderStats);
  cleanups.push(unsubscribeStats);
  renderStats();

  const resetButton = required<HTMLButtonElement>(root, "bz-stats-reset");
  on(resetButton, "click", () => {
    resetStats();
    required<HTMLElement>(root, "bz-stats-reset-status").textContent =
      "已重置已完成统计；进行中的请求仍保留。";
  });

  const updateButton = required<HTMLButtonElement>(root, "bz-journal-update");
  on(updateButton, "click", () => {
    void (async () => {
      const items = deps.getSelectedItems();
      const status = required<HTMLElement>(root, "bz-journal-update-status");
      if (!items.length) {
        status.textContent = "当前列表没有可更新条目。";
        return;
      }
      updateButton.disabled = true;
      status.textContent = `正在更新 ${items.length} 个条目…`;
      try {
        const counts = await deps.refreshJournals(items, true);
        if (!disposed) {
          status.textContent = `更新完成：成功 ${counts.success}，未收录 ${counts.notFound}，失败 ${counts.failure}。`;
        }
      } catch (error) {
        if (!disposed) status.textContent = `更新失败：${errorMessage(error)}`;
      } finally {
        updateButton.disabled = false;
      }
    })();
  });

  const glossaryRows = required<HTMLTableSectionElement>(
    root,
    "bz-glossary-rows",
  );
  const addTermButton = required<HTMLButtonElement>(root, "bz-glossary-add");
  const glossaryCount = required<HTMLElement>(root, "bz-glossary-count");
  const glossaryStatus = required<HTMLElement>(root, "bz-glossary-status");
  const doc = root.ownerDocument;
  let entries: GlossaryEntry[] = [];
  let saveTimer: GlossarySaveTimer | undefined;
  let revision = 0;

  function updateCount(): void {
    glossaryCount.textContent = `当前条数：${entries.length}`;
  }

  function snapshot(): GlossaryEntry[] {
    return entries.map((entry) => ({ ...entry }));
  }

  async function persist(
    saveRevision: number,
    values: GlossaryEntry[],
  ): Promise<void> {
    if (!disposed) glossaryStatus.textContent = "正在保存…";
    try {
      await deps.saveGlossary(values);
      if (!disposed && saveRevision === revision) {
        glossaryStatus.textContent = SAVED_STATUS;
      }
    } catch (error) {
      if (!disposed && saveRevision === revision) {
        glossaryStatus.textContent = `保存失败：${errorMessage(error)}`;
      }
    }
  }

  function scheduleSave(): void {
    revision += 1;
    if (saveTimer !== undefined) clearTimeout(saveTimer);
    glossaryStatus.textContent = "等待保存…";
    const saveRevision = revision;
    const values = snapshot();
    saveTimer = setTimeout(() => {
      saveTimer = undefined;
      void persist(saveRevision, values);
    }, GLOSSARY_SAVE_DELAY);
  }

  function renderGlossary(): void {
    glossaryRows.textContent = "";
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
          scheduleSave();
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
        renderGlossary();
        updateCount();
        scheduleSave();
      });
      action.appendChild(remove);
      tr.appendChild(action);
      glossaryRows.appendChild(tr);
    });
    updateCount();
  }

  on(addTermButton, "click", () => {
    entries.push({ source: "", target: "" });
    renderGlossary();
    scheduleSave();
  });

  addTermButton.disabled = true;
  glossaryStatus.textContent = "正在加载…";
  const ready = (async () => {
    try {
      const loaded = await deps.loadGlossary();
      if (disposed) return;
      entries = loaded.map((entry) => ({ ...entry }));
      renderGlossary();
      glossaryStatus.textContent = SAVED_STATUS;
    } catch (error) {
      if (!disposed) glossaryStatus.textContent = `加载失败：${errorMessage(error)}`;
    } finally {
      if (!disposed) addTermButton.disabled = false;
    }
  })();

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    for (const dispose of cleanups.splice(0)) dispose();
    if (saveTimer !== undefined) {
      clearTimeout(saveTimer);
      saveTimer = undefined;
      void deps.saveGlossary(snapshot()).catch(() => undefined);
    }
  };

  return { ready, cleanup };
}

interface PreferencePaneLoadEvent extends Event {
  waitUntil?: (promise: Promise<void>) => void;
}

const sessions = new Map<Element, PreferencePaneBinding>();

export function onPrefsLoad(event: PreferencePaneLoadEvent): void {
  const root = event.currentTarget as Element | null;
  if (!root || typeof root.querySelector !== "function") return;
  sessions.get(root)?.cleanup();
  const binding = bindPreferencePane(root);
  sessions.set(root, binding);
  event.waitUntil?.(binding.ready);
}

export function onPrefsUnload(event: Event): void {
  const root = event.currentTarget as Element | null;
  if (!root || typeof root.querySelector !== "function") return;
  sessions.get(root)?.cleanup();
  sessions.delete(root);
}

export function shutdownPreferencePanes(): void {
  for (const binding of sessions.values()) binding.cleanup();
  sessions.clear();
}
