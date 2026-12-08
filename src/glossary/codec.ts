import type { GlossaryEntry } from "./terms";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function unescapeHtml(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => {
    switch (entity) {
      case "&lt;":
        return "<";
      case "&gt;":
        return ">";
      case "&quot;":
        return '"';
      case "&#39;":
        return "'";
      case "&amp;":
        return "&";
      default:
        return entity;
    }
  });
}

function isGlossaryEntry(value: unknown): value is GlossaryEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as { source?: unknown; target?: unknown };
  return typeof entry.source === "string" && typeof entry.target === "string";
}

export function serializeGlossaryHtml(entries: GlossaryEntry[]): string {
  const json = JSON.stringify({ version: 1, entries });
  return `<pre class="betterzotero-glossary">${escapeHtml(json)}</pre>`;
}

export function parseGlossaryHtml(html: string): GlossaryEntry[] {
  try {
    const match = /<pre\b[^>]*class=(["'])betterzotero-glossary\1[^>]*>([\s\S]*?)<\/pre>/i.exec(
      html,
    );
    if (!match) return [];
    const parsed = JSON.parse(unescapeHtml(match[2])) as unknown;
    if (typeof parsed !== "object" || parsed === null) return [];
    const document = parsed as { version?: unknown; entries?: unknown };
    if (
      document.version !== 1 ||
      !Array.isArray(document.entries) ||
      !document.entries.every(isGlossaryEntry)
    ) {
      return [];
    }
    return document.entries.map((entry) => ({
      source: entry.source,
      target: entry.target,
    }));
  } catch {
    return [];
  }
}
