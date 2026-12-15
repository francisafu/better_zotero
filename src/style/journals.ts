import { beginRequest, finishRequest, recordNotFound } from "../stats";
import { createRateLimiter } from "../net/rate-limit";
import { dataFile, ensureDir } from "../utils/paths";
import { getPref } from "../utils/prefs";

export const RANK_COLORS = [
  "#ffe2dd",
  "#e8deee",
  "#dbeddb",
  "#fadec9",
  "#e9e8e7",
] as const;
export const DEFAULT_COLOR = "#86dad1";
export const DEFAULT_FIELDS =
  "sciif, sciUp, sci, sciwarn, xr, xrWarn, eii, zhongguokejihexin";
export const DEFAULT_MAP = String.raw`/^SCI$/=, /^SCIIF$/=, /^EI检索$/=EI, /^SCIWARN$/=🚫, /^XRWARN$/=新🚫, /^SCI升级版$/=, /[一-龥]+(\d+)区/=$1区, /^中国科技核心期刊$/=科核, /^xr$/=新`;
export const DEFAULT_SORT_BY = "sci, -sciif";

const JOURNAL_TTL = 30 * 24 * 60 * 60 * 1000;
const PUBLICATION_RANK_URL =
  "https://easyscholar.cc/open/getPublicationRank";

export type JournalData = Record<string, string>;
export type JournalRefreshResult = 1 | 0 | -1 | null;

export interface JournalUpdateCounts {
  success: number;
  notFound: number;
  failure: number;
}

export interface MapRule {
  re: RegExp;
  replace: string;
}

export interface ResolvedField {
  key: string;
  value: string;
  rank: number;
}

interface JournalCacheEntry {
  data: JournalData;
  ts: number;
}

type JournalDiskCache = Record<string, JournalCacheEntry>;

const memoryCache = new Map<string, JournalCacheEntry>();
const pendingRefreshes = new Map<string, Promise<JournalRefreshResult>>();
const waitForEasyScholar = createRateLimiter(500);
let diskCachePromise: Promise<JournalDiskCache> | undefined;
let saveQueue: Promise<void> = Promise.resolve();

function publicationField(item: Zotero.Item, field: string): string {
  return String(item.getField(field) || "").trim();
}

export function getPublicationTitle(item: Zotero.Item): string {
  return (
    publicationField(item, "publicationTitle") ||
    publicationField(item, "proceedingsTitle")
  );
}

function fresh(entry: JournalCacheEntry | undefined): entry is JournalCacheEntry {
  return Boolean(
    entry &&
      Number.isFinite(entry.ts) &&
      Date.now() - entry.ts < JOURNAL_TTL &&
      entry.data &&
      typeof entry.data === "object" &&
      !Array.isArray(entry.data),
  );
}

function resultForData(data: JournalData): 1 | 0 {
  return Object.keys(data).length > 0 ? 1 : 0;
}

async function loadDiskCache(): Promise<JournalDiskCache> {
  diskCachePromise ??= (async () => {
    try {
      const text = await Zotero.File.getContentsAsync(dataFile("journals.json"));
      if (typeof text !== "string") throw new Error("期刊缓存不是文本文件");
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as JournalDiskCache;
      }
    } catch {
      // A missing or invalid cache is equivalent to an empty cache.
    }
    return {};
  })();
  return diskCachePromise;
}

async function saveJournal(title: string, data: JournalData): Promise<void> {
  const cache = await loadDiskCache();
  cache[title] = { data, ts: Date.now() };
  saveQueue = saveQueue.catch(() => {}).then(async () => {
    await ensureDir();
    const path = dataFile("journals.json");
    await Zotero.File.putContentsAsync(path, JSON.stringify(cache));
  });
  try {
    await saveQueue;
  } catch (error) {
    ztoolkit.log(error);
  }
}

