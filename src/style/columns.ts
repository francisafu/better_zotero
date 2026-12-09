import ColorRNA from "color-rna";
import { getPref } from "../utils/prefs";
import {
  applyMap,
  buildSortKey,
  colorFor,
  DEFAULT_FIELDS,
  DEFAULT_MAP,
  DEFAULT_SORT_BY,
  formatResolvedField,
  getJournalData,
  parseMap,
  resolveField,
  type JournalData,
} from "./journals";

interface LegacyColumn {
  dataKey: string;
  className?: string;
}

const COLUMN_PERSISTENCE = new Set([
  "width",
  "ordinal",
  "hidden",
  "sortActive",
  "sortDirection",
]);
let registered = false;

function createCellContainer(doc: Document): HTMLSpanElement {
  const container = doc.createElement("span");
  container.style.display = "block";
  container.style.width = "100%";
  return container;
}

export function titleTranslationProvider(item: Zotero.Item): string {
  const value = ztoolkit.ExtraField.getExtraField(item, "titleTranslation");
  return typeof value === "string" ? value : "";
}

export function journalDataProvider(item: Zotero.Item): string {
  const data = getJournalData(item);
  if (!data) return "";
  const sortBy = getPref<string>("style.journal.sortBy") || DEFAULT_SORT_BY;
  return `${buildSortKey(data, sortBy)}\n${JSON.stringify(data)}`;
}

export function getTagColors(color: string): {
  backgroundColor: string;
  color: string;
} {
  const colorValue = new ColorRNA(color);
  const [red, green, blue] = colorValue.rgb();
  const hsl = colorValue.HSL();
  hsl[2] = 40;
  return {
    backgroundColor: `rgba(${red}, ${green}, ${blue}, 1)`,
    color: colorValue.HSL(hsl).getHex(),
  };
}

export function renderJournalCell(
  _index: number,
  data: string,
  _column: LegacyColumn,
  _original: unknown,
): HTMLElement {
  const container = createCellContainer(document);
  if (!data) {
    container.style.height = "20px";
    return container;
  }

  try {
    const journalData: unknown = JSON.parse(data.split("\n")[1] ?? "");
    if (
      !journalData ||
      typeof journalData !== "object" ||
      Array.isArray(journalData)
    ) {
      container.style.height = "20px";
      return container;
    }
    const values = journalData as JournalData;
    const fields = (
      getPref<string>("style.journal.fields") || DEFAULT_FIELDS
    )
      .split(/,\s*/)
      .map((field) => field.trim())
      .filter((field) => Boolean(field && values[field]));
    const rules = parseMap(getPref<string>("style.journal.map") || DEFAULT_MAP);

    for (const field of fields) {
      const resolved = resolveField(field, values[field]);
      const key = applyMap(resolved.key, rules);
      const value = applyMap(resolved.value, rules);
      const text = formatResolvedField(field, key, value);
      if (!text) continue;
      const color = colorFor(resolved.rank);
      const tag = document.createElement("span");
      tag.textContent = text;
      Object.assign(tag.style, getTagColors(color));
      tag.style.padding = "0.05em 0.5em";
      tag.style.borderRadius = "3px";
      tag.style.margin = "0.2em";
      container.appendChild(tag);
    }
    if (container.childNodes.length === 0) container.style.height = "20px";
  } catch (error) {
    ztoolkit.log(error);
    container.style.height = "20px";
  }
  return container;
}

export async function registerStyleColumns(): Promise<void> {
  if (registered) return;
  await ztoolkit.ItemTree.register(
    "bzTitleZh",
    "标题（中）",
    (_field, _unformatted, _includeBaseMapped, item) =>
      titleTranslationProvider(item),
    { zoteroPersist: COLUMN_PERSISTENCE },
  );
  await ztoolkit.ItemTree.register(
    "bzTags",
    "期刊标签",
    (_field, _unformatted, _includeBaseMapped, item) =>
      journalDataProvider(item),
    {
      zoteroPersist: COLUMN_PERSISTENCE,
      renderCellHook: (index, data, column) =>
        renderJournalCell(index, data, column, null),
    },
  );
  registered = true;
}

export async function unregisterStyleColumns(): Promise<void> {
  if (!registered) return;
  registered = false;
  await ztoolkit.ItemTree.unregister("bzTitleZh");
  await ztoolkit.ItemTree.unregister("bzTags");
}
