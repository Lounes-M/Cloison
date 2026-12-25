import { isValidElement, type ReactNode } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'

import { signature as en } from '@/lib/content/en/signature'
import { signature as fr } from '@/lib/content/signature'

const m = vi.hoisted(() => ({
  accesActe: vi.fn(),
  ouvrirContexteActe: vi.fn(),
  langueEspace: vi.fn(),
  baux: vi.fn(),
  registre: vi.fn(),
}))
vi.mock('@/lib/signature/lecture', () => ({ accesActe: m.accesActe }))
vi.mock('@/lib/signature/parcours', () => ({ ouvrirContexteActe: m.ouvrirContexteActe }))
vi.mock('@/lib/langue-espace', () => ({ langueEspace: m.langueEspace }))
vi.mock('@/lib/signature/actions', () => ({
  preparerActe: vi.fn(),
  validerActe: vi.fn(),
  reprendreDepotActe: vi.fn(),
}))
vi.mock('@/lib/signature/action-apercu', () => ({ apercevoirActe: vi.fn() }))
vi.mock('@/lib/signature/bail', () => ({ bauxDeLActe: m.baux }))
vi.mock('@/lib/agences/cautionnements', () => ({ lireCautionnement: m.registre }))
vi.mock('@/lib/agences/action-cautionnement', () => ({
  noterEvenement: vi.fn(),
  annulerEvenement: vi.fn(),
  chercherCautionnements: vi.fn(),
}))
vi.mock('@/lib/signature/actions-bail', () => ({
  reserverDepotBail: vi.fn(),
  deposerMorceauBail: vi.fn(),
  cloreDepotBail: vi.fn(),
  annoncerBail: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('introuvable')
  },
}))

import { DetailActe } from '@/components/dossiers/DetailActe'
import { RemiseBail } from '@/components/dossiers/RemiseBail'
import { SectionCautionnement } from '@/components/dossiers/SectionCautionnement'

const ID = '11111111-1111-4111-8111-111111111111'
const parties = {
  id: ID,
  dossier: '22222222-2222-4222-8222-222222222222',
  prenom: 'Dominique',
  nom: 'Martin',
  email: 'garant@example.invalid',
  telephone: '+33600000000',
  page: 1,
  x: 40,
  y: 40,
}
const V1 = { version: 1, ...parties }
const V2 = {
  version: 2,
  ...parties,
  validite: { bailleur: 'societe_familiale', couverture: 'assurance', locataire: 'apprenti' },
  // 23 h 30 en temps universel : deja le 16 a Paris.
  declare_le: '2026-12-15T23:30:00.000Z',
}

function texteVisible(noeud: ReactNode): string {
  if (typeof noeud === 'string' || typeof noeud === 'number') return String(noeud)
  if (Array.isArray(noeud)) return noeud.map(texteVisible).join('')
  return isValidElement<{ children?: ReactNode }>(noeud) ? texteVisible(noeud.props.children) : ''
}

const DB = { rpc: vi.fn() }
/** Les elements d'un type donne, ou qu'ils soient dans l'arbre rendu. */
function elements(noeud: ReactNode, type: unknown): Record<string, unknown>[] {
  if (Array.isArray(noeud)) return noeud.flatMap((n) => elements(n, type))
  if (!isValidElement<{ children?: ReactNode }>(noeud)) return []
  return [
    ...(noeud.type === type ? [noeud.props as Record<string, unknown>] : []),
    ...elements(noeud.props.children, type),
  ]
}

beforeEach(() => {
  m.langueEspace.mockResolvedValue('fr')
  // Par defaut, une base d'avant la 0107 : elle ne sait rien de la remise du bail.
  m.baux.mockResolvedValue(null)
  // Et d'avant la 0111 : elle ne sait rien non plus du registre.
  m.registre.mockReset()
  m.registre.mockResolvedValue(null)
  m.accesActe.mockResolvedValue({
    db: DB,
    dossier: parties.dossier,
    operationEnCours: false,
    d: {
      acte: {
        id: ID,
        modele: 'Acte de cautionnement',
        etape: 'a_valider',
        operation: null,
        conserver_jusqu_au: '2030-01-01T00:00:00.000Z',
      },
      demande: { environnement: 'production', etat: 'en_attente', empreinte_acte: 'a'.repeat(64) },
      fichiers: [],
    },
  })
})

