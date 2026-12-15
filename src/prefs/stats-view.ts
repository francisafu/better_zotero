import type { Stats } from "../stats";

export interface StatsSummary {
  aiInputTokens: number;
  aiOutputTokens: number;
  aiCacheHitRate: number | null;
  fullTextUploads: number;
  journalQueries: number;
}

export function getStatsSummary(stats: Stats): StatsSummary {
  let aiInputTokens = 0;
  let aiOutputTokens = 0;
  let cachedTokens = 0;
  let cacheEligibleInputTokens = 0;
  let cacheReported = 0;
  let fullTextUploads = 0;
  let journalQueries = 0;

  for (const [key, operation] of Object.entries(stats.operations)) {
    let metadata: unknown;
    try {
      metadata = JSON.parse(key);
    } catch {
      continue;
    }
    if (!Array.isArray(metadata) || metadata.length !== 5) continue;
    const [service, name] = metadata;
    if (service === "ai" && name === "translate") {
      aiInputTokens += operation.inputTokens;
      aiOutputTokens += operation.outputTokens;
      cachedTokens += operation.cachedTokens;
      cacheEligibleInputTokens += operation.cacheEligibleInputTokens;
      cacheReported += operation.cacheReported;
    } else if (service === "deepseek" && name === "documentUpload") {
      fullTextUploads += operation.requests;
    } else if (service === "easyscholar" && name === "publicationRank") {
      journalQueries += operation.requests;
    }
  }

  return {
    aiInputTokens,
    aiOutputTokens,
    aiCacheHitRate: cacheReported
      ? cacheEligibleInputTokens
        ? (cachedTokens / cacheEligibleInputTokens) * 100
        : 0
      : null,
    fullTextUploads,
    journalQueries,
  };
}

export function renderStatsSummary(container: HTMLElement, stats: Stats): void {
  const summary = getStatsSummary(stats);
  const items = [
    { id: "ai-input", label: "AI 输入 Token", value: summary.aiInputTokens.toLocaleString("en-US") },
    { id: "ai-output", label: "AI 输出 Token", value: summary.aiOutputTokens.toLocaleString("en-US") },
    {
      id: "ai-cache",
      label: "AI 缓存命中率",
      value: summary.aiCacheHitRate === null
        ? "未报告"
        : `${summary.aiCacheHitRate.toFixed(1)}%`,
    },
    { id: "fulltext-uploads", label: "全文翻译上传数", value: summary.fullTextUploads.toLocaleString("en-US") },
    { id: "journal-queries", label: "期刊信息查询数", value: summary.journalQueries.toLocaleString("en-US") },
  ];
  const doc = container.ownerDocument;
  const grid = doc.createElement("div");
  grid.className = "bz-stats-summary";
  for (const item of items) {
    const card = doc.createElement("div");
    card.className = "bz-stats-card";
    card.id = `bz-stat-${item.id}`;
    const label = doc.createElement("span");
    label.className = "bz-stats-label";
    label.textContent = item.label;
    const value = doc.createElement("strong");
    value.className = "bz-stats-value";
    value.textContent = item.value;
    card.appendChild(label);
    card.appendChild(value);
    grid.appendChild(card);
  }
  container.textContent = "";
  container.appendChild(grid);
}
