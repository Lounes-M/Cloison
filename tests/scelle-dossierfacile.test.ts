import { randomBytes, randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { HOTE_DOSSIERFACILE } from '@/lib/locataire/dossierfacile'
import {
  ouvrirLienDossierFacile,
  scellerLienDossierFacile,
} from '@/lib/locataire/scelle-dossierfacile'

/**
 * Le lien DossierFacile n'atteint la base que scelle : qui lit la table sans
 * la cle maitresse n'a rien, et un scelle recopie sur un autre dossier ne
 * s'ouvre pas.
 */
const dossier = randomUUID()
const jeton = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const lien = { sorte: 'complet', jeton } as const
const variables = ['CLE_MAITRESSE', 'CLE_MAITRESSE_ACTIVE', 'CLES_MAITRESSES_LECTURE'] as const
const avant = Object.fromEntries(variables.map((v) => [v, process.env[v]]))
beforeEach(() => {
  process.env.CLE_MAITRESSE = randomBytes(32).toString('base64')
  delete process.env.CLE_MAITRESSE_ACTIVE
  delete process.env.CLES_MAITRESSES_LECTURE
})
afterEach(() => {
  for (const v of variables)
    if (avant[v] === undefined) delete process.env[v]
    else process.env[v] = avant[v]
})

test('le scelle ne laisse lire ni le lien ni le dossier, et differe a chaque fois', () => {
  const a = scellerLienDossierFacile(dossier, lien)
  const b = scellerLienDossierFacile(dossier, lien)
  expect(a).not.toBe(b)
  // Ce que la base accepte (0112) : du base64, de soixante a six cents caracteres.
  expect(a).toMatch(/^[A-Za-z0-9+/]+={0,2}$/)
  expect(a.length).toBeGreaterThanOrEqual(60)
  expect(a.length).toBeLessThanOrEqual(600)
  const octets = Buffer.from(a, 'base64').toString('latin1')
  expect(octets).not.toContain(jeton)
  expect(octets).not.toContain(dossier)
  expect(octets).not.toContain('dossierfacile')
  expect(ouvrirLienDossierFacile(a, dossier)).toBe(`https://${HOTE_DOSSIERFACILE}/file/${jeton}`)
})

test('la synthese rouvre sa propre forme', () => {
  const scelle = scellerLienDossierFacile(dossier, { sorte: 'synthese', jeton })
  expect(ouvrirLienDossierFacile(scelle, dossier)).toBe(
    `https://${HOTE_DOSSIERFACILE}/public-file/${jeton}`,
  )
})

test('un scelle recopie sur un autre dossier ne s ouvre pas', () => {
  const scelle = scellerLienDossierFacile(dossier, lien)
  expect(() => ouvrirLienDossierFacile(scelle, randomUUID())).toThrow(
    /^Lien DossierFacile illisible$/,
  )
})

test('un octet modifie, une autre cle ou un contenu etranger sont refuses sans detail', () => {
  const scelle = scellerLienDossierFacile(dossier, lien)
  const altere = Buffer.from(scelle, 'base64')
  altere[altere.length - 1] = altere[altere.length - 1]! ^ 1
  for (const mauvais of [
    altere.toString('base64'),
    'A'.repeat(80),
    'A'.repeat(601),
    '',
    null,
    12,
    scelle + '!',
    ` ${scelle}`,
  ])
    expect(() => ouvrirLienDossierFacile(mauvais, dossier)).toThrow(
      /^Lien DossierFacile illisible$/,
    )
  process.env.CLE_MAITRESSE = randomBytes(32).toString('base64')
  expect(() => ouvrirLienDossierFacile(scelle, dossier)).toThrow(/^Lien DossierFacile illisible$/)
})

test('rien ne se scelle sans un dossier et un lien bien formes', () => {
  expect(() => scellerLienDossierFacile('pas-un-identifiant', lien)).toThrow()
  expect(() => scellerLienDossierFacile(dossier, { sorte: 'complet', jeton: 'x' })).toThrow()
  expect(() => scellerLienDossierFacile(dossier, { sorte: 'tout' as 'complet', jeton })).toThrow()
})

test('avec une cle active, le scelle tient dans la colonne et survit a la rotation suivante', () => {
  const premiere = randomBytes(32).toString('base64')
  process.env.CLE_MAITRESSE_ACTIVE = premiere
  const scelle = scellerLienDossierFacile(dossier, lien)
  expect(scelle).toMatch(/^[A-Za-z0-9+/]+={0,2}$/)
  expect(scelle.length).toBeLessThanOrEqual(600)
  expect(ouvrirLienDossierFacile(scelle, dossier)).toBe(
    `https://${HOTE_DOSSIERFACILE}/file/${jeton}`,
  )

  // La cle suivante devient active, l'ancienne reste dans le trousseau de
  // lecture : un lien partage avant la rotation s'ouvre encore.
  process.env.CLE_MAITRESSE_ACTIVE = randomBytes(32).toString('base64')
  process.env.CLES_MAITRESSES_LECTURE = JSON.stringify([premiere])
  expect(ouvrirLienDossierFacile(scelle, dossier)).toBe(
    `https://${HOTE_DOSSIERFACILE}/file/${jeton}`,
  )

  // Retiree du trousseau, elle ne l'ouvre plus : c'est ce que dit le guide.
  delete process.env.CLES_MAITRESSES_LECTURE
  expect(() => ouvrirLienDossierFacile(scelle, dossier)).toThrow(/^Lien DossierFacile illisible$/)
})
