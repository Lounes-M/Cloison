import { FormulaireTestApplication } from '@/components/forms/FormulaireTestApplication'
import { securite as securiteFr } from '@/lib/content/securite'
import { EnteteEspace } from '@/components/ui/EnteteEspace'
import { NavigationReglages } from '@/components/layout/NavigationReglages'
import { FormulaireApplicationSecours } from '@/components/forms/FormulaireApplicationSecours'
import { contexteApplicationSecours } from '@/lib/agences/application-secours'
import { applicationSecours as tFr } from '@/lib/content/application-secours'
import { securite as securiteEn } from '@/lib/content/en/securite'
import { applicationSecours as tEn } from '@/lib/content/en/application-secours'
import { codesRecuperation as codesFr } from '@/lib/content/codes-recuperation'
import { codesRecuperation as codesEn } from '@/lib/content/en/codes-recuperation'
import { lireCodesRecuperation } from '@/lib/agences/codes-recuperation'
import { FormulaireCodesRecuperation } from '@/components/forms/FormulaireCodesRecuperation'
import { choisir } from '@/lib/i18n'
import { langueEspace, titreEspace } from '@/lib/langue-espace'

export const generateMetadata = () => titreEspace(tFr.titre, tEn.titre)
export default async function PageApplicationSecours() {
  const langue = await langueEspace()
  const t = choisir(langue, tFr, tEn)
  const securite = choisir(langue, securiteFr, securiteEn)

  const codes = choisir(langue, codesFr, codesEn)

  const c = await contexteApplicationSecours().catch(() => null)
  // Sans la migration 0105 ou en cas de panne, la section se retire seule.
  const recuperation = c
    ? await lireCodesRecuperation().catch(() => ({ etat: 'indisponible' as const }))
    : null
  return (
    <div className="page-espace w-full max-w-[880px]">
      <EnteteEspace titre={t.titre} etiquette={t.etiquette}>
        <p>{t.aide}</p>
      </EnteteEspace>
      <NavigationReglages courant="/espace/securite" />
      {c ? (
        <section className="panneau-espace mb-6" aria-labelledby="applications-verifiees">
          <h2 id="applications-verifiees" className="mb-3 text-xl font-bold">
            {t.inventaire}
          </h2>
          <p className="mb-4">{t.aideTest}</p>
          <ul className="flex flex-col gap-4">
            {c.verifies.map((f, i) => (
              <li key={f.id} className="outlined rounded-lg p-4">
                <h3 className="font-bold">{securite.nomFacteur(i + 1, f.friendly_name)}</h3>
                <p>{t.verifiee}</p>
                <FormulaireTestApplication facteur={f.id} />
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm">{t.perte}</p>
        </section>
      ) : null}
      <div className="panneau-espace">
        <p className="mb-6">{t.precaution}</p>
        {!c ? (
          <p role="alert">{t.erreur}</p>
        ) : c.verifies.length >= 2 && !c.attente ? (
          <p role="status">{t.disponible}</p>
        ) : (
          <FormulaireApplicationSecours facteur={c.attente?.id} />
        )}
      </div>
      {recuperation && recuperation.etat !== 'indisponible' ? (
        <section className="panneau-espace mt-6" aria-labelledby="codes-recuperation">
          <h2 id="codes-recuperation" className="mb-3 text-xl font-bold">
            {codes.titre}
          </h2>
          <p className="mb-4">{codes.aide}</p>
          <FormulaireCodesRecuperation
            existant={recuperation.etat === 'pret'}
            statut={
              recuperation.etat === 'pret' ? codes.restant(recuperation.restant) : codes.aucun
            }
          />
        </section>
      ) : null}
    </div>
  )
}
