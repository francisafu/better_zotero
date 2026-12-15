import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as JournalsModule from "../src/style/journals";
import type * as StatsModule from "../src/stats";
import {
  applyMap,
  buildSortKey,
  colorFor,
  DEFAULT_COLOR,
  DEFAULT_MAP,
  formatResolvedField,
  parseMap,
  RANK_COLORS,
  resolveField,
  type JournalData,
  type ResolvedField,
} from "../src/style/journals";
import {
  mockZoteroHttpRequest,
  startTestHttpServer,
  type TestHttpHandler,
  type TestHttpServer,
} from "./helpers/http-server";

const prefix = "extensions.zotero.betterzotero.";

function mapField(field: ResolvedField): string {
  const rules = parseMap(DEFAULT_MAP);
  return formatResolvedField(
    field.key === "xr" ? "xr" : "",
    applyMap(field.key, rules),
    applyMap(field.value, rules),
  );
}

function itemWithTitle(title: string): Zotero.Item {
  return {
    getField: (field: string) =>
      field === "publicationTitle" ? title : "",
  } as Zotero.Item;
}

describe("journal field formatting", () => {
  it("resolves and maps SCIIF, SCI升级版, and 中国科技核心期刊", () => {
    const impactFactor = resolveField("sciif", "4.83");
    expect(impactFactor).toEqual({ key: "SCIIF", value: "4.83", rank: 2 });
    expect(mapField(impactFactor)).toBe("4.83");

    const upgraded = resolveField("sciUp", "工程技术2区");
    expect(upgraded).toEqual({
      key: "SCI升级版",
      value: "工程技术2区",
      rank: 2,
    });
    expect(mapField(upgraded)).toBe("2区");

    const core = resolveField("zhongguokejihexin", "中国科技核心期刊");
    expect(core).toEqual({ key: "中国科技核心期刊", value: "", rank: 1 });
    expect(mapField(core)).toBe("科核");
  });

  it("formats XR, warnings, EI, and core journals as requested", () => {
    expect(mapField(resolveField("xr", "医学1区"))).toBe("新1区");
    expect(mapField(resolveField("sciwarn", "医学"))).toBe("🚫");
    expect(mapField(resolveField("xrWarn", "医学"))).toBe("新🚫");
    expect(mapField(resolveField("eii", "EI"))).toBe("EI");
    expect(mapField(resolveField("zhongguokejihexin", "中国科技核心期刊"))).toBe("科核");
  });

  it("resolves all remaining fixed ranks and unknown fields", () => {
    expect(resolveField("sci", "Q1").rank).toBe(1);
    expect(resolveField("sci", "Q4").rank).toBe(4);
    expect(resolveField("ssci", "SSCI").rank).toBe(5);
    expect(resolveField("eii", "EI")).toEqual({
      key: "EI检索",
      value: "",
      rank: 2,
    });
    expect(resolveField("unknown", "A")).toEqual({
      key: "UNKNOWN",
      value: "A",
      rank: 0,
    });
  });

  it("builds ascending and descending sort keys with missing values last", () => {
    expect(buildSortKey({ sci: "Q1", sciif: "4.8" })).toBe(
      "001000.095200",
    );
    expect(buildSortKey({ sci: "Q2", sciif: "10" })).toBe(
      "002000.090000",
    );
    expect(buildSortKey({ sci: "Q1" })).toBe("001000.100000");
    expect(buildSortKey({ sci: "Q1", sciif: "bad" })).toBe(
      "001000.100000",
    );
  });

  it("uses the fixed Style palette", () => {
    expect(colorFor(0)).toBe(DEFAULT_COLOR);
    expect(colorFor()).toBe(DEFAULT_COLOR);
    expect(colorFor(1)).toBe(RANK_COLORS[0]);
    expect(colorFor(5)).toBe(RANK_COLORS[4]);
    expect(colorFor(6)).toBe(RANK_COLORS[4]);
  });
});

describe("journal map parser", () => {
  it("parses all nine default rules", () => {
    expect(parseMap(DEFAULT_MAP)).toHaveLength(9);
    expect(parseMap("/^a{1,2}$/=b, /^c$/=d")).toHaveLength(2);
  });

  it("preserves regex syntax and supports captures and empty replacements", () => {
    const rules = parseMap(
      String.raw`/^a{1,2}$/=b, /^[/]$/=slash, /^a\/b=c$/=escaped, /^(\d+)\.(\d)\d*$/=$1.$2, /^empty$/=`,
    );
    expect(rules).toHaveLength(5);
    expect(applyMap("aa", rules)).toBe("b");
    expect(applyMap("/", rules)).toBe("slash");
    expect(applyMap("a/b=c", rules)).toBe("escaped");
    expect(applyMap("4.83", rules)).toBe("4.8");
    expect(applyMap("empty", rules)).toBe("");
  });

  it("applies only the first matching rule and resets global regex state", () => {
    const rules = parseMap("/a/g=x, /a/=y");
    expect(applyMap("aa", rules)).toBe("xx");
    expect(applyMap("aa", rules)).toBe("xx");
  });

  it.each([
    "SCI=",
    "/a/q=x",
    "/abc=x",
    "/a/x",
    "/[/=x",
    "/a/=x, SCI=",
  ])("rejects an invalid rule with its position: %s", (map) => {
    expect(() => parseMap(map)).toThrow(/第 [12] 条规则无效/);
  });
});

