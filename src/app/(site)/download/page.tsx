import Link from "next/link";
import { Box, Page, ReleaseCard } from "@/components/site/SiteChrome";
import { OrbShowcase } from "@/components/site/OrbShowcase";
import { readApkInfo } from "@/lib/apk";
import { fetchReleasesPublic } from "@/lib/releases";

export const revalidate = 60;
export const metadata = { title: "Download · JARVIS" };

const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

export default async function Download() {
  const apk = await readApkInfo();
  const { releases } = await fetchReleasesPublic(1);
  const latest = releases[0];
  return (
    <Page title="Baixar JARVIS para Android" intro="Instale o aplicativo no seu celular Android.">
      <div className="site-rise flex justify-center py-2"><OrbShowcase size={96} compact /></div>
      {apk ? (
        <Box title={`JARVIS ${apk.versionName}`}>
          <p>
            Arquivo APK de {mb(apk.sizeBytes)}, gerado em {new Date(apk.builtAt).toLocaleDateString("pt-BR")}.
          </p>
          <p className="mt-4">
            <a href="/downloads/jarvis.apk" download className="inline-flex min-h-11 items-center rounded-xl bg-accent px-5 text-sm font-medium text-accent-contrast">
              Baixar APK
            </a>
          </p>
          <p className="mt-4 text-xs text-muted">Assinatura: {apk.signing}. SHA-256: {apk.sha256}</p>
        </Box>
      ) : (
        <Box title="APK ainda não gerado">
          <p>O APK ainda não foi gerado. Ele é compilado no GitHub Actions (workflow “Android APK”); quando terminar, o botão de download aparece aqui.</p>
        </Box>
      )}
      {latest ? <ReleaseCard release={latest} latest /> : null}
      <Box title="Antes de instalar">
        <p>
          Ao abrir o APK, o Android pede para permitir instalar apps desta origem. Veja o passo a passo em{" "}
          <Link href="/instalacao" className="underline">
            Instalação
          </Link>
          .
        </p>
      </Box>
    </Page>
  );
}
