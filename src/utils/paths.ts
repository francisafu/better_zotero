export function joinPath(...parts: string[]): string {
  const path = parts.join("/");
  return Zotero.isWin ? path.replace(/\//g, "\\") : path;
}

export function dataFile(name: string): string {
  return joinPath(
    Zotero.DataDirectory.dir,
    "betterzotero",
    ...name.split("/").filter(Boolean),
  );
}

export async function ensureDir(name = ""): Promise<string> {
  const path = dataFile(name);
  await Zotero.File.createDirectoryIfMissingAsync(path);
  return path;
}
