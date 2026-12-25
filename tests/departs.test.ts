import { expect, test } from 'vitest'

import {
  dossiersSortis,
  lireDeparts,
  partDuRemplacant,
  sortantsParRemplacant,
  type Departs,
} from '@/lib/agences/departs'

/**
 * Les departs d'une colocation signee, tels que la base les rend (0113) : la
 * lecture ne leve jamais, et dit a l'appelant pourquoi elle n'a rien rendu.
 */
const COLOC = '99999999-9999-4999-8999-999999999999'
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const R = '33333333-3333-4333-8333-333333333333'
const R2 = '44444444-4444-4444-8444-444444444444'

const membre = (champs: Record<string, unknown> = {}) => ({
  dossier: A,
  garantis: 1,
  actes: 1,
  signe_le: '2026-06-01',
  conge_le: null,
  remplace_le: null,
  fin_le: null,
  au_plus_tard: null,
  places: 0,
  remplacants: [],
  ...champs,
})
const sorti = (champs: Record<string, unknown> = {}) =>
  membre({
    conge_le: '2027-03-31',
    fin_le: '2027-09-30',
    au_plus_tard: '2027-09-30',
    places: 1,
    ...champs,
  })

function base(reponse: unknown) {
  const appels: unknown[][] = []
  return {
    appels,
    db: {
      rpc: (async (...a: unknown[]) => {
        appels.push(a)
        if (reponse instanceof Error) throw reponse
        return reponse
      }) as never,
    },
  }
}

test('lit les departs de la colocation demandee', async () => {
  const lus = { colocataires: 3, membres: [sorti({ remplacants: [R] }), membre({ dossier: B })] }
  const { db, appels } = base({ data: lus, error: null })
  expect(await lireDeparts(db, COLOC)).toEqual({ etat: 'lu', departs: lus })
  expect(appels).toEqual([['departs_de_la_colocation', { la_colocation: COLOC }]])
})

test('la base d avant la 0113 n est pas une panne', async () => {
  const { db } = base({ data: null, error: { code: 'PGRST202', message: 'introuvable' } })
  expect(await lireDeparts(db, COLOC)).toEqual({ etat: 'absent' })
})

test('rien pour cette session : agence non verifiee, colocation d une autre', async () => {
  const { db } = base({ data: null, error: null })
  expect(await lireDeparts(db, COLOC)).toEqual({ etat: 'ferme' })
})

test.each([
  ['une erreur de la base', { data: null, error: { code: '42501', message: 'refus' } }],
  ['une erreur sans code', { data: null, error: { message: 'reseau' } }],
  ['un appel qui leve', new Error('reseau')],
  ['une structure sans membres', { data: { colocataires: 2 }, error: null }],
  ['un compte negatif', { data: { colocataires: -1, membres: [] }, error: null }],
  [
    'une date mal ecrite',
    { data: { colocataires: 2, membres: [sorti({ conge_le: '31/03/2027' })] }, error: null },
  ],
  [
    'un dossier qui n est pas un identifiant',
    { data: { colocataires: 2, membres: [membre({ dossier: 'x' })] }, error: null },
  ],
  [
    'plus de places que de colocataires possibles',
    { data: { colocataires: 2, membres: [sorti({ places: 9 })] }, error: null },
  ],
  ['du texte', { data: 'oui', error: null }],
])('%s est une panne, jamais une exception', async (_nom, reponse) => {
  const { db } = base(reponse)
  expect(await lireDeparts(db, COLOC)).toEqual({ etat: 'panne' })
})

const departs: Departs = {
  colocataires: 3,
  membres: [
    sorti({ garantis: 2, places: 0, remplacants: [R, R2] }),
    membre({ dossier: B }),
  ] as Departs['membres'],
}

test('les sortis sont ceux dont le conge est note', () => {
  expect([...dossiersSortis(departs)]).toEqual([A])
  expect(dossiersSortis({ colocataires: 2, membres: [] }).size).toBe(0)
})

test('chaque dossier ouvert a la suite d un depart connait son sortant', () => {
  expect([...sortantsParRemplacant(departs)]).toEqual([
    [R, A],
    [R2, A],
  ])
  expect(sortantsParRemplacant(departs).has(B)).toBe(false)
})

test.each([
  [80_000, 1, 80_000],
  [80_000, 2, 40_000],
  [100_001, 2, 50_001],
  [100_000, 3, 33_333],
  // Un nombre de colocataires couverts illisible ne divise pas par zero.
  [80_000, 0, 80_000],
  [null, 1, null],
  [0, 1, null],
  [-5, 1, null],
  [1.5, 1, null],
  // Une part qui s'arrondirait a zero n'est pas proposee.
  [1, 8, null],
])('la part proposee au remplacant : %s centimes pour %s couverts', (loyer, garantis, part) => {
  expect(partDuRemplacant(loyer, garantis)).toBe(part)
})
