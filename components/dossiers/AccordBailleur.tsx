import { FormulaireLienBailleur } from '@/components/forms/FormulaireLienBailleur'
import { FormulaireRetraitLienBailleur } from '@/components/forms/FormulaireRetraitLienBailleur'
import {
  rubriqueBailleurVisible,
  type AccordsBailleur,
  type LienBailleur,
} from '@/lib/agences/accords-bailleur'
import { accordBailleur as texteFr } from '@/lib/content/accord-bailleur'
import { accordBailleur as texteEn } from '@/lib/content/en/accord-bailleur'
import { choisir, locale } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'

/**
 * L'accord du bailleur, sur la fiche du dossier (migration 0117) : envoyer un
 * lien, relire ceux qui sont partis et ce que le bailleur en a fait.
 *
 * La base decide de tout : `envoi` dit si un lien peut encore partir, et
 * chaque lien porte son etat. Cet ecran ne montre ni lien ni adresse entiere,
 * la base ne les ayant pas.
 *
 * La rubrique s'efface la ou elle n'a rien a dire : un dossier qui n'est pas
 * a un stade ou l'avis se demande, et pour lequel aucun lien n'est parti.
 */
export async function AccordBailleur({
  dossierId,
  statut,
  demonstration,
  agenceVerifiee,
  accords,
  panne,
}: {
  dossierId: string
  statut: string
  demonstration: boolean
  agenceVerifiee: boolean
  accords: AccordsBailleur | null
  /** La lecture des liens a echoue : la rubrique le dit au lieu de se taire. */
  panne: boolean
}) {
  const langue = await langueEspace()
  const t = choisir(langue, texteFr, texteEn).agence
  if (!rubriqueBailleurVisible(statut, agenceVerifiee, accords)) return null
  const liens = accords?.liens ?? []

  const instant = (iso: string, heure = false) =>
    new Date(iso).toLocaleString(locale(langue), {
      timeZone: 'Europe/Paris',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      ...(heure ? { hour: '2-digit', minute: '2-digit' } : {}),
    })

  const etat = (l: LienBailleur) =>
    l.etat === 'ouvert'
      ? t.etats.ouvert(instant(l.expire_le, true))
      : l.etat === 'expire'
        ? t.etats.expire(instant(l.expire_le))
        : l.etat === 'retire' && l.retire_le
          ? t.etats.retire(instant(l.retire_le))
          : t.etats.ferme()

  return (
    <section id="bailleur" className="panneau-espace mt-8">
      <h2 className="text-xl font-bold">{t.titre}</h2>
      <p className="text-muted mt-2 text-[14px] leading-relaxed font-medium">{t.aide}</p>

      {demonstration ? (
        <p role="note" className="message-info mt-4">
          {t.demonstration}
        </p>
      ) : panne ? (
        <p role="status" className="message-info mt-4">
          {t.indisponible}
        </p>
      ) : accords?.envoi === 'ouvert' ? (
        <FormulaireLienBailleur dossierId={dossierId} />
      ) : accords ? (
        <p role="note" className="message-info mt-4">
          {accords.envoi === 'plafond' ? t.fermes.plafond : t.fermes.ferme}
        </p>
      ) : null}

      {liens.length > 0 ? (
        <>
          <h3 className="mt-6 text-[15px] font-bold">{t.liste}</h3>
          <ul className="mt-2 text-[14px]">
            {liens.map((l) => (
              <li key={l.id} className="border-ink/20 border-b py-3">
                <p className="font-semibold break-words">
                  {t.envoye(instant(l.envoye_le, true), l.destinataire)}
                  {l.par ? ` ${t.par(l.par)}` : ''}
                </p>
                <p className="text-muted mt-1 font-medium">{etat(l)}</p>
                <p className="mt-1 font-medium">
                  {l.ouvert_le
                    ? t.ouvert(instant(l.ouvert_le, true), l.ouvertures)
                    : t.jamaisOuvert}
                </p>
                {l.accepte_le ? (
                  <p className="message-succes mt-2">{t.accepte(instant(l.accepte_le, true))}</p>
                ) : l.discussion_le ? (
                  <p className="message-info mt-2">
                    {t.discussion(instant(l.discussion_le, true))}
                  </p>
                ) : null}
                {l.accepte_le && l.a_jour === false ? (
                  <p role="note" className="message-info mt-2">
                    {t.change}
                  </p>
                ) : null}
                {l.etat === 'ouvert' ? (
                  <FormulaireRetraitLienBailleur dossierId={dossierId} accord={l.id} />
                ) : null}
              </li>
            ))}
          </ul>
          <p className="text-muted mt-4 text-[13px] leading-relaxed font-medium">{t.nature}</p>
        </>
      ) : null}
    </section>
  )
}
