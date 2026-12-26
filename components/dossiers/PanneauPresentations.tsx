import { ReponsePresentation } from '@/components/forms/ReponsePresentation'
import type { MesPresentations } from '@/lib/candidatures/lecture'
import { autreCandidature as texteFr } from '@/lib/content/autre-candidature'
import { autreCandidature as texteEn } from '@/lib/content/en/autre-candidature'
import { choisir, locale } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'

export type IssuePresentation = 'faite' | 'partielle' | 'refusee'

export function lireIssuePresentation(valeur: unknown): IssuePresentation | null {
  return valeur === 'faite' || valeur === 'partielle' || valeur === 'refusee' ? valeur : null
}

/**
 * Les demandes de presentation, dans l'espace du garant (migration 0115).
 *
 * Dans sa candidature d'origine : les demandes qui l'attendent, chacune avec
 * l'agence qu'elle nomme, puis ses reponses passees, agence par agence. C'est
 * lui qui decide qui voit ses pieces, et il le retrouve ecrit ici.
 *
 * Dans une candidature nee d'une presentation : d'ou viennent ses pieces, et
 * ce qu'il lui reste a faire pour ce bail. S'il y arrive avant d'avoir
 * repondu, ou avant la fin de la copie, il lit ou reprendre.
 */
export async function PanneauPresentations({
  dossierId,
  presentations,
  issue,
}: {
  dossierId: string
  presentations: MesPresentations
  issue: IssuePresentation | null
}) {
  const langue = await langueEspace()
  const texte = choisir(langue, texteFr, texteEn).garant
  const jour = (instant: string) =>
    new Date(instant).toLocaleDateString(locale(langue), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Europe/Paris',
    })

  const { demandes, recue, attendue } = presentations
  const ouvertes = demandes.filter(
    (d) => d.etat === 'demandee' || (d.etat === 'acceptee' && !d.terminee_le),
  )
  const repondues = demandes.filter(
    (d) => d.etat === 'refusee' || (d.etat === 'acceptee' && d.terminee_le),
  )
  if (!ouvertes.length && !repondues.length && !recue && !attendue && issue !== 'refusee')
    return null

  const copiees = recue?.copiees ?? 0
  const echecs = recue?.echecs ?? 0
  const bilan = !recue
    ? null
    : echecs > 0
      ? texte.recue.partielle(recue.agence, copiees, echecs)
      : copiees > 0
        ? texte.recue.faite(recue.agence, copiees)
        : texte.recue.vide(recue.agence)

  return (
    <>
      {issue === 'refusee' ? (
        <p role="status" className="message-info mt-5">
          {texte.messages.refusee}
        </p>
      ) : null}

      {/* Arrive ici par un autre chemin que sa reponse (« Retrouver mon
          dossier ») : la demande, ou la suite de la copie, l'attend dans sa
          candidature d'origine. */}
      {attendue ? (
        <p className="message-info mt-5">{texte.recue.attendue(attendue)}</p>
      ) : recue && !recue.terminee_le ? (
        <p className="message-info mt-5">{texte.recue.enCours(recue.agence)}</p>
      ) : null}

      {recue && recue.terminee_le ? (
        <div className="mt-5">
          {issue === 'faite' || issue === 'partielle' ? (
            <p role="status" className={echecs > 0 ? 'message-info' : 'message-succes'}>
              {bilan}
            </p>
          ) : null}
          <p className="text-muted mt-3 text-[14px] leading-relaxed font-medium">
            {recue.origine ? texte.recue.origine(recue.origine) : texte.recue.origineDisparue}
            {issue === 'faite' || issue === 'partielle' ? ` ${texte.recue.retour}` : ''}
          </p>
        </div>
      ) : null}

      {ouvertes.length > 0 ? (
        <section
          id="presentation"
          tabIndex={-1}
          className="bg-sun outlined shadow-brut mt-8 rounded-[18px] p-6"
        >
          <h2 className="font-display text-xl">{texte.titre(ouvertes.length)}</h2>
          <ul className="mt-4 flex flex-col gap-6">
            {ouvertes.map((d) => (
              <li key={d.dossier} className="bg-paper outlined rounded-xl p-5">
                <ReponsePresentation
                  dossierId={dossierId}
                  demande={{
                    dossier: d.dossier,
                    agence: d.agence,
                    logement: d.logement,
                    locataire: d.locataire,
                    acceptee: d.etat === 'acceptee',
                    aCopier: d.a_copier,
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {repondues.length > 0 ? (
        <details className="aide-espace mt-5">
          <summary>{texte.reponses.titre}</summary>
          <ul className="flex flex-col gap-1.5 text-[14px] leading-relaxed font-medium">
            {repondues.map((d) => (
              <li key={d.dossier}>
                {d.etat === 'refusee'
                  ? texte.reponses.refusee(d.agence, jour(d.repondue_le ?? d.demandee_le))
                  : texte.reponses.acceptee(
                      d.agence,
                      jour(d.repondue_le ?? d.demandee_le),
                      d.copiees,
                    )}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  )
}
