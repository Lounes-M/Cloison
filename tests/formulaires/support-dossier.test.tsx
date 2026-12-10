// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { rendre, valeur } from './outils'

import { FormulaireSupportDossier } from '@/components/forms/FormulaireSupportDossier'
import { aideDossier, categoriesSupport } from '@/lib/content/support-dossier'
import { preparerMessageSupport } from '@/lib/support/message'

const BASE = { adresse: 'support@cloison.example', reference: 'CL20260042' } as const
const message = (espace: 'locataire' | 'garant', categorie: string) =>
  preparerMessageSupport({ ...BASE, espace, categorie: categorie as never, langue: 'fr' })!

test("la liste ne propose que les categories de l'espace, et l'apercu suit le choix", async () => {
  const { utilisateur } = rendre(<FormulaireSupportDossier {...BASE} espace="garant" />)
  const categories = screen.getByLabelText(aideDossier.categorie) as HTMLSelectElement
  expect([...categories.options].map((o) => o.value)).toEqual([...categoriesSupport.garant])

  const apercu = screen.getByLabelText(aideDossier.apercu)
  expect(apercu).toHaveProperty('readOnly', true)
  expect(valeur(apercu)).toBe(message('garant', categories.value).texte)
  expect(valeur(apercu)).toContain('CL20260042')

  const autre = categoriesSupport.garant.at(-1)!
  await utilisateur.selectOptions(categories, autre)
  expect(valeur(apercu)).toBe(message('garant', autre).texte)
  expect(screen.getByRole('link', { name: aideDossier.ouvrir }).getAttribute('href')).toBe(
    message('garant', autre).lien,
  )
})

test('copier le message confirme, et changer de categorie efface la confirmation', async () => {
  const { utilisateur } = rendre(<FormulaireSupportDossier {...BASE} espace="locataire" />)
  await utilisateur.click(screen.getByRole('button', { name: aideDossier.copier }))
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe(aideDossier.copieLocataire),
  )
  expect(await navigator.clipboard.readText()).toBe(
    valeur(screen.getByLabelText(aideDossier.apercu)),
  )

  await utilisateur.selectOptions(
    screen.getByLabelText(aideDossier.categorie),
    categoriesSupport.locataire.at(-1)!,
  )
  expect(screen.queryByRole('status')).toBeNull()
})

test("un presse-papiers qui refuse s'annonce comme une alerte", async () => {
  const { utilisateur } = rendre(<FormulaireSupportDossier {...BASE} espace="garant" />)
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('refus'))
  await utilisateur.click(screen.getByRole('button', { name: aideDossier.copier }))
  expect((await screen.findByRole('alert')).textContent).toBe(aideDossier.erreurCopie)
})

test.each([
  ['sans adresse de support', { adresse: '', reference: 'CL20260042' }],
  ['avec une reference mal formee', { adresse: BASE.adresse, reference: 'CL 2026/42' }],
])("%s, rien ne s'affiche plutot qu'un message faux", (_cas, props) => {
  const { container } = rendre(<FormulaireSupportDossier {...props} espace="garant" />)
  expect(container.textContent).toBe('')
})