function parseResponse(xhr: XMLHttpRequest): JournalData {
  if (xhr.status < 200 || xhr.status >= 300) {
    throw new Error(`easyScholar 请求失败：HTTP ${xhr.status}`);
  }
  const raw = xhr.response ?? xhr.responseText;
  const response = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!response || typeof response !== "object") {
    throw new Error("easyScholar 返回为空");
  }
  if (response.data == null) return {};

  const official = response.data.officialRank?.all;
  const customRank = response.data.customRank;
  if (
    !official ||
    typeof official !== "object" ||
    Array.isArray(official) ||
    !Array.isArray(customRank?.rank) ||
    !Array.isArray(customRank?.rankInfo)
  ) {
    throw new Error("easyScholar 返回格式无效");
  }

  const data: JournalData = { ...official };
  const rankFields = [
    "oneRankText",
    "twoRankText",
    "threeRankText",
    "fourRankText",
    "fiveRankText",
  ];
  for (const rankString of customRank.rank) {
    try {
      const [uuid, rankNumber] = String(rankString).split("&&&");
      const rankField = rankFields[Number(rankNumber) - 1];
      if (!uuid || !rankField) continue;
      const info = customRank.rankInfo.find(
        (candidate: { uuid?: string }) => candidate?.uuid === uuid,
      );
      const value = info?.[rankField];
      if (info?.abbName && value != null) {
        data[String(info.abbName)] = String(value);
      }
    } catch {
      // Ignore only a malformed custom rank, retaining all official ranks.
    }
  }
  return data;
}

async function fetchJournal(title: string): Promise<JournalRefreshResult> {
  const apiKey = String(getPref<string>("style.journal.apiKey") || "").trim();
  if (!apiKey) return -1;

  const endpoint = `${PUBLICATION_RANK_URL}?secretKey=${encodeURIComponent(apiKey)}&publicationName=${encodeURIComponent(title)}`;
  await waitForEasyScholar();
  const requestId = beginRequest({
    service: "easyscholar",
    operation: "publicationRank",
    endpoint,
  });

  let data: JournalData;
  try {
    const xhr = await Zotero.HTTP.request("GET", endpoint, {
      responseType: "json",
    });
    data = parseResponse(xhr);
    if (Object.keys(data).length === 0) recordNotFound(requestId);
    finishRequest(requestId, "success");
  } catch (error) {
    finishRequest(requestId, "failure");
    ztoolkit.log(error);
    return -1;
  }

  memoryCache.set(title, { data, ts: Date.now() });
  void ztoolkit.ItemTree.refresh();
  await saveJournal(title, data);
  return resultForData(data);
}

export async function refreshJournal(
  item: Zotero.Item,
  force = false,
): Promise<JournalRefreshResult> {
  const title = getPublicationTitle(item);
  if (!title) return null;

  if (!force) {
    const cached = memoryCache.get(title);
    if (fresh(cached)) return resultForData(cached.data);
  }

  const pending = pendingRefreshes.get(title);
  if (pending) return pending;

  const task = (async () => {
    if (!force) {
      const diskCache = await loadDiskCache();
      const cached = diskCache[title];
      if (fresh(cached)) {
        memoryCache.set(title, cached);
        void ztoolkit.ItemTree.refresh();
        return resultForData(cached.data);
      }
    }
    return fetchJournal(title);
  })();
  pendingRefreshes.set(title, task);
  try {
    return await task;
  } finally {
    if (pendingRefreshes.get(title) === task) {
      pendingRefreshes.delete(title);
    }
  }
}

export function getJournalData(item: Zotero.Item): JournalData | undefined {
  const title = getPublicationTitle(item);
  if (!title) return undefined;
  const cached = memoryCache.get(title);
  if (fresh(cached)) return cached.data;
  memoryCache.delete(title);
  void refreshJournal(item).catch((error) => ztoolkit.log(error));
  return undefined;
}

export async function refreshJournals(
  items: Zotero.Item[],
  force = true,
): Promise<JournalUpdateCounts> {
  const counts: JournalUpdateCounts = { success: 0, notFound: 0, failure: 0 };
  const results = await Promise.all(
    items.map((item) => refreshJournal(item, force)),
  );
  for (const result of results) {
    if (result === 1) counts.success += 1;
    else if (result === 0) counts.notFound += 1;
    else counts.failure += 1;
  }
  return counts;
}

