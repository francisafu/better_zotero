import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDocument, type Block } from "../src/ocr/blocks";
import {
  buildBodyHtml,
  buildDocumentHtml,
  markdownTableToHtml,
} from "../src/ocr/assemble";
import {
  mockZoteroHttpRequest,
  startTestHttpServer,
  type TestHttpHandler,
  type TestHttpServer,
} from "./helpers/http-server";
import type * as StatsModule from "../src/stats";
import type * as PaddleModule from "../src/ocr/paddleocr";
import type * as ImagesModule from "../src/ocr/images";

const fixture = readFileSync(new URL("./fixtures/paddleocr.jsonl", import.meta.url), "utf8");
const prefix = "extensions.zotero.betterzotero.";
let preferences: Map<string, string | boolean>;
let server: TestHttpServer | null = null;
let statsModule: typeof StatsModule;
let paddleModule: typeof PaddleModule;
let imagesModule: typeof ImagesModule;

async function startServer(handler: TestHttpHandler): Promise<TestHttpServer> {
  server = await startTestHttpServer(handler);
  return server;
}

function json(
  response: {
    writeHead(status: number, headers: Record<string, string>): void;
    end(body: string): void;
  },
  value: unknown,
  status = 200,
): void {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(value));
}

function operation(name: string) {
  const entries = Object.entries(statsModule.getStats().operations).filter(
    ([key]) => JSON.parse(key)[1] === name,
  );
  return {
    requests: entries.reduce((sum, [, item]) => sum + item.requests, 0),
    successes: entries.reduce((sum, [, item]) => sum + item.successes, 0),
    failures: entries.reduce((sum, [, item]) => sum + item.failures, 0),
  };
}

function pdfAttachment(): Zotero.Item {
  return {
    attachmentFilename: "paper.pdf",
    getFilePathAsync: async () => "/virtual/paper.pdf",
  } as unknown as Zotero.Item;
}

beforeEach(async () => {
  vi.resetModules();
  preferences = new Map([[prefix + "ocr.token", "official-token"]]);
  vi.stubGlobal("Zotero", {
    Prefs: {
      get: (key: string) => preferences.get(key),
      set: (key: string, value: string | boolean) => preferences.set(key, value),
    },
    HTTP: { request: mockZoteroHttpRequest },
  });
  vi.stubGlobal("IOUtils", {
    read: vi.fn(async () => new Uint8Array([0x25, 0x50, 0x44, 0x46])),
  });
  statsModule = await import("../src/stats");
  paddleModule = await import("../src/ocr/paddleocr");
  imagesModule = await import("../src/ocr/images");
  statsModule.resetStats();
});

