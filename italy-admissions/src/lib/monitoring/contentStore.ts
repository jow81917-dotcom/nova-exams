import { createHash } from "crypto";
import { mkdir, writeFile, readFile } from "fs/promises";
import path from "path";

const BASE_DIR = path.join(process.cwd(), ".data", "fetched-content");

export async function storeFetchedContent(sourceId: string, text: string): Promise<string> {
  await mkdir(BASE_DIR, { recursive: true });
  const hash = createHash("sha256").update(text).digest("hex").slice(0, 16);
  const fileName = `${sourceId}-${Date.now()}-${hash}.txt`;
  const fullPath = path.join(BASE_DIR, fileName);
  await writeFile(fullPath, text, "utf-8");
  return fullPath;
}

export async function readStoredContent(location: string): Promise<string> {
  return readFile(location, "utf-8");
}

export function contentRefFromText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
