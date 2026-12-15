import {
  formatInlineHtml,
  inlineMarkup,
  markdownTableToHtml,
} from "./assemble";

function joinParagraphLines(lines: string[]): string {
  return lines.reduce((result, line, index) => {
    const value = line.trim();
    if (index === 0) return value;
    const previous = result.at(-1) ?? "";
    const next = value[0] ?? "";
    const needsSpace = !/[\u3400-\u9fff，。；：、）】]/.test(previous) &&
      !/[\u3400-\u9fff（【]/.test(next);
    return result + (needsSpace ? " " : "") + value;
  }, "");
}

function isTableStart(lines: string[], index: number): boolean {
  return index + 1 < lines.length &&
    lines[index].includes("|") &&
    /^\s*\|?\s*:?-+/.test(lines[index + 1]);
}

export function markdownDocumentToHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const output: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const heading = /^\s*(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      output.push(`<h${level}>${inlineMarkup(heading[2])}</h${level}>`);
      index += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      const table: string[] = [line, lines[index + 1]];
      index += 2;
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        table.push(lines[index]);
        index += 1;
      }
      output.push(markdownTableToHtml(table.join("\n")));
      continue;
    }

    const unordered = /^\s*[-*+]\s+(.+)$/.exec(line);
    const ordered = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (unordered || ordered) {
      const tag = unordered ? "ul" : "ol";
      const pattern = unordered ? /^\s*[-*+]\s+(.+)$/ : /^\s*\d+[.)]\s+(.+)$/;
      const items: string[] = [];
      while (index < lines.length) {
        const item = pattern.exec(lines[index]);
        if (!item) break;
        items.push(`<li>${inlineMarkup(item[1])}</li>`);
        index += 1;
      }
      output.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }

    const paragraph: string[] = [line];
    index += 1;
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^\s*#{1,6}\s+/.test(lines[index]) &&
      !/^\s*[-*+]\s+/.test(lines[index]) &&
      !/^\s*\d+[.)]\s+/.test(lines[index]) &&
      !isTableStart(lines, index)
    ) {
      paragraph.push(lines[index]);
      index += 1;
    }
    output.push(`<p>${inlineMarkup(joinParagraphLines(paragraph))}</p>`);
  }
  return output.join("");
}

export function prepareDeepSeekHtml(input: string): string {
  let value = input.trim();
  value = value
    .replace(/^```(?:html|markdown|md)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const body = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(value);
  if (body) value = body[1];

  if (!/<(?:h[1-6]|p|ul|ol|table|figure|blockquote)\b/i.test(value)) {
    return markdownDocumentToHtml(value);
  }

  return value
    .replace(
      /<p(?:\s[^>]*)?>\s*(#{1,6})\s+([\s\S]*?)<\/p>/gi,
      (_match, hashes: string, content: string) =>
        `<h${hashes.length}>${content.trim()}</h${hashes.length}>`,
    )
    .replace(/>([^<]+)</g, (_match, text: string) => `>${formatInlineHtml(text)}<`);
}

const ALLOWED_TAGS = new Set([
  "H1", "H2", "H3", "H4", "H5", "H6", "P", "UL", "OL", "LI",
  "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "FIGURE",
  "FIGCAPTION", "BLOCKQUOTE", "SUP", "SUB", "STRONG", "EM", "B", "I",
  "BR", "HR", "DIV", "SPAN",
]);
const REMOVED_WITH_CONTENT = "script,style,iframe,object,embed,link,meta,img,picture,video,audio,source,svg,math";

export function sanitizeDeepSeekHtml(input: string, doc: Document): string {
  const container = doc.createElement("div");
  container.innerHTML = prepareDeepSeekHtml(input);
  container.querySelectorAll<HTMLElement>(REMOVED_WITH_CONTENT).forEach((element) => element.remove());

  const elements = Array.from(container.querySelectorAll("*")) as unknown as HTMLElement[];
  for (const element of elements) {
    if (!container.contains(element)) continue;
    if (!ALLOWED_TAGS.has(element.tagName)) {
      const children = Array.from(element.childNodes).filter(
        (node): node is Node => node !== null,
      );
      element.replaceWith(...children);
      continue;
    }
    for (const attribute of Array.from(element.attributes)) {
      const keepSpan = (element.tagName === "TD" || element.tagName === "TH") &&
        (attribute.name === "colspan" || attribute.name === "rowspan") &&
        /^\d+$/.test(attribute.value);
      if (!keepSpan) element.removeAttribute(attribute.name);
    }
  }
  return container.innerHTML.trim();
}