afterEach(async () => {
  await server?.close();
  server = null;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("PaddleOCR JSONL and HTML", () => {
  it("parses the two-page official JSONL fixture into four ordered blocks", () => {
    const blocks = parseDocument(fixture);
    expect(blocks).toHaveLength(4);
    expect(blocks.map((block) => [block.kind, block.page])).toEqual([
      ["text", 1],
      ["table", 1],
      ["text", 2],
      ["image", 2],
    ]);
    expect(blocks[0]).toMatchObject({
      text: "First line\nSecond line",
      sourceText: "First line\nSecond line",
    });
    expect(blocks[1].md).toContain("|Alpha|2|");
    expect(blocks[2].text).toBe("Page two text");
    expect(blocks[3].dataUrl).toBe("https://example.com/figure.png");
  });

  it("reports malformed JSONL lines", () => {
    expect(() => parseDocument("not json")).toThrow("OCR JSONL 第 1 行解析失败");
  });

  it("renders Markdown tables and escapes cells", () => {
    const html = markdownTableToHtml("|a|b|\n|-|-|\n|1|2|\n<x>");
    expect(html).toContain("<th>a</th>");
    expect(html).toContain("<td>2</td>");
    expect(html).toContain("<p>&lt;x&gt;</p>");
  });

  it("renders only translations in panel and document HTML", () => {
    const blocks: Block[] = [{
      kind: "text",
      page: 1,
      sourceText: "DO NOT RENDER THIS SOURCE",
      text: "译文甲 <安全>",
    }];
    const body = buildBodyHtml(blocks);
    const document = buildDocumentHtml(blocks, "译文 <文档>");
    for (const html of [body, document]) {
      expect(html).toContain("译文甲 &lt;安全&gt;");
      expect(html).not.toContain("DO NOT RENDER THIS SOURCE");
      expect(html).not.toContain("<details>");
      expect(html).not.toContain("原文");
    }
    expect(document).toContain("<title>译文 &lt;文档&gt;</title>");
  });
});

describe("PaddleOCR official jobs API and statistics", () => {
  it("counts one submit, two queries, one JSONL and two images as six requests", async () => {
    let queryCount = 0;
    let submitBody = "";
    const local = await startServer((request, response) => {
      const path = new URL(request.url, "http://local").pathname;
      if (path === "/api/v2/ocr/jobs" && request.method === "POST") {
        expect(request.headers.authorization).toBe("bearer official-token");
        expect(request.headers["content-type"]).toMatch(/^multipart\/form-data; boundary=/);
        submitBody = request.body;
        json(response, { data: { jobId: "job-1" } });
      } else if (path === "/api/v2/ocr/jobs/job-1") {
        expect(request.method).toBe("GET");
        expect(request.headers.authorization).toBe("bearer official-token");
        queryCount += 1;
        json(response, {
          data: queryCount === 1
            ? { state: "running", extractProgress: { totalPages: 2, extractedPages: 1 } }
            : {
                state: "done",
                resultUrl: { jsonUrl: local.origin + "/result.jsonl?signature=private" },
              },
        });
      } else if (path === "/result.jsonl") {
        response.writeHead(200, { "Content-Type": "application/x-ndjson" });
        response.end(fixture);
      } else if (path === "/image-1.png" || path === "/image-2.png") {
        response.writeHead(200, { "Content-Type": "image/png" });
        response.end(Buffer.from(path === "/image-1.png" ? [1, 2, 3] : [4, 5, 6]));
      } else {
        json(response, { error: "not found" }, 404);
      }
    });

    await expect(
      paddleModule.runOcr(pdfAttachment(), { jobUrl: local.origin + "/api/v2/ocr/jobs" }),
    ).resolves.toBe(fixture);
    const images: Block[] = [
      { kind: "image", page: 1, dataUrl: local.origin + "/image-1.png" },
      { kind: "image", page: 1, dataUrl: local.origin + "/image-2.png" },
    ];
    await imagesModule.downloadImages(images);

    const stats = statsModule.getStats();
    const total = Object.values(stats.operations).reduce((sum, item) => sum + item.requests, 0);
    expect(total).toBe(6);
    expect(operation("token").requests).toBe(0);
    expect(operation("submit").requests).toBe(1);
    expect(operation("query").requests).toBe(2);
    expect(operation("resultDownload").requests).toBe(1);
    expect(operation("imageDownload").requests).toBe(2);
    expect(images.every((block) => block.dataUrl?.startsWith("data:image/png;base64,"))).toBe(true);
    expect(submitBody).toContain('name="model"');
    expect(submitBody).toContain("PaddleOCR-VL-1.8");
    expect(submitBody).toContain('name="optionalPayload"');
    expect(submitBody).toContain('"useChartRecognition":false');
    expect(submitBody).toContain('filename="paper.pdf"');
    expect(JSON.stringify(stats)).not.toContain("signature=private");
    expect(JSON.stringify(stats)).not.toContain("official-token");
  }, 10000);

  it("retries a failed submission as another submit request", async () => {
    let submissions = 0;
    const local = await startServer((_request, response) => {
      submissions += 1;
      if (submissions === 1) json(response, { error: "temporary" }, 500);
      else json(response, { data: { jobId: "job-after-retry" } });
    });

    await expect(
      paddleModule.submit("paper.pdf", new Uint8Array([1, 2, 3]), local.origin + "/submit"),
    ).resolves.toBe("job-after-retry");
    expect(operation("submit")).toMatchObject({ requests: 2, successes: 1, failures: 1 });
  });

  it("continues polling through 500, 500, then done and counts all three queries", async () => {
    let queries = 0;
    const ticks: string[] = [];
    const local = await startServer((_request, response) => {
      queries += 1;
      if (queries < 3) {
        json(response, { error: "temporary" }, 500);
        return;
      }
      json(response, {
        data: { state: "done", resultUrl: { jsonUrl: local.origin + "/result.jsonl" } },
      });
    });

    await expect(
      paddleModule.poll("job", (status) => ticks.push(status), {
        jobUrl: local.origin + "/jobs",
        intervalMs: 1,
        timeoutMs: 1000,
      }),
    ).resolves.toMatchObject({ jsonUrl: local.origin + "/result.jsonl" });
    expect(operation("query")).toMatchObject({ requests: 3, successes: 1, failures: 2 });
    expect(ticks).toEqual(["done"]);
  });

  it("stops polling immediately on a non-retryable HTTP status", async () => {
    const local = await startServer((_request, response) => {
      json(response, { error: "unauthorized" }, 401);
    });
    await expect(
      paddleModule.poll("job", undefined, {
        jobUrl: local.origin + "/jobs",
        intervalMs: 1,
        timeoutMs: 1000,
      }),
    ).rejects.toThrow("PaddleOCR 请求失败：401");
    expect(local.requests).toHaveLength(1);
    expect(operation("query")).toMatchObject({ requests: 1, successes: 0, failures: 1 });
  });

  it("rejects a raw PDF above 50MB before making HTTP requests", async () => {
    vi.stubGlobal("IOUtils", {
      read: vi.fn(async () => ({ length: 50 * 1024 * 1024 + 1 }) as Uint8Array),
    });
    await expect(paddleModule.runOcr(pdfAttachment())).rejects.toThrow("PDF 超过 50MB");
    expect(statsModule.getStats().operations).toEqual({});
  });

  it("does not submit when the official token is missing", async () => {
    preferences.set(prefix + "ocr.token", "");
    await expect(paddleModule.runOcr(pdfAttachment())).rejects.toThrow("PaddleOCR Token");
    expect(statsModule.getStats().operations).toEqual({});
  });
});
