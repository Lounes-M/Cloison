import { beforeEach, expect, test, vi } from 'vitest'
const { executer } = vi.hoisted(() => ({ executer: vi.fn() }))
vi.mock('@/lib/coffre/processus-limite', () => ({ executerProcessus: executer }))
import { lireProprietesDuDocument, traiterDocument } from '@/lib/coffre/traitement-document'

beforeEach(() => executer.mockReset())

const pdf = Buffer.from('%PDF-1.7\nfixture de protocole')

test('la pagination demandee reste liee a la meme sortie documentaire', async () => {
  executer.mockResolvedValue(
    Buffer.from(JSON.stringify({ ok: true, pdf: pdf.toString('base64'), pages: 3 })),
  )
  expect(await traiterDocument(pdf, 'application/pdf', 'Agence', 'rasteriser', true)).toEqual({
    pdf,
    pages: 3,
  })
  expect(JSON.parse(executer.mock.calls[0]![1].toString()).pagination).toBe(true)
})

test.each([undefined, null, 0, -1, 1.5, 41, '2'])(
  'refuse une pagination du moteur invalide : %s',
  async (pages) => {
    executer.mockResolvedValue(
      Buffer.from(JSON.stringify({ ok: true, pdf: pdf.toString('base64'), pages })),
    )
    await expect(
      traiterDocument(pdf, 'application/pdf', 'Agence', 'rasteriser', true),
    ).rejects.toThrow()
  },
)

test('les deux reponses normales conservent leur contrat', async () => {
  executer.mockResolvedValueOnce(Buffer.from(JSON.stringify({ ok: true })))
  expect(await traiterDocument(pdf, 'application/pdf', '', 'verifier')).toEqual(Buffer.alloc(0))
  executer.mockResolvedValueOnce(
    Buffer.from(JSON.stringify({ ok: true, pdf: pdf.toString('base64') })),
  )
  expect(await traiterDocument(pdf, 'application/pdf', 'Agence', 'rasteriser')).toEqual(pdf)
})

test.each([
  { ok: true, pdf: pdf.toString('base64') },
  { ok: true, pages: 0 },
  { ok: true, erreur: 'contenu_prive_fictif' },
])('la verification refuse un succes avec une charge inattendue : %j', async (reponse) => {
  executer.mockResolvedValue(Buffer.from(JSON.stringify(reponse)))
  await expect(traiterDocument(pdf, 'application/pdf', '', 'verifier')).rejects.toThrow(
    'Reponse du moteur documentaire invalide',
  )
})

test.each([
  pdf.toString('base64') + '!contenu!invalide!',
  ' ' + pdf.toString('base64'),
  pdf.toString('base64').replace(/=+$/, ''),
  pdf.toString('base64') + '====',
  pdf.toString('base64').replace(/U=$/, 'V='),
])('la rasterisation refuse un encodage non canonique : %s', async (base64) => {
  executer.mockResolvedValue(Buffer.from(JSON.stringify({ ok: true, pdf: base64 })))
  await expect(traiterDocument(pdf, 'application/pdf', '', 'rasteriser')).rejects.toThrow(
    'Sortie documentaire invalide',
  )
})

test.each([null, [], { ok: 'true' }, { ok: true, pdf: 12 }, { ok: true, pdf: '' }])(
  'une reponse mal formee est refusee : %j',
  async (reponse) => {
    executer.mockResolvedValue(Buffer.from(JSON.stringify(reponse)))
    await expect(traiterDocument(pdf, 'application/pdf', '', 'rasteriser')).rejects.toThrow()
  },
)

test('une rasterisation avec des champs supplementaires est refusee', async () => {
  executer.mockResolvedValue(
    Buffer.from(JSON.stringify({ ok: true, pdf: pdf.toString('base64'), pages: 1 })),
  )
  await expect(traiterDocument(pdf, 'application/pdf', '', 'rasteriser')).rejects.toThrow(
    'Reponse du moteur documentaire invalide',
  )
})

