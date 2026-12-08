import type { Block } from "./blocks";
import { bytesToBase64 } from "../utils/base64";
import { beginRequest, finishRequest } from "../stats";
import { HttpRequestError, parseRetryAfter, withRetry } from "../net/retry";

async function downloadImage(block: Block): Promise<void> {
  const url = block.dataUrl;
  if (!url) return;
  try {
    block.dataUrl = await withRetry(async () => {
      const requestId = beginRequest({
        service: "paddleocr",
        operation: "imageDownload",
        endpoint: url,
      });
      try {
        const response = await fetch(url);
        if (!response.ok) {
          const responseText = await response.text();
          throw new HttpRequestError(
            `OCR 图片下载失败：${response.status} ${responseText.slice(0, 500)}`,
            {
              status: response.status,
              responseText,
              retryAfterMs: parseRetryAfter(response.headers.get("Retry-After")),
            },
          );
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        const contentType = response.headers.get("Content-Type") || "image/png";
        finishRequest(requestId, "success");
        return `data:${contentType};base64,${bytesToBase64(bytes)}`;
      } catch (error) {
        finishRequest(requestId, "failure");
        throw error;
      }
    });
  } catch {
    block.dataUrl = "";
  }
}

export async function downloadImages(blocks: Block[]): Promise<void> {
  await Promise.all(
    blocks
      .filter((block) => block.kind === "image" && Boolean(block.dataUrl))
      .map(downloadImage),
  );
}
