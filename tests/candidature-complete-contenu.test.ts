import { expect, test } from 'vitest'

import { candidatureComplete as fr } from '@/lib/content/candidature-complete'
import { candidatureComplete as en } from '@/lib/content/en/candidature-complete'

/**
 * Les textes de la candidature complete (0112), dans les deux langues.
 *
 * Ils envoient le locataire et l'agence sur deux sites publics, et parlent de
 * services dont Cloison n'est pas partenaire : ce que ces phrases promettent
 * est borne ici, pour qu'un ajout ne le depasse pas sans que cet essai le dise.
 */
const SITES_PUBLICS = [
  'https://www.dossierfacile.logement.gouv.fr/',
  'https://www.service-public.gouv.fr/particuliers/vosdroits/F33453',
]

/** La forme d'un contenu : ses cles, sans ses textes. */
function forme(valeur: unknown): unknown {
  if (typeof valeur === 'function') return 'fonction'
  if (valeur && typeof valeur === 'object')
    return Object.fromEntries(
      Object.entries(valeur)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([cle, v]) => [cle, forme(v)]),
    )
  return typeof valeur
}

/** Toutes les phrases d'un contenu, celles des fonctions comprises. */
function phrases(valeur: unknown): string[] {
  if (typeof valeur === 'string') return [valeur]
  if (typeof valeur === 'function') {
    const rendre = valeur as (...arguments_: unknown[]) => unknown
    return [rendre('Exemple', '3 mars 2027'), rendre(3, '3 mars 2027'), rendre(1, '3 mars 2027')]
      .filter((texte): texte is string => typeof texte === 'string')
      .filter((texte, rang, tous) => tous.indexOf(texte) === rang)
  }
  if (valeur && typeof valeur === 'object') return Object.values(valeur).flatMap(phrases)
  return []
}

/** Les adresses qu'un contenu donne a suivre. */
function adresses(valeur: unknown): string[] {
  if (!valeur || typeof valeur !== 'object') return []
  return Object.entries(valeur).flatMap(([cle, v]) =>
    cle === 'href' && typeof v === 'string' ? [v] : adresses(v),
  )
}

test('le contenu anglais a la meme forme que le francais, et chaque fonction rend une phrase', () => {
  expect(forme(en)).toEqual(forme(fr))
  for (const contenu of [fr, en])
    for (const phrase of phrases(contenu)) {
      expect(phrase.length).toBeGreaterThan(1)
      expect(phrase).not.toMatch(/undefined|\[object|NaN/)
    }
  expect(fr.agence.tableau.signal(1)).not.toBe(fr.agence.tableau.signal(2))
  expect(fr.agence.tableau.signal(4)).toContain('4 locataires')
  expect(en.agence.tableau.signal(4)).toContain('4 tenants')
  expect(fr.agence.tableau.lien(1)).not.toBe(fr.agence.tableau.lien(2))
})

test('deux sites publics, en https, les memes dans les deux langues', () => {
  expect([...new Set(adresses(fr))].sort()).toEqual([...SITES_PUBLICS].sort())
  expect(adresses(en)).toEqual(adresses(fr))
  for (const adresse of adresses(fr)) {
    const url = new URL(adresse)
    expect(url.protocol).toBe('https:')
    expect(url.hostname.endsWith('.gouv.fr')).toBe(true)
    // Ni suivi ni parametre : l'adresse nue de la page publique.
    expect(url.search).toBe('')
    expect(url.hash).toBe('')
  }
  // Le libelle du lien Visale dit ou il mene.
  expect(fr.locataire.garantie.visale.libelle).toContain('service-public.gouv.fr')
  expect(fr.agence.garantie.visale.libelle).toContain('service-public.gouv.fr')
  expect(en.locataire.garantie.visale.libelle).toContain('service-public.gouv.fr')
  expect(en.locataire.garantie.visale.libelle).toContain('in French')
})

test('le locataire est tutoye, l’agence vouvoyee', () => {
  for (const phrase of phrases(fr.locataire))
    expect(phrase, phrase).not.toMatch(/(^|[^\p{L}])(vous|votre|vos)(?![\p{L}])/iu)
  for (const phrase of phrases(fr.agence))
    expect(phrase, phrase).not.toMatch(/(^|[^\p{L}])(tu|ton|ta|tes|toi)(?![\p{L}])/iu)
  // Les deux s'y retrouvent : chacun lit au moins une phrase a son adresse.
  expect(phrases(fr.locataire).some((phrase) => /(^|[^\p{L}])ton /iu.test(phrase))).toBe(true)
  expect(phrases(fr.agence).some((phrase) => /(^|[^\p{L}])votre /iu.test(phrase))).toBe(true)
})

test('rien ne presente Cloison comme partenaire, ni la garantie declaree comme verifiee', () => {
  for (const phrase of [...phrases(fr), ...phrases(en)]) {
    expect(phrase, phrase).not.toMatch(/partenaire|partner|agréé|approved|certifi/i)
    // Aucune condition d'eligibilite, aucun delai : ils changent, et ne sont pas ceux de Cloison.
    expect(phrase, phrase).not.toMatch(/éligib|eligib|moins de \d+ ans|under \d+/i)
  }
  // « Verifier » ne s'ecrit qu'a la negative.
  for (const phrase of phrases(fr).filter((texte) => /vérifi|contrôl/i.test(texte)))
    expect(phrase, phrase).toMatch(
      /pas une vérification|ne (la |le )?(vérifie|contrôle) pas|n’est pas vérifiée/,
    )
  for (const phrase of phrases(en).filter((texte) => /verif|check/i.test(texte)))
    expect(phrase, phrase).toMatch(/not a check|does not verify|is not verified/)
  // Ce que Cloison ne recoit pas est dit des deux cotes.
  expect(fr.locataire.dossierfacile.garde).toContain('Cloison ne reçoit aucune de tes pièces')
  expect(fr.agence.dossierfacile.aide).toContain('Cloison ne reçoit aucune pièce du locataire')
  expect(fr.locataire.garantie.limite).toContain('ne prépare aucun acte')
  expect(fr.agence.garantie.limite).toContain('ne prépare aucun acte')
  expect(fr.agence.logement.note).toContain('ne donne lieu à aucun acte')
})

test('ce que l’agence lit de Visale est attribue a sa source', () => {
  expect(fr.agence.garantie.visale.texte).toContain('d’après service-public.gouv.fr')
  expect(en.agence.garantie.visale.texte).toContain('service-public.gouv.fr')
  // Retirer le lien ici ne le desactive pas ailleurs : le locataire le lit.
  expect(fr.locataire.dossierfacile.retraitAide).toContain('ne le désactive pas')
  expect(en.locataire.dossierfacile.retraitAide).toContain('does not deactivate it')
  // Un lien DossierFacile a une date d'expiration, que Cloison ne connait
  // pas : l'agence qui tombe dessus sait quoi demander.
  expect(fr.agence.dossierfacile.aide).toContain(
    'Si DossierFacile répond que le lien n’est plus valable, demandez au locataire',
  )
  expect(en.agence.dossierfacile.aide).toContain(
    'If DossierFacile says the link is no longer valid, ask the tenant',
  )
})
