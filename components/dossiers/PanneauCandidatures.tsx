import { FormulaireAutreCandidature } from '@/components/forms/FormulaireAutreCandidature'
import type { MesCandidatures } from '@/lib/candidatures/lecture'
import { autreCandidature as texteFr } from '@/lib/content/autre-candidature'
import { autreCandidature as texteEn } from '@/lib/content/en/autre-candidature'
import { statuts as statutsEn } from '@/lib/content/en/locataire'
import { statuts as statutsFr } from '@/lib/content/locataire'
import { choisir, locale } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
import { entrerDansCandidature } from '@/lib/locataire/action-autre-candidature'

/** Les candidatures qui comptent dans le plafond de la recherche (0115). */
const EN_COURS = ['ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant', 'transmis']
const PLAFOND = 5

/**
 * Les candidatures du locataire (migration 0115) : celles de sa recherche,
 * avec le geste qui fait passer de l'une a l'autre, et le formulaire qui en
 * ouvre une nouvelle.
 *
 * Rien ici ne vient d'un autre dossier que par la fonction `mes_candidatures`,
 * qui ne rend que ce que le locataire a lui-meme cree : l'agence, le logement
 * et le statut de chacune de ses candidatures.
 */
export async function PanneauCandidatures({
  dossierId,
  recherche,
  refuse,
  couverte,
  garant,
}: {
  dossierId: string
  recherche: MesCandidatures
  /** La candidature affichee a ete refusee par son agence. */
  refuse: boolean
  /** Elle n'attend aucun paiement parce que la recherche est deja reglee. */
  couverte: boolean
  /** Le garant qui a deja commence son dossier ici, s'il y en a un. */
  garant: string | null
}) {
  const langue = await langueEspace()
  const t = choisir(langue, texteFr, texteEn).locataire
  const statuts = choisir(langue, statutsFr, statutsEn)
  const jour = (instant: string) =>
    new Date(instant).toLocaleDateString(locale(langue), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Europe/Paris',
    })
  const plusieurs = recherche.candidatures.length > 1
  const plafondAtteint =
    recherche.candidatures.filter((c) => EN_COURS.includes(c.statut)).length >= PLAFOND

  return (
    <section id="candidatures" tabIndex={-1} className="panneau-espace mt-6">
      <h2 className="text-xl font-bold">{t.titre}</h2>
      <p className="text-muted mt-2 text-[14px] leading-relaxed font-medium">
        {refuse && recherche.ouvrable ? t.aideRefus : t.aide}
      </p>
      {couverte ? <p className="mt-3 text-[14px] font-semibold">{t.couverte}</p> : null}

      {plusieurs ? (
        <>
          <h3 className="mt-6 text-[15px] font-bold">{t.listeTitre}</h3>
          <ul className="mt-3 flex flex-col gap-2">
            {recherche.candidatures.map((c) => {
              const designation = `${c.agence ?? t.sansAgence}${c.logement ? ` · ${c.logement}` : ''}`
              return (
                <li
                  key={c.dossier}
                  className="bg-paper outlined flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="text-[14px] font-bold break-words">{designation}</p>
                    <p className="text-muted mt-0.5 text-[13px] font-medium">
                      {statuts[c.statut]?.libelle ?? statuts.ouvert!.libelle}
                      {' · '}
                      {t.ouverteLe(jour(c.ouverte_le))}
                      {' · '}
                      {c.reference}
                    </p>
                  </div>
                  {c.courante ? (
                    <span className="text-[13px] font-bold">{t.courante}</span>
                  ) : (
                    <form action={entrerDansCandidature}>
                      <input type="hidden" name="dossier" value={dossierId} />
                      <input type="hidden" name="candidature" value={c.dossier} />
                      <button type="submit" className="btn btn-secondaire">
                        {t.ouvrir}
                        <span className="sr-only"> ({designation})</span>
                      </button>
                    </form>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      ) : null}

      {recherche.ouvrable ? (
        <>
          <h3 className="mt-6 text-[15px] font-bold">{t.nouvelle.titre}</h3>
          <FormulaireAutreCandidature
            dossierId={dossierId}
            reglee={recherche.reglee}
            garant={garant}
          />
        </>
      ) : plafondAtteint ? (
        <p className="mt-6 text-[14px] leading-relaxed font-medium">{t.plafond}</p>
      ) : null}
    </section>
  )
}
