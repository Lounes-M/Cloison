import Link from 'next/link'
import { notFound } from 'next/navigation'
import { z } from 'zod'

import { dureeEnMots, engagementEnMots } from '@/components/agences/CarteCautionnement'
import { FormulaireNouveauDossier } from '@/components/forms/FormulaireNouveauDossier'
import { EnteteEspace } from '@/components/ui/EnteteEspace'
import { lireCautionnement } from '@/lib/agences/cautionnements'
import { cautionnements as tFr } from '@/lib/content/cautionnements'
import { cautionnements as tEn } from '@/lib/content/en/cautionnements'
import { choisir, deuxPoints } from '@/lib/i18n'
import { langueEspace, titreEspace } from '@/lib/langue-espace'
import { accesActe } from '@/lib/signature/lecture'
import { ouvrirContexteActe } from '@/lib/signature/parcours'

export const generateMetadata = () =>
  titreEspace(tFr.renouvellement.titre, tEn.renouvellement.titre)

/**
 * Renouveler un cautionnement (migration 0111) : l'agence ouvre un dossier
 * pour le meme locataire, que la base relie a l'acte precedent. Un engagement
 * ne se prolonge pas ; le garant en signe un nouveau.
 */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const langue = await langueEspace()
  const t = choisir(langue, tFr, tEn)

  const { id } = await params
  if (!z.uuid().safeParse(id).success) notFound()
  // L'agence verifiee de l'acte, et lui seul : sinon la page n'existe pas.
  const acces = await accesActe(id, 'agence').catch(() => null)
  if (!acces || acces.d.acte.etape !== 'archive') notFound()
  const { cle, contexte } = ouvrirContexteActe(acces.d)
  cle.fill(0)
  const c = await lireCautionnement(acces.db, id, contexte).catch(() => null)
  // Un acte de test n'ouvre pas de dossier reel ; un engagement sans terme ne se renouvelle pas.
  if (!c || c.environnement !== 'production' || c.duree === 'indeterminee') notFound()
  const r = c.registre
  const champs: [string, string][] = [
    [t.ligne.garant, c.garant ?? t.ligne.nonConserve],
    [t.ligne.locataire, r?.locataire ?? t.ligne.nonConserve],
    [t.ligne.logement, r?.logement ?? c.bien ?? t.ligne.nonConserve],
    [t.ligne.engagement, engagementEnMots(c, langue)],
    [t.ligne.duree, dureeEnMots(c, langue)],
  ]
  return (
    <div className="page-espace w-full max-w-[880px]">
      <Link className="lien-retour" href={`/espace/actes/${id}`}>
        {t.renouvellement.retour}
      </Link>
      <EnteteEspace titre={t.renouvellement.titre} etiquette={t.renouvellement.etiquette}>
        <p>{t.renouvellement.explication}</p>
      </EnteteEspace>
      <section className="panneau-espace">
        <h2 className="text-muted text-xs font-semibold">{t.renouvellement.precedent}</h2>
        <dl className="mt-3 grid gap-2 text-sm leading-relaxed">
          {champs.map(([libelle, valeur]) => (
            <div key={libelle}>
              <dt className="inline font-semibold">
                {libelle}
                {deuxPoints(langue)}
              </dt>
              <dd className="inline break-words">{valeur}</dd>
            </div>
          ))}
        </dl>
      </section>
      {c.renouvelePar ? (
        <div className="panneau-espace mt-6">
          <p role="status" className="message-info">
            {t.renouvellement.dejaRenouvele}
          </p>
          <p className="mt-4">
            <Link className="lien-espace" href={`/espace/actes/${c.renouvelePar}`}>
              {t.ligne.voirSuivant}
            </Link>
          </p>
        </div>
      ) : c.dossierRenouvellement ? (
        <div className="panneau-espace mt-6">
          <p role="status" className="message-info">
            {t.renouvellement.dejaEnCours}
          </p>
          <p className="mt-4">
            <Link className="lien-espace" href={`/espace/dossiers/${c.dossierRenouvellement}`}>
              {t.ligne.voirDossier}
            </Link>
          </p>
        </div>
      ) : (
        <section className="panneau-espace mt-6">
          <p className="text-muted mb-5 text-sm leading-relaxed">{t.renouvellement.tarif}</p>
          <FormulaireNouveauDossier
            verifiee
            renouvelle={id}
            logementId={c.logementId ?? undefined}
          />
        </section>
      )}
    </div>
  )
}
