export function dataFile(name: string): string {
  return OS.Path.join(Zotero.DataDirectory.dir, "betterzotero", name);
}

export async function ensureDir(name = ""): Promise<string> {
  const path = dataFile(name);
  await IOUtils.makeDirectory(path, {
    createAncestors: true,
    ignoreExisting: true,
  });
  return path;
}
