import { getStats, resetStats, subscribeStats } from "../stats";
import { refreshJournals } from "../style/journals";
import { parseMap } from "../style/journals";
import { validateTemplate } from "../translate/prompt";
import { getPref, setPref, type PrefValue } from "../utils/prefs";
import { renderStatsSummary } from "./stats-view";
import { onGlossaryLoad, onGlossaryUnload } from "../glossary/dialog";

type PreferenceControl =
  | HTMLInputElement
  | HTMLTextAreaElement
  | HTMLSelectElement;

export interface PreferencePaneDependencies {
  refreshJournals: typeof refreshJournals;
  getSelectedItems: () => Zotero.Item[];
}

export interface PreferencePaneBinding {
  ready: Promise<void>;
  cleanup: () => void;
}

const defaultDependencies: PreferencePaneDependencies = {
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
  const renderStats = (): void => renderStatsSummary(statsContainer, getStats());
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

  const glossaryButton = required<HTMLButtonElement>(root, "bz-glossary-settings");
  on(glossaryButton, "click", () => {
    root.ownerDocument.defaultView?.openDialog(
      "chrome://betterzotero/content/glossary.xhtml",
      "betterzotero-glossary",
      "chrome,dialog,centerscreen,resizable=yes,width=780,height=580",
      { onLoad: onGlossaryLoad, onUnload: onGlossaryUnload },
    );
  });

  const ready = Promise.resolve();

  const cleanup = (): void => {
    if (disposed) return;
    disposed = true;
    for (const dispose of cleanups.splice(0)) dispose();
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
