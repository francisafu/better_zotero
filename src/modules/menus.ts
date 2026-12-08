import { config } from "../../package.json";
import { refreshJournals, type JournalUpdateCounts } from "../style/journals";
import { runTranslation } from "../translate/task";

const MENU_ID = "betterzotero-library-item";
let registered = false;

export interface TitleTranslationCounts {
  success: number;
  failure: number;
}

function showProgress(message: string): void {
  const progress = new Zotero.ProgressWindow();
  progress.changeHeadline("Better Zotero");
  progress.addDescription(message);
  progress.show();
  progress.startCloseTimer(4000);
}

function regularItems(items: Zotero.Item[]): Zotero.Item[] {
  return items.filter((item) => item.isRegularItem());
}

export async function translateTitles(
  items: Zotero.Item[],
): Promise<TitleTranslationCounts> {
  const counts: TitleTranslationCounts = { success: 0, failure: 0 };
  for (const item of regularItems(items)) {
    const title = String(item.getField("title") || "").trim();
    if (!title) continue;
    const result = await runTranslation(title, item.id, { purpose: "title" });
    if (result.error) {
      counts.failure += 1;
      ztoolkit.log(result.error);
      continue;
    }
    try {
      await ztoolkit.ExtraField.setExtraField(item, "titleTranslation", result.text);
      counts.success += 1;
    } catch (error) {
      counts.failure += 1;
      ztoolkit.log(error);
    }
  }
  void ztoolkit.ItemTree.refresh();
  return counts;
}

export async function updateJournalTags(
  items: Zotero.Item[],
): Promise<JournalUpdateCounts> {
  return refreshJournals(regularItems(items), true);
}

async function onTranslateTitles(items: Zotero.Item[] | undefined): Promise<void> {
  const counts = await translateTitles(items ?? []);
  showProgress(`标题翻译完成：成功 ${counts.success}，失败 ${counts.failure}。`);
}

async function onUpdateJournalTags(items: Zotero.Item[] | undefined): Promise<void> {
  const targets = items?.length
    ? items
    : Zotero.getActiveZoteroPane()?.getSortedItems() ?? [];
  const counts = await updateJournalTags(targets);
  showProgress(
    `期刊标签更新完成：成功 ${counts.success}，未收录 ${counts.notFound}，失败 ${counts.failure}。`,
  );
}

export function registerMenus(): void {
  if (registered) return;
  const menuID = Zotero.MenuManager.registerMenu({
    menuID: MENU_ID,
    pluginID: config.addonID,
    target: "main/library/item",
    menus: [
      {
        menuType: "menuitem",
        l10nID: "betterzotero-translate-title",
        onCommand: (_event, context) => {
          void onTranslateTitles(context.items).catch((error) => ztoolkit.log(error));
        },
      },
      {
        menuType: "menuitem",
        l10nID: "betterzotero-update-journal-tags",
        onCommand: (_event, context) => {
          void onUpdateJournalTags(context.items).catch((error) => ztoolkit.log(error));
        },
      },
    ],
  });
  registered = menuID !== false;
}

export function unregisterMenus(): void {
  if (!registered) return;
  Zotero.MenuManager.unregisterMenu(MENU_ID);
  registered = false;
}
