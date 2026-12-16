import { RemiseBail } from '@/components/dossiers/RemiseBail'
import { EnteteEspace } from '@/components/ui/EnteteEspace'
import { Icone } from '@/components/ui/Icone'
import type { ActeAccessible } from '@/lib/acces/acte'
import { CHEMIN_ESPACE_ACTE } from '@/lib/acces/acte'
import { CITATION_RESILIATION, MODELE_CAUTIONNEMENT } from '@/lib/acte/modele-cautionnement'
import { accesActe as tFr } from '@/lib/content/acces-acte'
import { accesActe as tEn } from '@/lib/content/en/acces-acte'
import { signature as signatureEn } from '@/lib/content/en/signature'
import { signature as signatureFr } from '@/lib/content/signature'
import { choisir, deuxPoints, locale, type Langue } from '@/lib/i18n'
import { fermerAccesActe } from '@/lib/signature/action-acces'
import { bauxDeLActe } from '@/lib/signature/bail'
import type { BailSuivi } from '@/lib/signature/bail-format'
import { accesActe } from '@/lib/signature/lecture'
import { ouvrirContexteActe } from '@/lib/signature/parcours'
import { engagementEnonce } from '@/lib/signature/parcours-types'
import type { ContexteActe, DossierActe } from '@/lib/signature/parcours-types'

type Detail = {
  acte: ActeAccessible
  d: DossierActe
  contexte: ContexteActe
  baux: BailSuivi[] | null
}

/**
 * Ce qu'un acte donne a lire : ses fichiers, ses baux et son contexte scelle.
 * Rien si la base ne l'ouvre plus : l'acte disparait de la page, sans erreur.
 */
async function lire(acte: ActeAccessible): Promise<Detail | null> {
  try {
    const { db, d } = await accesActe(acte.id, 'acces')
    const { cle, contexte } = ouvrirContexteActe(d)
    cle.fill(0)
    return { acte, d, contexte, baux: await bauxDeLActe(db, acte.id) }
  } catch {
    return null
  }
}

/**
 * La duree de l'engagement, telle que l'acte l'enonce.
 *
 * Elle n'est rappelee que pour un acte redige depuis le modele Cloison en
 * vigueur, dont on sait ce qu'il ecrit : la date de fin scellee avec l'acte,
 * et le texte de loi qu'il reproduit. Pour tout autre acte, la page renvoie
 * au document, qui seul fait foi.
 */
