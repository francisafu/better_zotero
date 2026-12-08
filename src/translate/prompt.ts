const SOURCE_TEXT_TOKEN = "${sourceText}";

function replaceAll(text: string, search: string, replacement: string): string {
  return text.split(search).join(replacement);
}

export function buildPrompt(
  template: string,
  langFrom: string,
  langTo: string,
  sourceText: string,
  splitChar: string,
): { system: string; user: string } {
  const sourceIndex = template.indexOf(SOURCE_TEXT_TOKEN);
  const systemTemplate =
    sourceIndex === -1
      ? template
      : template.slice(0, sourceIndex) +
        template.slice(sourceIndex + SOURCE_TEXT_TOKEN.length);
  let system = replaceAll(systemTemplate, "${langFrom}", langFrom);
  system = replaceAll(system, "${langTo}", langTo);
  system = replaceAll(system, "🔤", splitChar);
  return { system, user: sourceText };
}

export function validateTemplate(template: string): boolean {
  return template.includes(SOURCE_TEXT_TOKEN);
}

export function stripSplitChar(text: string, splitChar: string): string {
  return splitChar ? replaceAll(text, splitChar, "") : text;
}
