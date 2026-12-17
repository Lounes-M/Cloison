import type { Candidature } from '@/lib/agences/candidatures'
import { candidatureComplete as texteFr } from '@/lib/content/candidature-complete'
import { candidatureComplete as texteEn } from '@/lib/content/en/candidature-complete'
import { choisir, locale } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'

/**
 * Ce que le locataire a ajoute a sa candidature (migration 0112), sur la fiche
 * du dossier : la garantie d'organisme qu'il declare, et son DossierFacile.
 *
 * Deux choses que l'agence doit lire sans se tromper. La garantie est une
 * declaration : Cloison ne la verifie pas et ne prepare aucun acte pour elle.
 * Le DossierFacile s'ouvre chez DossierFacile, par une route qui compte chaque
 * ouverture ; son lien n'est ecrit nulle part dans cette page.
 */
export async function CandidatureLocataire({
  dossierId,
  candidature,
  indisponible = false,
}: {
  dossierId: string
  candidature: Candidature | null
  /** L'ouverture du lien vient d'echouer : la route a renvoye ici. */
  indisponible?: boolean
}) {
  const langue = await langueEspace()
  const texte = choisir(langue, texteFr, texteEn)
  const t = texte.agence
  const garantie = candidature?.garantie ?? null
  const partage = candidature?.dossierfacile ?? null
  if (!garantie && !partage && !indisponible) return null

  const jour = (instant: string) =>
    new Date(instant).toLocaleDateString(locale(langue), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Europe/Paris',
    })

  return (
    <section id="candidature" tabIndex={-1} className="panneau-espace mt-4">
      <h2 className="text-lg font-bold">{t.titre}</h2>
      {indisponible ? (
        <p role="alert" className="message-erreur mt-3">
          {t.dossierfacile.indisponible}
        </p>
      ) : null}

      {garantie ? (
        <div className="mt-3">
          <h3 className="text-[15px] font-bold">{t.garantie.titre}</h3>
          <p className="mt-1 text-[14px] leading-relaxed font-semibold">
            {garantie.organisme === 'visale' || !garantie.nom
              ? t.garantie.declaree.visale(jour(garantie.declareeLe))
              : t.garantie.declaree.autre(garantie.nom, jour(garantie.declareeLe))}
          </p>
          <p className="mt-2 text-[14px] leading-relaxed font-medium">{t.garantie.limite}</p>
          {garantie.organisme === 'visale' ? (
            <p className="mt-2 text-[14px] leading-relaxed font-medium">
              {t.garantie.visale.texte}{' '}
              <a
                href={t.garantie.visale.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-cobalt inline-flex min-h-[44px] items-center font-bold underline underline-offset-4"
              >
                {t.garantie.visale.libelle}
                <span className="sr-only"> ({texte.nouvelOnglet})</span>
              </a>
            </p>
          ) : null}
          <p className="text-muted mt-2 text-[13px] leading-relaxed font-medium">
            {t.garantie.suite}
          </p>
        </div>
      ) : null}

      {partage ? (
        <div className={garantie ? 'border-ink/15 mt-5 border-t pt-5' : 'mt-3'}>
          <h3 className="text-[15px] font-bold">{t.dossierfacile.titre}</h3>
          <p className="mt-1 text-[14px] leading-relaxed font-semibold">
            {t.dossierfacile.partage[partage.sorte](jour(partage.partageLe))}
          </p>
          <p className="mt-1 text-[14px] leading-relaxed font-medium">
            {partage.ouvertures === 0 || !partage.ouvertLe
              ? t.dossierfacile.ouvertures.aucune
              : partage.ouvertures === 1
                ? t.dossierfacile.ouvertures.une(jour(partage.ouvertLe))
                : t.dossierfacile.ouvertures.plusieurs(partage.ouvertures, jour(partage.ouvertLe))}
          </p>
          {/* Un lien ordinaire, pas un formulaire ni un `Link` : la route
              redirige hors du site, et rien ne doit la precharger. */}
          <a
            href={`/espace/dossiers/${dossierId}/dossierfacile`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondaire mt-4"
          >
            {t.dossierfacile.ouvrir}
            <span className="sr-only"> ({texte.nouvelOnglet})</span>
          </a>
          <p className="text-muted mt-3 text-[13px] leading-relaxed font-medium">
            {t.dossierfacile.aide}
          </p>
        </div>
      ) : null}
    </section>
  )
}
