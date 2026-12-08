import type { Block } from "./blocks";

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function tableCells(line: string): string[] {
  let value = line.trim();
  if (value.startsWith("|")) value = value.slice(1);
  if (value.endsWith("|")) value = value.slice(0, -1);
  return value.split("|").map((cell) => cell.trim());
}

function isSeparator(line: string): boolean {
  return (
    line.includes("-") &&
    tableCells(line).every((cell) => /^:?-+:?$/.test(cell.replace(/\s/g, "")))
  );
}

export function markdownTableToHtml(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const output: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }
    if (!line.includes("|")) {
      output.push(`<p>${escapeHtml(line)}</p>`);
      index += 1;
      continue;
    }

    const header = tableCells(line);
    index += 1;
    if (index < lines.length && lines[index].includes("|") && isSeparator(lines[index])) {
      index += 1;
    }
    const rows: string[][] = [];
    while (index < lines.length && lines[index].includes("|")) {
      if (lines[index].trim()) rows.push(tableCells(lines[index]));
      index += 1;
    }

    output.push(
      "<table><thead><tr>" +
        header.map((cell) => `<th>${escapeHtml(cell)}</th>`).join("") +
        "</tr></thead><tbody>" +
        rows
          .map(
            (row) =>
              "<tr>" + row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("") + "</tr>",
          )
          .join("") +
        "</tbody></table>",
    );
  }

  return output.join("");
}

export function buildBodyHtml(blocks: Block[]): string {
  const pages = new Map<number, Block[]>();
  for (const block of blocks) {
    const page = pages.get(block.page);
    if (page) page.push(block);
    else pages.set(block.page, [block]);
  }

  let html = "";
  for (const [pageNumber, pageBlocks] of pages) {
    html += `<section class="page" data-page="${pageNumber}"><h2>第 ${pageNumber} 页</h2>`;
    for (const block of pageBlocks) {
      if (block.kind === "text") {
        html += `<p>${escapeHtml(block.text ?? "").replace(/\n/g, "<br>")}</p>`;
      } else if (block.kind === "table") {
        html += markdownTableToHtml(block.md ?? "");
      } else if (block.dataUrl) {
        html += `<img src="${escapeHtml(block.dataUrl)}" alt="">`;
      } else {
        html += '<p class="err">[图片加载失败]</p>';
      }
    }
    html += "</section>";
  }
  return html;
}

export function buildDocumentHtml(blocks: Block[], title: string): string {
  return (
    "<!doctype html><html><head><meta charset=\"utf-8\"><title>" +
    escapeHtml(title) +
    "</title><style>" +
    'body{max-width:820px;margin:0 auto;padding:24px;font-family:Georgia,"Songti SC","Noto Serif CJK SC",serif;line-height:1.7;font-size:16px}' +
    "h1{font-size:1.4em}" +
    "section.page{border-bottom:1px dashed #bbb;padding:20px 0}" +
    "p{margin:0 0 .6em}" +
    "table{border-collapse:collapse;width:100%;margin:.6em 0}" +
    "td,th{border:1px solid #bbb;padding:4px 6px}" +
    "img{max-width:100%}" +
    "</style></head><body><h1>" +
    escapeHtml(title) +
    "</h1>" +
    buildBodyHtml(blocks) +
    "</body></html>"
  );
}
