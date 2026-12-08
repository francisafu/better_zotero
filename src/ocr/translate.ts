import type { Block } from "./blocks";
import { getPref } from "../utils/prefs";
import { translateText } from "../translate/client";
import { langName, languagesMatch, resolveLangFrom } from "../translate/langs";
import { buildPrompt, stripSplitChar } from "../translate/prompt";
import { loadGlossary } from "../glossary/store";
import { matchTerms } from "../glossary/terms";

const MAX_BATCH_CHARACTERS = 1800;
const MAX_BATCH_BLOCKS = 12;
const FAILED_TEXT = "[翻译失败]";

interface PromptParts {
  system: string;
  splitChar: string;
  skipTranslation: boolean;
}

async function promptFor(sourceText: string): Promise<PromptParts> {
  const langFrom = resolveLangFrom(getPref<string>("translate.langFrom"), sourceText);
  const langToCode = getPref<string>("translate.langTo");
  const langTo = langName(langToCode);
  const splitChar = getPref<string>("translate.splitChar");
  if (languagesMatch(langFrom, langToCode)) {
    return { system: "", splitChar, skipTranslation: true };
  }
  const prompt = buildPrompt(
    getPref<string>("translate.prompt"),
    langFrom,
    langTo,
    sourceText,
    splitChar,
  );
  if (getPref<boolean>("glossary.enabled")) {
    const terms = matchTerms(await loadGlossary(), sourceText);
    if (terms.length) {
      prompt.system +=
        "\n\nTerminology (must follow):\n" +
        terms.map((term) => `${term.source} → ${term.target}`).join("\n");
    }
  }
  return { system: prompt.system, splitChar, skipTranslation: false };
}

export function batchBlocks(blocks: Block[]): Block[][] {
  const batches: Block[][] = [];
  let batch: Block[] = [];
  let characters = 0;

  const flush = () => {
    if (batch.length) batches.push(batch);
    batch = [];
    characters = 0;
  };

  for (const block of blocks) {
    if (block.kind !== "text" || !block.text?.trim()) {
      flush();
      continue;
    }
    const length = block.text.length;
    if (
      batch.length &&
      (batch.length >= MAX_BATCH_BLOCKS || characters + length > MAX_BATCH_CHARACTERS)
    ) {
      flush();
    }
    batch.push(block);
    characters += length;
  }
  flush();
  return batches;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failBlock(block: Block, error: unknown): void {
  block.error = errorMessage(error);
  block.text = FAILED_TEXT;
}

function parseMarkedTranslation(text: string, expected: number): string[] | null {
  const parts = text.split(/\s*⟦\s*(\d+)\s*⟧\s*/);
  if (parts.length !== expected * 2 + 1 || parts[0].trim()) return null;
  const translations: string[] = [];
  for (let index = 0; index < expected; index += 1) {
    if (Number(parts[index * 2 + 1]) !== index) return null;
    const translated = parts[index * 2 + 2].trim();
    if (!translated) return null;
    translations.push(translated);
  }
  return translations;
}

interface BatchResponse {
  translations: string[] | null;
  splitChar: string;
}

async function requestBatch(
  batch: Block[],
  prompt: PromptParts,
): Promise<BatchResponse> {
  const user = batch
    .map((block, index) => `\n⟦${index}⟧\n${block.sourceText ?? block.text ?? ""}`)
    .join("");
  const result = await translateText({
    system:
      prompt.system +
      "\n\nOutput must keep every ⟦n⟧ marker exactly once, on its own line, in order.",
    user,
    stream: false,
    purpose: "fulltext",
  });
  return {
    translations: parseMarkedTranslation(result.text, batch.length),
    splitChar: prompt.splitChar,
  };
}

async function translateSingle(block: Block, prompt?: PromptParts): Promise<void> {
  const sourceText = block.sourceText ?? block.text ?? "";
  try {
    const currentPrompt = prompt ?? (await promptFor(sourceText));
    if (currentPrompt.skipTranslation) {
      block.text = sourceText;
      block.error = undefined;
      return;
    }
    const result = await translateText({
      system: currentPrompt.system,
      user: sourceText,
      stream: false,
      purpose: "fulltext",
    });
    block.text = stripSplitChar(result.text, currentPrompt.splitChar);
    block.error = undefined;
  } catch (error) {
    failBlock(block, error);
  }
}

async function translateBatch(batch: Block[]): Promise<void> {
  const sourceText = batch.map((block) => block.sourceText ?? "").join("\n");
  let prompt: PromptParts;
  try {
    prompt = await promptFor(sourceText);
  } catch (error) {
    for (const block of batch) failBlock(block, error);
    return;
  }
  if (prompt.skipTranslation) {
    for (const block of batch) {
      block.text = block.sourceText ?? "";
      block.error = undefined;
    }
    return;
  }
  let response: BatchResponse;
  try {
    response = await requestBatch(batch, prompt);
  } catch (error) {
    for (const block of batch) failBlock(block, error);
    return;
  }

  if (!response.translations) {
    try {
      response = await requestBatch(batch, prompt);
    } catch (error) {
      for (const block of batch) failBlock(block, error);
      return;
    }
  }

  if (response.translations) {
    batch.forEach((block, index) => {
      block.text = stripSplitChar(response.translations![index], response.splitChar);
      block.error = undefined;
    });
    return;
  }

  for (const block of batch) await translateSingle(block, prompt);
}

export async function translateBlocks(
  blocks: Block[],
  onProgress?: (completed: number, total: number) => void,
): Promise<void> {
  for (const block of blocks) {
    if (block.kind === "text" && block.text !== undefined) {
      block.sourceText ??= block.text;
    }
  }
  const batches = batchBlocks(blocks);
  let completed = 0;
  for (const batch of batches) {
    await translateBatch(batch);
    completed += 1;
    onProgress?.(completed, batches.length);
  }
}

export async function translateFailedBlocks(blocks: Block[]): Promise<number> {
  const failed = blocks.filter((block) => block.kind === "text" && Boolean(block.error));
  for (const block of failed) await translateSingle(block);
  return failed.filter((block) => Boolean(block.error)).length;
}
