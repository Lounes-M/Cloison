import { expect, test } from 'vitest'

import {
  CODE_MAX,
  RefusDocumentaire,
  lireProprietesDocumentaires,
  lireReponseDocumentaire,
} from '@/lib/coffre/reponse-document'

/**
 * La reponse du moteur documentaire isole est la seule chose qui revient du
 * bac a sable. Elle est lue comme une entree hostile : un champ en trop, un
 * base64 approximatif ou une pagination fantaisiste sont des refus, et aucun
 * message d'erreur ne recopie la sortie brute.
 */
const sortie = (valeur: unknown) => Buffer.from(JSON.stringify(valeur))
const b64 = (texte: string | Buffer) => Buffer.from(texte).toString('base64')
const PDF = Buffer.from('%PDF-1.7 contenu')
const INVALIDE = 'Reponse du moteur documentaire invalide'
const SORTIE_INVALIDE = 'Sortie documentaire invalide'

test('une verification reussie ne rend aucun octet', () => {
  const rendu = lireReponseDocumentaire(sortie({ ok: true }), 'verifier')
  expect(rendu).toEqual(Buffer.alloc(0))
})

test('une rasterisation rend les octets exacts du PDF', () => {
  const rendu = lireReponseDocumentaire(sortie({ ok: true, pdf: b64(PDF) }), 'rasteriser')
  expect(rendu.equals(PDF)).toBe(true)
})

test('avec pagination, le nombre de pages accompagne le PDF', () => {
  for (const pages of [1, 40]) {
    const rendu = lireReponseDocumentaire(
      sortie({ ok: true, pdf: b64(PDF), pages }),
      'rasteriser',
      true,
    )
    expect(rendu.pdf.equals(PDF)).toBe(true)
    expect(rendu.pages).toBe(pages)
  }
})

test.each([0, 41, -1, 1.5, '3', null])('refuse une pagination de %s page(s)', (pages) => {
  expect(() =>
    lireReponseDocumentaire(sortie({ ok: true, pdf: b64(PDF), pages }), 'rasteriser', true),
  ).toThrow('Pagination du moteur documentaire invalide')
})

test.each([
  ['un texte qui n est pas du JSON', Buffer.from('<html>contenu confidentiel</html>')],
  ['une sortie vide', Buffer.alloc(0)],
  ['un tableau', sortie([{ ok: true }])],
  ['null', sortie(null)],
  ['une chaine', sortie('ok')],
  ['un nombre', sortie(1)],
])('refuse %s sans citer la sortie', (_nom, brut) => {
  let erreur: unknown
  try {
    lireReponseDocumentaire(brut, 'verifier')
  } catch (e) {
    erreur = e
  }
  expect(erreur).toBeInstanceOf(Error)
  expect(erreur).not.toBeInstanceOf(RefusDocumentaire)
  expect((erreur as Error).message).toBe(INVALIDE)
  expect((erreur as Error).message).not.toContain('confidentiel')
})

test.each([
  ['ok absent', {}, 'verifier'],
  ['ok qui n est pas un booleen', { ok: 'true' }, 'verifier'],
  ['ok a 1', { ok: 1 }, 'verifier'],
  ['un champ en trop a la verification', { ok: true, pdf: b64(PDF) }, 'verifier'],
  ['un PDF absent', { ok: true }, 'rasteriser'],
  ['des pages non demandees', { ok: true, pdf: b64(PDF), pages: 2 }, 'rasteriser'],
  ['un champ inconnu a la place du PDF', { ok: true, autre: b64(PDF) }, 'rasteriser'],
  ['un code a la place du PDF', { ok: true, code: b64('DC04') }, 'rasteriser'],
  ['un PDF a la place du code', { ok: true, pdf: b64(PDF) }, 'lire_code'],
  ['un code absent', { ok: true }, 'lire_code'],
  ['un refus sans pages', { ok: false }, 'verifier'],
  ['un refus avec un champ en trop', { ok: false, pages: null, motif: 'x' }, 'verifier'],
  ['un refus avec un motif a la place des pages', { ok: false, motif: 'x' }, 'verifier'],
] as const)('refuse une forme inattendue : %s', (_nom, valeur, operation) => {
  expect(() => lireReponseDocumentaire(sortie(valeur), operation)).toThrow(INVALIDE)
})

