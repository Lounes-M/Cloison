import Link from 'next/link'
import { EspaceActe } from '@/components/dossiers/EspaceActe'
import { FormulaireRetrouverActe } from '@/components/forms/FormulaireRetrouverActe'
import { EnteteEspace } from '@/components/ui/EnteteEspace'
import { accesActeDepuisCookies } from '@/lib/acces/acte'
import { accesActe as tFr } from '@/lib/content/acces-acte'
import { accesActe as tEn } from '@/lib/content/en/acces-acte'
import { titres as titresEn } from '@/lib/content/en/titres'
import { titres as titresFr } from '@/lib/content/titres'
import { choisir } from '@/lib/i18n'
import { langueEspace, titreEspace } from '@/lib/langue-espace'

export const generateMetadata = () => titreEspace(titresFr.monActe, titresEn.monActe)
// L'envoi du lien se fait apres la reponse a la demande : dix secondes au plus.
export const maxDuration = 30

/**
 * « Retrouver mon acte » (migration 0108) : la porte et l'espace, a la meme
 * adresse.
 *
 * Avec un acces valide, le garant lit son acte. Sans lui, il demande un lien
 * par son adresse. La page ne dit jamais pourquoi un lien ne s'ouvre plus :
 * expire, ferme ou jamais emis, la reponse est la meme.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ etat?: string | string[] }>
}) {
  const langue = await langueEspace()
  const { etat } = await searchParams
  const acces = await accesActeDepuisCookies()
  if (acces)
    return <EspaceActe actes={acces.actes} langue={langue} erreurFermeture={etat === 'fermeture'} />
  const t = choisir(langue, tFr, tEn).porte
  return (
    <div className="panneau-espace w-full max-w-[540px] self-start">
      <EnteteEspace titre={t.titre} etiquette={t.etiquette} ton="sun" />
      {etat === 'invalide' || etat === 'ferme' ? (
        <p role="status" className="message-info mb-5">
          {etat === 'ferme' ? t.ferme : t.lienInvalide}
        </p>
      ) : null}
      <p className="text-[15px] leading-relaxed font-medium">{t.texte}</p>
      <p className="text-muted mt-3 text-[14px] leading-relaxed font-medium">{t.ouvre}</p>
      <FormulaireRetrouverActe />
      <p className="border-ink/15 text-muted mt-8 border-t pt-5 text-[14px] leading-relaxed font-medium">
        {t.enCours}
      </p>
      <p className="text-[14px]">
        <Link
          href="/lien-invalide"
          className="text-cobalt inline-flex min-h-[44px] items-center font-bold underline underline-offset-2"
        >
          {t.enCoursLien}
        </Link>
      </p>
    </div>
  )
}
