import type {
  OperationStats,
  Stats,
  StatsOperation,
  StatsService,
  TranslationPurpose,
} from "../stats";

const SERVICE_ORDER: StatsService[] = ["ai", "easyscholar", "paddleocr"];
const OPERATIONS: Record<StatsService, StatsOperation[]> = {
  ai: ["translate"],
  easyscholar: ["publicationRank"],
  paddleocr: ["submit", "query", "resultDownload", "imageDownload"],
};
const SERVICE_LABELS: Record<StatsService, string> = {
  ai: "AI",
  easyscholar: "easyScholar",
  paddleocr: "PaddleOCR",
};
const OPERATION_LABELS: Record<StatsOperation, string> = {
  translate: "翻译",
  publicationRank: "期刊查询",
  submit: "OCR 提交",
  query: "OCR 轮询",
  resultDownload: "结果下载",
  imageDownload: "图片下载",
};

const NUMERIC_FIELDS = [
  "requests",
  "successes",
  "failures",
  "notFound",
  "inFlight",
  "inputTokens",
  "outputTokens",
  "cachedTokens",
  "usageReported",
  "cacheReported",
  "cacheEligibleInputTokens",
] as const;

export interface StatsViewRow {
  service: StatsService;
  operation: StatsOperation | null;
  endpoint: string | null;
  model: string | null;
  purpose: TranslationPurpose | null;
  stats: OperationStats;
}

function emptyOperation(): OperationStats {
  return {
    requests: 0,
    successes: 0,
    failures: 0,
    notFound: 0,
    inFlight: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    usageReported: 0,
    cacheReported: 0,
    cacheEligibleInputTokens: 0,
    firstRequestAt: null,
    lastRequestAt: null,
  };
}

function addToSummary(summary: OperationStats, operation: OperationStats): void {
  for (const field of NUMERIC_FIELDS) summary[field] += operation[field];
  if (operation.firstRequestAt !== null) {
    summary.firstRequestAt =
      summary.firstRequestAt === null
        ? operation.firstRequestAt
        : Math.min(summary.firstRequestAt, operation.firstRequestAt);
  }
  if (operation.lastRequestAt !== null) {
    summary.lastRequestAt =
      summary.lastRequestAt === null
        ? operation.lastRequestAt
        : Math.max(summary.lastRequestAt, operation.lastRequestAt);
  }
}

function isService(value: unknown): value is StatsService {
  return SERVICE_ORDER.includes(value as StatsService);
}

/** Build fixed service summaries and only currently supported request details. */
export function buildStatsRows(stats: Stats): StatsViewRow[] {
  const details = new Map<StatsService, StatsViewRow[]>(
    SERVICE_ORDER.map((service) => [service, []]),
  );

  for (const [key, operationStats] of Object.entries(stats.operations)) {
    let metadata: unknown;
    try {
      metadata = JSON.parse(key);
    } catch {
      continue;
    }
    if (!Array.isArray(metadata) || metadata.length !== 5) continue;
    const [service, operation, endpoint, model, purpose] = metadata;
    if (
      !isService(service) ||
      !OPERATIONS[service].includes(operation as StatsOperation) ||
      typeof endpoint !== "string"
    ) {
      continue;
    }
    details.get(service)?.push({
      service,
      operation: operation as StatsOperation,
      endpoint,
      model: typeof model === "string" ? model : null,
      purpose:
        purpose === "selection" || purpose === "title" || purpose === "fulltext"
          ? purpose
          : null,
      stats: { ...operationStats },
    });
  }

  const rows: StatsViewRow[] = [];
  for (const service of SERVICE_ORDER) {
    const serviceDetails = details.get(service) ?? [];
    serviceDetails.sort((a, b) => {
      const operationDifference =
        OPERATIONS[service].indexOf(a.operation as StatsOperation) -
        OPERATIONS[service].indexOf(b.operation as StatsOperation);
      if (operationDifference) return operationDifference;
      return JSON.stringify([
        a.endpoint,
        a.model,
        a.purpose,
      ]).localeCompare(JSON.stringify([b.endpoint, b.model, b.purpose]));
    });
    const summary = emptyOperation();
    for (const detail of serviceDetails) addToSummary(summary, detail.stats);
    rows.push({
      service,
      operation: null,
      endpoint: null,
      model: null,
      purpose: null,
      stats: summary,
    });
    rows.push(...serviceDetails);
  }
  return rows;
}

export function formatUsageReport(operation: OperationStats): string {
  return operation.usageReported
    ? `${operation.usageReported}/${operation.requests}`
    : "未报告";
}

export function formatCacheReport(operation: OperationStats): string {
  return operation.cacheReported
    ? `${operation.cacheReported}/${operation.requests}`
    : "未报告";
}

export function formatCacheHitRate(operation: OperationStats): string {
  if (!operation.cacheReported) return "未报告";
  const rate = operation.cacheEligibleInputTokens
    ? (operation.cachedTokens / operation.cacheEligibleInputTokens) * 100
    : 0;
  return `${rate.toFixed(1)}%`;
}

export function formatRequestTime(timestamp: number | null): string {
  return timestamp === null ? "—" : new Date(timestamp).toLocaleString();
}

function appendCell(
  doc: Document,
  row: HTMLTableRowElement,
  text: string,
  heading = false,
): void {
  const cell = doc.createElement(heading ? "th" : "td");
  cell.textContent = text;
  row.appendChild(cell);
}

export function renderStatsTable(container: HTMLElement, stats: Stats): void {
  const doc = container.ownerDocument;
  const table = doc.createElement("table");
  table.className = "bz-stats-table";
  const thead = doc.createElement("thead");
  const header = doc.createElement("tr");
  const headings = [
    "服务",
    "明细",
    "endpoint",
    "model",
    "purpose",
    "请求总数",
    "成功",
    "失败",
    "进行中",
    "未收录",
    "输入 token",
    "输出 token",
    "缓存命中 token",
    "用量报告",
    "缓存报告",
    "缓存命中率",
    "首次请求",
    "最近请求",
  ];
  for (const heading of headings) appendCell(doc, header, heading, true);
  thead.appendChild(header);
  table.appendChild(thead);

  const tbody = doc.createElement("tbody");
  for (const row of buildStatsRows(stats)) {
    const tr = doc.createElement("tr");
    if (row.operation === null) tr.className = "bz-stats-service";
    const ai = row.service === "ai";
    const values = [
      row.operation === null ? SERVICE_LABELS[row.service] : "",
      row.operation === null ? "服务汇总" : OPERATION_LABELS[row.operation],
      row.endpoint ?? "—",
      row.model ?? "—",
      row.purpose ?? "—",
      String(row.stats.requests),
      String(row.stats.successes),
      String(row.stats.failures),
      String(row.stats.inFlight),
      row.service === "easyscholar" ? String(row.stats.notFound) : "—",
      ai ? String(row.stats.inputTokens) : "—",
      ai ? String(row.stats.outputTokens) : "—",
      ai ? String(row.stats.cachedTokens) : "—",
      ai ? formatUsageReport(row.stats) : "—",
      ai ? formatCacheReport(row.stats) : "—",
      ai ? formatCacheHitRate(row.stats) : "—",
      formatRequestTime(row.stats.firstRequestAt),
      formatRequestTime(row.stats.lastRequestAt),
    ];
    for (const value of values) appendCell(doc, tr, value);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  container.textContent = "";
  container.appendChild(table);
}
