import { getServerUrl } from "@/auth/serverConfig";

/** Versão do app publicada no servidor JARVIS (GET /releases). Campos ausentes aparecem como "não informado"; nada é inventado. */
export interface Release {
  id: string | null;
  versionName: string | null;
  versionCode: number | null;
  notes: string | null;
  minAndroid: string | null;
  downloadUrl: string | null;
  isRequired: boolean;
  publishedAt: string | null;
}

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);

export function normalizeRelease(row: Row): Release {
  const code = row.version_code;
  return {
    id: row.id != null ? String(row.id) : null,
    versionName: str(row.version_name),
    versionCode: typeof code === "number" ? code : null,
    notes: str(row.release_notes),
    minAndroid: str(row.min_android_version),
    downloadUrl: str(row.download_url),
    isRequired: row.is_required === true,
    publishedAt: str(row.published_at),
  };
}

export async function fetchReleases(limit = 10): Promise<{ releases: Release[]; error: string | null }> {
  const base = getServerUrl();
  if (!base) return { releases: [], error: "Servidor JARVIS não configurado (NEXT_PUBLIC_JARVIS_SERVER_URL)." };
  try {
    const res = await fetch(`${base}/releases?limit=${limit}`, { cache: "no-store" });
    if (!res.ok) return { releases: [], error: `O servidor respondeu com erro (${res.status}).` };
    const json = (await res.json()) as { releases?: Row[] };
    return { releases: (json.releases ?? []).map(normalizeRelease), error: null };
  } catch {
    return { releases: [], error: "Não consegui falar com o servidor JARVIS agora." };
  }
}

/** Mantido com o nome antigo para as páginas públicas do site. */
export const fetchReleasesPublic = fetchReleases;
