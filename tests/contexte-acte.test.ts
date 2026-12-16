import { randomBytes, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { sceller } from '@/lib/coffre/enveloppe'
import type * as Maitresse from '@/lib/coffre/rotation-maitresse'

// Le vrai trousseau, observe : chaque cle d'acte qu'il ouvre est gardee ici,
// pour verifier qu'elle est effacee quand le contexte ne s'ouvre pas.
const h = vi.hoisted(() => ({ cles: [] as Buffer[] }))
vi.mock('@/lib/coffre/rotation-maitresse', async (importOriginal) => {
  const reel = await importOriginal<typeof Maitresse>()
  return {
    ...reel,
    ouvrirMaitresse: (...args: Parameters<typeof reel.ouvrirMaitresse>) => {
      const cle = reel.ouvrirMaitresse(...args)
      h.cles.push(cle)
      return cle
    },
  }
})

import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import { ouvrirContexteActe, ouvrirContexteScelle } from '@/lib/signature/parcours'
import { engagementEnonce, type DossierActe } from '@/lib/signature/parcours-types'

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
const engagement = { jusqu_au: '2029-08-31' }
// Ce que le registre des cautionnements montre de l'acte (0111).
const registre = {
  source: 'modele',
  locataire: 'Alex Fictif',
  logement: '3 allée des Modèles, 75011 Paris',
  solidaire: true,
  couvre: 'loyer_charges',
  plafond_cents: 1200000,
  jusqu_au: '2029-08-31',
}
const v3 = { version: 3, ...parties, validite, declare_le, engagement }
const v4 = { ...v3, version: 4, registre }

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
  h.cles.length = 0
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
  ['une version 3 sans engagement', { version: 3, ...parties, validite, declare_le }],
  ['une version inconnue', { ...v4, version: 5 }],
  ['une version 4 sans registre', { ...v3, version: 4 }],
  ['un registre glisse dans une version 3', { ...v3, registre }],
  ['un registre sans locataire', { ...v4, registre: { ...registre, locataire: undefined } }],
  ['un locataire d une lettre', { ...v4, registre: { ...registre, locataire: 'A' } }],
  ['un logement trop court', { ...v4, registre: { ...registre, logement: '1 r.' } }],
  ['une origine inconnue', { ...v4, registre: { ...registre, source: 'ocr' } }],
  ['une garantie inconnue', { ...v4, registre: { ...registre, couvre: 'tout' } }],
  ['un plafond nul', { ...v4, registre: { ...registre, plafond_cents: 0 } }],
  ['un plafond a virgule', { ...v4, registre: { ...registre, plafond_cents: 12.5 } }],
  ['une echeance qui n est pas un jour', { ...v4, registre: { ...registre, jusqu_au: 'bientôt' } }],
  ['un champ en trop dans le registre', { ...v4, registre: { ...registre, bailleur: 'x' } }],
])('%s ne s ouvre pas', (_, contexte) => {
  expect(() => ouvrirContexteActe(scelle(contexte))).toThrow()
})

test("un contexte scelle pour un autre acte ne s'ouvre pas", () => {
  const autre = scelle({ version: 2, ...parties, id: randomUUID(), validite, declare_le })
  expect(() => ouvrirContexteActe(autre)).toThrow('Acte indisponible')
})

test('un contexte version 3 rend la duree que l acte enonce', () => {
  const { contexte } = ouvrirContexteActe(scelle(v3))
  expect(contexte).toEqual(v3)
  expect(engagementEnonce(contexte)).toEqual(engagement)
})

test('un contexte version 4 rend ce que le registre montre de l acte', () => {
  const { contexte } = ouvrirContexteActe(scelle(v4))
  expect(contexte).toEqual(v4)
  expect(engagementEnonce(contexte)).toEqual(engagement)
  // Un PDF de l'agence : pas de duree enoncee, pas de plafond connu, et pourtant un registre.
  const saisi = {
    ...v4,
    engagement: null,
    registre: { ...registre, source: 'saisie', plafond_cents: null, jusqu_au: null },
  }
  const lu = ouvrirContexteActe(scelle(saisi)).contexte
  expect(lu).toEqual(saisi)
  expect(engagementEnonce(lu)).toBeNull()
})

