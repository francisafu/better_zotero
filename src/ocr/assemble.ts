export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

// Input is already HTML-escaped. Only generate a small fixed set of inline tags.
export function formatInlineHtml(text: string): string {
  return text
    .replace(/\$\s*\^\s*\{\s*([^{}$]+?)\s*\}\s*\$/g, "<sup>$1</sup>")
    .replace(/\$\s*_\s*\{\s*([^{}$]+?)\s*\}\s*\$/g, "<sub>$1</sub>")
    .replace(/\$([^$\r\n]+)\$/g, "$1")
    .replace(/\\(?:pm)\b/g, "±")
    .replace(/\\(?:times)\b/g, "×")
    .replace(/\\(?:leq|le)\b/g, "≤")
    .replace(/\\(?:geq|ge)\b/g, "≥")
    .replace(/\\(?:alpha)\b/g, "α")
    .replace(/\\(?:beta)\b/g, "β")
    .replace(/\\(?:gamma)\b/g, "γ")
    .replace(/\\(?:mu)\b/g, "μ")
    .replace(/\\(?:left|right)\b/g, "")
    .replace(/\\(?:mathrm|mathbf|mathit|text)\{([^{}]*)\}/g, "$1")
    .replace(/\^\s*\{\s*([^{}]+?)\s*\}/g, "<sup>$1</sup>")
    .replace(/_\s*\{\s*([^{}]+?)\s*\}/g, "<sub>$1</sub>");
}

export function inlineMarkup(text: string): string {
  return formatInlineHtml(escapeHtml(text));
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
      output.push(`<p>${inlineMarkup(line)}</p>`);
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
        header.map((cell) => `<th>${inlineMarkup(cell)}</th>`).join("") +
        "</tr></thead><tbody>" +
        rows
          .map(
            (row) =>
              "<tr>" + row.map((cell) => `<td>${inlineMarkup(cell)}</td>`).join("") + "</tr>",
          )
          .join("") +
        "</tbody></table>",
    );
  }

  return output.join("");
}

export function wrapDocumentHtml(bodyHtml: string, title: string): string {
  return (
    "<!doctype html><html><head><meta charset=\"utf-8\"><title>" +
    escapeHtml(title) +
    "</title><style>" +
    'body{max-width:820px;margin:0 auto;padding:24px;background:#fff;color:#1f2328;font-family:Georgia,"Songti SC","Noto Serif CJK SC",serif;line-height:1.7;font-size:16px}' +
    "h1{font-size:1.4em}h2,h3,h4{line-height:1.4;margin:1.4em 0 .6em}" +
    "p{margin:0 0 .75em}" +
    "table{border-collapse:collapse;width:100%;margin:.8em 0}" +
    "td,th{border:1px solid #bbb;padding:4px 6px}" +
    "img{max-width:100%}figure{margin:1em 0;text-align:center}" +
    "figcaption{text-align:left;font-size:.92em;color:#4b5563}" +
    "sup,sub{font-size:.75em;line-height:0}" +
    "</style></head><body><h1>" +
    escapeHtml(title) +
    "</h1>" +
    bodyHtml +
    "</body></html>"
  );
}

export function extractBodyHtml(documentHtml: string): string {
  return /<body[^>]*>([\s\S]*)<\/body>/i.exec(documentHtml)?.[1] ?? documentHtml;
}

export function retitleDocumentHtml(documentHtml: string, title: string): string {
  let html = documentHtml.replace(
    /<title>[\s\S]*?<\/title>/i,
    `<title>${escapeHtml(title)}</title>`,
  );
  const bodyMatch = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html);
  if (bodyMatch) {
    const body = bodyMatch[1].replace(
      /<h1[^>]*>[\s\S]*?<\/h1>/i,
      `<h1>${escapeHtml(title)}</h1>`,
    );
    html = html.replace(bodyMatch[1], body);
  }
  return html;
}
