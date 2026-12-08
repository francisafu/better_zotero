import { getPrefJSON, setPrefJSON } from "./utils/prefs";

export type StatsService = "ai" | "easyscholar" | "paddleocr";
export type StatsOperation =
  | "translate"
  | "publicationRank"
  | "submit"
  | "query"
  | "resultDownload"
  | "imageDownload";
export type TranslationPurpose = "selection" | "title" | "fulltext";

export interface RequestMetadata {
  service: StatsService;
  operation: StatsOperation;
  endpoint: string;
  model?: string;
  purpose?: TranslationPurpose;
}

export interface TokenUsage {
  in: number;
  out: number;
  cached: number | null;
}

export interface OperationStats {
  requests: number;
  successes: number;
  failures: number;
  notFound: number;
  inFlight: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  usageReported: number;
  cacheReported: number;
  cacheEligibleInputTokens: number;
  firstRequestAt: number | null;
  lastRequestAt: number | null;
}

export interface Stats {
  version: 1;
  operations: Record<string, OperationStats>;
}

interface ActiveRequest {
  key: string;
  startedAt: number;
  finished: boolean;
  usage: TokenUsage | null;
  notFoundRecorded: boolean;
}

type StatsSaveTimer = number | NodeJS.Timeout;

const SAVE_DELAY = 500;
const activeRequests = new Map<string, ActiveRequest>();
let nextRequestId = 0;
let state: Stats | null = null;
let saveTimer: StatsSaveTimer | undefined;

export type StatsListener = (stats: Stats) => void;

const listeners = new Set<StatsListener>();

function notifyChange(): void {
  const snapshot = getStats();
  for (const listener of [...listeners]) listener(snapshot);
}

/** Subscribe to in-memory changes, including request completion and resets. */
export function subscribeStats(listener: StatsListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emptyStats(): Stats {
  return { version: 1, operations: {} };
}

function getState(): Stats {
  if (state) return state;
  const saved = getPrefJSON<Stats | null>("stats", null);
  state =
    saved?.version === 1 &&
    saved.operations &&
    typeof saved.operations === "object"
      ? saved
      : emptyStats();
  for (const operation of Object.values(state.operations)) {
    operation.inFlight = 0;
  }
  return state;
}

function saveNow(): void {
  if (saveTimer !== undefined) {
    clearTimeout(saveTimer);
    saveTimer = undefined;
  }
  setPrefJSON("stats", getState());
}

function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, SAVE_DELAY);
}

function newOperationStats(): OperationStats {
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

function publicEndpoint(endpoint: string): string {
  try {
    const url = new URL(endpoint);
    return url.origin + url.pathname;
  } catch {
    return endpoint.split(/[?#]/, 1)[0];
  }
}

export function statsOperationKey(meta: RequestMetadata): string {
  return JSON.stringify([
    meta.service,
    meta.operation,
    publicEndpoint(meta.endpoint),
    meta.model ?? null,
    meta.purpose ?? null,
  ]);
}

export function beginRequest(meta: RequestMetadata): string {
  const stats = getState();
  const key = statsOperationKey(meta);
  const operation = (stats.operations[key] ??= newOperationStats());
  const now = Date.now();
  operation.requests += 1;
  operation.inFlight += 1;
  operation.firstRequestAt ??= now;
  operation.lastRequestAt = now;

  const id = `${now}:${++nextRequestId}`;
  activeRequests.set(id, {
    key,
    startedAt: now,
    finished: false,
    usage: null,
    notFoundRecorded: false,
  });
  notifyChange();
  scheduleSave();
  return id;
}

export function finishRequest(
  id: string,
  status: "success" | "failure",
): void {
  const request = activeRequests.get(id);
  if (!request || request.finished) return;
  request.finished = true;
  const operation = getState().operations[request.key];
  if (!operation) return;
  operation.inFlight = Math.max(0, operation.inFlight - 1);
  if (status === "success") operation.successes += 1;
  else operation.failures += 1;
  activeRequests.delete(id);
  notifyChange();
  scheduleSave();
}

function addUsage(operation: OperationStats, usage: TokenUsage): void {
  operation.inputTokens += usage.in;
  operation.outputTokens += usage.out;
  operation.usageReported += 1;
  if (usage.cached !== null) {
    operation.cachedTokens += usage.cached;
    operation.cacheReported += 1;
    operation.cacheEligibleInputTokens += usage.in;
  }
}

export function recordUsage(id: string, usage: TokenUsage | null): void {
  const request = activeRequests.get(id);
  if (!request || request.finished || request.usage || !usage) return;
  const operation = getState().operations[request.key];
  if (!operation) return;
  request.usage = { ...usage };
  addUsage(operation, request.usage);
  notifyChange();
  scheduleSave();
}

export function recordNotFound(id: string): void {
  const request = activeRequests.get(id);
  if (!request || request.finished || request.notFoundRecorded) return;
  const operation = getState().operations[request.key];
  if (!operation) return;
  request.notFoundRecorded = true;
  operation.notFound += 1;
  notifyChange();
  scheduleSave();
}

export function getStats(): Stats {
  const stats = getState();
  const operations: Record<string, OperationStats> = {};
  for (const [key, operation] of Object.entries(stats.operations)) {
    operations[key] = { ...operation };
  }
  return { version: 1, operations };
}

export async function flushStats(): Promise<void> {
  saveNow();
}

export function resetStats(): void {
  const reset = emptyStats();
  for (const request of activeRequests.values()) {
    if (request.finished) continue;
    const operation = (reset.operations[request.key] ??= newOperationStats());
    operation.requests += 1;
    operation.inFlight += 1;
    operation.firstRequestAt =
      operation.firstRequestAt === null
        ? request.startedAt
        : Math.min(operation.firstRequestAt, request.startedAt);
    operation.lastRequestAt =
      operation.lastRequestAt === null
        ? request.startedAt
        : Math.max(operation.lastRequestAt, request.startedAt);
    if (request.usage) addUsage(operation, request.usage);
    if (request.notFoundRecorded) operation.notFound += 1;
  }
  state = reset;
  notifyChange();
  scheduleSave();
}
