export interface GlossaryEntry {
  source: string;
  target: string;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsCjk(text: string): boolean {
  return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/.test(
    text,
  );
}

export function matchTerms(
  entries: GlossaryEntry[],
  text: string,
): GlossaryEntry[] {
  const seen = new Set<string>();
  const matches: GlossaryEntry[] = [];
  const lowerText = text.toLowerCase();

  for (const entry of entries) {
    if (!entry.source || seen.has(entry.source)) continue;
    seen.add(entry.source);
    const matched = containsCjk(entry.source)
      ? lowerText.includes(entry.source.toLowerCase())
      : new RegExp(`\\b${escapeRegExp(entry.source)}\\b`, "i").test(text);
    if (matched) matches.push(entry);
  }

  return matches.sort((a, b) => b.source.length - a.source.length);
}
