// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import {
  champsEnvoyes,
  choixBail,
  declaration,
  declarerValidite,
  rendre,
  repondreAuBail,
  valeur,
} from './outils'

const { preparerActe, validerActe, reprendreDepotActe, apercevoirActe } = vi.hoisted(() => ({
  preparerActe: vi.fn(),
  validerActe: vi.fn(),
  reprendreDepotActe: vi.fn(),
  apercevoirActe: vi.fn(),
}))
vi.mock('@/lib/signature/actions', () => ({ preparerActe, validerActe, reprendreDepotActe }))
vi.mock('@/lib/signature/action-apercu', () => ({ apercevoirActe }))

import { FormulaireActe, RepriseActe, ValidationActe } from '@/components/forms/FormulaireActe'
import type { DeclarationsValidite, MotifInterdiction } from '@/lib/acte/validite'
import { signature } from '@/lib/content/signature'
import { CHAMP_SIGNATURE, PAGES_ACTE_MAX } from '@/lib/signature/position'

const A4 = { largeur: 595, hauteur: 842 }
const LOCATAIRE = 'Camille Durand'
const LOGEMENT = '12 rue des Lilas, 69003 Lyon'
/** Le locataire et le logement que l'acte designe, pour le registre (0111). */
async function remplirRegistre(utilisateur: ReturnType<typeof rendre>['utilisateur']) {
  await utilisateur.type(screen.getByLabelText(signature.registre.locataire), LOCATAIRE)
  await utilisateur.type(screen.getByLabelText(signature.registre.logement), LOGEMENT)
}
const pdf = () => new File([new Uint8Array(2048)], 'acte.pdf', { type: 'application/pdf' })
const fichier = () => document.querySelector<HTMLInputElement>('input[name="pdf"]')!
const nombre = (nom: string) => document.querySelector<HTMLInputElement>(`input[name="${nom}"]`)!

async function avecApercu() {
  apercevoirActe.mockResolvedValue({
    message: '',
    apercu: { pages: [A4, A4], png: 'AAAA', page: 1 },
  })
  const rendu = rendre(<FormulaireActe dossier="d1" />)
  await rendu.utilisateur.upload(fichier(), pdf())
  await screen.findByRole('button', { name: signature.apercuZone })
  return rendu
}

test("le PDF, le telephone international et l'accord sont exiges par le navigateur", () => {
  rendre(<FormulaireActe dossier="d1" />)
  expect(fichier().required).toBe(true)
  expect(fichier().accept).toBe('application/pdf')
  const telephone = screen.getByLabelText(signature.telephone)
  expect(telephone.getAttribute('type')).toBe('tel')
  expect(telephone.hasAttribute('required')).toBe(true)
  expect(telephone.getAttribute('pattern')).toBe('\\+[1-9][0-9]{7,14}')
  expect(telephone.getAttribute('autocomplete')).toBe('off')
  expect(screen.getByLabelText(signature.accordAgence).hasAttribute('required')).toBe(true)
})

test('la page et la position sont des entiers bornes', () => {
  rendre(<FormulaireActe dossier="d1" />)
  expect(nombre('page').min).toBe('1')
  expect(nombre('page').max).toBe(String(PAGES_ACTE_MAX))
  for (const nom of ['x', 'y']) {
    expect(nombre(nom).type).toBe('number')
    expect(nombre(nom).min).toBe('0')
    expect(nombre(nom).step).toBe('1')
    expect(nombre(nom).required).toBe(true)
    expect(nombre(nom).value).toBe('40')
  }
})

test.each(['0600000000', '+0600000000', '+336', '+33 6 00 00 00 00'])(
  'le numero « %s » ne part pas vers le serveur',
  async (saisie) => {
    const { utilisateur } = rendre(<FormulaireActe dossier="d1" />)
    // jsdom ne voit pas le fichier pose par user-event : son obligation est
    // verifiee plus haut, on la leve ici pour isoler le telephone.
    fichier().required = false
    await remplirRegistre(utilisateur)
    await declarerValidite(utilisateur)
    await repondreAuBail(utilisateur)
    await utilisateur.type(screen.getByLabelText(signature.telephone), saisie)
    await utilisateur.click(screen.getByLabelText(signature.accordAgence))
    await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
    expect(preparerActe).not.toHaveBeenCalled()
    // Tout le reste est en regle : le numero seul retient l'envoi.
    const telephone = screen.getByLabelText(signature.telephone) as HTMLInputElement
    expect(telephone.validity.valid).toBe(false)
    expect(document.querySelectorAll('form input:invalid')).toHaveLength(1)
  },
)