function Engagement({ detail, langue }: { detail: Detail; langue: Langue }) {
  const t = choisir(langue, tFr, tEn).espace.engagement
  const { contexte, d } = detail
  const enonce = d.acte.modele === MODELE_CAUTIONNEMENT ? engagementEnonce(contexte) : null
  // Une date sans heure ne change pas de jour avec le fuseau.
  const jour = (iso: string) =>
    new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale(langue), {
      timeZone: 'UTC',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  return (
    <section className="panneau-espace mt-6">
      <h2 className="text-muted text-xs font-semibold">{t.titre}</h2>
      {enonce ? (
        enonce.jusqu_au ? (
          <p className="mt-3 text-sm leading-relaxed">{t.determinee(jour(enonce.jusqu_au))}</p>
        ) : (
          <>
            <p className="mt-3 text-sm leading-relaxed">{t.indeterminee}</p>
            <blockquote
              lang="fr"
              className="border-ink/15 mt-3 border-l-2 pl-4 text-sm leading-relaxed"
            >
              {CITATION_RESILIATION}
            </blockquote>
          </>
        )
      ) : (
        <p className="mt-3 text-sm leading-relaxed">{t.inconnue}</p>
      )}
      <p className="text-muted mt-3 text-sm leading-relaxed">{t.faitFoi}</p>
    </section>
  )
}

/**
 * L'espace reduit a l'acte, sous un acces durable (migration 0108).
 *
 * Le garant y retrouve son acte signe, sa preuve, le bail remis et la duree
 * de son engagement. Rien du dossier, qui n'existe plus : ni pieces, ni
 * montants, ni locataire.
 */
export async function EspaceActe({
  actes,
  langue,
  erreurFermeture,
}: {
  actes: ActeAccessible[]
  langue: Langue
  erreurFermeture: boolean
}) {
  const t = choisir(langue, tFr, tEn)
  const signature = choisir(langue, signatureFr, signatureEn)
  const details = (await Promise.all(actes.map(lire))).filter((d): d is Detail => d !== null)
  const date = (iso: string) =>
    new Date(iso).toLocaleDateString(locale(langue), {
      // Un instant, pas une date : il se lit a l'heure de Paris, pas a celle du serveur.
      timeZone: 'Europe/Paris',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  const instant = (iso: string) =>
    new Date(iso).toLocaleString(locale(langue), {
      timeZone: 'Europe/Paris',
      dateStyle: 'long',
      timeStyle: 'short',
    })
  // Tous les actes d'un acces se ferment ensemble, a l'echeance la plus proche pres.
  const fermeture = actes.map((a) => a.expire_le).sort()[0]!
  return (
    <div className="page-espace w-full max-w-[880px]">
      <EnteteEspace titre={t.espace.titre(actes.length)} etiquette={t.espace.etiquette} ton="sun">
        <p>{t.espace.texte}</p>
        <p className="mt-2">{t.espace.fermeture(instant(fermeture))}</p>
      </EnteteEspace>
      {erreurFermeture ? (
        <p role="alert" className="message-erreur mb-5">
          {t.porte.fermetureErreur}
        </p>
      ) : null}
      {/* La base vient de dire que l'acces vaut : si aucun acte ne se lit, c'est
          une panne passagere, pas un refus. */}
      {details.length === 0 ? (
        <p role="alert" className="message-erreur mb-5">
          {t.espace.indisponible}
        </p>
      ) : null}
      {details.map((detail, rang) => {
        const { acte, d, baux } = detail
        const racine = `${CHEMIN_ESPACE_ACTE}/${acte.id}`
        return (
          <section key={acte.id} className={rang > 0 ? 'border-ink/15 mt-10 border-t pt-8' : ''}>
            {details.length > 1 ? (
              <h2 className="font-display mb-4 text-xl">{t.espace.acte(rang + 1)}</h2>
            ) : null}
            {acte.environnement === 'sandbox' ? (
              <p className="border-sun bg-sun/15 mb-5 rounded-r-xl border-l-4 px-4 py-3 text-sm leading-relaxed font-semibold">
                {signature.sandbox}
              </p>
            ) : null}
            <dl className="panneau-espace grid gap-6 sm:grid-cols-3">
              {(
                [
                  [t.espace.agence, acte.agence],
                  [t.espace.archive, date(acte.archive_le)],
                  [t.espace.conserve, date(acte.conserver_jusqu_au)],
                ] as const
              ).map(([libelle, valeur]) => (
                <div key={libelle} className="min-w-0">
                  <dt className="text-muted text-xs font-semibold">
                    {libelle}
                    {deuxPoints(langue)}
                  </dt>
                  <dd className="mt-2 font-bold break-words">{valeur}</dd>
                </div>
              ))}
            </dl>
            <ul aria-label={t.espace.documents} className="mt-6 grid gap-3 sm:grid-cols-2">
              {(['acte', 'preuve'] as const)
                .filter((nature) => d.fichiers.some((f) => f.nature === nature && f.confirme))
                .map((nature) => (
                  <li key={nature}>
                    <a
                      className="lien-espace h-full w-full justify-start gap-3 py-4 text-left"
                      href={`${racine}/${nature}`}
                    >
                      <Icone nom="fichier" className="text-cobalt size-5" />
                      {signature[nature]}
                    </a>
                  </li>
                ))}
            </ul>
            {baux ? (
              <RemiseBail
                id={acte.id}
                partie="garant"
                langue={langue}
                baux={baux}
                etape={d.acte.etape}
                attendu={false}
                racine={racine}
              />
            ) : null}
            <Engagement detail={detail} langue={langue} />
          </section>
        )
      })}
      <form action={fermerAccesActe} className="border-ink/15 mt-10 border-t pt-6">
        <p className="text-muted text-sm leading-relaxed">{t.espace.fermerAide}</p>
        <button type="submit" className="btn btn-secondaire mt-4">
          {t.espace.fermer}
        </button>
      </form>
    </div>
  )
}
