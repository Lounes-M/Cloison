import { PageJuridique, SectionJuridique } from '@/components/juridique/PageJuridique'
import * as en from '@/lib/content/en/juridique'
import * as fr from '@/lib/content/juridique'
import { choisir, type Langue } from '@/lib/i18n'
import { editeurAffiche } from '@/lib/juridique/editeur'

/** La declaration d'accessibilite : ce qui est controle, ce qui ne l'est pas, a qui ecrire. */
export function PageAccessibilite({ langue = 'fr' }: { langue?: Langue }) {
  const textes = choisir(langue, fr.accessibilite, en.accessibilite)
  const { courriel } = editeurAffiche(langue)

  return (
    <PageJuridique
      langue={langue}
      titre={textes.titre}
      incomplet={false}
      miseAJour={textes.etablie}
    >
      <p>{textes.introduction}</p>
      {textes.sections.map((section) => (
        <SectionJuridique key={section.id} titre={section.titre} paragraphes={section.paragraphes}>
          {section.id === 'contact' ? (
            <p>
              {textes.contact}{' '}
              <a
                href={`mailto:${courriel}`}
                className="inline-flex min-h-[44px] items-center underline underline-offset-4"
              >
                {courriel}
              </a>
            </p>
          ) : null}
        </SectionJuridique>
      ))}
    </PageJuridique>
  )
}