export function resolveField(field: string, value: string): ResolvedField {
  switch (field) {
    case "sci": {
      const rank = /^Q([1-4])$/.exec(value);
      return { key: "SCI", value, rank: rank ? Number(rank[1]) : 0 };
    }
    case "ssci": {
      const rank = /^Q([1-4])$/.exec(value);
      return {
        key: "SSCI",
        value,
        rank: value === "SSCI" ? 5 : rank ? Number(rank[1]) : 0,
      };
    }
    case "sciif": {
      const impactFactor = Number.parseFloat(value);
      const rank =
        impactFactor >= 10
          ? 1
          : impactFactor >= 4
            ? 2
            : impactFactor >= 2
              ? 3
              : impactFactor >= 1
                ? 4
                : 5;
      return { key: "SCIIF", value, rank };
    }
    case "sciUp": {
      const rank = /([1-4])区$/.exec(value);
      return {
        key: "SCI升级版",
        value,
        rank: rank ? Number(rank[1]) : 0,
      };
    }
    case "eii":
      return { key: "EI检索", value: "", rank: 2 };
    case "sciwarn":
      return { key: "SCIWARN", value: "", rank: 1 };
    case "xrWarn":
      return { key: "XRWARN", value: "", rank: 1 };
    case "xr":
      return { key: "xr", value, rank: 1 };
    case "zhongguokejihexin":
      return { key: value, value: "", rank: 1 };
    default:
      return { key: field.toUpperCase(), value, rank: 0 };
  }
}

export function formatResolvedField(
  field: string,
  key: string,
  value: string,
): string {
  return [key, value]
    .filter((part) => part.length > 0)
    .join(field === "xr" ? "" : " ");
}

export function parseMap(mapString: string): MapRule[] {
  const rules: MapRule[] = [];
  let position = 0;
  let ruleIndex = 1;

  const fail = (message: string, start: number): never => {
    const source = mapString.slice(start).split(",", 1)[0].trim();
    throw new Error(
      `期刊标签 map 第 ${ruleIndex} 条规则无效（${source || "空规则"}）：${message}`,
    );
  };

  while (position < mapString.length) {
    while (/\s/.test(mapString[position] ?? "")) position += 1;
    if (position >= mapString.length) break;
    const start = position;
    if (mapString[position] !== "/") {
      fail("规则必须以 /正则/flags=替换值 表示", start);
    }
    position += 1;

    let inCharacterClass = false;
    let escaped = false;
    let closingSlash = -1;
    for (; position < mapString.length; position += 1) {
      const char = mapString[position];
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === "[") {
        inCharacterClass = true;
      } else if (char === "]") {
        inCharacterClass = false;
      } else if (char === "/" && !inCharacterClass) {
        closingSlash = position;
        break;
      }
    }
    if (closingSlash < 0) fail("正则缺少结束 /", start);

    const pattern = mapString.slice(start + 1, closingSlash);
    position = closingSlash + 1;
    const flagsStart = position;
    while (/[A-Za-z]/.test(mapString[position] ?? "")) position += 1;
    const flags = mapString.slice(flagsStart, position);
    if (mapString[position] !== "=") {
      fail("flags 后必须紧跟 =", start);
    }

    let re: RegExp;
    try {
      re = new RegExp(pattern, flags);
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error), start);
    }

    position += 1;
    const separator = mapString.indexOf(",", position);
    const end = separator < 0 ? mapString.length : separator;
    const replace = mapString.slice(position, end).trim();
    rules.push({ re, replace });
    ruleIndex += 1;
    position = separator < 0 ? mapString.length : separator + 1;
  }
  return rules;
}

export function applyMap(value: string, rules: MapRule[]): string {
  for (const rule of rules) {
    rule.re.lastIndex = 0;
    if (rule.re.test(value)) {
      rule.re.lastIndex = 0;
      const mapped = value.replace(rule.re, rule.replace);
      rule.re.lastIndex = 0;
      return mapped;
    }
  }
  return value;
}

export function colorFor(rank?: number): string {
  if (rank == null || rank <= 0) return DEFAULT_COLOR;
  if (rank > RANK_COLORS.length) return RANK_COLORS[RANK_COLORS.length - 1];
  return RANK_COLORS[rank - 1] ?? DEFAULT_COLOR;
}

export function buildSortKey(
  data: JournalData,
  sortBy = DEFAULT_SORT_BY,
): string {
  const fields = (sortBy || DEFAULT_SORT_BY)
    .split(/,\s*/)
    .map((field) => field.trim())
    .filter(Boolean);
  return fields
    .map((sortField) => {
      const descending = sortField.startsWith("-");
      const field = descending ? sortField.slice(1) : sortField;
      const numericText = String(data[field] ?? "").replace(/[^0-9.]/g, "");
      const parsed = Number(numericText);
      const missing = !numericText || !Number.isFinite(parsed);
      const value = missing ? 100000 : parsed * 1000;
      const sortValue = missing || !descending ? value : 100000 - value;
      return String(Math.round(sortValue)).padStart(6, "0").slice(0, 6);
    })
    .join(".");
}
