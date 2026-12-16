import { expect, test } from 'vitest'

import { natures, ouTrouver } from '@/lib/content/garant'
import { natures as naturesEn, ouTrouver as ouTrouverEn } from '@/lib/content/en/garant'

/**
 * « Ou trouver ce document » : une aide par piece, dans les deux langues.
 *
 * Ces phrases envoient le garant sur un site tiers : chaque lien est celui
 * d'un site public nomme dans l'ADR 0031, et un lien ajoute sans y figurer
 * fait echouer cet essai.
 */
const SITES_OFFICIELS = [
  'https://www.impots.gouv.fr/',
  'https://ensap.gouv.fr/',
  'https://www.info-retraite.fr/',
  'https://avis-situation-sirene.insee.fr/',
  'https://data.inpi.fr/',
]

test('chaque nature de piece a son aide, en francais et en anglais', () => {
  const valeurs = natures.map((nature) => nature.valeur).sort()
  expect(Object.keys(ouTrouver.natures).sort()).toEqual(valeurs)
  expect(Object.keys(ouTrouverEn.natures).sort()).toEqual(valeurs)
  expect(naturesEn.map((nature) => nature.valeur).sort()).toEqual(valeurs)
  for (const valeur of valeurs) {
    expect(ouTrouver.natures[valeur].texte.length).toBeGreaterThan(40)
    expect(ouTrouverEn.natures[valeur].texte.length).toBeGreaterThan(40)
    // Une aide tient en quelques lignes sur un telephone.
    expect(ouTrouver.natures[valeur].texte.length).toBeLessThan(420)
    expect(ouTrouverEn.natures[valeur].texte.length).toBeLessThan(420)
  }
})

test('les liens sont ceux de sites officiels, en https, et les memes dans les deux langues', () => {
  const liens = Object.values(ouTrouver.natures).flatMap((aide) => [...aide.liens])
  expect(liens.length).toBeGreaterThan(0)
  for (const lien of liens) {
    expect(SITES_OFFICIELS).toContain(lien.href)
    // Le libelle est le nom de domaine : la personne voit ou elle va.
    expect(new URL(lien.href).hostname.replace(/^www\./, '')).toBe(lien.libelle)
  }
  expect(new Set(liens.map((lien) => lien.href)).size).toBe(SITES_OFFICIELS.length)
  for (const [valeur, aide] of Object.entries(ouTrouver.natures))
    expect(ouTrouverEn.natures[valeur as keyof typeof ouTrouverEn.natures].liens).toEqual(
      aide.liens,
    )
})

test('le site nomme dans la phrase est celui du lien', () => {
  expect(ouTrouver.natures.avis_imposition.texte).toContain('impots.gouv.fr')
  expect(ouTrouver.natures.avis_imposition.texte).toContain('espace Finances publiques')
  expect(ouTrouver.natures.avis_imposition.texte).toContain('« Documents »')
  expect(ouTrouver.natures.pension_retraite.texte).toContain('info-retraite.fr')
  expect(ouTrouver.natures.bulletin_paie.texte).toContain('ENSAP')
  expect(ouTrouver.natures.activite_independante.texte).toContain('INSEE')
  expect(ouTrouver.natures.activite_independante.texte).toContain('INPI')
  // Les rubriques des sites restent en francais dans la version anglaise.
  expect(ouTrouverEn.natures.avis_imposition.texte).toContain('espace Finances publiques')
  expect(ouTrouverEn.natures.avis_imposition.texte).toContain('“Documents”')
  expect(ouTrouverEn.natures.pension_retraite.texte).toContain('Mon compte retraite')
})