test('un refus connu conserve uniquement le nombre de pages controle', async () => {
  executer.mockResolvedValue(Buffer.from(JSON.stringify({ ok: false, pages: 41 })))
  await expect(traiterDocument(pdf, 'application/pdf', '', 'verifier')).rejects.toThrow(
    'Ce document compte 41 pages, au-dela des 40 traitees',
  )
  executer.mockResolvedValue(Buffer.from(JSON.stringify({ ok: false, pages: null })))
  await expect(traiterDocument(pdf, 'application/pdf', '', 'verifier')).rejects.toThrow(
    'Document invalide ou trop volumineux a traiter',
  )
})

test('les octets autres que PDF restent refuses', async () => {
  executer.mockResolvedValue(
    Buffer.from(
      JSON.stringify({ ok: true, pdf: Buffer.from('contenu_prive_fictif').toString('base64') }),
    ),
  )
  await expect(traiterDocument(pdf, 'application/pdf', '', 'rasteriser')).rejects.toThrow(
    'Sortie documentaire invalide',
  )
})

test('un faux en tete rendu identique par le decodage ASCII est refuse', async () => {
  const faux = Buffer.from(Buffer.from('%PDF-').map((octet) => octet | 128))
  expect(faux.toString('ascii')).toBe('%PDF-')
  executer.mockResolvedValue(
    Buffer.from(JSON.stringify({ ok: true, pdf: faux.toString('base64') })),
  )
  await expect(traiterDocument(pdf, 'application/pdf', '', 'rasteriser')).rejects.toThrow(
    'Sortie documentaire invalide',
  )
})

test.each([
  { ok: false },
  { ok: false, pages: 'contenu_prive_fictif' },
  { ok: false, pages: -1 },
  { ok: false, pages: 41.5 },
  { ok: false, pages: Number.MAX_SAFE_INTEGER + 1 },
  { ok: false, pages: 41, pdf: pdf.toString('base64') },
])('un refus incoherent ne produit pas de diagnostic documentaire : %j', async (reponse) => {
  executer.mockResolvedValue(Buffer.from(JSON.stringify(reponse)))
  await expect(traiterDocument(pdf, 'application/pdf', '', 'verifier')).rejects.toThrow(
    'Reponse du moteur documentaire invalide',
  )
})

test('le plafond porte aussi sur les octets decodes, meme a longueur Base64 egale', async () => {
  const limite = Buffer.alloc(20 * 1024 * 1024)
  limite.write('%PDF-')
  const depassement = Buffer.concat([limite, Buffer.from([0])])
  expect(limite.toString('base64').length).toBe(depassement.toString('base64').length)
  executer.mockResolvedValueOnce(
    Buffer.from(JSON.stringify({ ok: true, pdf: limite.toString('base64') })),
  )
  const sortie = await traiterDocument(pdf, 'application/pdf', '', 'rasteriser')
  expect(sortie.equals(limite)).toBe(true)
  executer.mockResolvedValueOnce(
    Buffer.from(JSON.stringify({ ok: true, pdf: depassement.toString('base64') })),
  )
  await expect(traiterDocument(pdf, 'application/pdf', '', 'rasteriser')).rejects.toThrow(
    'Sortie documentaire invalide',
  )
})

test('une sortie invalide ne divulgue pas son contenu dans l erreur journalisable', async () => {
  executer.mockResolvedValue(Buffer.from('revenu_12345'))
  await expect(
    traiterDocument(Buffer.from('test'), 'application/pdf', '', 'verifier'),
  ).rejects.not.toThrow('revenu_12345')
})

const code = Buffer.from('DC04FR04FPE3FFFF22B32801FR452024\x1fAAAA', 'latin1')

test('la lecture du code rend ses octets, ou un tampon vide', async () => {
  executer.mockResolvedValueOnce(
    Buffer.from(JSON.stringify({ ok: true, code: code.toString('base64') })),
  )
  expect(await traiterDocument(pdf, 'application/pdf', '', 'lire_code')).toEqual(code)
  expect(JSON.parse(executer.mock.calls[0]![1].toString()).operation).toBe('lire_code')
  executer.mockResolvedValueOnce(Buffer.from(JSON.stringify({ ok: true, code: '' })))
  expect(await traiterDocument(pdf, 'application/pdf', '', 'lire_code')).toEqual(Buffer.alloc(0))
})

