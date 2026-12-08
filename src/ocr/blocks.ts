export interface Block {
  kind: "text" | "table" | "image";
  page: number;
  text?: string;
  sourceText?: string;
  error?: string;
  md?: string;
  dataUrl?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function parseMarkdown(
  markdown: string,
  images: Record<string, string>,
  page: number,
): Block[] {
  const blocks: Block[] = [];
  let textLines: string[] = [];
  let tableLines: string[] = [];

  const flushText = () => {
    const text = textLines.join("\n").trim();
    if (text) blocks.push({ kind: "text", page, text, sourceText: text });
    textLines = [];
  };
  const flushTable = () => {
    const md = tableLines.join("\n").trim();
    if (md) blocks.push({ kind: "table", page, md });
    tableLines = [];
  };
  const flushAll = () => {
    flushText();
    flushTable();
  };

  for (const line of markdown.split(/\r?\n/)) {
    const image = /^\s*!\[[^\]]*\]\(([^\s)]+)(?:\s+[^)]*)?\)\s*$/.exec(line);
    if (image) {
      flushAll();
      blocks.push({
        kind: "image",
        page,
        dataUrl: images[image[1]] ?? images[decodeURIComponent(image[1])] ?? image[1],
      });
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushText();
      tableLines.push(line);
      continue;
    }
    flushTable();
    if (!line.trim()) {
      flushText();
    } else {
      textLines.push(line);
    }
  }
  flushAll();
  return blocks;
}

export function parseDocument(jsonl: string): Block[] {
  const blocks: Block[] = [];
  let page = 0;

  for (const [lineIndex, rawLine] of jsonl.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      throw new Error(`OCR JSONL 第 ${lineIndex + 1} 行解析失败`);
    }
    const result = asRecord(asRecord(parsed)?.result);
    const layouts = result?.layoutParsingResults;
    if (!Array.isArray(layouts)) continue;

    for (const layout of layouts) {
      const markdown = asRecord(asRecord(layout)?.markdown);
      if (typeof markdown?.text !== "string") continue;
      const images: Record<string, string> = {};
      const rawImages = asRecord(markdown.images);
      for (const [path, url] of Object.entries(rawImages ?? {})) {
        if (typeof url === "string") images[path] = url;
      }
      page += 1;
      blocks.push(...parseMarkdown(markdown.text, images, page));
    }
  }
  return blocks;
}
