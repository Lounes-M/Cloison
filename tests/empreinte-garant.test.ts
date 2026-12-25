import { createHash, createHmac, randomBytes } from 'node:crypto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  FORME_EMPREINTE_GARANT,
  cleDIndexCourante,
  empreinteGarant,
  empreintesGarant,
} from '@/lib/acces/empreinte-garant'

// L'empreinte de l'adresse du garant (0108) : ce qui part en base pour
// retrouver un acte archive, sans que la base ne lise l'adresse.
const historique = randomBytes(32),
  nouvelle = randomBytes(32),
  suivante = randomBytes(32)
const ADRESSE = 'garant@example.invalid'

beforeEach(() => {
  vi.stubEnv('CLE_MAITRESSE', historique.toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
})
afterEach(() => vi.unstubAllEnvs())

test('l empreinte a la forme que la base exige, et ne contient pas l adresse', () => {
  const empreinte = empreinteGarant(ADRESSE)
  expect(empreinte).toMatch(FORME_EMPREINTE_GARANT)
  // La meme forme que la contrainte de la table et que les fonctions SQL.
  expect(FORME_EMPREINTE_GARANT.source).toBe('^[0-9a-f]{16}:[0-9a-f]{64}$')
  expect(empreinte).not.toContain('garant')
  expect(empreinte).not.toContain(Buffer.from(ADRESSE).toString('hex'))
  expect(empreinte.startsWith(`${cleDIndexCourante()}:`)).toBe(true)
})

test('la meme boite donne la meme empreinte, quelle que soit sa saisie', () => {
  const reference = empreinteGarant(ADRESSE)
  for (const saisie of [
    'Garant@Example.invalid',
    '  garant@example.invalid\n',
    'GARANT@EXAMPLE.INVALID',
  ])
    expect(empreinteGarant(saisie)).toBe(reference)
  expect(empreinteGarant('autre@example.invalid')).not.toBe(reference)
  // Ni prefixe ni suffixe : une adresse voisine ne retrouve pas l'acte.
  expect(empreinteGarant(`${ADRESSE}.fr`)).not.toBe(reference)
})

test('sans la cle, une adresse devinee ne se verifie pas', () => {
  const [idCle, empreinte] = empreinteGarant(ADRESSE).split(':')
  // Ni un condensat simple de l'adresse, ni un HMAC sous la cle maitresse
  // elle-meme : la cle de marquage en est derivee, pour ce seul usage.
  expect(empreinte).not.toBe(createHash('sha256').update(ADRESSE).digest('hex'))
  expect(empreinte).not.toBe(createHmac('sha256', historique).update(ADRESSE).digest('hex'))
  vi.stubEnv('CLE_MAITRESSE', nouvelle.toString('base64'))
  const [autreId, autre] = empreinteGarant(ADRESSE).split(':')
  expect(autre).not.toBe(empreinte)
  expect(autreId).not.toBe(idCle)
})

test('l identifiant de cle ne designe pas la cle maitresse elle-meme', () => {
  // Les enveloppes designent leur cle par les seize premiers caracteres de
  // son condensat. L'index porte l'identifiant de la cle derivee, pas celui-la.
  const idMaitresse = createHash('sha256').update(historique).digest('hex').slice(0, 16)
  expect(cleDIndexCourante()).toMatch(/^[0-9a-f]{16}$/)
  expect(cleDIndexCourante()).not.toBe(idMaitresse)
})

test('sans rotation, une seule empreinte a chercher', () => {
  expect(empreintesGarant(ADRESSE)).toEqual([empreinteGarant(ADRESSE)])
})

test('pendant une rotation, on marque avec la cle active et on cherche avec toutes', () => {
  const ancienne = empreinteGarant(ADRESSE)
  const ancienId = cleDIndexCourante()
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', nouvelle.toString('base64'))
  const active = empreinteGarant(ADRESSE)
  expect(active).not.toBe(ancienne)
  expect(cleDIndexCourante()).not.toBe(ancienId)
  // La preferee d'abord, puis l'historique : un acte marque avant la rotation
  // se retrouve encore.
  expect(empreintesGarant(ADRESSE)).toEqual([active, ancienne])

  vi.stubEnv('CLE_MAITRESSE_ACTIVE', suivante.toString('base64'))
  vi.stubEnv('CLES_MAITRESSES_LECTURE', JSON.stringify([nouvelle.toString('base64')]))
  const toutes = empreintesGarant(ADRESSE)
  expect(toutes).toHaveLength(3)
  expect(toutes[0]).toBe(empreinteGarant(ADRESSE))
  expect(toutes).toContain(active)
  expect(toutes).toContain(ancienne)
  for (const empreinte of toutes) expect(empreinte).toMatch(FORME_EMPREINTE_GARANT)
})

test('sans cle active, on marque avec la cle qui scelle : l historique', () => {
  // Des cles de lecture configurees avant la cle active ne deviennent pas la
  // cle de marquage : les nouvelles enveloppes sont encore scellees avec la
  // cle historique, et l'index suit la meme cle.
  const reference = empreinteGarant(ADRESSE)
  const idReference = cleDIndexCourante()
  vi.stubEnv('CLES_MAITRESSES_LECTURE', JSON.stringify([nouvelle.toString('base64')]))
  expect(empreinteGarant(ADRESSE)).toBe(reference)
  expect(cleDIndexCourante()).toBe(idReference)
  const toutes = empreintesGarant(ADRESSE)
  expect(toutes).toHaveLength(2)
  expect(toutes[0]).toBe(reference)
})

test('une cle citee deux fois dans le trousseau ne donne qu une empreinte', () => {
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', historique.toString('base64'))
  vi.stubEnv('CLES_MAITRESSES_LECTURE', JSON.stringify([historique.toString('base64')]))
  expect(empreintesGarant(ADRESSE)).toEqual([empreinteGarant(ADRESSE)])
})

test('le trousseau le plus large tient dans ce que la base accepte', () => {
  // Une cle active, quatre cles de lecture et l'historique : six empreintes,
  // le plafond de `ouvrir_acces_acte`.
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', nouvelle.toString('base64'))
  vi.stubEnv(
    'CLES_MAITRESSES_LECTURE',
    JSON.stringify(Array.from({ length: 4 }, () => randomBytes(32).toString('base64'))),
  )
  const toutes = empreintesGarant(ADRESSE)
  expect(toutes).toHaveLength(6)
  expect(new Set(toutes).size).toBe(6)
})
