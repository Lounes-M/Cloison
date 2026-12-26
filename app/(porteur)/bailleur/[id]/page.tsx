import Link from 'next/link'
import { redirect } from 'next/navigation'

import { SyntheseBailleur } from '@/components/bailleur/SyntheseBailleur'
import { FormulaireAffichageBailleur } from '@/components/forms/FormulaireAffichageBailleur'
import { FormulaireReponseBailleur } from '@/components/forms/FormulaireReponseBailleur'
import { EnteteEspace } from '@/components/ui/EnteteEspace'
import { accordDeLaPage } from '@/lib/bailleur/accord'
import { CHEMIN_BAILLEUR } from '@/lib/bailleur/jeton'
import { accordBailleur as tFr } from '@/lib/content/accord-bailleur'
import { accordBailleur as tEn } from '@/lib/content/en/accord-bailleur'
import { natures as naturesEn } from '@/lib/content/en/espace'
import { synthese as syntheseEn } from '@/lib/content/en/synthese'
import { titres as titresEn } from '@/lib/content/en/titres'
import { natures as naturesFr } from '@/lib/content/espace'
import { synthese as syntheseFr } from '@/lib/content/synthese'
import { titres as titresFr } from '@/lib/content/titres'
import { formatsSynthese } from '@/lib/dossiers/synthese-donnees'
import { choisir, deuxPoints, lien, locale } from '@/lib/i18n'
import { langueEspace, titreEspace } from '@/lib/langue-espace'

export const generateMetadata = () => titreEspace(titresFr.bailleur, titresEn.bailleur)

/**
 * La page d'un lien envoye au bailleur (migration 0117).
 *
 * Deux etats, et c'est la base qui dit lequel. Tant que le bailleur n'a pas
 * demande a voir la synthese, ou une fois ses trente minutes passees, la page
 * est une porte : elle nomme l'agence et le logement, rien du candidat. Apres
 * son geste, elle affiche la synthese et recoit sa reponse.
 *
 * Le lien se verifie a chaque requete, sur le cookie de cette page et de
 * nulle autre. Un lien qui ne s'ouvre plus renvoie a la page qui le dit.
 */
export default async function PageLienBailleur({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ etat?: string | string[] }>
}) {
  const { id } = await params
  const { etat } = await searchParams
  const langue = await langueEspace()
  const t = choisir(langue, tFr, tEn).bailleur

  const lecture = await accordDeLaPage(id)
  if (lecture.etat === 'absent') redirect(CHEMIN_BAILLEUR)
  // Une panne se dit ici, a la meme adresse : recharger la page suffit.
  if (lecture.etat === 'panne')
    return (
      <div className="panneau-espace w-full max-w-[540px] self-start">
        <EnteteEspace titre={t.indisponible.titre} etiquette={t.etiquette} ton="sun" />
        <p className="text-[15px] leading-relaxed font-medium">{t.indisponible.texte}</p>
      </div>
    )

  const a = lecture.accord
  const { jour } = formatsSynthese(langue)
  const confidentialite = (
    <p className="border-ink/15 text-muted mt-8 border-t pt-5 text-[13px] leading-relaxed font-medium">
      {t.confidentialite.texte}{' '}
      <Link
        href={lien(langue, '/confidentialite')}
        className="text-cobalt font-bold underline underline-offset-2"
      >
        {t.confidentialite.lien}
      </Link>
    </p>
  )

  if (!a.synthese || !a.empreinte) {
    const echeance = new Date(a.expire_le).toLocaleString(locale(langue), {
      timeZone: 'Europe/Paris',
      dateStyle: 'long',
      timeStyle: 'short',
    })
    return (
      <div className="panneau-espace w-full max-w-[640px] self-start">
        <EnteteEspace titre={t.porte.titre(a.agence)} etiquette={t.etiquette} ton="sun" />
        {etat === 'relire' ? (
          <p role="status" className="message-info mb-5">
            {t.reponse.erreurs.relire}
          </p>
        ) : null}
        {a.accepte_le ? (
          <p role="status" className="message-succes mb-5">
            {t.porte.dejaAccepte(jour(a.accepte_le))}
          </p>
        ) : a.discussion_le ? (
          <p role="status" className="message-info mb-5">
            {t.porte.dejaDiscussion(jour(a.discussion_le))}
          </p>
        ) : null}
        <p className="text-[15px] leading-relaxed font-medium">{t.porte.texte(a.logement)}</p>
        <p className="text-muted mt-3 text-[14px] leading-relaxed font-medium">{t.porte.contenu}</p>
        <p className="text-muted mt-3 text-[14px] leading-relaxed font-medium">{t.porte.trace}</p>
        {a.epuise ? (
          <p role="status" className="message-info mt-6">
            {t.porte.epuise}
          </p>
        ) : (
          <FormulaireAffichageBailleur accord={a.id} />
        )}
        <p className="text-muted mt-6 text-[13px] leading-relaxed font-medium">
          {t.porte.reference}
          {deuxPoints(langue)} <span className="text-ink font-semibold">{a.reference}</span>
          <br />
          {t.porte.validite(echeance)}
        </p>
        {confidentialite}
      </div>
    )
  }

  const pdf = choisir(langue, syntheseFr, syntheseEn).pdf
  return (
    <div className="flex w-full max-w-[860px] flex-col gap-8 self-start">
      <div className="panneau-espace">
        <EnteteEspace titre={pdf.titre} etiquette={t.etiquette} ton="sun">
          {a.accepte_le
            ? t.synthese.sousTitreAcceptee(a.agence)
            : t.synthese.sousTitre(a.agence, jour(new Date()))}
        </EnteteEspace>
        <SyntheseBailleur
          donnees={a.synthese}
          langue={langue}
          textes={pdf}
          natures={choisir(langue, naturesFr, naturesEn)}
        />
        <p className="text-muted mt-8 text-[13px] leading-relaxed font-medium">{t.synthese.pied}</p>
      </div>

      <section className="panneau-espace">
        <h2 className="text-xl font-bold">{t.reponse.titre}</h2>
        {a.accepte_le ? (
          <p role="status" className="message-succes">
            {t.reponse.accepte(jour(a.accepte_le))}
          </p>
        ) : (
          <>
            <p className="text-[14px] leading-relaxed font-medium">{t.reponse.aide}</p>
            <p className="text-muted mt-2 mb-5 text-[13px] leading-relaxed font-medium">
              {t.reponse.discrimination}
            </p>
            <FormulaireReponseBailleur
              accord={a.id}
              empreinte={a.empreinte}
              discussion={a.discussion_le ? jour(a.discussion_le) : null}
            />
          </>
        )}
        {confidentialite}
      </section>
    </div>
  )
}
