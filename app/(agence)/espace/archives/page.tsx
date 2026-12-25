import { ExportRegistre } from '@/components/agences/ExportRegistre'
import { EnteteEspace } from '@/components/ui/EnteteEspace'
import { EtatVide } from '@/components/ui/EtatVide'
import { Icone } from '@/components/ui/Icone'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { z } from 'zod'
import { contexteAgence } from '@/lib/agences/contexte'
import { cautionnements as cautionnementsFr } from '@/lib/content/cautionnements'
import { cautionnements as cautionnementsEn } from '@/lib/content/en/cautionnements'
import { signature as tFr } from '@/lib/content/signature'
import { signature as tEn } from '@/lib/content/en/signature'
import { choisir, locale } from '@/lib/i18n'
import { langueEspace, titreEspace } from '@/lib/langue-espace'
export const generateMetadata = () => titreEspace(tFr.archives, tEn.archives)
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ avant?: string }>
}) {
  const langue = await langueEspace()
  const t = choisir(langue, tFr, tEn)

  const q = await searchParams,
    c = await contexteAgence()
  if (c.etat !== 'rattache') notFound()
  const avant = q.avant ? z.uuid().safeParse(q.avant) : null
  if (avant && !avant.success) notFound()
  const r = await c.supabase.rpc('archives_de_mon_agence', { avant: avant?.data ?? null })
  if (r.error) throw new Error('Archives indisponibles')
  const liste = z
    .array(
      z.object({
        id: z.uuid(),
        modele: z.string(),
        archive_le: z.string(),
        conserver_jusqu_au: z.string(),
        environnement: z.enum(['sandbox', 'production']),
      }),
    )
    .max(20)
    .parse(r.data)
  return (
    <div className="page-espace w-full max-w-[880px]">
      <EnteteEspace titre={t.archives} etiquette={t.etiquette}>
        <p>{t.conserve}</p>
      </EnteteEspace>
      <p className="mb-6">
        <Link className="lien-espace" href="/espace/cautionnements">
          {choisir(langue, cautionnementsFr, cautionnementsEn).depuisArchives}
        </Link>
      </p>
      {c.agence.statut === 'verifiee' ? <ExportRegistre registre="archives" /> : null}
      {liste.length ? (
        <ul className="grid gap-4">
          {liste.map((a) => (
            <li className="panneau-espace" key={a.id}>
              <div className="flex items-start gap-4">
                <span className="bg-sky/20 text-cobalt grid size-[44px] shrink-0 place-items-center rounded-xl">
                  <Icone nom="acte" className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <Link
                    className="text-cobalt inline-flex min-h-[44px] items-center font-bold break-words underline-offset-4 hover:underline"
                    href={`/espace/actes/${a.id}`}
                  >
                    {a.modele} ·{' '}
                    {new Date(a.archive_le).toLocaleDateString(locale(langue), {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </Link>
                  <p className="text-muted mt-2 text-sm leading-relaxed">
                    {t.echeance}{' '}
                    {new Date(a.conserver_jusqu_au).toLocaleDateString(locale(langue), {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                    })}
                  </p>
                </div>
              </div>
              {a.environnement === 'sandbox' ? (
                <p className="bg-sun/20 mt-4 rounded-lg px-3 py-2 text-xs leading-relaxed font-semibold">
                  {t.sandbox}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <EtatVide titre={t.aucun} icone="acte">
          <p>{t.archivesAide}</p>
        </EtatVide>
      )}
      {liste.length === 20 ? (
        <Link className="lien-espace mt-6" href={`/espace/archives?avant=${liste.at(-1)!.id}`}>
          {t.suite}
        </Link>
      ) : null}
    </div>
  )
}
