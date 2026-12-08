import { parseGlossaryHtml, serializeGlossaryHtml } from "./codec";
import type { GlossaryEntry } from "./terms";

export const NOTE_TAG = "betterzotero-glossary";
export const NOTE_TITLE = "Better Zotero 术语库";

async function findGlossaryNote(): Promise<Zotero.Item | null> {
  const search = new Zotero.Search();
  search.addCondition(
    "libraryID",
    "is",
    String(Zotero.Libraries.userLibraryID),
  );
  search.addCondition("itemType", "is", "note");
  search.addCondition("tag", "is", NOTE_TAG);
  const ids = await search.search();
  if (!ids.length) return null;
  return Zotero.Items.get(ids[0]) || null;
}

export async function loadGlossary(): Promise<GlossaryEntry[]> {
  try {
    const note = await findGlossaryNote();
    if (!note) {
      Zotero.debug("[Better Zotero] Glossary note not found; using no terms.");
      return [];
    }
    const entries = parseGlossaryHtml(note.getNote());
    if (!entries.length) {
      Zotero.debug("[Better Zotero] Glossary note is empty or could not be parsed.");
    }
    return entries;
  } catch (error) {
    Zotero.debug(`[Better Zotero] Failed to load glossary: ${String(error)}`);
    return [];
  }
}

async function writeGlossary(entries: GlossaryEntry[]): Promise<void> {
  let note = await findGlossaryNote();
  if (!note) {
    note = new Zotero.Item("note");
    note.libraryID = Zotero.Libraries.userLibraryID;
    note.setField("title", NOTE_TITLE);
    note.addTag(NOTE_TAG);
  }
  note.setNote(serializeGlossaryHtml(entries));
  await note.saveTx();
}

let saveQueue: Promise<void> = Promise.resolve();

export function saveGlossary(entries: GlossaryEntry[]): Promise<void> {
  const snapshot = entries.map((entry) => ({ ...entry }));
  const save = saveQueue.then(() => writeGlossary(snapshot));
  saveQueue = save.then(
    () => undefined,
    () => undefined,
  );
  return save;
}
