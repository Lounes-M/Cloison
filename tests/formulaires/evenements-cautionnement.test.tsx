// @vitest-environment jsdom
import { screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { champsEnvoyes, rendre, valeur } from './outils'

const { noterEvenement, annulerEvenement } = vi.hoisted(() => ({
  noterEvenement: vi.fn(),
  annulerEvenement: vi.fn(),
}))
vi.mock('@/lib/agences/action-cautionnement', () => ({
  noterEvenement,
  annulerEvenement,
  chercherCautionnements: vi.fn(),
}))

import { EvenementsCautionnement } from '@/components/forms/EvenementsCautionnement'
import { cautionnements } from '@/lib/content/cautionnements'
import { cautionnements as cautionnementsEn } from '@/lib/content/en/cautionnements'

// Ce que l'agence note sur un cautionnement (0111) : la fin du bail, une
// resiliation recue du garant. Un evenement par nature, qui s'annule pour se
// corriger ; les dates sont bornees comme la base les bornera.
const t = cautionnements.acte
const ACTE = '11111111-1111-4111-8111-111111111111'
const RESILIATION = {
  id: '22222222-2222-4222-8222-222222222222',
  nature: 'resiliation' as const,
  effet_le: '2028-08-31',
  recu_le: '2027-01-10',
  saisi_le: '2027-01-11T09:00:00+00:00',
}
const FIN_BAIL = {
  id: '33333333-3333-4333-8333-333333333333',
  nature: 'fin_bail' as const,
  effet_le: '2027-06-30',
  recu_le: null,
  saisi_le: '2027-07-01T09:00:00+00:00',
}
type Props = Parameters<typeof EvenementsCautionnement>[0]
const monter = (props: Partial<Props> = {}, langue: 'fr' | 'en' = 'fr') =>
  rendre(
    <EvenementsCautionnement
      acte={ACTE}
      evenements={[]}
      duree="indeterminee"
      signeLe="2026-12-15"
      aujourdHui="2027-03-02"
      {...props}
    />,
    langue,
  )
// Chaque reponse est un nouvel objet, comme celles d'une vraie action.
const repond = (action: ReturnType<typeof vi.fn>, etat: object) =>
  action.mockImplementation(async () => ({ ...etat }))
const messages = () =>
  screen
    .getAllByRole('status')
    .map((s) => s.textContent)
    .filter(Boolean)

test('sans rien de note, les deux saisies sont proposees, bornees par la signature et par aujourd hui', () => {
  monter()
  expect(screen.getByText(t.aucunEvenement)).toBeDefined()
  expect(screen.queryByRole('button', { name: t.annuler })).toBeNull()
  expect(screen.queryByText(t.noter.dejaNote)).toBeNull()

  const fin = screen.getByLabelText(t.noter.finBail.effet) as HTMLInputElement
  expect([fin.type, fin.name, fin.required, fin.min, fin.max]).toEqual([
    'date',
    'effet',
    true,
    '2026-12-15',
    '',
  ])
  const recu = screen.getByLabelText(t.noter.resiliation.recu) as HTMLInputElement
  // Une notification ne se recoit ni avant la signature, ni dans le futur.
  expect([recu.type, recu.name, recu.required, recu.min, recu.max]).toEqual([
    'date',
    'recu',
    true,
    '2026-12-15',
    '2027-03-02',
  ])
  const effet = screen.getByLabelText(t.noter.resiliation.effet) as HTMLInputElement
  // Son effet, lui, est au terme du bail en cours : il peut etre a venir.
  expect([effet.type, effet.name, effet.required, effet.min, effet.max]).toEqual([
    'date',
    'effet',
    true,
    '2026-12-15',
    '',
  ])
  // La regle de la loi est rappelee a cote de la saisie.
  expect(screen.getByText(t.noter.resiliation.aide)).toBeDefined()
  expect(t.noter.resiliation.aide).toContain('article 22-1 de la loi du 6 juillet 1989')
  expect(messages()).toEqual([])
})

test('la fin du bail part avec l acte, sa nature et sa date, et le succes se lit', async () => {
  repond(noterEvenement, { statut: 'succes', message: t.noter.succes })
  const { utilisateur } = monter()
  await utilisateur.type(screen.getByLabelText(t.noter.finBail.effet), '2027-06-30')
  await utilisateur.click(screen.getByRole('button', { name: t.noter.finBail.bouton }))
  expect(champsEnvoyes(noterEvenement)).toEqual({
    acte: ACTE,
    nature: 'fin_bail',
    effet: '2027-06-30',
  })
  expect(await screen.findByText(t.noter.succes)).toBeDefined()
  expect(messages()).toEqual([t.noter.succes])
})

test('la resiliation part avec sa date de reception et son terme', async () => {
  repond(noterEvenement, { statut: 'succes', message: t.noter.succes })
  const { utilisateur } = monter()
  await utilisateur.type(screen.getByLabelText(t.noter.resiliation.recu), '2027-01-10')
  await utilisateur.type(screen.getByLabelText(t.noter.resiliation.effet), '2028-08-31')
  await utilisateur.click(screen.getByRole('button', { name: t.noter.resiliation.bouton }))
  expect(champsEnvoyes(noterEvenement)).toEqual({
    acte: ACTE,
    nature: 'resiliation',
    recu: '2027-01-10',
    effet: '2028-08-31',
  })
  expect(await screen.findByText(t.noter.succes)).toBeDefined()
})

test('sans date, rien ne part', async () => {
  const { utilisateur } = monter()
  await utilisateur.click(screen.getByRole('button', { name: t.noter.finBail.bouton }))
  await utilisateur.type(screen.getByLabelText(t.noter.resiliation.recu), '2027-01-10')
  await utilisateur.click(screen.getByRole('button', { name: t.noter.resiliation.bouton }))
  expect(noterEvenement).not.toHaveBeenCalled()
})

test('un engagement a duree determinee ne propose pas de noter une resiliation, et dit pourquoi', () => {
  monter({ duree: 'determinee' })
  expect(screen.getByText(t.noter.resiliation.determinee)).toBeDefined()
  expect(screen.queryByLabelText(t.noter.resiliation.recu)).toBeNull()
  expect(screen.queryByRole('button', { name: t.noter.resiliation.bouton })).toBeNull()
  expect(screen.queryByText(t.noter.resiliation.aide)).toBeNull()
  // La fin du bail, elle, se note toujours.
  expect(screen.getByRole('button', { name: t.noter.finBail.bouton })).toBeDefined()
})

test('les dates notees ne glissent pas d un jour a l ouest de Greenwich', () => {
  const fuseau = process.env.TZ
  try {
    process.env.TZ = 'America/Los_Angeles'
    monter({ evenements: [RESILIATION, FIN_BAIL] })
    const notes = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(notes[0]).toContain(
      'Résiliation reçue du garant le 10 janvier 2027, à effet le 31 août 2028',
    )
    expect(notes[1]).toContain('Fin du bail le 30 juin 2027')
  } finally {
    if (fuseau === undefined) delete process.env.TZ
    else process.env.TZ = fuseau
  }
})

test('une duree que le registre ne connait pas laisse noter une resiliation', () => {
  monter({ duree: 'inconnue' })
  expect(screen.getByRole('button', { name: t.noter.resiliation.bouton })).toBeDefined()
})

test('ce qui est note s affiche en toutes lettres, et sa saisie n est plus proposee', () => {
  monter({ evenements: [RESILIATION, FIN_BAIL] })
  expect(screen.queryByText(t.aucunEvenement)).toBeNull()
  const notes = screen.getAllByRole('listitem').map((li) => li.textContent)
  expect(notes[0]).toContain(
    'Résiliation reçue du garant le 10 janvier 2027, à effet le 31 août 2028',
  )
  expect(notes[1]).toContain('Fin du bail le 30 juin 2027')
  // Un evenement par nature : pour le corriger, il faut d'abord l'annuler.
  expect(screen.queryByRole('button', { name: t.noter.finBail.bouton })).toBeNull()
  expect(screen.queryByRole('button', { name: t.noter.resiliation.bouton })).toBeNull()
  expect(screen.getAllByRole('button', { name: t.annuler })).toHaveLength(2)
  // Les explications restent, pour qui relit, et chacune dit comment corriger.
  expect(screen.getByText(t.noter.finBail.aide)).toBeDefined()
  expect(screen.getByText(t.noter.resiliation.aide)).toBeDefined()
  expect(screen.getAllByText(t.noter.dejaNote)).toHaveLength(2)
})

const COLOCATION = '44444444-4444-4444-8444-444444444444'
const CONGE = {
  id: '55555555-5555-4555-8555-555555555555',
  nature: 'conge' as const,
  effet_le: '2027-03-31',
  recu_le: null,
  saisi_le: '2027-02-01T09:00:00+00:00',
}
const REMPLACEMENT = {
  id: '66666666-6666-4666-8666-666666666666',
  nature: 'remplacement' as const,
  effet_le: '2027-04-02',
  recu_le: null,
  saisi_le: '2027-04-03T09:00:00+00:00',
}

test('le depart d un colocataire se lit ici, mais se corrige depuis sa colocation', () => {
  monter({ evenements: [CONGE, REMPLACEMENT, FIN_BAIL], colocationId: COLOCATION })
  const [conge, remplacement, finBail] = screen.getAllByRole('listitem')
  expect(conge!.textContent).toContain('Congé du colocataire garanti, à effet le 31 mars 2027')
  expect(remplacement!.textContent).toContain('Nouveau colocataire au bail le 2 avril 2027')
  for (const ligne of [conge!, remplacement!]) {
    // Il vaut pour tous les actes du colocataire : il ne s'annule pas acte par acte.
    expect(within(ligne).queryByRole('button')).toBeNull()
    expect(ligne.textContent).toContain(t.depuisColocation)
    expect(within(ligne).getByRole('link', { name: t.voirColocation })).toHaveProperty(
      'pathname',
      `/espace/colocations/${COLOCATION}`,
    )
  }
  // La fin du bail, notee sur cet acte, garde son annulation.
  expect(within(finBail!).getByRole('button', { name: t.annuler })).toBeDefined()
  expect(screen.getAllByRole('button', { name: t.annuler })).toHaveLength(1)
})

test('sans colocation connue, le depart se lit sans lien', () => {
  monter({ evenements: [CONGE] })
  const [conge] = screen.getAllByRole('listitem')
  expect(conge!.textContent).toContain(t.depuisColocation)
  expect(screen.queryByRole('link', { name: t.voirColocation })).toBeNull()
  expect(screen.queryByRole('button', { name: t.annuler })).toBeNull()
})

test('un depart note ne ferme ni la fin du bail ni la resiliation', () => {
  monter({ evenements: [CONGE, REMPLACEMENT] })
  expect(screen.getByRole('button', { name: t.noter.finBail.bouton })).toBeDefined()
  expect(screen.getByRole('button', { name: t.noter.resiliation.bouton })).toBeDefined()
  expect(screen.queryByText(t.noter.dejaNote)).toBeNull()
})

test('en anglais, le depart se lit en anglais', () => {
  monter({ evenements: [CONGE, REMPLACEMENT], colocationId: COLOCATION }, 'en')
  const [conge, remplacement] = screen.getAllByRole('listitem')
  expect(conge!.textContent).toContain(
    'Notice of the guaranteed flatmate, effective on 31 March 2027',
  )
  expect(remplacement!.textContent).toContain('New flatmate on the lease on 2 April 2027')
  expect(screen.getAllByRole('link', { name: cautionnementsEn.acte.voirColocation })).toHaveLength(
    2,
  )
})

test('une seule nature notee laisse l autre a saisir', () => {
  monter({ evenements: [FIN_BAIL] })
  expect(screen.queryByRole('button', { name: t.noter.finBail.bouton })).toBeNull()
  expect(screen.getByRole('button', { name: t.noter.resiliation.bouton })).toBeDefined()
  // Seule la nature deja notee renvoie a sa saisie.
  expect(screen.getAllByText(t.noter.dejaNote)).toHaveLength(1)
})

test('annuler une saisie designe l acte et l evenement, et le dit', async () => {
  repond(annulerEvenement, { statut: 'succes', message: t.annule })
  const { utilisateur } = monter({ evenements: [RESILIATION, FIN_BAIL] })
  const [, finBail] = screen.getAllByRole('listitem')
  await utilisateur.click(within(finBail!).getByRole('button', { name: t.annuler }))
  expect(champsEnvoyes(annulerEvenement)).toEqual({ acte: ACTE, evenement: FIN_BAIL.id })
  expect(await screen.findByText(t.annule)).toBeDefined()
  expect(noterEvenement).not.toHaveBeenCalled()
})

test('un seul message a la fois : celui du dernier envoi', async () => {
  repond(noterEvenement, { statut: 'succes', message: t.noter.succes })
  repond(annulerEvenement, { statut: 'succes', message: t.annule })
  const { utilisateur } = monter({ evenements: [RESILIATION] })
  await utilisateur.type(screen.getByLabelText(t.noter.finBail.effet), '2027-06-30')
  await utilisateur.click(screen.getByRole('button', { name: t.noter.finBail.bouton }))
  await screen.findByText(t.noter.succes)
  expect(messages()).toEqual([t.noter.succes])

  // Annuler ensuite la resiliation : « C'est note » ne reste pas affiche a cote.
  await utilisateur.click(screen.getByRole('button', { name: t.annuler }))
  await screen.findByText(t.annule)
  expect(messages()).toEqual([t.annule])
})

test('un refus du serveur se lit, et la date saisie reste en place', async () => {
  repond(noterEvenement, { statut: 'erreur', message: t.noter.refus })
  const { utilisateur } = monter()
  await utilisateur.type(screen.getByLabelText(t.noter.resiliation.recu), '2027-01-10')
  await utilisateur.type(screen.getByLabelText(t.noter.resiliation.effet), '2027-01-05')
  await utilisateur.click(screen.getByRole('button', { name: t.noter.resiliation.bouton }))
  expect(await screen.findByText(t.noter.refus)).toBeDefined()
  expect(messages()).toEqual([t.noter.refus])
  expect(valeur(screen.getByLabelText(t.noter.resiliation.recu))).toBe('2027-01-10')
  expect(valeur(screen.getByLabelText(t.noter.resiliation.effet))).toBe('2027-01-05')
  // L'autre saisie n'a rien recu : elle ne porte aucun message.
  expect(valeur(screen.getByLabelText(t.noter.finBail.effet))).toBe('')
})

test('en anglais, les saisies et les dates suivent la langue de l espace', () => {
  const en = cautionnementsEn.acte
  monter({ evenements: [RESILIATION] }, 'en')
  expect(screen.getByRole('listitem').textContent).toContain('10 January 2027')
  expect(screen.getByRole('listitem').textContent).toContain('31 August 2028')
  expect(screen.getByRole('button', { name: en.annuler })).toBeDefined()
  expect(screen.getByRole('button', { name: en.noter.finBail.bouton })).toBeDefined()
  expect(screen.queryByText(t.noter.finBail.aide)).toBeNull()
})
