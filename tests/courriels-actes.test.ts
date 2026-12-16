import { beforeEach, expect, test, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// Les trois avis au garant sur son acte (0107) : dans sa langue, sans lien,
// sous une cle stable qui evite les doublons.
const d = vi.hoisted(() => ({ envoyer: vi.fn(), rpc: vi.fn() }))
vi.mock('@/lib/courriels/envoi', () => ({
  adresseDuSite: () => 'https://example.invalid',
  envoyer: d.envoyer,
}))

import { identifiantAvis, prevenirGarant, type AvisAuGarant } from '@/lib/courriels/actes'
import { actes as fr } from '@/lib/content/courriels'
import { actes as en } from '@/lib/content/en/courriels'

const db = { rpc: d.rpc } as unknown as SupabaseClient
const acte = '11111111-1111-4111-8111-111111111111'
const bail = '22222222-2222-4222-8222-222222222222'
const dossier = '33333333-3333-4333-8333-333333333333'
const avis = (plus: Partial<AvisAuGarant> = {}): AvisAuGarant => ({
  acte,
  dossier,
  email: 'Garant@Example.invalid',
  nature: 'pret',
  ...plus,
})
let langue: string

beforeEach(() => {
  vi.clearAllMocks()
  langue = 'fr'
  d.envoyer.mockResolvedValue(true)
  d.rpc.mockImplementation(async () => ({
    data: [{ adresse: 'garant@example.invalid', langue }],
    error: null,
  }))
})

test('le projet pret a relire s annonce au garant, en differe et sans lien', async () => {
  expect(await prevenirGarant(db, avis({ reference: 'CLO-RECETTE1' }))).toBe(true)
  expect(d.rpc).toHaveBeenCalledWith('langues_courriels', {
    le_dossier: dossier,
    adresses: ['Garant@Example.invalid'],
  })
  const [a, sujet, corps, id, repondreA, differer, contexte] = d.envoyer.mock.calls[0]!
  expect(a).toBe('Garant@Example.invalid')
  expect(sujet).toBe(fr.pret.sujet)
  expect(corps.text).toContain(fr.pret.texte)
  expect(corps.text).toContain('CLO-RECETTE1')
  expect(corps.html).toContain('CLO-RECETTE1')
  expect(id).toBe(identifiantAvis({ acte, nature: 'pret' }))
  expect(repondreA).toBeUndefined()
  // La distribution revient a la maintenance : l'action n'attend pas le fournisseur.
  expect(differer).toBe(true)
  expect(contexte).toMatchObject({ db })
  // Aucun lien vers un espace : le garant revient par celui qu'il tient deja.
  for (const version of [corps.text, corps.html]) {
    expect(version).not.toContain(acte)
    expect(version).not.toContain('/garant')
    expect(version).not.toContain('/lien/')
    expect(version).not.toContain('/acces')
  }
})

test.each(['bailAvantValidation', 'bailRemis', 'bailApresSignature'] as const)(
  'la remise du bail (%s) se dit dans la langue du garant',
  async (nature) => {
    langue = 'en'
    expect(await prevenirGarant(db, avis({ nature, bail }))).toBe(true)
    const [, sujet, corps, id] = d.envoyer.mock.calls[0]!
    expect(sujet).toBe(en[nature].sujet)
    expect(corps.text).toContain(en[nature].texte)
    expect(corps.text).not.toContain(fr[nature].texte)
    expect(id).toBe(identifiantAvis({ acte, nature, bail }))
  },
)

test('un avis par acte pour le projet, un par bail pour la remise', () => {
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
  const pret = identifiantAvis({ acte, nature: 'pret' })
  expect(pret).toMatch(uuid)
  // Rejoue, le meme avis garde sa cle : la file ne le double pas.
  expect(identifiantAvis({ acte, nature: 'pret' })).toBe(pret)
  // Un bail remis avant ou apres la validation reste un seul courriel par bail.
  const remise = identifiantAvis({ acte, nature: 'bailRemis', bail })
  expect(identifiantAvis({ acte, nature: 'bailAvantValidation', bail })).toBe(remise)
  expect(identifiantAvis({ acte, nature: 'bailApresSignature', bail })).toBe(remise)
  expect(remise).not.toBe(pret)
  expect(
    identifiantAvis({ acte, nature: 'bailRemis', bail: '44444444-4444-4444-8444-444444444444' }),
  ).not.toBe(remise)
  expect(
    identifiantAvis({ acte: '55555555-5555-4555-8555-555555555555', nature: 'pret' }),
  ).not.toBe(pret)
})

test('sans bail designe, l avis de remise ne part pas', async () => {
  expect(await prevenirGarant(db, avis({ nature: 'bailRemis' }))).toBe(false)
  expect(d.envoyer).not.toHaveBeenCalled()
})

test('une langue inconnue vaut le francais, et un envoi refuse se dit', async () => {
  d.rpc.mockResolvedValue({ data: null, error: { message: 'panne' } })
  d.envoyer.mockResolvedValue(false)
  expect(await prevenirGarant(db, avis())).toBe(false)
  expect(d.envoyer.mock.calls[0]![1]).toBe(fr.pret.sujet)
})

test('une panne ne leve jamais : l action qui previent continue', async () => {
  d.envoyer.mockRejectedValue(new Error('file indisponible'))
  const erreur = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await prevenirGarant(db, avis())).toBe(false)
  // La trace ne nomme ni l'adresse ni l'acte.
  expect(JSON.stringify(erreur.mock.calls)).not.toContain('example.invalid')
  expect(JSON.stringify(erreur.mock.calls)).not.toContain(acte)
  erreur.mockRestore()
})

test('les avis vouvoient et ne promettent aucune signature', () => {
  for (const textes of [fr, en])
    for (const avisDeCeType of Object.values(textes)) {
      expect(avisDeCeType.sujet.length).toBeGreaterThan(10)
      expect(avisDeCeType.texte).not.toMatch(/https?:\/\//)
    }
  expect(fr.pret.texte).toContain('Rien n’est signé à cette étape')
  expect(fr.bailAvantValidation.texte).toContain('le lien que vous avez reçu')
  // Apres la signature, l'avis dit ou aller si ce lien ne s'ouvre plus, sans
  // porter lui-meme d'adresse.
  expect(fr.bailApresSignature.texte).toContain('Si ce lien ne s’ouvre plus')
  expect(fr.bailApresSignature.texte).toContain('retrouver votre acte')
  expect(en.bailApresSignature.texte).toContain('find your deed')
  for (const textes of [fr, en]) expect(textes.bailApresSignature.texte).not.toContain('/mon-acte')
})
