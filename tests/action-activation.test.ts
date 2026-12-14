import { beforeEach, expect, test, vi } from 'vitest'

const d = vi.hoisted(() => ({
  contexte: vi.fn(),
  controler: vi.fn(),
  notifier: vi.fn(),
  revalider: vi.fn(),
  autresDuSiren: vi.fn(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: d.contexte }))
vi.mock('@/lib/agences/controle-siren', () => ({ controlerSiren: d.controler }))
vi.mock('@/lib/courriels/activation', () => ({ notifierDemandeActivation: d.notifier }))
// Le compte des agences au meme SIREN est lu par le serveur, jamais par l'agence.
vi.mock('@/lib/acces/serveur', () => ({
  clientServeur: async () => ({ rpc: d.autresDuSiren }),
}))
vi.mock('next/cache', () => ({ revalidatePath: d.revalider }))

import { demanderLActivation } from '@/lib/agences/action-activation'
import { messageDefaut, messagesServeur } from '@/lib/content/en/messages'

/**
 * Demander l'activation : la saisie est validee avant toute session, la
 * demande est ecrite avant d'etre notifiee, et zero ligne modifiee (un membre,
 * sous la politique de la base) n'est jamais un succes.
 */
const agence = {
  id: 'agence-1',
  nom: 'Agence du Port',
  domaine: 'port.example',
  adresseIndependante: null,
}
const REFUS = 'Seul un administrateur de l’agence peut demander l’activation.'

type Reponse = { data: unknown; error: unknown }
const base = {
  ecriture: { data: [{ id: agence.id }], error: null } as Reponse,
  journal: { data: [], error: null } as Reponse,
  appels: [] as unknown[][],
}
/** La seule forme de requete que l'action emet : une ecriture, puis une lecture. */
const supabase = {
  from: (table: string) => ({
    update: (valeurs: unknown) => ({
      eq: (colonne: string, valeur: unknown) => ({
        select: async (colonnes: string) => {
          base.appels.push(['update', table, valeurs, colonne, valeur, colonnes])
          return base.ecriture
        },
      }),
    }),
    select: (colonnes: string) => ({
      eq: async (colonne: string, valeur: unknown) => {
        base.appels.push(['select', table, colonnes, colonne, valeur])
        return base.journal
      },
    }),
  }),
}

function form(champs: Record<string, string> = {}) {
  const f = new FormData()
  for (const [k, v] of Object.entries({
    siren: '552 100 554',
    cartePro: 'CPI 7501 2018',
    ...champs,
  }))
    f.set(k, v)
  return f
}
const envoyer = (f = form()) => demanderLActivation({ statut: 'inactif' }, f)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  base.ecriture = { data: [{ id: agence.id }], error: null }
  base.journal = { data: [], error: null }
  base.appels = []
  d.contexte.mockResolvedValue({
    etat: 'rattache',
    supabase,
    agence,
    email: 'admin@port.example',
  })
  d.controler.mockResolvedValue({ etat: 'indisponible' })
  d.autresDuSiren.mockResolvedValue({ data: 2, error: null })
  d.notifier.mockResolvedValue(true)
})

test.each([
  ['huit chiffres', '55210055', 'Le SIREN fait neuf chiffres.'],
  ['dix chiffres', '5521005541', 'Le SIREN fait neuf chiffres.'],
  ['des lettres', '55210055A', 'Le SIREN fait neuf chiffres.'],
  ['un SIREN vide', '', 'Le SIREN fait neuf chiffres.'],
])('refuse %s avant toute lecture de session', async (_nom, siren, message) => {
  expect(await envoyer(form({ siren }))).toEqual({
    statut: 'erreur',
    message,
    valeurs: { siren, cartePro: 'CPI 7501 2018' },
  })
  expect(d.contexte).not.toHaveBeenCalled()
  expect(d.notifier).not.toHaveBeenCalled()
})

test.each([
  ['trop courte', 'CPI', 'Le numéro de carte professionnelle est trop court.'],
  ['faite de sauts de ligne', '\n\n\n\n\n', 'Le numéro de carte professionnelle est trop court.'],
  ['trop longue', 'C'.repeat(61), 'Le numéro de carte professionnelle est trop long.'],
])('refuse une carte professionnelle %s', async (_nom, cartePro, message) => {
  expect(await envoyer(form({ cartePro }))).toEqual({
    statut: 'erreur',
    message,
    valeurs: { siren: '552 100 554', cartePro },
  })
  expect(d.contexte).not.toHaveBeenCalled()
})

test('des champs absents sont une saisie invalide, pas une exception', async () => {
  expect(await demanderLActivation({ statut: 'inactif' }, new FormData())).toEqual({
    statut: 'erreur',
    message: 'Le SIREN fait neuf chiffres.',
    valeurs: { siren: '', cartePro: '' },
  })
})

test('les messages de saisie sont rendus dans la langue du formulaire', async () => {
  const etat = await envoyer(form({ siren: '1', langue: 'en' }))
  expect(etat).toMatchObject({
    statut: 'erreur',
    message: messagesServeur['Le SIREN fait neuf chiffres.'],
  })
  expect(messagesServeur['Le SIREN fait neuf chiffres.']).toBeTruthy()
  expect(messagesServeur[REFUS]).toBeTruthy()

  base.ecriture = { data: [], error: null }
  const refus = await envoyer(form({ langue: 'en' }))
  expect(refus).toMatchObject({ statut: 'erreur', message: messagesServeur[REFUS] })
  expect(messagesServeur[REFUS]).not.toBe(messageDefaut)
})

