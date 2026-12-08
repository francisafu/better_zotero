import { afterEach, describe, expect, it, vi } from "vitest";
import { parseGlossaryHtml } from "../src/glossary/codec";
import {
  loadGlossary,
  NOTE_TAG,
  NOTE_TITLE,
  saveGlossary,
} from "../src/glossary/store";

class MockNote {
  static notes: MockNote[] = [];
  id = 0;
  libraryID = 0;
  title = "";
  tags: string[] = [];
  content = "";

  setField(field: string, value: string): void {
    if (field === "title") this.title = value;
  }

  addTag(tag: string): void {
    this.tags.push(tag);
  }

  getNote(): string {
    return this.content;
  }

  setNote(content: string): void {
    this.content = content;
  }

  async saveTx(): Promise<void> {
    await Promise.resolve();
    if (!this.id) {
      this.id = MockNote.notes.length + 1;
      MockNote.notes.push(this);
    }
  }
}

class MockSearch {
  conditions: string[][] = [];

  addCondition(field: string, operator: string, value: string): void {
    this.conditions.push([field, operator, value]);
  }

  async search(): Promise<number[]> {
    return MockNote.notes.filter((note) => note.tags.includes(NOTE_TAG)).map(
      (note) => note.id,
    );
  }
}

afterEach(() => {
  MockNote.notes = [];
  vi.unstubAllGlobals();
});

describe("glossary store", () => {
  it("loads from a tagged note and serializes concurrent saves", async () => {
    const debug = vi.fn();
    vi.stubGlobal("Zotero", {
      Search: MockSearch,
      Item: MockNote,
      Items: {
        get: (id: number) => MockNote.notes.find((note) => note.id === id),
      },
      Libraries: { userLibraryID: 1 },
      debug,
    });

    expect(await loadGlossary()).toEqual([]);
    await Promise.all([
      saveGlossary([{ source: "first", target: "第一" }]),
      saveGlossary([{ source: "second", target: "第二" }]),
    ]);

    expect(MockNote.notes).toHaveLength(1);
    const note = MockNote.notes[0];
    expect(note.title).toBe(NOTE_TITLE);
    expect(note.tags).toEqual([NOTE_TAG]);
    expect(parseGlossaryHtml(note.content)).toEqual([
      { source: "second", target: "第二" },
    ]);
    expect(await loadGlossary()).toEqual([
      { source: "second", target: "第二" },
    ]);
  });

  it("returns an empty glossary when stored JSON is invalid", async () => {
    const note = new MockNote();
    note.content = '<pre class="betterzotero-glossary">bad JSON</pre>';
    await note.saveTx();
    note.addTag(NOTE_TAG);
    const debug = vi.fn();
    vi.stubGlobal("Zotero", {
      Search: MockSearch,
      Item: MockNote,
      Items: { get: () => note },
      Libraries: { userLibraryID: 1 },
      debug,
    });

    expect(await loadGlossary()).toEqual([]);
    expect(debug).toHaveBeenCalled();
  });
});
