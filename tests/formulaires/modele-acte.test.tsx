// @vitest-environment jsdom
import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, declarerValidite, rendre, repondreAuBail, valeur } from './outils'

const { telechargerModeleActe, preparerActe } = vi.hoisted(() => ({
  telechargerModeleActe: vi.fn(),
  preparerActe: vi.fn(),
}))
vi.mock('@/lib/acte/actions', () => ({ telechargerModeleActe }))
vi.mock('@/lib/signature/actions', () => ({ preparerActe }))

import { ModeleActe } from '@/components/forms/ModeleActe'
import { acte } from '@/lib/content/acte'
import { signature } from '@/lib/content/signature'

const c = acte.champs
type Utilisateur = ReturnType<typeof rendre>['utilisateur']

const monter = (props: Partial<Parameters<typeof ModeleActe>[0]> = {}) =>
  rendre(
    <ModeleActe
      dossier="d1"
      locataire="Camille Durand"
      aujourdHui="2026-12-09"
      signatureOuverte
      {...props}
    />,
  )

async function remplir(u: Utilisateur) {
  await u.selectOptions(screen.getByLabelText(c.civilite), 'madame')
  await u.type(screen.getByLabelText(c.naissanceLe), '1970-05-17')
  await u.type(screen.getByLabelText(c.naissanceLieu), 'Lyon')
  await u.type(screen.getByLabelText(c.bailleurNom), 'SCI des Lilas')
  await u.type(screen.getByLabelText(c.bailleurAdresse), '1 rue des Lilas, 69001 Lyon')
  await u.type(screen.getByLabelText(c.logement), '2 quai Rambaud, 69002 Lyon')
  await u.type(screen.getByLabelText(c.loyer), '850,50')
  await u.type(screen.getByLabelText(c.revisionLe), '2027-07-01')
  await u.selectOptions(screen.getByLabelText(c.irlTrimestre), '2')
  await u.type(screen.getByLabelText(c.faitLieu), 'Lyon')
}

test('l adresse d un acte precedent est proposee pour le logement, et se corrige', async () => {
  // Sans renouvellement, rien n'est propose.
  const sans = monter()
  expect(valeur(screen.getByLabelText(c.logement))).toBe('')
  sans.unmount()

  const { utilisateur } = monter({ logement: '3 allée des Modèles, 75011 Paris' })
  const logement = screen.getByLabelText(c.logement)
  expect(valeur(logement)).toBe('3 allée des Modèles, 75011 Paris')
  expect(logement).toHaveProperty('required', true)
  await utilisateur.clear(logement)
  await utilisateur.type(logement, '5 allée des Modèles, 75011 Paris')
  expect(valeur(logement)).toBe('5 allée des Modèles, 75011 Paris')
})

test('les champs de l acte portent leurs bornes et leurs valeurs par defaut', () => {
  monter()
  expect(screen.getByLabelText(c.civilite)).toHaveProperty('required', true)
  expect(valeur(screen.getByLabelText(c.civilite))).toBe('')
  expect(screen.getByLabelText(c.naissanceLe).getAttribute('max')).toBe('2026-12-09')
  expect(valeur(screen.getByLabelText(c.locataire))).toBe('Camille Durand')
  for (const libelle of [c.loyer, c.charges]) {
    expect(screen.getByLabelText(libelle).getAttribute('pattern')).toBe(
      '[0-9]{1,9}([,.][0-9]{1,2})?',
    )
  }
  expect(screen.getByLabelText(c.loyer)).toHaveProperty('required', true)
  expect(screen.getByLabelText(c.charges)).toHaveProperty('required', false)
  expect(screen.getByLabelText(c.coCautions)).toHaveProperty('required', false)
  const annee = screen.getByLabelText(c.irlAnnee)
  expect([annee.getAttribute('min'), annee.getAttribute('max'), valeur(annee)]).toEqual([
    '2000',
    '2100',
    '2026',
  ])
  expect(valeur(screen.getByLabelText(c.faitLe))).toBe('2026-12-09')
  expect(valeur(screen.getByLabelText(c.periodicite))).toBe('mois')
  expect(screen.queryByLabelText(c.autresGarantis)).toBeNull()
})

test('un garant commun doit nommer les autres colocataires', () => {
  monter({ autresGarantis: 3 })
  const autres = screen.getByLabelText(c.autresGarantis)
  expect(autres).toHaveProperty('required', true)
  expect(autres.getAttribute('maxlength')).toBe('1700')
  expect(autres.getAttribute('rows')).toBe('3')
})

test('un modele incomplet ne se telecharge pas', async () => {
  const { utilisateur } = monter()
  await utilisateur.click(screen.getByRole('button', { name: acte.telecharger }))
  expect(telechargerModeleActe).not.toHaveBeenCalled()
})

test.each(['abc', '850,123', '-850'])('un loyer « %s » bloque le telechargement', async (loyer) => {
  const { utilisateur } = monter()
  await remplir(utilisateur)
  await utilisateur.clear(screen.getByLabelText(c.loyer))
  await utilisateur.type(screen.getByLabelText(c.loyer), loyer)
  await utilisateur.click(screen.getByRole('button', { name: acte.telecharger }))
  expect(telechargerModeleActe).not.toHaveBeenCalled()
})