describe("easyScholar requests and cache", () => {
  let preferences: Map<string, string>;
  let server: TestHttpServer | null;
  let journals: typeof JournalsModule;
  let stats: typeof StatsModule;
  let diskContents: string | null;

  async function startServer(handler: TestHttpHandler): Promise<void> {
    server = await startTestHttpServer(handler);
  }

  beforeEach(async () => {
    vi.resetModules();
    preferences = new Map([[prefix + "style.journal.apiKey", "secret-key"]]);
    server = null;
    diskContents = null;
    vi.stubGlobal("Zotero", {
      Prefs: {
        get: vi.fn((key: string) => preferences.get(key)),
        set: vi.fn((key: string, value: string) => preferences.set(key, value)),
      },
      HTTP: {
        request: vi.fn(
          async (
            method: string,
            url: string,
            options: Parameters<typeof mockZoteroHttpRequest>[2],
          ) => {
            if (!server) throw new Error("Test server is not running");
            const target = new URL(url);
            return mockZoteroHttpRequest(
              method,
              server.origin + target.pathname + target.search,
              options,
            );
          },
        ),
      },
      ItemTreeManager: { refreshColumns: vi.fn() },
      DataDirectory: { dir: "/data" },
    });
    vi.stubGlobal("ztoolkit", {
      log: vi.fn(),
      ItemTree: { refresh: vi.fn(async () => undefined) },
    });
    vi.stubGlobal("OS", {
      Path: { join: (...parts: string[]) => parts.join("/") },
    });
    Object.assign(Zotero, {
      File: {
        getContentsAsync: vi.fn(async () => {
          if (diskContents === null) throw new Error("No cache file");
          return diskContents;
        }),
        putContentsAsync: vi.fn(async (_path: string, contents: string) => {
          diskContents = contents;
        }),
        createDirectoryIfMissingAsync: vi.fn(async () => undefined),
      },
    });
    // Reload module-local cache and statistics state for isolated integration tests.
    journals = await import("../src/style/journals");
    stats = await import("../src/stats");
  });

  afterEach(async () => {
    await stats.flushStats();
    await server?.close();
    vi.clearAllTimers();
    vi.unstubAllGlobals();
  });

  it("records a local HTTP miss as one request, one success, and one not-found", async () => {
    await startServer((_request, response) => {
      response.end(
        JSON.stringify({
          data: {
            officialRank: { all: {} },
            customRank: { rank: [], rankInfo: [] },
          },
        }),
      );
    });
    const item = itemWithTitle("Not Indexed Journal");
    await expect(journals.refreshJournal(item, true)).resolves.toBe(0);
    expect(server?.requests).toHaveLength(1);
    expect(server?.requests[0].url).toContain("publicationName=Not%20Indexed%20Journal");
    expect(journals.getJournalData(item)).toEqual({});
    expect(server?.requests).toHaveLength(1);

    const operations = Object.values(stats.getStats().operations);
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      requests: 1,
      successes: 1,
      failures: 0,
      notFound: 1,
    });
    expect(Object.keys(stats.getStats().operations)[0]).not.toContain(
      "secret-key",
    );
  });

  it("merges official and custom ranks and deduplicates requests and updates", async () => {
    await startServer((_request, response) => {
      response.end(
        JSON.stringify({
          data: {
            officialRank: { all: { sci: "Q2" } },
            customRank: {
              rank: ["custom-id&&&2"],
              rankInfo: [
                {
                  uuid: "custom-id",
                  abbName: "sciUp",
                  twoRankText: "工程技术2区",
                },
              ],
            },
          },
        }),
      );
    });
    const item = itemWithTitle("Merged Journal");
    const [first, second] = await Promise.all([
      journals.refreshJournal(item, true),
      journals.refreshJournal(item, true),
    ]);
    expect([first, second]).toEqual([1, 1]);
    expect(server?.requests).toHaveLength(1);
    expect(journals.getJournalData(item)).toEqual({
      sci: "Q2",
      sciUp: "工程技术2区",
    });

    await expect(journals.refreshJournal(item, true)).resolves.toBe(1);
    expect(server?.requests).toHaveLength(2);
    await expect(
      journals.refreshJournals([item, itemWithTitle("Merged Journal")], true),
    ).resolves.toEqual({ success: 2, notFound: 0, failure: 0 });
    expect(server?.requests).toHaveLength(3);
  });

  it("uses a 30-day disk cache and refetches stale entries", async () => {
    const freshData: JournalData = { sci: "Q1" };
    diskContents = JSON.stringify({
      "Fresh Journal": { data: freshData, ts: Date.now() - 29 * 86400000 },
      "Stale Journal": { data: { sci: "Q4" }, ts: Date.now() - 31 * 86400000 },
    });
    await startServer((_request, response) => {
      response.end(
        JSON.stringify({
          data: {
            officialRank: { all: { sci: "Q3" } },
            customRank: { rank: [], rankInfo: [] },
          },
        }),
      );
    });

    await expect(journals.refreshJournal(itemWithTitle("Fresh Journal"))).resolves.toBe(1);
    expect(server?.requests).toHaveLength(0);
    await expect(journals.refreshJournal(itemWithTitle("Stale Journal"))).resolves.toBe(1);
    expect(server?.requests).toHaveLength(1);
    expect(journals.getJournalData(itemWithTitle("Stale Journal"))).toEqual({
      sci: "Q3",
    });
  });
});