test('la pagination demandee exige le champ pages', () => {
  expect(() =>
    lireReponseDocumentaire(sortie({ ok: true, pdf: b64(PDF) }), 'rasteriser', true),
  ).toThrow(INVALIDE)
})

test.each(['verifier', 'rasteriser', 'lire_code'] as const)(
  'un refus du moteur est un RefusDocumentaire pour %s',
  (operation) => {
    expect(() => lireReponseDocumentaire(sortie({ ok: false, pages: null }), operation)).toThrow(
      RefusDocumentaire,
    )
    expect(() => lireReponseDocumentaire(sortie({ ok: false, pages: 12 }), operation)).toThrow(
      'Document invalide ou trop volumineux a traiter',
    )
  },
)

test('un refus pour trop de pages annonce leur nombre', () => {
  let erreur: unknown
  try {
    lireReponseDocumentaire(sortie({ ok: false, pages: 41 }), 'rasteriser')
  } catch (e) {
    erreur = e
  }
  expect(erreur).toBeInstanceOf(RefusDocumentaire)
  expect((erreur as Error).message).toBe('Ce document compte 41 pages, au-dela des 40 traitees')
  // A quarante pages exactement, le refus tient a autre chose.
  expect(() => lireReponseDocumentaire(sortie({ ok: false, pages: 40 }), 'rasteriser')).toThrow(
    'Document invalide ou trop volumineux a traiter',
  )
})

test.each([-1, 1.5, '41', true, {}])('un refus aux pages %s est une reponse invalide', (pages) => {
  let erreur: unknown
  try {
    lireReponseDocumentaire(sortie({ ok: false, pages }), 'verifier')
  } catch (e) {
    erreur = e
  }
  expect(erreur).not.toBeInstanceOf(RefusDocumentaire)
  expect((erreur as Error).message).toBe(INVALIDE)
})

