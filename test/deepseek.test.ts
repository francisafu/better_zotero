import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  translateText: vi.fn(),
}));

vi.mock("../src/translate/client", () => ({
  translateText: mocks.translateText,
}));

import {
  DEEPSEEK_BASE_URL,
  DEEPSEEK_MODEL,
  translateDeepSeekDocument,
  uploadDeepSeekPdf,
} from "../src/ocr/deepseek";

const preferences = new Map<string, string>();

beforeEach(() => {
  vi.clearAllMocks();
  preferences.clear();
  preferences.set("extensions.zotero.betterzotero.translate.apiKey", "secret-key");
  vi.stubGlobal("Zotero", {
    Prefs: {
      get: (key: string) => preferences.get(key),
      set: (key: string, value: string) => preferences.set(key, value),
    },
    File: {
      getBinaryContentsAsync: vi.fn(async () => "%PDF-test"),
    },
    HTTP: {
      request: vi.fn(async () => ({
        status: 200,
        response: JSON.stringify({ id: "file-api-test" }),
        getResponseHeader: vi.fn(() => null),
      })),
    },
  });
  mocks.translateText.mockResolvedValue({ text: "<p>译文</p>", usage: null });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function pdfAttachment(): Zotero.Item {
  return {
    attachmentFilename: "paper.pdf",
    getFilePathAsync: vi.fn(async () => "/storage/paper.pdf"),
  } as unknown as Zotero.Item;
}

describe("DeepSeek document upload", () => {
  it("uploads rich-layout PDF with purpose before the file part", async () => {
    await expect(uploadDeepSeekPdf(pdfAttachment())).resolves.toBe("file-api-test");

    const [method, url, options] = vi.mocked(Zotero.HTTP.request).mock.calls[0];
    expect(method).toBe("POST");
    expect(url).toBe("https://api.deepseek.com/files");
    expect(options?.headers).toMatchObject({
      Authorization: "Bearer secret-key",
    });
    expect(options?.timeout).toBe(300000);
    const body = new TextDecoder().decode(options?.body as Uint8Array);
    expect(body.indexOf('name="purpose"')).toBeLessThan(body.indexOf('name="file"'));
    expect(body).toContain("rich_layout_recognition");
    expect(body).toContain('name="expires_after[anchor]"');
    expect(body).toContain('name="expires_after[seconds]"');
    expect(body).toContain("86400");
    expect(body).toContain('filename="paper.pdf"');
    expect(body).toContain("%PDF-test");
  });

  it("requires the DeepSeek API key before uploading", async () => {
    preferences.set("extensions.zotero.betterzotero.translate.apiKey", "");
    await expect(uploadDeepSeekPdf(pdfAttachment())).rejects.toThrow("DeepSeek API Key");
    expect(Zotero.HTTP.request).not.toHaveBeenCalled();
  });
});

describe("DeepSeek full-document translation", () => {
  it("uses deepseek-flash with a file block and long-output options", async () => {
    const deltas: string[] = [];
    mocks.translateText.mockImplementation(async (options) => {
      options.onDelta?.("译");
      return { text: "<p>译文</p>", usage: null };
    });

    await expect(
      translateDeepSeekDocument("file-api-test", (delta) => deltas.push(delta)),
    ).resolves.toBe("<p>译文</p>");

    expect(deltas).toEqual(["译"]);
    expect(mocks.translateText).toHaveBeenCalledWith(
      expect.objectContaining({
        fileId: "file-api-test",
        endpoint: DEEPSEEK_BASE_URL,
        model: DEEPSEEK_MODEL,
        stream: true,
        purpose: "fulltext",
        timeout: 900000,
        maxTokens: 131072,
      }),
    );
    expect(mocks.translateText.mock.calls[0][0].user).toContain("不得用“其余略”");
  });
});
