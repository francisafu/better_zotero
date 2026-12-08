import { config } from "../../package.json";

export type PrefValue = string | number | boolean;

function prefKey(key: string): string {
  return `${config.prefsPrefix}.${key}`;
}

export function getPref<T extends PrefValue>(key: string): T {
  return Zotero.Prefs.get(prefKey(key), true) as T;
}

export function setPref(key: string, value: PrefValue): void {
  Zotero.Prefs.set(prefKey(key), value, true);
}

export function getPrefJSON<T>(key: string, fallback: T): T {
  const raw = Zotero.Prefs.get(prefKey(key), true);
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function setPrefJSON(key: string, value: unknown): void {
  Zotero.Prefs.set(prefKey(key), JSON.stringify(value), true);
}