test.each([
  ['un PDF qui n est pas une chaine', 42],
  ['un base64 sans bourrage', b64(PDF).replace(/=+$/, '')],
  ['un base64 avec des espaces', `${b64(PDF).slice(0, 4)} ${b64(PDF).slice(4)}`],
  ['un base64 url', b64(Buffer.from('%PDF-\xff\xfe\xfd', 'latin1')).replace(/\//g, '_')],
  ['un contenu qui n est pas un PDF', b64('<html>pas un PDF</html>')],
  ['une signature PDF decalee', b64(' %PDF-1.7')],
  ['une chaine vide', ''],
])('refuse %s', (_nom, pdf) => {
  expect(() => lireReponseDocumentaire(sortie({ ok: true, pdf }), 'rasteriser')).toThrow(
    SORTIE_INVALIDE,
  )
})

test('le PDF est borne a vingt mebioctets', () => {
  const limite = 20 * 1024 * 1024
  const plein = Buffer.alloc(limite, 0x20)
  plein.write('%PDF-')
  const rendu = lireReponseDocumentaire(sortie({ ok: true, pdf: b64(plein) }), 'rasteriser')
  expect(rendu.length).toBe(limite)

  const trop = Buffer.alloc(limite + 1, 0x20)
  trop.write('%PDF-')
  expect(() => lireReponseDocumentaire(sortie({ ok: true, pdf: b64(trop) }), 'rasteriser')).toThrow(
    SORTIE_INVALIDE,
  )
})

test('un code 2D-Doc lu rend ses octets', () => {
  const code = Buffer.from('DC04FR0000011E7B', 'latin1')
  const rendu = lireReponseDocumentaire(sortie({ ok: true, code: b64(code) }), 'lire_code')
  expect(rendu.equals(code)).toBe(true)
})

test('une piece sans code lisible rend un code vide', () => {
  const rendu = lireReponseDocumentaire(sortie({ ok: true, code: '' }), 'lire_code')
  expect(rendu.length).toBe(0)
})

test.each([
  ['un code qui n est pas une chaine', null],
  ['un code qui ne commence pas par DC', b64('XX04FR0000')],
  ['un code d un seul octet', b64('D')],
  ['un base64 sans bourrage', b64('DC04F').replace(/=+$/, '')],
  ['un base64 suivi de caracteres ignores', `${b64('DC04FR')}!!`],
])('refuse %s', (_nom, code) => {
  expect(() => lireReponseDocumentaire(sortie({ ok: true, code }), 'lire_code')).toThrow(
    SORTIE_INVALIDE,
  )
})

test('le code est borne a CODE_MAX octets', () => {
  const plein = Buffer.alloc(CODE_MAX, 0x41)
  plein.write('DC')
  const rendu = lireReponseDocumentaire(sortie({ ok: true, code: b64(plein) }), 'lire_code')
  expect(rendu.length).toBe(CODE_MAX)

  const trop = Buffer.alloc(CODE_MAX + 1, 0x41)
  trop.write('DC')
  expect(() => lireReponseDocumentaire(sortie({ ok: true, code: b64(trop) }), 'lire_code')).toThrow(
    SORTIE_INVALIDE,
  )
})

/**
 * Les proprietes d'un PDF : dix champs, relus un par un. Ce chemin ne doit
 * laisser sortir ni texte du document, ni champ que le moteur aurait ajoute.
 */
const PROPRIETES = {
  producteur: 'Moteur PDF fictif 3.2',
  createur: 'Paie fictive 12',
  creeLe: '2026-11-28T09:30:00Z',
  modifieLe: null,
  xmpProducteur: null,
  xmpOutil: null,
  xmpCreeLe: null,
  xmpModifieLe: '2026-12-02T17:05:00Z',
  enregistrements: 1,
  signe: false,
}
const proprietes = (surcharge: Record<string, unknown> = {}) =>
  sortie({ ok: true, proprietes: { ...PROPRIETES, ...surcharge } })

test('les proprietes d un PDF sont rendues telles que le moteur les a lues', () => {
  expect(lireProprietesDocumentaires(proprietes())).toEqual(PROPRIETES)
  const vides = {
    producteur: null,
    createur: null,
    creeLe: null,
    modifieLe: null,
    xmpProducteur: null,
    xmpOutil: null,
    xmpCreeLe: null,
    xmpModifieLe: null,
    enregistrements: 0,
    signe: true,
  }
  expect(lireProprietesDocumentaires(proprietes(vides))).toEqual(vides)
  // Les bornes : quatre-vingts caracteres, quatre-vingt-dix-neuf enregistrements.
  expect(
    lireProprietesDocumentaires(
      proprietes({ producteur: '\u{1F4C4}'.repeat(80), enregistrements: 99 }),
    ),
  ).toMatchObject({ enregistrements: 99 })
})

test('un refus du moteur pour les proprietes reste un refus, pas une reponse invalide', () => {
  expect(() => lireProprietesDocumentaires(sortie({ ok: false, pages: null }))).toThrow(
    RefusDocumentaire,
  )
  expect(() => lireProprietesDocumentaires(sortie({ ok: false, pages: 41 }))).toThrow(
    'Ce document compte 41 pages',
  )
  expect(() => lireProprietesDocumentaires(sortie({ ok: false, pages: '41' }))).toThrow(INVALIDE)
})

test.each([
  ['sans proprietes', { ok: true }],
  ['avec un champ de trop', { ok: true, proprietes: PROPRIETES, pdf: b64(PDF) }],
  ['avec le champ d une autre operation', { ok: true, code: '' }],
  ['un refus qui porte des proprietes', { ok: false, proprietes: PROPRIETES }],
  ['un ok qui n est pas un booleen', { ok: 'true', proprietes: PROPRIETES }],
])('la reponse aux proprietes %s est invalide', (_nom, valeur) => {
  expect(() => lireProprietesDocumentaires(sortie(valeur))).toThrow(INVALIDE)
})

test.each([
  ['un tableau', []],
  ['null', null],
  ['une chaine', 'Paie fictive'],
])('des proprietes rendues comme %s sont refusees', (_nom, valeur) => {
  expect(() => lireProprietesDocumentaires(sortie({ ok: true, proprietes: valeur }))).toThrow(
    SORTIE_INVALIDE,
  )
})

test('une propriete en trop ou en moins refuse le tout', () => {
  expect(() => lireProprietesDocumentaires(proprietes({ titre: 'Titre du document' }))).toThrow(
    SORTIE_INVALIDE,
  )
  const { signe: _signe, ...sansSigne } = PROPRIETES
  expect(() => lireProprietesDocumentaires(sortie({ ok: true, proprietes: sansSigne }))).toThrow(
    SORTIE_INVALIDE,
  )
  // Meme nombre de champs, mais un nom inconnu a la place d'un attendu.
  expect(() =>
    lireProprietesDocumentaires(sortie({ ok: true, proprietes: { ...sansSigne, auteur: null } })),
  ).toThrow(SORTIE_INVALIDE)
})

test.each([
  ['vide', ''],
  ['sur deux lignes', 'Paie\nfictive'],
  ['avec un caractere de controle', 'Paie\u0000fictive'],
  ['avec une inversion du sens d ecriture', 'Paie\u202Efictive'],
  ['avec un separateur de ligne Unicode', 'Paie\u2028fictive'],
  ['bordee d espaces', ' Paie fictive'],
  ['de quatre-vingt-un caracteres', 'a'.repeat(81)],
  ['qui n est pas une chaine', 12],
])('une chaine %s est refusee, pour chacun des quatre champs', (_nom, valeur) => {
  for (const champ of ['producteur', 'createur', 'xmpProducteur', 'xmpOutil'])
    expect(() => lireProprietesDocumentaires(proprietes({ [champ]: valeur }))).toThrow(
      SORTIE_INVALIDE,
    )
})

test.each([
  '2026-11-28',
  '2026-11-28T09:30:00+01:00',
  '2026-11-28T09:30:00.000Z',
  '2026-13-28T09:30:00Z',
  '2026-11-32T09:30:00Z',
  '2026-11-28T24:30:00Z',
  // La forme est bonne, le jour n'existe pas.
  '2026-02-31T09:30:00Z',
  '2026-04-31T09:30:00Z',
  '2025-02-29T09:30:00Z',
  '1979-12-31T23:59:59Z',
  '2101-01-01T00:00:00Z',
  ' 2026-11-28T09:30:00Z',
  '',
  1795858200,
])('un instant ecrit %s est refuse, pour chacun des quatre champs', (valeur) => {
  for (const champ of ['creeLe', 'modifieLe', 'xmpCreeLe', 'xmpModifieLe'])
    expect(() => lireProprietesDocumentaires(proprietes({ [champ]: valeur }))).toThrow(
      SORTIE_INVALIDE,
    )
})

test.each(['2024-02-29T23:59:59Z', '1980-01-01T00:00:00Z', '2100-12-31T23:59:59Z'])(
  'un instant qui existe (%s) est rendu tel quel',
  (valeur) => {
    for (const champ of ['creeLe', 'modifieLe', 'xmpCreeLe', 'xmpModifieLe'])
      expect(lireProprietesDocumentaires(proprietes({ [champ]: valeur }))).toMatchObject({
        [champ]: valeur,
      })
  },
)

test.each([-1, 100, 1.5, '1', null, Number.MAX_SAFE_INTEGER])(
  'un nombre d enregistrements de %s est refuse',
  (enregistrements) => {
    expect(() => lireProprietesDocumentaires(proprietes({ enregistrements }))).toThrow(
      SORTIE_INVALIDE,
    )
  },
)

test.each([0, 1, 'true', null])('une signature annoncee par %s est refusee', (signe) => {
  expect(() => lireProprietesDocumentaires(proprietes({ signe }))).toThrow(SORTIE_INVALIDE)
})

test('aucune erreur sur les proprietes ne recopie la sortie du moteur', () => {
  for (const brute of [
    Buffer.from('<html>contenu confidentiel</html>'),
    proprietes({ producteur: 'contenu confidentiel\nsur deux lignes' }),
    sortie({ ok: true, proprietes: PROPRIETES, texte: 'contenu confidentiel' }),
  ]) {
    let message = ''
    try {
      lireProprietesDocumentaires(brute)
    } catch (erreur) {
      message = erreur instanceof Error ? erreur.message : String(erreur)
    }
    expect([INVALIDE, SORTIE_INVALIDE]).toContain(message)
  }
})