test('les versions 1 et 2 n enoncent aucune duree', () => {
  expect(
    engagementEnonce(ouvrirContexteActe(scelle({ version: 1, ...parties })).contexte),
  ).toBeNull()
  expect(
    engagementEnonce(
      ouvrirContexteActe(scelle({ version: 2, ...parties, validite, declare_le })).contexte,
    ),
  ).toBeNull()
})

test('le registre ouvre un contexte depuis la cle et le chiffre de sa ligne', () => {
  const d = scelle(v4)
  const { cle, contexte } = ouvrirContexteScelle(id, d.acte.cle_scellee, d.acte.contexte_chiffre)
  expect(cle).toHaveLength(32)
  expect(contexte).toEqual(v4)
  // La ligne d'un autre acte ne s'ouvre pas avec ce contexte.
  expect(() =>
    ouvrirContexteScelle(randomUUID(), d.acte.cle_scellee, d.acte.contexte_chiffre),
  ).toThrow('Acte indisponible')
  // Ni une cle qui n'est pas la sienne.
  const autre = scelle(v4)
  expect(() => ouvrirContexteScelle(id, autre.acte.cle_scellee, d.acte.contexte_chiffre)).toThrow()
})

test('un contexte dont le dossier n est pas celui de la demande ne s ouvre pas', () => {
  const d = scelle(v4)
  const ailleurs = { ...d, demande: { ...d.demande, source_dossier: randomUUID() } } as DossierActe
  expect(() => ouvrirContexteActe(ailleurs)).toThrow('Acte indisponible')
  // Le registre, lui, ne connait que l'acte : la meme ligne s'y ouvre.
  expect(ouvrirContexteScelle(id, d.acte.cle_scellee, d.acte.contexte_chiffre).contexte).toEqual(v4)
})

test('une demande qui designe un autre acte ne s ouvre pas', () => {
  const d = scelle(v4)
  const autre = { ...d, demande: { ...d.demande, id: randomUUID() } } as DossierActe
  expect(() => ouvrirContexteActe(autre)).toThrow('Acte indisponible')
})

test('la cle d un contexte qui ne s ouvre pas est effacee avant que l erreur ne remonte', () => {
  const d = scelle(v4)
  const refus: [string, () => unknown][] = [
    [
      'le contexte d un autre acte',
      () => ouvrirContexteScelle(randomUUID(), d.acte.cle_scellee, d.acte.contexte_chiffre),
    ],
    ['un contexte mal forme', () => ouvrirContexteActe(scelle({ version: 2, ...parties }))],
    [
      'un dossier qui n est pas celui de la demande',
      () =>
        ouvrirContexteActe({
          ...d,
          demande: { ...d.demande, source_dossier: randomUUID() },
        } as DossierActe),
    ],
    [
      'une demande qui designe un autre acte',
      () =>
        ouvrirContexteActe({ ...d, demande: { ...d.demande, id: randomUUID() } } as DossierActe),
    ],
  ]
  for (const [cas, ouvrir] of refus) {
    h.cles.length = 0
    expect(ouvrir, cas).toThrow()
    expect(h.cles, cas).toHaveLength(1)
    expect(
      h.cles[0]!.every((octet) => octet === 0),
      cas,
    ).toBe(true)
  }
  // Rendue avec son contexte, la cle est intacte : c'est l'appelant qui l'efface.
  h.cles.length = 0
  const { cle } = ouvrirContexteActe(d)
  expect(h.cles).toEqual([cle])
  expect(cle.some((octet) => octet !== 0)).toBe(true)
})