test.each([
  { ok: true },
  { ok: true, code: null },
  { ok: true, code: code.toString('base64'), pdf: pdf.toString('base64') },
  { ok: true, code: code.toString('base64'), pages: 1 },
  { ok: true, code: ' ' + code.toString('base64') },
  // Autre chose qu'un 2D-Doc : du texte du document ne doit pas sortir par ce champ.
  { ok: true, code: Buffer.from('Bulletin de paie de Mme Dupont').toString('base64') },
  { ok: true, code: Buffer.concat([code, Buffer.alloc(2100, 0x41)]).toString('base64') },
])('la lecture du code refuse une sortie inattendue : %j', async (reponse) => {
  executer.mockResolvedValue(Buffer.from(JSON.stringify(reponse)))
  await expect(traiterDocument(pdf, 'application/pdf', '', 'lire_code')).rejects.toThrow()
})

test('un budget propre est transmis au moteur local, et lui seul', async () => {
  executer.mockResolvedValue(Buffer.from(JSON.stringify({ ok: true, code: '' })))
  await traiterDocument(pdf, 'application/pdf', '', 'lire_code')
  expect(executer.mock.calls[0]).toHaveLength(2)
  await traiterDocument(pdf, 'application/pdf', '', 'lire_code', false, 6000)
  expect(executer.mock.calls[1]![2]).toEqual({ delai: 6000 })
  expect(executer.mock.calls[1]![0]).toBe(executer.mock.calls[0]![0])
  // Un budget qui n'abrege rien, ou mal forme, laisse celui du moteur.
  for (const delai of [0, -5, Number.NaN, 15_000, 10 ** 9]) {
    executer.mockClear()
    await traiterDocument(pdf, 'application/pdf', '', 'lire_code', false, delai)
    expect(executer.mock.calls[0]).toHaveLength(2)
  }
})

const proprietes = {
  producteur: 'Moteur PDF fictif 3.2',
  createur: 'Paie fictive 12',
  creeLe: '2026-11-28T09:30:00Z',
  modifieLe: null,
  xmpProducteur: null,
  xmpOutil: null,
  xmpCreeLe: null,
  xmpModifieLe: null,
  enregistrements: 1,
  signe: false,
}

test('la lecture des proprietes demande cette seule operation, sans filigrane ni pagination', async () => {
  executer.mockResolvedValue(Buffer.from(JSON.stringify({ ok: true, proprietes })))
  expect(await lireProprietesDuDocument(pdf, 'application/pdf')).toEqual(proprietes)
  expect(executer.mock.calls[0]).toHaveLength(2)
  expect(JSON.parse(executer.mock.calls[0]![1].toString())).toEqual({
    operation: 'lire_proprietes',
    type: 'application/pdf',
    filigrane: '',
    contenu: pdf.toString('base64'),
  })
})

test.each([
  { ok: true },
  { ok: true, proprietes, pdf: pdf.toString('base64') },
  { ok: true, proprietes, code: '' },
  { ok: true, proprietes: { ...proprietes, titre: 'Bulletin de paie de Mme Dupont' } },
  { ok: true, proprietes: { ...proprietes, producteur: 'Bulletin\nde Mme Dupont' } },
  { ok: true, pdf: pdf.toString('base64') },
  { ok: true, code: code.toString('base64') },
])('la lecture des proprietes refuse une sortie inattendue : %j', async (reponse) => {
  executer.mockResolvedValue(Buffer.from(JSON.stringify(reponse)))
  await expect(lireProprietesDuDocument(pdf, 'application/pdf')).rejects.toThrow(/invalide/)
})

test('un refus du moteur pour les proprietes garde le message controle', async () => {
  executer.mockResolvedValue(Buffer.from(JSON.stringify({ ok: false, pages: null })))
  await expect(lireProprietesDuDocument(pdf, 'image/png')).rejects.toThrow(
    'Document invalide ou trop volumineux a traiter',
  )
  executer.mockResolvedValue(Buffer.from('revenu_12345'))
  await expect(lireProprietesDuDocument(pdf, 'application/pdf')).rejects.not.toThrow('revenu_12345')
})