test.each(['anonyme', 'non-rattache'])(
  'sans agence rattachee (%s), rien n est ecrit',
  async (etat) => {
    d.contexte.mockResolvedValue({ etat })
    expect(await envoyer()).toEqual({ statut: 'erreur', message: 'Session expirée.' })
    expect(base.appels).toEqual([])
    expect(d.notifier).not.toHaveBeenCalled()
    expect(d.revalider).not.toHaveBeenCalled()
  },
)

test('ecrit le SIREN sans espaces et la carte sur une ligne, pour sa seule agence', async () => {
  const avant = Date.now()
  expect(await envoyer(form({ cartePro: ' CPI 7501\r\n2018‮ 000 ' }))).toEqual({
    statut: 'demandee',
  })
  const [operation, table, valeurs, colonne, valeur, colonnes] = base.appels[0]!
  expect([operation, table, colonne, valeur, colonnes]).toEqual([
    'update',
    'agences',
    'id',
    agence.id,
    'id',
  ])
  expect(valeurs).toEqual({
    siren: '552100554',
    carte_pro: 'CPI 7501 2018 000',
    activation_demandee_le: expect.any(String),
  })
  const date = Date.parse((valeurs as { activation_demandee_le: string }).activation_demandee_le)
  expect(date).toBeGreaterThanOrEqual(avant)
  expect(date).toBeLessThanOrEqual(Date.now())
  expect(d.revalider).toHaveBeenCalledWith('/espace')
})

test('zero ligne modifiee est un refus : un membre ne demande pas l activation', async () => {
  for (const data of [[], null, { id: agence.id }]) {
    base.ecriture = { data, error: null }
    expect(await envoyer()).toEqual({
      statut: 'erreur',
      message: REFUS,
      valeurs: { siren: '552 100 554', cartePro: 'CPI 7501 2018' },
    })
  }
  expect(console.error).not.toHaveBeenCalled()
  expect(d.controler).not.toHaveBeenCalled()
  expect(d.notifier).not.toHaveBeenCalled()
  expect(d.revalider).not.toHaveBeenCalled()
})

test('une erreur de la base reste privee', async () => {
  base.ecriture = { data: [{ id: agence.id }], error: { message: 'detail prive' } }
  const etat = await envoyer()
  expect(etat).toMatchObject({ statut: 'erreur', message: REFUS })
  expect(JSON.stringify(etat)).not.toContain('prive')
  expect(console.error).toHaveBeenCalledWith('[activation] demande refusee')
  expect(d.notifier).not.toHaveBeenCalled()
})

test('la notification porte la demande, le controle SIREN et les essais comptes', async () => {
  const controle = { etat: 'trouve', nom: 'AGENCE DU PORT' }
  d.controler.mockResolvedValue(controle)
  base.journal = {
    data: [
      { action: 'dossier_consulte' },
      { action: 'dossier_consulte' },
      { action: 'dossier_consulte' },
      { action: 'piece_ouverte' },
      { action: 'piece_ouverte' },
      { action: 'dossier_transmis' },
      { action: 'autre_action' },
    ],
    error: null,
  }
  expect(await envoyer()).toEqual({ statut: 'demandee' })
  expect(base.appels[1]).toEqual(['select', 'journal_acces', 'action', 'acteur', 'agence'])
  expect(d.controler).toHaveBeenCalledWith('552100554', agence.nom)
  expect(d.notifier).toHaveBeenCalledTimes(1)
  expect(d.notifier).toHaveBeenCalledWith({
    agenceId: agence.id,
    nom: agence.nom,
    domaine: agence.domaine,
    adresseIndependante: null,
    autresAgencesDuSiren: 2,
    siren: '552100554',
    cartePro: 'CPI 7501 2018',
    demandeePar: 'admin@port.example',
    controleSiren: controle,
    essais: { consultations: 3, piecesOuvertes: 2, dossiersPris: 1 },
  })
})

test('un journal illisible compte zero essai sans bloquer la demande', async () => {
  base.journal = { data: null, error: { message: 'prive' } }
  expect(await envoyer()).toEqual({ statut: 'demandee' })
  expect(d.notifier.mock.calls[0]![0].essais).toEqual({
    consultations: 0,
    piecesOuvertes: 0,
    dossiersPris: 0,
  })
})

test('la demande est ecrite avant d etre notifiee, et un courriel perdu ne la defait pas', async () => {
  d.notifier.mockImplementation(async () => {
    expect(base.appels[0]![0]).toBe('update')
    return false
  })
  expect(await envoyer()).toEqual({ statut: 'demandee' })
  expect(d.notifier).toHaveBeenCalledTimes(1)
  expect(d.revalider).toHaveBeenCalledWith('/espace')
})

test('un compte de SIREN illisible part comme inconnu, jamais comme zero', async () => {
  d.autresDuSiren.mockResolvedValue({ data: null, error: { message: 'prive' } })
  expect(await envoyer()).toEqual({ statut: 'demandee' })
  expect(d.autresDuSiren).toHaveBeenCalledWith('autres_agences_du_siren', { l_agence: agence.id })
  expect(d.notifier.mock.calls[0]![0].autresAgencesDuSiren).toBeNull()
})