test("sans accord coche, l'acte ne part pas ; avec, il part et son suivi s'affiche", async () => {
  preparerActe.mockResolvedValue({ message: 'Acte envoyé au garant.', id: 'acte-7' })
  const { utilisateur } = rendre(<FormulaireActe dossier="d1" />)
  fichier().required = false
  await remplirRegistre(utilisateur)
  await declarerValidite(utilisateur)
  await repondreAuBail(utilisateur)
  await utilisateur.type(screen.getByLabelText(signature.telephone), '+33600000000')
  await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
  expect(preparerActe).not.toHaveBeenCalled()

  await utilisateur.click(screen.getByLabelText(signature.accordAgence))
  await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
  expect(champsEnvoyes(preparerActe)).toMatchObject({
    dossier: 'd1',
    page: '1',
    x: '40',
    y: '40',
    validite_bailleur: 'physique',
    validite_couverture: 'aucune',
    validite_locataire: 'autre',
    bail: 'plus_tard',
    telephone: '+33600000000',
    accord: 'on',
    registre_locataire: LOCATAIRE,
    registre_logement: LOGEMENT,
  })
  expect(await screen.findByText('Acte envoyé au garant.')).toBeDefined()
  expect(screen.getByRole('link', { name: signature.suivi }).getAttribute('href')).toBe(
    '/espace/actes/acte-7',
  )
})

/** Tout est rempli, sauf les declarations de validite : elles seules retiennent l'envoi. */
async function pretAEnvoyer() {
  const rendu = rendre(<FormulaireActe dossier="d1" />)
  fichier().required = false
  await remplirRegistre(rendu.utilisateur)
  await rendu.utilisateur.type(screen.getByLabelText(signature.telephone), '+33600000000')
  await rendu.utilisateur.click(screen.getByLabelText(signature.accordAgence))
  await repondreAuBail(rendu.utilisateur)
  return rendu
}
const declarations = () =>
  within(screen.getByRole('group', { name: signature.validite.titre })).getAllByRole(
    'radio',
  ) as HTMLInputElement[]

test('les trois declarations de validite sont exigees par le navigateur', async () => {
  const { utilisateur } = await pretAEnvoyer()
  const radios = declarations()
  expect(radios.map((r) => [r.name, r.value, r.required])).toEqual([
    ['validite_bailleur', 'physique', true],
    ['validite_bailleur', 'societe_familiale', true],
    ['validite_bailleur', 'morale', true],
    ['validite_couverture', 'aucune', true],
    ['validite_couverture', 'assurance', true],
    ['validite_locataire', 'autre', true],
    ['validite_locataire', 'etudiant_non_boursier', true],
    ['validite_locataire', 'etudiant_boursier', true],
    ['validite_locataire', 'apprenti', true],
  ])
  expect(radios.some((r) => r.checked)).toBe(false)

  // Deux reponses sur trois ne suffisent pas.
  await utilisateur.click(declaration('bailleur', 'physique'))
  await utilisateur.click(declaration('couverture', 'aucune'))
  await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
  expect(preparerActe).not.toHaveBeenCalled()
})

