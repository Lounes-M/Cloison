import { expect, test } from 'vitest'

import { anneeAttendue, ecrireAvis, interpreterCode, lireAvis } from '@/lib/garant/avis-reconnu'
import fixture from './fixtures/2ddoc.json'

const code = (nom: keyof typeof fixture.codes) => Buffer.from(fixture.codes[nom], 'base64')

test('un avis est reconnu avec son annee de revenus, sans verifier sa signature', () => {
  expect(interpreterCode(code('avis'))).toEqual({ etat: 'reconnu', annee: 2024 })
  // Le certificat revoque ou perime ne change rien ici : rien n'est verifie.
  expect(interpreterCode(code('revoque'))).toEqual({ etat: 'reconnu', annee: 2024 })
  expect(interpreterCode(code('perime'))).toEqual({ etat: 'reconnu', annee: 2024 })
})

test('un avis dont l annee ne se lit pas reste reconnu, sans annee', () => {
  const sansAnnee = Buffer.from(
    code('avis').toString('latin1').replace('452024', '45ABCD'),
    'latin1',
  )
  expect(interpreterCode(sansAnnee)).toEqual({ etat: 'reconnu', annee: null })
})

test('le code d un autre document est dit autre, l absence de code est dite', () => {
  expect(interpreterCode(code('facture'))).toEqual({ etat: 'autre' })
  expect(interpreterCode(Buffer.alloc(0))).toEqual({ etat: 'sans_code' })
})

test.each([
  ['une version inconnue', code('avis').toString('latin1').replace('DC04', 'DC09')],
  ['un code tronque', code('avis').toString('latin1').slice(0, 60)],
  ['un autre DataMatrix', 'DC' + '0101234567890128'.repeat(4)],
])('dans le doute on ne dit rien : %s', (_nom, texte) => {
  expect(interpreterCode(Buffer.from(texte, 'latin1'))).toBeNull()
})

test('rien du code ne passe dans l adresse, hors une annee ou un mot', () => {
  expect(ecrireAvis({ etat: 'reconnu', annee: 2024 })).toBe('2024')
  expect(ecrireAvis({ etat: 'reconnu', annee: null })).toBe('sans_annee')
  expect(ecrireAvis({ etat: 'autre' })).toBe('autre')
  expect(ecrireAvis({ etat: 'sans_code' })).toBe('sans_code')
  for (const nom of ['avis', 'facture', 'avisChampInconnu'] as const) {
    const ecrit = ecrireAvis(interpreterCode(code(nom))!)
    expect(ecrit).toMatch(/^(\d{4}|sans_annee|autre|sans_code)$/)
    expect(ecrit).not.toMatch(/DUPONT|31250|25B1234567890/)
  }
})

test('la lecture de l adresse refuse tout ce que l ecriture ne produit pas', () => {
  for (const avis of [
    { etat: 'reconnu', annee: 2024 },
    { etat: 'reconnu', annee: null },
    { etat: 'autre' },
    { etat: 'sans_code' },
  ] as const)
    expect(lireAvis(ecrireAvis(avis))).toEqual(avis)
  for (const valeur of [
    undefined,
    null,
    '',
    '24',
    '20245',
    '2024 ',
    ' 2024',
    '1899',
    '2100',
    'authentique',
    'reconnu',
    '<script>',
    ['2024'],
    2024,
  ])
    expect(lireAvis(valeur)).toBeNull()
})

test.each([
  // Avant le 1er septembre, heure de Paris : l'avis de l'annee n'est pas encore chez tous.
  ['2026-01-15T10:00:00Z', 2024],
  ['2026-07-31T12:00:00Z', 2024],
  ['2026-08-31T21:59:59Z', 2024],
  // Minuit a Paris, le 1er septembre.
  ['2026-08-31T22:00:00Z', 2025],
  ['2026-12-16T20:00:00Z', 2025],
  // Le 31 decembre a 23 h 30 UTC, Paris est deja en janvier.
  ['2026-12-31T23:30:00Z', 2025],
  ['2027-01-01T12:00:00Z', 2025],
])('le dernier avis attendu le %s porte sur les revenus de %i', (instant, annee) => {
  expect(anneeAttendue(new Date(instant))).toBe(annee)
})
