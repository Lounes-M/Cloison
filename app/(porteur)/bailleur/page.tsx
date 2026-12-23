import { EnteteEspace } from '@/components/ui/EnteteEspace'
import { accordBailleur as tFr } from '@/lib/content/accord-bailleur'
import { accordBailleur as tEn } from '@/lib/content/en/accord-bailleur'
import { titres as titresEn } from '@/lib/content/en/titres'
import { titres as titresFr } from '@/lib/content/titres'
import { choisir } from '@/lib/i18n'
import { langueEspace, titreEspace } from '@/lib/langue-espace'

export const generateMetadata = () =>
  titreEspace(titresFr.bailleurInvalide, titresEn.bailleurInvalide)

/**
 * Un lien de bailleur refuse arrive ici (migration 0117), quelle que soit la
 * raison : expire, retire par l'agence, jamais emis, ou dossier qui n'attend
 * plus de reponse. La page ne dit pas laquelle. La distinguer apprendrait a
 * qui essaie des liens ce qui a cede, et la reponse d'un bailleur de bonne
 * foi est la meme dans tous les cas : en demander un autre a son agence.
 *
 * Une seule autre chose se dit ici : que la lecture a echoue, et que le lien
 * vaut peut-etre encore.
 */
export default async function PageLienBailleurInvalide({
  searchParams,
}: {
  searchParams: Promise<{ etat?: string | string[] }>
}) {
  const t = choisir(await langueEspace(), tFr, tEn).bailleur
  const { etat } = await searchParams
  const bloc = etat === 'indisponible' ? t.indisponible : t.invalide
  return (
    <div className="panneau-espace w-full max-w-[540px] self-start">
      <EnteteEspace titre={bloc.titre} etiquette={t.etiquette} ton="sun" />
      <p className="text-[15px] leading-relaxed font-medium">{bloc.texte}</p>
    </div>
  )
}
