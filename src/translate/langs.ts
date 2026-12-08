const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  zh: "Chinese",
  "zh-cn": "Chinese (Simplified)",
  "zh-tw": "Chinese (Traditional)",
  ja: "Japanese",
  ko: "Korean",
  ru: "Russian",
  de: "German",
  fr: "French",
  es: "Spanish",
  it: "Italian",
  pt: "Portuguese",
  ar: "Arabic",
};

export function detectLangName(text: string): string {
  if (/[\u3040-\u30ff\uff66-\uff9d]/.test(text)) {
    return "Japanese";
  }
  if (/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(text)) {
    return "Chinese";
  }
  if (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/.test(text)) {
    return "Korean";
  }
  if (/[\u0400-\u04ff]/.test(text)) {
    return "Russian";
  }
  if (/[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/.test(text)) {
    return "Arabic";
  }
  return "English";
}

export function langName(code: string): string {
  const normalized = code.trim().toLowerCase();
  return (
    LANGUAGE_NAMES[normalized] ??
    LANGUAGE_NAMES[normalized.split("-")[0]] ??
    code
  );
}

export function languagesMatch(langFromName: string, langToCode: string): boolean {
  const normalizedTarget = langToCode.trim().toLowerCase();
  return langFromName === langName(langToCode) ||
    (langFromName === "Chinese" && normalizedTarget === "zh-cn");
}

export function resolveLangFrom(pref: string, text: string): string {
  return pref === "auto" ? detectLangName(text) : langName(pref);
}
