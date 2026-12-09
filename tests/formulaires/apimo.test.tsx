// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { gererApimo, ouvrirDepuisApimo, refresh } = vi.hoisted(() => ({
  gererApimo: vi.fn(),
  ouvrirDepuisApimo: vi.fn(),
  refresh: vi.fn(),
}))
vi.mock('@/lib/connecteurs/apimo/action', () => ({ gererApimo, ouvrirDepuisApimo }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import { FormulaireApimo } from '@/components/forms/FormulaireApimo'
import { FormulaireOuvertureApimo } from '@/components/forms/FormulaireOuvertureApimo'
import { apimo } from '@/lib/content/apimo'
import { interfaceEspace } from '@/lib/content/interface'

const envoi = () => Object.fromEntries((gererApimo.mock.calls.at(-1)![0] as FormData).entries())

async function remplir(utilisateur: ReturnType<typeof rendre>['utilisateur']) {
  await utilisateur.type(screen.getByLabelText(apimo.fournisseur), '1234')
  await utilisateur.type(screen.getByLabelText(apimo.agence), '5678')
  await utilisateur.type(screen.getByLabelText(new RegExp(`^${apimo.jeton}`)), 'jeton-secret')
  await utilisateur.click(screen.getByLabelText(apimo.confirmation))
}

test('les identifiants sont numeriques et bornes, le jeton masque et jamais memorise', () => {
  rendre(<FormulaireApimo agence="a1" operation="configurer" retourOuvert />)
  for (const libelle of [apimo.fournisseur, apimo.agence]) {
    const champ = screen.getByLabelText(libelle)
    expect(champ.hasAttribute('required')).toBe(true)
    expect(champ.getAttribute('pattern')).toBe('[0-9]{1,10}')
    expect(champ.getAttribute('maxlength')).toBe('10')
  }
  const jeton = screen.getByLabelText(new RegExp(`^${apimo.jeton}`))
  expect(jeton.getAttribute('type')).toBe('password')
  expect(jeton.getAttribute('minlength')).toBe('8')
  expect(jeton.getAttribute('maxlength')).toBe('200')
  expect(jeton.getAttribute('autocomplete')).toBe('off')
  expect(screen.getByLabelText(apimo.confirmation).hasAttribute('required')).toBe(true)
})

test.each([
  [
    'un identifiant avec des lettres',
    async (u: ReturnType<typeof rendre>['utilisateur']) => {
      await remplir(u)
      await u.type(screen.getByLabelText(apimo.fournisseur), 'x')
    },
  ],
  [
    'la confirmation non cochee',
    async (u: ReturnType<typeof rendre>['utilisateur']) => {
      await remplir(u)
      await u.click(screen.getByLabelText(apimo.confirmation))
    },
  ],
])('avec %s, la configuration ne part pas', async (_cas, saisir) => {
  const { utilisateur } = rendre(
    <FormulaireApimo agence="a1" operation="configurer" retourOuvert />,
  )
  await saisir(utilisateur)
  await utilisateur.click(screen.getByRole('button', { name: apimo.enregistrer }))
  expect(gererApimo).not.toHaveBeenCalled()
})

test('une configuration acceptee vide le formulaire, jeton compris, et recharge la page', async () => {
  gererApimo.mockResolvedValue({ ok: true, fait: 'configure' })
  const { utilisateur } = rendre(
    <FormulaireApimo agence="a1" operation="configurer" retourOuvert />,
  )
  await remplir(utilisateur)
  await utilisateur.click(screen.getByRole('button', { name: apimo.enregistrer }))
  expect(envoi()).toEqual({
    agence: 'a1',
    operation: 'configurer',
    fournisseur: '1234',
    agenceApimo: '5678',
    jeton: 'jeton-secret',
    confirmation: 'on',
  })
  expect((await screen.findByRole('status')).textContent).toBe(apimo.succes.configure)
  expect(valeur(screen.getByLabelText(new RegExp(`^${apimo.jeton}`)))).toBe('')
  expect(refresh).toHaveBeenCalledOnce()
})

test.each(Object.keys(apimo.echecs) as (keyof typeof apimo.echecs)[])(
  "l'echec « %s » a son propre message, et la saisie reste",
  async (motif) => {
    gererApimo.mockResolvedValue({ ok: false, motif })
    const { utilisateur } = rendre(
      <FormulaireApimo agence="a1" operation="configurer" retourOuvert />,
    )
    await remplir(utilisateur)
    await utilisateur.click(screen.getByRole('button', { name: apimo.enregistrer }))
    expect((await screen.findByRole('alert')).textContent).toBe(apimo.echecs[motif])
    expect(valeur(screen.getByLabelText(apimo.fournisseur))).toBe('1234')
    expect(refresh).not.toHaveBeenCalled()
  },
)

test("une panne de l'appel donne le message general", async () => {
  gererApimo.mockRejectedValue(new Error('reseau'))
  const { utilisateur } = rendre(<FormulaireApimo agence="a1" operation="retirer" retourOuvert />)
  await utilisateur.click(screen.getByLabelText(apimo.confirmation))
  await utilisateur.click(screen.getByRole('button', { name: apimo.retirer }))
  expect((await screen.findByRole('alert')).textContent).toBe(apimo.echecs.general)
})

test('regler le retour part de son etat actuel et dit quand il est ferme', async () => {
  gererApimo.mockResolvedValue({ ok: true, fait: 'retour' })
  const { utilisateur } = rendre(
    <FormulaireApimo agence="a1" operation="retour" retour retourOuvert={false} />,
  )
  expect(screen.queryByLabelText(apimo.fournisseur)).toBeNull()
  expect(screen.getByLabelText(apimo.retour)).toHaveProperty('checked', true)
  expect(screen.getByText(apimo.retourFerme)).toBeDefined()
  await utilisateur.click(screen.getByLabelText(apimo.retour))
  await utilisateur.click(screen.getByLabelText(apimo.confirmation))
  await utilisateur.click(screen.getByRole('button', { name: apimo.reglerRetour }))
  expect(envoi()).toEqual({ agence: 'a1', operation: 'retour', confirmation: 'on' })
  expect((await screen.findByRole('status')).textContent).toBe(apimo.succes.retour)
})

test('retirer la connexion ne demande que la confirmation', () => {
  rendre(<FormulaireApimo agence="a1" operation="retirer" retourOuvert />)
  expect(screen.getByText(apimo.retirerAide)).toBeDefined()
  expect(screen.queryByLabelText(apimo.retour)).toBeNull()
  expect(screen.getAllByRole('checkbox')).toHaveLength(1)
})

const o = apimo.ouverture
const BIENS = [
  { id: 'b1', libelle: 'T2 rue des Lilas', details: '42 m², 850 €' },
  { id: 'b2', libelle: 'Studio quai Rambaud', details: '21 m², 610 €' },
]

test('ouvrir depuis Apimo : un bien a choisir, une adresse obligatoire, un bail borne', () => {
  rendre(<FormulaireOuvertureApimo biens={BIENS} verifiee />)
  expect(screen.getByRole('group', { name: o.biens })).toBeDefined()
  const biens = screen.getAllByRole('radio') as HTMLInputElement[]
  expect(biens.map((b) => [b.value, b.required, b.checked])).toEqual([
    ['b1', true, false],
    ['b2', true, false],
  ])
  const courriel = screen.getByLabelText(o.courriel)
  expect(courriel.getAttribute('type')).toBe('email')
  expect(courriel.hasAttribute('required')).toBe(true)
  expect(screen.getByLabelText(o.bail).getAttribute('maxlength')).toBe('40')
  expect(screen.getByLabelText(o.loyer).getAttribute('inputmode')).toBe('decimal')
})

test('une agence non verifiee voit les biens mais ne peut pas ouvrir', () => {
  rendre(<FormulaireOuvertureApimo biens={BIENS} verifiee={false} />)
  expect(screen.getByLabelText(o.courriel)).toHaveProperty('disabled', true)
  expect(screen.getByLabelText(o.bail)).toHaveProperty('disabled', true)
  expect(screen.getByLabelText(o.loyer)).toHaveProperty('disabled', true)
  expect(screen.getByLabelText(interfaceEspace.invitation.locataire)).toHaveProperty(
    'disabled',
    true,
  )
  expect(screen.getByRole('button', { name: o.bouton })).toHaveProperty('disabled', true)
})

test("l'ouverture porte le bien, l'adresse, la langue, le bail et le loyer", async () => {
  ouvrirDepuisApimo.mockResolvedValue({ statut: 'ouvert', email: 'l@exemple.fr', incomplet: true })
  const { utilisateur } = rendre(<FormulaireOuvertureApimo biens={BIENS} verifiee />)
  await utilisateur.click(screen.getByRole('radio', { name: /Studio quai Rambaud/ }))
  await utilisateur.type(screen.getByLabelText(o.courriel), 'l@exemple.fr')
  await utilisateur.type(screen.getByLabelText(o.bail), 'B-77')
  await utilisateur.type(screen.getByLabelText(o.loyer), '610')
  await utilisateur.click(screen.getByRole('button', { name: o.bouton }))
  expect(champsEnvoyes(ouvrirDepuisApimo)).toEqual({
    bien: 'b2',
    courriel: 'l@exemple.fr',
    langueLocataire: 'fr',
    bail: 'B-77',
    loyer: '610',
  })
  expect((await screen.findByRole('status')).textContent).toBe(o.succes('l@exemple.fr'))
  // Ouvert mais non rattache a Apimo : les deux se disent.
  expect(screen.getByRole('alert').textContent).toBe(o.incomplet)
})

test("le refus du serveur s'annonce et rend adresse, bail et loyer", async () => {
  ouvrirDepuisApimo.mockResolvedValue({
    statut: 'erreur',
    message: o.erreurs.bien,
    valeur: 'l@exemple.fr',
    bail: 'B-77',
    loyer: '610',
  })
  const { utilisateur } = rendre(<FormulaireOuvertureApimo biens={BIENS} verifiee />)
  await utilisateur.click(screen.getByRole('button', { name: o.bouton }))
  expect((await screen.findByRole('alert')).textContent).toBe(o.erreurs.bien)
  expect(valeur(screen.getByLabelText(o.courriel))).toBe('l@exemple.fr')
  expect(valeur(screen.getByLabelText(o.bail))).toBe('B-77')
  expect(valeur(screen.getByLabelText(o.loyer))).toBe('610')
})