const INTERDITES: [Partial<DeclarationsValidite>, MotifInterdiction, DeclarationsValidite][] = [
  [
    { bailleur: 'morale' },
    'personne_morale',
    { bailleur: 'morale', couverture: 'aucune', locataire: 'etudiant_non_boursier' },
  ],
  [
    { couverture: 'assurance' },
    'assurance',
    { bailleur: 'physique', couverture: 'assurance', locataire: 'apprenti' },
  ],
]
test.each(INTERDITES)(
  'une combinaison interdite (%o) se dit tout de suite et ne part pas',
  async (interdite, motif, admise) => {
    preparerActe.mockResolvedValue({ message: 'Acte envoyé au garant.', id: 'acte-7' })
    const { utilisateur } = await pretAEnvoyer()
    expect(screen.queryByRole('alert')).toBeNull()

    await declarerValidite(utilisateur, interdite)
    expect(screen.getByRole('alert').textContent).toBe(signature.validite.refus[motif])
    expect(declaration('bailleur', 'physique').validationMessage).toBe(
      signature.validite.refus[motif],
    )
    await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
    expect(preparerActe).not.toHaveBeenCalled()

    // La situation du locataire leve l'interdiction : l'acte part avec les trois reponses.
    await declarerValidite(utilisateur, admise)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(declaration('bailleur', 'physique').validationMessage).toBe('')
    await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
    expect(champsEnvoyes(preparerActe)).toMatchObject({
      validite_bailleur: admise.bailleur,
      validite_couverture: admise.couverture,
      validite_locataire: admise.locataire,
    })
  },
)

test('apres la reponse du serveur, les declarations restent cochees', async () => {
  preparerActe.mockResolvedValue({ message: 'Ce numéro ne peut pas recevoir de code.' })
  const { utilisateur } = await pretAEnvoyer()
  await declarerValidite(utilisateur, { bailleur: 'societe_familiale', locataire: 'apprenti' })
  await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
  await screen.findByText('Ce numéro ne peut pas recevoir de code.')

  // React remet le formulaire a ses valeurs par defaut ; les declarations et
  // la reponse sur le bail suivent l'etat de leur composant.
  const coches = (screen.getAllByRole('radio') as HTMLInputElement[])
    .filter((r) => r.checked)
    .map((r) => r.value)
  expect(coches).toEqual(['societe_familiale', 'aucune', 'apprenti', 'plus_tard'])
})

test('l agence doit dire ce qu il en est du bail, et sa reponse part avec l acte', async () => {
  preparerActe.mockResolvedValue({ message: signature.bail.choix.succes, id: 'acte-7' })
  const { utilisateur } = rendre(<FormulaireActe dossier="d1" />)
  fichier().required = false
  const choix = within(
    screen.getByRole('group', { name: signature.bail.choix.question }),
  ).getAllByRole('radio') as HTMLInputElement[]
  expect(choix.map((r) => [r.name, r.value, r.required, r.checked])).toEqual([
    ['bail', 'maintenant', true, false],
    ['bail', 'plus_tard', true, false],
  ])
  // La loi est rappelee a cote de la question.
  expect(screen.getByText(signature.bail.choix.aide)).toBeDefined()

  await remplirRegistre(utilisateur)
  await declarerValidite(utilisateur)
  await utilisateur.type(screen.getByLabelText(signature.telephone), '+33600000000')
  await utilisateur.click(screen.getByLabelText(signature.accordAgence))
  await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
  expect(preparerActe).not.toHaveBeenCalled()

  await utilisateur.click(choixBail('maintenant'))
  await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
  expect(champsEnvoyes(preparerActe)).toMatchObject({ bail: 'maintenant' })
  // Le serveur dit la suite : joindre le bail depuis le suivi de l'acte.
  expect(await screen.findByText(signature.bail.choix.succes)).toBeDefined()
  expect(choixBail('maintenant').checked).toBe(true)
})

test('le locataire et le logement de l acte sont exiges pour le registre, sans rien proposer', () => {
  rendre(<FormulaireActe dossier="d1" />)
  const groupe = screen.getByRole('group', { name: signature.registre.titre })
  // L'agence apprend pourquoi on lui demande ce que son PDF dit deja.
  expect(within(groupe).getByText(signature.registre.aide)).toBeDefined()
  const locataire = within(groupe).getByLabelText(signature.registre.locataire) as HTMLInputElement
  const logement = within(groupe).getByLabelText(signature.registre.logement) as HTMLInputElement
  expect([locataire.name, locataire.required, locataire.minLength, locataire.maxLength]).toEqual([
    'registre_locataire',
    true,
    2,
    240,
  ])
  expect([logement.name, logement.required, logement.minLength, logement.maxLength]).toEqual([
    'registre_logement',
    true,
    5,
    400,
  ])
  // Des donnees de tiers : le navigateur n'a rien a proposer ni a retenir.
  expect(locataire.autocomplete).toBe('off')
  expect(logement.autocomplete).toBe('off')
  expect(valeur(locataire)).toBe('')
  expect(valeur(logement)).toBe('')
})

