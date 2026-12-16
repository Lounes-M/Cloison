import type { Route } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { z } from 'zod'

import { CarteCautionnement } from '@/components/agences/CarteCautionnement'
import { ExportRegistre } from '@/components/agences/ExportRegistre'
import { RechercheCautionnements } from '@/components/agences/RechercheCautionnements'
import { EnteteEspace } from '@/components/ui/EnteteEspace'
import { EtatVide } from '@/components/ui/EtatVide'
import { FILTRES, lireRegistre, type Filtre } from '@/lib/agences/cautionnements'
import { contexteAgence } from '@/lib/agences/contexte'
import { cautionnements as tFr } from '@/lib/content/cautionnements'
import { cautionnements as tEn } from '@/lib/content/en/cautionnements'
import { choisir } from '@/lib/i18n'
import { langueEspace, titreEspace } from '@/lib/langue-espace'

export const generateMetadata = () => titreEspace(tFr.titre, tEn.titre)

const adresse = (filtre: Filtre, avant?: string) => {
  const q = new URLSearchParams()
  if (filtre !== 'en_cours') q.set('filtre', filtre)
  if (avant) q.set('avant', avant)
  return (q.size ? `/espace/cautionnements?${q}` : '/espace/cautionnements') as Route
}

/**
 * Le registre des cautionnements de l'agence (migration 0111) : un acte
 * archive par ligne, avec ce qu'il dit des parties et ou en est l'engagement.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ filtre?: string; avant?: string }>
}) {
  const langue = await langueEspace()
  const t = choisir(langue, tFr, tEn)

  const q = await searchParams
  const c = await contexteAgence()
  if (c.etat !== 'rattache') notFound()
  const filtre = z.enum(FILTRES).safeParse(q.filtre ?? 'en_cours')
  const avant = z.uuid().optional().safeParse(q.avant)
  if (!filtre.success || !avant.success) notFound()
  const page = await lireRegistre(c.supabase, filtre.data, avant.data ?? null)
  return (
    <div className="page-espace w-full max-w-[880px]">
      <EnteteEspace titre={t.titre} etiquette={t.etiquette}>
        <p>{t.intro}</p>
      </EnteteEspace>
      <nav className="navigation-sections" aria-label={t.filtres.titre}>
        {FILTRES.map((f) => (
          <Link key={f} href={adresse(f)} aria-current={f === filtre.data ? 'page' : undefined}>
            {t.filtres[f]}
          </Link>
        ))}
      </nav>
      {page.etat === 'absent' ? (
        <p role="status" className="message-info">
          {t.indisponible}
        </p>
      ) : (
        <>
          {/* La cle remet la recherche a zero quand l'affichage change. */}
          <RechercheCautionnements key={filtre.data} filtre={filtre.data}>
            {page.lignes.length ? (
              <ul className="grid gap-4">
                {page.lignes.map((ligne) => (
                  <CarteCautionnement key={ligne.id} c={ligne} langue={langue} />
                ))}
              </ul>
            ) : (
              <EtatVide titre={t.aucun[filtre.data]} icone="acte">
                <p>{t.aucunAide}</p>
              </EtatVide>
            )}
            {page.suite ? (
              <Link className="lien-espace mt-6" href={adresse(filtre.data, page.suite)}>
                {t.suite}
              </Link>
            ) : null}
          </RechercheCautionnements>
          {filtre.data === 'termines' || filtre.data === 'tous' ? (
            <p className="text-muted mt-6 text-sm leading-relaxed">{t.termineAide}</p>
          ) : null}
          {c.agence.statut === 'verifiee' ? (
            <div className="mt-8">
              <ExportRegistre registre="cautionnements" filtre={filtre.data} />
            </div>
          ) : null}
        </>
      )}
      <p className="mt-6">
        <Link className="lien-espace" href="/espace/archives">
          {t.archives}
        </Link>
      </p>
    </div>
  )
}
