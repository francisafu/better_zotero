import { describe, expect, it } from "vitest";
import {
  parseGlossaryHtml,
  serializeGlossaryHtml,
} from "../src/glossary/codec";
import { matchTerms } from "../src/glossary/terms";

describe("matchTerms", () => {
  it("returns every hit without a limit", () => {
    const entries = Array.from({ length: 25 }, (_, index) => ({
      source: `term${index}`,
      target: `译文${index}`,
    }));
    const text = entries.map((entry) => entry.source).join(" ");
    expect(matchTerms(entries, text)).toHaveLength(25);
  });

  it("keeps only the first entry for a duplicate source", () => {
    expect(
      matchTerms(
        [
          { source: "LLM", target: "大语言模型" },
          { source: "LLM", target: "另一译法" },
        ],
        "An LLM responds",
      ),
    ).toEqual([{ source: "LLM", target: "大语言模型" }]);
  });

  it("matches CJK terms and sorts longer sources first", () => {
    const matches = matchTerms(
      [
        { source: "学习", target: "learning" },
        { source: "机器学习", target: "machine learning" },
        { source: "Node.js", target: "Node.js" },
      ],
      "机器学习与 Node.js",
    );
    expect(matches.map((entry) => entry.source)).toEqual([
      "Node.js",
      "机器学习",
      "学习",
    ]);
  });

  it("matches Latin terms case-insensitively on word boundaries", () => {
    const entries = [{ source: "Node.js", target: "节点" }];
    expect(matchTerms(entries, "NODE.JS")).toEqual(entries);
    expect(matchTerms(entries, "NodeXjs")).toEqual([]);
    expect(matchTerms(entries, "Node.js2")).toEqual([]);
  });
});

describe("glossary codec", () => {
  it("round-trips an entry with escaped HTML characters", () => {
    const entries = [{ source: "LLM & <AI>", target: "大语言模型\"'\"" }];
    const html = serializeGlossaryHtml(entries);
    expect(html).toContain('<pre class="betterzotero-glossary">');
    expect(html).not.toContain("LLM & <AI>");
    expect(parseGlossaryHtml(html)).toEqual(entries);
  });

  it("returns an empty list for empty or invalid content", () => {
    expect(parseGlossaryHtml(serializeGlossaryHtml([]))).toEqual([]);
    expect(parseGlossaryHtml("<p>no glossary</p>")).toEqual([]);
    expect(
      parseGlossaryHtml('<pre class="betterzotero-glossary">not JSON</pre>'),
    ).toEqual([]);
    expect(
      parseGlossaryHtml(
        '<pre class="betterzotero-glossary">{&quot;version&quot;:1,&quot;entries&quot;:&quot;bad&quot;}</pre>',
      ),
    ).toEqual([]);
  });
});