test.each([
  ['le locataire', signature.registre.logement, LOGEMENT],
  ['le logement', signature.registre.locataire, LOCATAIRE],
])('sans %s, l acte ne part pas', async (_manquant, libelle, saisie) => {
  const { utilisateur } = rendre(<FormulaireActe dossier="d1" />)
  fichier().required = false
  await utilisateur.type(screen.getByLabelText(libelle), saisie)
  await declarerValidite(utilisateur)
  await repondreAuBail(utilisateur)
  await utilisateur.type(screen.getByLabelText(signature.telephone), '+33600000000')
  await utilisateur.click(screen.getByLabelText(signature.accordAgence))
  await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
  expect(preparerActe).not.toHaveBeenCalled()
  expect(document.querySelectorAll('form input:invalid')).toHaveLength(1)
})

test('le nom du locataire et l adresse d un acte precedent sont proposes, et se corrigent', async () => {
  preparerActe.mockResolvedValue({ message: 'Acte envoyé au garant.', id: 'acte-7' })
  const { utilisateur } = rendre(
    <FormulaireActe dossier="d1" locataire="Camille Durand" logement="3 allée des Modèles" />,
  )
  fichier().required = false
  const locataire = screen.getByLabelText(signature.registre.locataire)
  const logement = screen.getByLabelText(signature.registre.logement)
  expect(valeur(locataire)).toBe('Camille Durand')
  expect(valeur(logement)).toBe('3 allée des Modèles')
  await utilisateur.clear(logement)
  await utilisateur.type(logement, LOGEMENT)
  await declarerValidite(utilisateur)
  await repondreAuBail(utilisateur)
  await utilisateur.type(screen.getByLabelText(signature.telephone), '+33600000000')
  await utilisateur.click(screen.getByLabelText(signature.accordAgence))
  await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
  expect(champsEnvoyes(preparerActe)).toMatchObject({
    registre_locataire: 'Camille Durand',
    registre_logement: LOGEMENT,
  })
})

test('apres un refus du serveur, le locataire et le logement saisis restent en place', async () => {
  preparerActe.mockResolvedValue({ message: signature.registre.incomplet })
  const { utilisateur } = await pretAEnvoyer()
  await declarerValidite(utilisateur)
  await utilisateur.click(screen.getByRole('button', { name: signature.envoyer }))
  await screen.findByText(signature.registre.incomplet)
  expect(valeur(screen.getByLabelText(signature.registre.locataire))).toBe(LOCATAIRE)
  expect(valeur(screen.getByLabelText(signature.registre.logement))).toBe(LOGEMENT)
})

