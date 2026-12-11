import { readFile } from "node:fs/promises";
import path from "node:path";

export interface ApkInfo {
  versionName: string;
  versionCode: number;
  sha256: string;
  sizeBytes: number;
  signing: string;
  builtAt: string;
}

/** Lê public/downloads/latest.json (gravado pelo workflow "Android APK"). Sem o APK e o JSON, retorna null: nada é inventado. */
export async function readApkInfo(): Promise<ApkInfo | null> {
  try {
    const dir = path.join(process.cwd(), "public", "downloads");
    const info = JSON.parse(await readFile(path.join(dir, "latest.json"), "utf8")) as ApkInfo;
    await readFile(path.join(dir, "jarvis.apk"));
    return info?.versionName ? info : null;
  } catch {
    return null;
  }
}
