import { getPref } from "../utils/prefs";
import { beginRequest, finishRequest } from "../stats";
import { HttpRequestError, parseRetryAfter } from "../net/retry";
import { throwIfAborted, withCanceller } from "../net/abort";
import { translateText } from "../translate/client";

export const DEEPSEEK_BASE_URL = "https://api.deepseek.com";
export const DEEPSEEK_FILES_URL = `${DEEPSEEK_BASE_URL}/files`;
export const DEEPSEEK_MODEL = "deepseek-flash";

const MAX_FILE_BYTES = 100 * 1024 * 1024;

const SYSTEM_PROMPT =
  "你是一名严谨的学术翻译与文档排版引擎。你完整翻译文档，不总结、不省略、不添加原文没有的内容。";

const DOCUMENT_PROMPT = `请完整阅读随附 PDF，并将全文翻译成简体中文。严格遵循：
1. 按原文顺序翻译标题、作者信息、摘要、关键词、全部章节、表格、图注、致谢和参考文献；不得用“其余略”等方式省略。
2. 合并仅因 PDF 换行、分栏或分页造成的断行，恢复连贯自然段；保留真正的段落、章节层级、列表和表格结构。
3. 只输出 HTML 正文片段，不要输出 Markdown、井号标题、代码围栏、html/head/body 标签或解释性文字。
4. 使用 h2-h4、p、ul、ol、li、table、thead、tbody、tr、th、td、figure、figcaption、blockquote、sup、sub、strong、em、br、hr 标签。章节标题必须使用对应层级的 h2-h4。
5. 文内引用如 $ ^{[5]} $ 输出为 <sup>[5]</sup>；化学式和数学式用可读的 Unicode 与 sup/sub 标签表示，不保留 $、\\mathrm、\\mathbf、\\text 等 LaTeX 外壳。
6. 图、表和公式保持原编号。图片无法作为文件返回时，只用 figure 与 figcaption 保留并翻译图题，不得编造图片 URL、本地路径或 Base64 数据。
7. 保留专业术语、缩写、数值、单位、引用编号和参考文献条目，确保全文完整。`;

interface FileUploadPayload {
  id?: string;
}

function responseText(xhr: XMLHttpRequest): string {
  const response = xhr.response;
  return typeof response === "string" ? response : String(response ?? "");
}

function authorizationHeader(): string {
  const apiKey = getPref<string>("translate.apiKey")?.trim();
  if (!apiKey) throw new Error("请先在设置中配置 DeepSeek API Key");
  return `Bearer ${apiKey}`;
}

export function encodeDeepSeekMultipart(
  fileName: string,
  bytes: Uint8Array,
): { body: Uint8Array; contentType: string } {
  const boundary = `----BetterZoteroDeepSeek${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  const encoder = new TextEncoder();
  const safeFileName = fileName.replace(/[\\"]/g, "\\$&").replace(/[\r\n]/g, "_");
  // DeepSeek requires purpose to precede the file part for document parsing.
  const prefix = encoder.encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nrich_layout_recognition\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="expires_after[anchor]"\r\n\r\ncreated_at\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="expires_after[seconds]"\r\n\r\n86400\r\n` +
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

export async function uploadDeepSeekPdf(
  attachment: Zotero.Item,
  signal?: AbortSignal,
  endpoint = DEEPSEEK_FILES_URL,
): Promise<string> {
  throwIfAborted(signal);
  const path = await attachment.getFilePathAsync();
  throwIfAborted(signal);
  if (!path) throw new Error("找不到当前 PDF 文件");
  const binary = await Zotero.File.getBinaryContentsAsync(path);
  throwIfAborted(signal);
  if (binary.length > MAX_FILE_BYTES) {
    throw new Error("PDF 超过 DeepSeek 100 MiB 文件上限");
  }
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0) & 0xff);
  const multipart = encodeDeepSeekMultipart(
    attachment.attachmentFilename || "document.pdf",
    bytes,
  );
  const requestId = beginRequest({
    service: "deepseek",
    operation: "documentUpload",
    endpoint,
    model: DEEPSEEK_MODEL,
    purpose: "fulltext",
  });

  try {
    const xhr = await withCanceller(signal, (cancellerReceiver) =>
      Zotero.HTTP.request("POST", endpoint, {
        headers: {
          Authorization: authorizationHeader(),
          "Content-Type": multipart.contentType,
        },
        body: multipart.body,
        responseType: "text",
        // Upload and server-side parsing can each take up to 120 seconds.
        timeout: 300000,
        successCodes: false,
        errorDelayIntervals: [],
        cancellerReceiver,
      }),
    );
    const raw = responseText(xhr);
    if (xhr.status < 200 || xhr.status >= 300) {
      throw new HttpRequestError(
        `DeepSeek 文件解析失败：${xhr.status} ${raw.slice(0, 500)}`,
        {
          status: xhr.status,
          responseText: raw,
          retryAfterMs: parseRetryAfter(xhr.getResponseHeader("Retry-After")),
        },
      );
    }
    const payload = JSON.parse(raw) as FileUploadPayload | null;
    if (!payload?.id) throw new Error("DeepSeek 文件上传未返回 file_id");
    finishRequest(requestId, "success");
    return payload.id;
  } catch (error) {
    finishRequest(requestId, "failure");
    throw error;
  }
}

export async function translateDeepSeekDocument(
  fileId: string,
  onDelta?: (text: string) => void,
  signal?: AbortSignal,
  endpoint = DEEPSEEK_BASE_URL,
): Promise<string> {
  const result = await translateText({
    system: SYSTEM_PROMPT,
    user: DOCUMENT_PROMPT,
    stream: true,
    onDelta,
    purpose: "fulltext",
    signal,
    fileId,
    endpoint,
    model: DEEPSEEK_MODEL,
    timeout: 900000,
    maxTokens: 131072,
  });
  return result.text;
}