test("choisir le PDF demande l'apercu de la premiere page et montre le champ de signature", async () => {
  await avecApercu()
  const envoi = apercevoirActe.mock.calls[0]![0] as FormData
  expect(envoi.get('dossier')).toBe('d1')
  expect(envoi.get('page')).toBe('1')
  expect((envoi.get('pdf') as File).name).toBe('acte.pdf')
  expect(screen.getByAltText(signature.apercuImage)).toBeDefined()
  expect(screen.getByText(signature.apercuChamp)).toBeDefined()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('une position qui sort de la page est signalee, et le champ disparait de l apercu', async () => {
  const { utilisateur } = await avecApercu()
  await utilisateur.clear(nombre('x'))
  await utilisateur.type(nombre('x'), String(A4.largeur - CHAMP_SIGNATURE.largeur + 1))
  expect(screen.getByRole('alert').textContent).toBe(signature.apercuHorsPage)
  expect(screen.queryByText(signature.apercuChamp)).toBeNull()

  await utilisateur.clear(nombre('x'))
  await utilisateur.type(nombre('x'), String(A4.largeur - CHAMP_SIGNATURE.largeur))
  expect(screen.queryByRole('alert')).toBeNull()

  await utilisateur.clear(nombre('y'))
  expect(screen.getByRole('alert').textContent).toBe(signature.apercuHorsPage)
})

test('les fleches deplacent le champ sans jamais le sortir de la page', async () => {
  await avecApercu()
  const zone = screen.getByRole('button', { name: signature.apercuZone })
  fireEvent.keyDown(zone, { key: 'ArrowRight' })
  fireEvent.keyDown(zone, { key: 'ArrowDown', shiftKey: true })
  expect(valeur(nombre('x'))).toBe('41')
  expect(valeur(nombre('y'))).toBe('50')
  for (let i = 0; i < 6; i++) fireEvent.keyDown(zone, { key: 'ArrowLeft', shiftKey: true })
  expect(valeur(nombre('x'))).toBe('0')
  expect(screen.queryByRole('alert')).toBeNull()
})

test("changer de page retire l'apercu, qui ne vaut que pour la page affichee", async () => {
  const { utilisateur } = await avecApercu()
  await utilisateur.clear(nombre('page'))
  await utilisateur.type(nombre('page'), '2')
  expect(screen.queryByRole('button', { name: signature.apercuZone })).toBeNull()

  apercevoirActe.mockResolvedValue({
    message: '',
    apercu: { pages: [A4, A4], png: 'BBBB', page: 2 },
  })
  await utilisateur.click(screen.getByRole('button', { name: signature.apercu }))
  await screen.findByRole('button', { name: signature.apercuZone })
  expect((apercevoirActe.mock.calls.at(-1)![0] as FormData).get('page')).toBe('2')
})

test('un apercu refuse ou en panne se dit, sans afficher de zone', async () => {
  apercevoirActe.mockResolvedValueOnce({ message: 'Ce PDF est protégé.' })
  const { utilisateur } = rendre(<FormulaireActe dossier="d1" />)
  await utilisateur.upload(fichier(), pdf())
  expect(await screen.findByText('Ce PDF est protégé.')).toBeDefined()
  expect(screen.queryByRole('button', { name: signature.apercuZone })).toBeNull()

  apercevoirActe.mockRejectedValueOnce(new Error('reseau'))
  await utilisateur.click(screen.getByRole('button', { name: signature.apercu }))
  expect(await screen.findByText(signature.apercuErreur)).toBeDefined()
})

test("demander l'apercu sans fichier se solde par le message d'erreur", async () => {
  const { utilisateur } = rendre(<FormulaireActe dossier="d1" />)
  await utilisateur.click(screen.getByRole('button', { name: signature.apercu }))
  expect(await screen.findByText(signature.apercuErreur)).toBeDefined()
  expect(apercevoirActe).not.toHaveBeenCalled()
})

test.each([
  ['accepter', signature.accepter],
  ['refuser', signature.refuser],
] as const)(
  'le garant peut %s : la decision part avec l acte et son empreinte',
  async (decision, libelle) => {
    validerActe.mockResolvedValue({ message: 'Décision enregistrée.' })
    const { utilisateur } = rendre(<ValidationActe id="acte-7" dossier="d1" empreinte="abc123" />)
    await utilisateur.click(screen.getByLabelText(signature.accordGarant))
    await utilisateur.click(screen.getByRole('button', { name: libelle }))
    expect(champsEnvoyes(validerActe)).toEqual({
      acte: 'acte-7',
      dossier: 'd1',
      empreinte: 'abc123',
      accord: 'on',
      decision,
    })
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('Décision enregistrée.'),
    )
  },
)

test("refuser reste possible sans cocher l'accord, et le serveur repond dans le statut", async () => {
  validerActe.mockResolvedValue({ message: 'Cochez votre accord pour accepter.' })
  const { utilisateur } = rendre(<ValidationActe id="acte-7" dossier="d1" empreinte="abc123" />)
  await utilisateur.click(screen.getByRole('button', { name: signature.refuser }))
  expect(champsEnvoyes(validerActe)).not.toHaveProperty('accord')
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe('Cochez votre accord pour accepter.'),
  )
})

test("la reprise d'un depot exige un PDF", async () => {
  const { utilisateur } = rendre(<RepriseActe id="acte-7" />)
  const champ = screen.getByLabelText(signature.fichier) as HTMLInputElement
  expect(champ.required).toBe(true)
  expect(champ.accept).toBe('application/pdf')
  await utilisateur.click(screen.getByRole('button', { name: signature.reprendre }))
  expect(reprendreDepotActe).not.toHaveBeenCalled()
})
