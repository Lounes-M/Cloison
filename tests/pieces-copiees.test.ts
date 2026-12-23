import { afterEach, expect, test, vi } from 'vitest'

import { piecesCopiees } from '@/lib/garant/pieces-copiees'

/**
 * Les pieces copiees d'un autre dossier du garant (0056, 0115), lues pour
 * l'avis place sous une piece d'identite copiee (ADR 0038). Une lecture
 * d'appoint : elle ne leve jamais, et ne journalise rien du dossier.
 */

const DOSSIER = '44444444-4444-4444-8444-444444444444'
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

function base(reponse: unknown, lever = false) {
  const appels: unknown[][] = []
  const chaine = {
    select: (...args: unknown[]) => {
      appels.push(['select', ...args])
      return chaine
    },
    eq: (...args: unknown[]) => {
      appels.push(['eq', ...args])
      if (lever) throw new Error('reseau coupe : secret_12345')
      return Promise.resolve(reponse)
    },
  }
  return {
    appels,
    client: {
      from: (table: string) => {
        appels.push(['from', table])
        return chaine
      },
    } as never,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

test('rend les identifiants des pieces copiees dans ce dossier', async () => {
  const { client, appels } = base({ data: [{ piece_id: A }, { piece_id: B }], error: null })
  expect(await piecesCopiees(client, DOSSIER)).toEqual(new Set([A, B]))
  // Une seule lecture : la table des provenances, l'identifiant seul, ce dossier seul.
  expect(appels).toEqual([
    ['from', 'provenances_pieces'],
    ['select', 'piece_id'],
    ['eq', 'dossier_id', DOSSIER],
  ])
})

test('sans copie, un ensemble vide et aucune trace', async () => {
  const trace = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await piecesCopiees(base({ data: [], error: null }).client, DOSSIER)).toEqual(new Set())
  expect(trace).not.toHaveBeenCalled()
})

test.each([
  [
    'une erreur de la base',
    { data: null, error: { message: 'permission refusee pour secret_12345' } },
  ],
  // Une erreur l'emporte sur les lignes qui l'accompagneraient.
  ['une erreur accompagnee de lignes', { data: [{ piece_id: A }], error: { message: 'partiel' } }],
  ['une reponse qui n est pas une liste', { data: { piece_id: A }, error: null }],
  ['une reponse vide', { data: null, error: null }],
  ['aucune reponse', undefined],
])('%s rend un ensemble vide et une trace fixe', async (_cas, reponse) => {
  const trace = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await piecesCopiees(base(reponse).client, DOSSIER)).toEqual(new Set())
  expect(trace.mock.calls).toEqual([['[garant] provenance des pieces illisible']])
})

test('une lecture qui leve ne fait pas tomber l espace', async () => {
  const trace = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await piecesCopiees(base(null, true).client, DOSSIER)).toEqual(new Set())
  // Ni le message de l'erreur ni l'identifiant du dossier n'entrent au journal.
  expect(trace.mock.calls).toEqual([['[garant] provenance des pieces illisible']])
  expect(JSON.stringify(trace.mock.calls)).not.toContain('secret_12345')
  expect(JSON.stringify(trace.mock.calls)).not.toContain(DOSSIER)
})

test('un identifiant qui n est pas une chaine est ecarte', async () => {
  const lignes = [{ piece_id: A }, { piece_id: null }, { piece_id: 12 }, {}, { piece_id: B }]
  expect(await piecesCopiees(base({ data: lignes, error: null }).client, DOSSIER)).toEqual(
    new Set([A, B]),
  )
})