test.each(['agence', 'garant'] as const)(
  "l'espace %s montre les declarations de validite et leur date",
  async (partie) => {
    m.ouvrirContexteActe.mockReturnValue({ cle: Buffer.alloc(32, 1), contexte: V2 })
    const texte = texteVisible(await DetailActe({ id: ID, partie }))
    const v = fr.validite
    expect(texte).toContain(v.declarations)
    expect(texte).toContain(`${v.resume.bailleur} : ${v.bailleur.societe_familiale}`)
    expect(texte).toContain(`${v.resume.couverture} : ${v.couverture.assurance}`)
    expect(texte).toContain(`${v.resume.locataire} : ${v.locataire.apprenti}`)
    expect(texte).toContain(`${v.declareLe} 16 décembre 2026`)
  },
)

test('en anglais, les declarations suivent la langue de l espace', async () => {
  m.langueEspace.mockResolvedValue('en')
  m.ouvrirContexteActe.mockReturnValue({ cle: Buffer.alloc(32, 1), contexte: V2 })
  const texte = texteVisible(await DetailActe({ id: ID, partie: 'agence' }))
  const v = en.validite
  expect(texte).toContain(`${v.resume.bailleur}: ${v.bailleur.societe_familiale}`)
  expect(texte).toContain(`${v.declareLe} 16 December 2026`)
  expect(texte).not.toContain(fr.validite.declarations)
})

test("un acte prepare avant les declarations s'affiche sans elles", async () => {
  m.ouvrirContexteActe.mockReturnValue({ cle: Buffer.alloc(32, 1), contexte: V1 })
  const texte = texteVisible(await DetailActe({ id: ID, partie: 'agence' }))
  expect(texte).toContain('Acte de cautionnement')
  expect(texte).not.toContain(fr.validite.declarations)
  expect(texte).not.toContain(fr.validite.declareLe)
})

test('la cle de l acte est effacee de la memoire apres lecture du contexte', async () => {
  const cle = Buffer.alloc(32, 1)
  m.ouvrirContexteActe.mockReturnValue({ cle, contexte: V2 })
  await DetailActe({ id: ID, partie: 'agence' })
  expect(cle.every((octet) => octet === 0)).toBe(true)
})

test('le suivi lit les baux remis sous la session de qui regarde, et les confie a la remise', async () => {
  m.ouvrirContexteActe.mockReturnValue({ cle: Buffer.alloc(32, 1), contexte: V2 })
  const baux = [
    {
      id: '33333333-3333-4333-8333-333333333333',
      empreinte: 'ab'.repeat(32),
      taille: 4096,
      confirme_le: '2026-12-15T10:00:00Z',
      ouvert_le: null,
      ouvertures: 0,
    },
  ]
  m.baux.mockResolvedValue(baux)
  for (const partie of ['agence', 'garant'] as const) {
    const remise = elements(await DetailActe({ id: ID, partie }), RemiseBail)
    expect(remise).toEqual([
      { id: ID, partie, langue: 'fr', baux, etape: 'a_valider', attendu: false },
    ])
  }
  expect(m.baux).toHaveBeenCalledWith(DB, ID)
})

test('le bail annonce par l agence arrive jusqu a la remise', async () => {
  m.ouvrirContexteActe.mockReturnValue({ cle: Buffer.alloc(32, 1), contexte: V1 })
  m.baux.mockResolvedValue([])
  const acces = await m.accesActe()
  m.accesActe.mockResolvedValue({
    ...acces,
    d: { ...acces.d, acte: { ...acces.d.acte, bail_attendu: true } },
  })
  const [remise] = elements(await DetailActe({ id: ID, partie: 'garant' }), RemiseBail)
  expect(remise).toMatchObject({ attendu: true, baux: [], partie: 'garant' })
})

