import { config } from "../package.json";
import { flushStats } from "./stats";
import {
  registerOcrToolbar,
  unregisterOcrToolbar,
} from "./ocr/reader";
import {
  registerCollectionCounts,
  unregisterCollectionCounts,
} from "./style/collections";
import {
  registerStyleColumns,
  unregisterStyleColumns,
} from "./style/columns";
import { registerSelection, unregisterSelection } from "./translate/selection";
import { abortAllOcrRuns } from "./ocr/run";
import { registerMenus, unregisterMenus } from "./modules/menus";
import {
  onPrefsLoad,
  onPrefsUnload,
  shutdownPreferencePanes,
} from "./prefs/pane";
import { shutdownGlossaryDialogs } from "./glossary/dialog";

async function onStartup() {
  await Promise.all([
    Zotero.initializationPromise,
    Zotero.unlockPromise,
    Zotero.uiReadyPromise,
  ]);
  registerSelection();
  registerOcrToolbar();
  await registerStyleColumns();
  registerCollectionCounts();
  await Zotero.PreferencePanes.register({
    pluginID: config.addonID,
    src: rootURI + "chrome/content/preferences.xhtml",
    id: "betterzotero-preferences",
    label: "Better Zotero",
  });
  await Promise.all(Zotero.getMainWindows().map(onMainWindowLoad));
}

async function onMainWindowLoad(win: Window): Promise<void> {
  const fluentWindow = win as Window & {
    MozXULElement?: typeof MozXULElement;
  };
  fluentWindow.MozXULElement?.insertFTLIfNeeded(
    `${config.addonRef}-mainWindow.ftl`,
  );
  registerMenus();
}

async function onMainWindowUnload(win: Window): Promise<void> {
  win.document
    .querySelector(`[href="${config.addonRef}-mainWindow.ftl"]`)
    ?.remove();
}

function onShutdown(): void {
  abortAllOcrRuns();
  unregisterSelection();
  unregisterOcrToolbar();
  void unregisterStyleColumns();
  unregisterCollectionCounts();
  unregisterMenus();
  shutdownPreferencePanes();
  shutdownGlossaryDialogs();
  void flushStats();
  ztoolkit.unregisterAll();
  addon.data.alive = false;
  addon.data.ocrCache.clear();
  // @ts-ignore Dynamic Zotero plugin namespace
  delete Zotero[config.addonInstance];
}

export default {
  onStartup,
  onMainWindowLoad,
  onMainWindowUnload,
  onShutdown,
  onPrefsLoad,
  onPrefsUnload,
};