test('le telechargement ne depend ni du telephone ni de l accord de signature', async () => {
  telechargerModeleActe.mockResolvedValue({ message: 'Modèle prêt.' })
  const { utilisateur } = monter()
  await remplir(utilisateur)
  await utilisateur.click(screen.getByRole('button', { name: acte.telecharger }))
  const envoi = Object.fromEntries((telechargerModeleActe.mock.calls[0]![0] as FormData).entries())
  expect(envoi).toMatchObject({
    dossier: 'd1',
    source: 'modele',
    civilite: 'madame',
    naissance_le: '1970-05-17',
    locataire: 'Camille Durand',
    loyer: '850,50',
    charges: '',
    periodicite: 'mois',
    irl_trimestre: '2',
    irl_annee: '2026',
    fait_le: '2026-12-09',
  })
  expect(await screen.findByText('Modèle prêt.')).toBeDefined()
  expect(preparerActe).not.toHaveBeenCalled()
})

test("une panne du telechargement s'annonce dans le statut", async () => {
  telechargerModeleActe.mockRejectedValue(new Error('reseau'))
  const { utilisateur } = monter()
  await remplir(utilisateur)
  await utilisateur.click(screen.getByRole('button', { name: acte.telecharger }))
  expect(await screen.findByText(acte.erreur)).toBeDefined()
})

test("soumettre a la signature exige en plus le telephone et l'accord", async () => {
  preparerActe.mockResolvedValue({ message: 'Acte envoyé au garant.', id: 'acte-7' })
  const { utilisateur } = monter()
  const telephone = screen.getByLabelText(signature.telephone)
  expect(telephone.getAttribute('pattern')).toBe('\\+[1-9][0-9]{7,14}')
  expect(screen.getByLabelText(acte.accord)).toHaveProperty('required', true)

  await remplir(utilisateur)
  await declarerValidite(utilisateur)
  await repondreAuBail(utilisateur)
  await utilisateur.click(screen.getByRole('button', { name: acte.soumettre }))
  await utilisateur.type(telephone, '0600000000')
  await utilisateur.click(screen.getByLabelText(acte.accord))
  await utilisateur.click(screen.getByRole('button', { name: acte.soumettre }))
  expect(preparerActe).not.toHaveBeenCalled()

  await utilisateur.clear(telephone)
  await utilisateur.type(telephone, '+33600000000')
  await utilisateur.click(screen.getByRole('button', { name: acte.soumettre }))
  expect(champsEnvoyes(preparerActe)).toMatchObject({
    source: 'modele',
    telephone: '+33600000000',
    accord: 'on',
    loyer: '850,50',
    validite_bailleur: 'physique',
    validite_couverture: 'aucune',
    validite_locataire: 'autre',
    bail: 'plus_tard',
  })
  expect(await screen.findByText('Acte envoyé au garant.')).toBeDefined()
  expect(screen.getByRole('link', { name: signature.suivi }).getAttribute('href')).toBe(
    '/espace/actes/acte-7',
  )
})

test('soumettre a la signature exige les declarations de validite, que le telechargement ignore', async () => {
  telechargerModeleActe.mockResolvedValue({ message: 'Modèle prêt.' })
  preparerActe.mockResolvedValue({ message: 'Acte envoyé au garant.', id: 'acte-7' })
  const { utilisateur } = monter()
  await remplir(utilisateur)
  await utilisateur.type(screen.getByLabelText(signature.telephone), '+33600000000')
  await utilisateur.click(screen.getByLabelText(acte.accord))
  await utilisateur.click(screen.getByRole('button', { name: acte.soumettre }))
  expect(preparerActe).not.toHaveBeenCalled()

  // Une combinaison interdite bloque la signature, pas le brouillon PDF.
  await declarerValidite(utilisateur, { couverture: 'assurance' })
  expect(screen.getByRole('alert').textContent).toBe(signature.validite.refus.assurance)
  await utilisateur.click(screen.getByRole('button', { name: acte.soumettre }))
  expect(preparerActe).not.toHaveBeenCalled()
  await utilisateur.click(screen.getByRole('button', { name: acte.telecharger }))
  expect(await screen.findByText('Modèle prêt.')).toBeDefined()
  expect(telechargerModeleActe).toHaveBeenCalledTimes(1)

  await declarerValidite(utilisateur, { couverture: 'assurance', locataire: 'etudiant_boursier' })
  expect(screen.queryByRole('alert')).toBeNull()
  // Le brouillon s'est telecharge sans rien dire du bail ; la signature, elle, l'exige.
  await utilisateur.click(screen.getByRole('button', { name: acte.soumettre }))
  expect(preparerActe).not.toHaveBeenCalled()
  await repondreAuBail(utilisateur, 'maintenant')
  await utilisateur.click(screen.getByRole('button', { name: acte.soumettre }))
  expect(champsEnvoyes(preparerActe)).toMatchObject({
    bail: 'maintenant',
    validite_bailleur: 'physique',
    validite_couverture: 'assurance',
    validite_locataire: 'etudiant_boursier',
  })
})

test('signature fermee : le modele se telecharge, mais rien ne se soumet', () => {
  monter({ signatureOuverte: false })
  expect(screen.getByText(acte.signatureFermee)).toBeDefined()
  expect(screen.queryByLabelText(signature.telephone)).toBeNull()
  expect(screen.queryByRole('radio')).toBeNull()
  expect(screen.queryByRole('button', { name: acte.soumettre })).toBeNull()
  expect(screen.getByRole('button', { name: acte.telecharger })).toBeDefined()
})
