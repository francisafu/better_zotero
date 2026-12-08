import { getPref } from "../utils/prefs";
import { beginRequest, finishRequest } from "../stats";
import { HttpRequestError, isRetryableError, parseRetryAfter, withRetry } from "../net/retry";

export const JOB_URL = "https://paddleocr.aistudio-app.com/api/v2/ocr/jobs";
export const MODEL = "PaddleOCR-VL-1.8";

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const POLL_INTERVAL_MS = 5000;
const POLL_TIMEOUT_MS = 600000;

export interface OcrEndpoints {
  jobUrl?: string;
}

export interface PollOptions extends OcrEndpoints {
  intervalMs?: number;
  timeoutMs?: number;
}

interface JobResult {
  jsonUrl: string;
}

interface RequestOptions {
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  timeout?: number;
}

class OcrTaskFailedError extends Error {}

function responseText(xhr: XMLHttpRequest): string {
  const response = xhr.response;
  return typeof response === "string" ? response : String(response ?? "");
}

function authorizationHeader(): string {
  const token = getPref<string>("ocr.token")?.trim();
  if (!token) throw new Error("请先在设置中配置 PaddleOCR Token");
  return `bearer ${token}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

async function requestJob<T>(
  method: "GET" | "POST",
  operation: "submit" | "query",
  url: string,
  options: RequestOptions,
  parse: (payload: unknown) => T,
): Promise<T> {
  const requestId = beginRequest({ service: "paddleocr", operation, endpoint: url });
  try {
    const xhr = await Zotero.HTTP.request(method, url, {
      headers: options.headers,
      body: options.body,
      responseType: "text",
      timeout: options.timeout ?? 120000,
      successCodes: false,
      errorDelayIntervals: [],
    });
    const raw = responseText(xhr);
    if (xhr.status < 200 || xhr.status >= 300) {
      throw new HttpRequestError(
        `PaddleOCR 请求失败：${xhr.status} ${raw.slice(0, 500)}`,
        {
          status: xhr.status,
          responseText: raw,
          retryAfterMs: parseRetryAfter(xhr.getResponseHeader("Retry-After")),
        },
      );
    }
    const value = parse(JSON.parse(raw) as unknown);
    finishRequest(requestId, "success");
    return value;
  } catch (error) {
    finishRequest(requestId, "failure");
    throw error;
  }
}

function encodeMultipart(
  fileName: string,
  bytes: Uint8Array,
): { body: Uint8Array; contentType: string } {
  const boundary = `----BetterZotero${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const encoder = new TextEncoder();
  const optionalPayload = JSON.stringify({
    useDocOrientationClassify: false,
    useDocUnwarping: false,
    useChartRecognition: false,
  });
  const safeFileName = fileName.replace(/[\\"]/g, "\\$&").replace(/[\r\n]/g, "_");
  const prefix = encoder.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${MODEL}\r\n` +
    `--${boundary}\r\nContent-Disposition: form-data; name="optionalPayload"\r\n\r\n${optionalPayload}\r\n` +
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeFileName}"\r\n` +
    "Content-Type: application/pdf\r\n\r\n",
  );
  const suffix = encoder.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(prefix.length + bytes.length + suffix.length);
  body.set(prefix);
  body.set(bytes, prefix.length);
  body.set(suffix, prefix.length + bytes.length);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

export async function submit(
  fileName: string,
  bytes: Uint8Array,
  jobUrl = JOB_URL,
): Promise<string> {
  const multipart = encodeMultipart(fileName, bytes);
  return withRetry(() => requestJob(
    "POST",
    "submit",
    jobUrl,
    {
      headers: {
        Authorization: authorizationHeader(),
        "Content-Type": multipart.contentType,
      },
      body: multipart.body,
      timeout: 180000,
    },
    (payload) => {
      const data = asRecord(asRecord(payload)?.data);
      if (typeof data?.jobId !== "string" || !data.jobId) {
        throw new Error("OCR 提交未返回 jobId");
      }
      return data.jobId;
    },
  ));
}

export async function poll(
  jobId: string,
  onTick?: (status: string) => void,
  options: PollOptions = {},
): Promise<JobResult> {
  const url = `${(options.jobUrl ?? JOB_URL).replace(/\/+$/, "")}/${encodeURIComponent(jobId)}`;
  const intervalMs = options.intervalMs ?? POLL_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? POLL_TIMEOUT_MS;
  const startedAt = Date.now();

  for (;;) {
    try {
      const result = await requestJob(
        "GET",
        "query",
        url,
        { headers: { Authorization: authorizationHeader() }, timeout: 60000 },
        (payload): JobResult & { state: string } => {
          const data = asRecord(asRecord(payload)?.data);
          const state = data?.state;
          if (!data || typeof state !== "string") throw new Error("OCR 查询未返回状态");
          if (state === "failed") {
            throw new OcrTaskFailedError(
              typeof data.errorMsg === "string" ? data.errorMsg : "OCR 解析失败",
            );
          }
          if (state === "done") {
            const resultUrl = asRecord(data.resultUrl);
            if (typeof resultUrl?.jsonUrl !== "string" || !resultUrl.jsonUrl) {
              throw new Error("OCR 查询未返回 JSONL 下载地址");
            }
            return { state, jsonUrl: resultUrl.jsonUrl };
          }
          return { state, jsonUrl: "" };
        },
      );
      onTick?.(result.state);
      if (result.state === "done") return { jsonUrl: result.jsonUrl };
    } catch (error) {
      if (
        error instanceof OcrTaskFailedError ||
        (error instanceof HttpRequestError && !isRetryableError(error))
      ) {
        throw error;
      }
    }

    const elapsed = Date.now() - startedAt;
    if (elapsed >= timeoutMs) throw new Error("OCR 解析超时");
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, Math.min(intervalMs, timeoutMs - elapsed));
    await promise;
  }
}

async function downloadResult(url: string): Promise<string> {
  return withRetry(async () => {
    const requestId = beginRequest({
      service: "paddleocr",
      operation: "resultDownload",
      endpoint: url,
    });
    try {
      const xhr = await Zotero.HTTP.request("GET", url, {
        responseType: "text",
        timeout: 120000,
        successCodes: false,
        errorDelayIntervals: [],
      });
      const raw = responseText(xhr);
      if (xhr.status < 200 || xhr.status >= 300) {
        throw new HttpRequestError(
          `OCR 结果下载失败：${xhr.status} ${raw.slice(0, 500)}`,
          {
            status: xhr.status,
            responseText: raw,
            retryAfterMs: parseRetryAfter(xhr.getResponseHeader("Retry-After")),
          },
        );
      }
      finishRequest(requestId, "success");
      return raw;
    } catch (error) {
      finishRequest(requestId, "failure");
      throw error;
    }
  });
}

export async function runOcr(
  attachment: Zotero.Item,
  endpoints: OcrEndpoints = {},
): Promise<string> {
  const path = await attachment.getFilePathAsync();
  if (!path) throw new Error("找不到当前 PDF 文件");
  const bytes = await IOUtils.read(path);
  if (bytes.length > MAX_FILE_BYTES) {
    throw new Error("PDF 超过 50MB，无法上传 OCR");
  }

  const jobId = await submit(
    attachment.attachmentFilename || "document.pdf",
    bytes,
    endpoints.jobUrl,
  );
  const result = await poll(jobId, undefined, { jobUrl: endpoints.jobUrl });
  return downloadResult(result.jsonUrl);
}