test('avant la 0107, le suivi s affiche sans la remise du bail', async () => {
  m.ouvrirContexteActe.mockReturnValue({ cle: Buffer.alloc(32, 1), contexte: V2 })
  const rendu = await DetailActe({ id: ID, partie: 'agence' })
  expect(elements(rendu, RemiseBail)).toEqual([])
  expect(texteVisible(rendu)).toContain('Acte de cautionnement')
})

// Le registre des cautionnements (0111) : sa section ne regarde que l'agence,
// une fois l'acte archive, et son absence ne coute jamais le suivi de l'acte.
const LIGNE = { id: ID, etat: 'en_cours', duree: 'determinee' }
async function archive() {
  const acces = await m.accesActe()
  m.accesActe.mockResolvedValue({
    ...acces,
    d: { ...acces.d, acte: { ...acces.d.acte, etape: 'archive' } },
  })
}

test('pour l agence, un acte archive montre son cautionnement, lu avec le contexte deja ouvert', async () => {
  m.ouvrirContexteActe.mockReturnValue({ cle: Buffer.alloc(32, 1), contexte: V2 })
  m.registre.mockResolvedValue(LIGNE)
  await archive()
  const rendu = await DetailActe({ id: ID, partie: 'agence' })
  expect(elements(rendu, SectionCautionnement)).toEqual([{ c: LIGNE, langue: 'fr' }])
  // Le contexte n'est ouvert qu'une fois : le registre recoit celui de la page.
  expect(m.registre).toHaveBeenCalledWith(DB, ID, V2)
  expect(m.ouvrirContexteActe).toHaveBeenCalledTimes(1)
})

test('le garant ne voit jamais la section du registre, et rien n est lu pour lui', async () => {
  m.ouvrirContexteActe.mockReturnValue({ cle: Buffer.alloc(32, 1), contexte: V2 })
  m.registre.mockResolvedValue(LIGNE)
  await archive()
  const rendu = await DetailActe({ id: ID, partie: 'garant' })
  expect(elements(rendu, SectionCautionnement)).toEqual([])
  expect(m.registre).not.toHaveBeenCalled()
  expect(texteVisible(rendu)).toContain('Acte de cautionnement')
})

test('un acte pas encore archive n a pas de ligne au registre : rien n est lu', async () => {
  m.ouvrirContexteActe.mockReturnValue({ cle: Buffer.alloc(32, 1), contexte: V2 })
  m.registre.mockResolvedValue(LIGNE)
  const rendu = await DetailActe({ id: ID, partie: 'agence' })
  expect(elements(rendu, SectionCautionnement)).toEqual([])
  expect(m.registre).not.toHaveBeenCalled()
})

test('sans ligne ou registre en panne, le suivi de l acte reste lisible', async () => {
  m.ouvrirContexteActe.mockReturnValue({ cle: Buffer.alloc(32, 1), contexte: V2 })
  await archive()
  // Avant la 0111, ou pour un acte que le registre ne connait pas.
  m.registre.mockResolvedValue(null)
  let rendu = await DetailActe({ id: ID, partie: 'agence' })
  expect(elements(rendu, SectionCautionnement)).toEqual([])
  expect(texteVisible(rendu)).toContain('Acte de cautionnement')
  // Une panne du registre ne doit pas priver l'agence de son acte signe.
  m.registre.mockRejectedValue(new Error('Registre indisponible'))
  rendu = await DetailActe({ id: ID, partie: 'agence' })
  expect(elements(rendu, SectionCautionnement)).toEqual([])
  expect(texteVisible(rendu)).toContain('Acte de cautionnement')
  expect(texteVisible(rendu)).toContain(fr.parcours.termine)
})

test('en anglais, la section recoit la langue de l espace', async () => {
  m.langueEspace.mockResolvedValue('en')
  m.ouvrirContexteActe.mockReturnValue({ cle: Buffer.alloc(32, 1), contexte: V2 })
  m.registre.mockResolvedValue(LIGNE)
  await archive()
  expect(elements(await DetailActe({ id: ID, partie: 'agence' }), SectionCautionnement)).toEqual([
    { c: LIGNE, langue: 'en' },
  ])
})
