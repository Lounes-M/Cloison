import { randomBytes, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { sceller } from '@/lib/coffre/enveloppe'
import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import { ouvrirContexteActe } from '@/lib/signature/parcours'
import type { DossierActe } from '@/lib/signature/parcours-types'

// Le contexte d'un acte est scelle a sa preparation et relu a chaque etape :
// un acte prepare avant les declarations de validite (version 1) doit rester
// lisible, et un contexte version 2 ne vaut qu'avec ses trois reponses.
const hex = (b: Buffer) => `\\x${b.toString('hex')}`
const id = randomUUID()
const dossier = randomUUID()
const parties = {
  id,
  dossier,
  prenom: 'Essai',
  nom: 'Fictif',
  email: 'garant@example.invalid',
  telephone: '+33600000000',
  page: 1,
  x: 0,
  y: 0,
}
const validite = { bailleur: 'physique', couverture: 'aucune', locataire: 'autre' }
const declare_le = '2026-12-15T09:30:00.000Z'

function scelle(contexte: unknown): DossierActe {
  const cle = randomBytes(32)
  try {
    return {
      acte: {
        id,
        cle_scellee: hex(scellerMaitresse(cle)),
        contexte_chiffre: hex(sceller(Buffer.from(JSON.stringify(contexte)), cle)),
      },
      demande: { id, source_dossier: dossier },
    } as DossierActe
  } finally {
    cle.fill(0)
  }
}

beforeEach(() => {
  vi.stubEnv('CLE_MAITRESSE', Buffer.alloc(32, 7).toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

test('un contexte version 1, scelle avant les declarations, reste lisible', () => {
  const { cle, contexte } = ouvrirContexteActe(scelle({ version: 1, ...parties }))
  expect(cle).toHaveLength(32)
  expect(contexte).toEqual({ version: 1, ...parties })
})

test('un contexte version 2 rend les trois declarations et leur date', () => {
  const { contexte } = ouvrirContexteActe(scelle({ version: 2, ...parties, validite, declare_le }))
  expect(contexte).toEqual({ version: 2, ...parties, validite, declare_le })
})

test.each([
  ['une version 2 sans declarations', { version: 2, ...parties, declare_le }],
  ['une version 2 sans date', { version: 2, ...parties, validite }],
  [
    'une reponse inconnue',
    { version: 2, ...parties, declare_le, validite: { ...validite, bailleur: 'sci' } },
  ],
  [
    'une reponse manquante',
    {
      version: 2,
      ...parties,
      declare_le,
      validite: { bailleur: 'physique', couverture: 'aucune' },
    },
  ],
  [
    'une reponse en trop',
    { version: 2, ...parties, declare_le, validite: { ...validite, autre: 'x' } },
  ],
  [
    'une date qui n en est pas une',
    { version: 2, ...parties, validite, declare_le: '15 décembre' },
  ],
  ['des declarations glissees dans une version 1', { version: 1, ...parties, validite }],
  ['une version inconnue', { version: 3, ...parties, validite, declare_le }],
])('%s ne s ouvre pas', (_, contexte) => {
  expect(() => ouvrirContexteActe(scelle(contexte))).toThrow()
})

test("un contexte scelle pour un autre acte ne s'ouvre pas", () => {
  const autre = scelle({ version: 2, ...parties, id: randomUUID(), validite, declare_le })
  expect(() => ouvrirContexteActe(autre)).toThrow('Acte indisponible')
})
