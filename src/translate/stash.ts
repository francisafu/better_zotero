export function mergeFragments(parts: string[]): string {
  let merged = "";

  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) continue;
    if (!merged) {
      merged = part;
      continue;
    }
    if (merged.includes(part)) continue;

    const maxOverlap = Math.min(200, merged.length, part.length);
    let overlap = 0;
    for (let length = maxOverlap; length > 0; length -= 1) {
      if (merged.endsWith(part.slice(0, length))) {
        overlap = length;
        break;
      }
    }

    if (overlap > 0) {
      merged += part.slice(overlap);
      continue;
    }

    const needsSpace =
      /[A-Za-z0-9]/.test(merged[merged.length - 1]) &&
      /[A-Za-z0-9]/.test(part[0]);
    merged += (needsSpace ? " " : "") + part;
  }

  return merged;
}
