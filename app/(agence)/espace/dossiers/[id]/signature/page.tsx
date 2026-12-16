import Link from 'next/link'
import { EnteteEspace } from '@/components/ui/EnteteEspace'
import { notFound, redirect } from 'next/navigation'

import { z } from 'zod'

import { lirePrecedent } from '@/lib/agences/cautionnements'
import { contexteAgence } from '@/lib/agences/contexte'
import { cautionnements as cautionnementsFr } from '@/lib/content/cautionnements'
import { cautionnements as cautionnementsEn } from '@/lib/content/en/cautionnements'

import { configurationParcours } from '@/lib/signature/configuration-parcours'

import { FormulaireActe } from '@/components/forms/FormulaireActe'

import { signature as tFr } from '@/lib/content/signature'
import { signature as tEn } from '@/lib/content/en/signature'
import { choisir, deuxPoints } from '@/lib/i18n'
import { langueEspace, titreEspace } from '@/lib/langue-espace'
import { titres as titresEn } from '@/lib/content/en/titres'
import { titres as titresFr } from '@/lib/content/titres'

export const generateMetadata = () => titreEspace(titresFr.signature, titresEn.signature)

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const langue = await langueEspace()
  const t = choisir(langue, tFr, tEn)

  const { id } = await params

  if (!z.uuid().safeParse(id).success) notFound()

  const c = await contexteAgence()

  if (c.etat !== 'rattache') redirect('/connexion')

  const config = configurationParcours()

  if (!config || c.agence.statut !== 'verifiee') notFound()

  const { data: d, error } = await c.supabase
    .from('dossiers')
    .select('id,statut,demonstration,locataire_nom')
    .eq('id', id)
    .maybeSingle()

  if (error || !d || d.statut !== 'transmis' || d.demonstration) notFound()

  // Un dossier qui renouvelle un cautionnement (0111) reprend ce que l'acte
  // precedent disait du locataire et du logement.
  const precedent = await lirePrecedent(c.supabase, id)

  return (
    <div className="page-espace w-full max-w-[880px]">
      <Link href={`/espace/dossiers/${id}`} className="lien-retour">
        {t.retourDossier}
      </Link>
      <EnteteEspace titre={t.preparation} etiquette={t.etiquette} />
      <p className="my-6">{t.explication}</p>
      <p className="mb-6">
        {t.modele}
        {deuxPoints(langue)}
        {config.modele}
      </p>
      {config.mode === 'sandbox' ? (
        <p className="border-sun bg-sun/15 mb-6 rounded-r-xl border-l-4 px-4 py-3 text-sm leading-relaxed font-semibold">
          {t.sandbox}
        </p>
      ) : null}
      {precedent ? (
        <p className="message-info mb-6">
          {choisir(langue, cautionnementsFr, cautionnementsEn).preremplissage}
        </p>
      ) : null}
      <section className="panneau-espace">
        <FormulaireActe
          dossier={id}
          locataire={d.locataire_nom ? String(d.locataire_nom) : (precedent?.locataire ?? '')}
          logement={precedent?.logement ?? ''}
        />
      </section>
    </div>
  )
}
