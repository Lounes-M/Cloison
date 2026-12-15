import { isValidElement, type ReactNode } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'

import { signature as en } from '@/lib/content/en/signature'
import { signature as fr } from '@/lib/content/signature'

const m = vi.hoisted(() => ({
  accesActe: vi.fn(),
  ouvrirContexteActe: vi.fn(),
  langueEspace: vi.fn(),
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
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('introuvable')
  },
}))

import { DetailActe } from '@/components/dossiers/DetailActe'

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

beforeEach(() => {
  m.langueEspace.mockResolvedValue('fr')
  m.accesActe.mockResolvedValue({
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
