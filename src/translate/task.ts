import { getPref } from "../utils/prefs";
import { loadGlossary } from "../glossary/store";
import { matchTerms } from "../glossary/terms";
import type { TranslationPurpose } from "../stats";
import { translateText } from "./client";
import { langName, languagesMatch, resolveLangFrom } from "./langs";
import { buildPrompt, stripSplitChar } from "./prompt";

export interface RunTranslationOptions {
  onDelta?: (text: string) => void;
  onRetry?: (attempt: number) => void;
  purpose?: TranslationPurpose;
}

export interface RunTranslationResult {
  text: string;
  error?: string;
}

export async function runTranslation(
  raw: string,
  itemId?: number,
  options: RunTranslationOptions = {},
): Promise<RunTranslationResult> {
  void itemId;
  try {
    const langFrom = resolveLangFrom(
      getPref<string>("translate.langFrom"),
      raw,
    );
    const langToCode = getPref<string>("translate.langTo");
    if (languagesMatch(langFrom, langToCode)) {
      return { text: raw };
    }
    const langTo = langName(langToCode);
    const splitChar = getPref<string>("translate.splitChar");
    const prompt = buildPrompt(
      getPref<string>("translate.prompt"),
      langFrom,
      langTo,
      raw,
      splitChar,
    );

    if (getPref<boolean>("glossary.enabled")) {
      const terms = matchTerms(await loadGlossary(), raw);
      if (terms.length) {
        prompt.system +=
          "\n\nTerminology (must follow):\n" +
          terms.map((term) => `${term.source} → ${term.target}`).join("\n");
      }
    }

    const result = await translateText({
      system: prompt.system,
      user: raw,
      stream: getPref<boolean>("translate.stream"),
      onDelta: options.onDelta,
      onRetry: options.onRetry,
      purpose: options.purpose,
    });
    return { text: stripSplitChar(result.text, splitChar) };
  } catch (error) {
    return {
      text: "",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
