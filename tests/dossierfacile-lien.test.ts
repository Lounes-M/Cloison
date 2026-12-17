import { expect, test } from 'vitest'

import {
  HOTE_DOSSIERFACILE,
  adresseDossierFacile,
  lireLienDossierFacile,
} from '@/lib/locataire/dossierfacile'
import { lireOrganisme } from '@/lib/locataire/garantie-declaree'

/**
 * Le lien DossierFacile colle par le locataire : seules les deux formes
 * publiees passent, sur le seul hote de DossierFacile, et l'adresse ouverte
 * plus tard est reconstruite, jamais recopiee.
 */
const jeton = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const complet = `https://${HOTE_DOSSIERFACILE}/file/${jeton}`
const synthese = `https://${HOTE_DOSSIERFACILE}/public-file/${jeton}`

test('les deux formes publiees sont reconnues', () => {
  expect(lireLienDossierFacile(complet)).toEqual({ sorte: 'complet', jeton })
  expect(lireLienDossierFacile(synthese)).toEqual({ sorte: 'synthese', jeton })
})

test.each([
  ['des espaces autour', `  ${complet}\n`],
  ['une barre finale', `${complet}/`],
  ['des parametres de suivi', `${complet}?mtm_campaign=partenaire&mtm_source=x`],
  ['une ancre', `${complet}#pieces`],
  ['un hote en majuscules', complet.replace(HOTE_DOSSIERFACILE, HOTE_DOSSIERFACILE.toUpperCase())],
  ['le port par defaut', complet.replace('.gouv.fr/', '.gouv.fr:443/')],
])('%s ne change rien a ce qui est lu', (_cas, saisie) => {
  expect(lireLienDossierFacile(saisie)).toEqual({ sorte: 'complet', jeton })
})

test('un identifiant en majuscules est garde tel quel et rouvre la meme adresse', () => {
  const lu = lireLienDossierFacile(complet.replace(jeton, jeton.toUpperCase()))
  expect(lu).toEqual({ sorte: 'complet', jeton: jeton.toUpperCase() })
  expect(adresseDossierFacile(lu!)).toBe(
    `https://${HOTE_DOSSIERFACILE}/file/${jeton.toUpperCase()}`,
  )
})

test.each([
  ['rien', ''],
  ['un texte', 'mon dossier facile'],
  ['le site sans lien de partage', 'https://www.dossierfacile.logement.gouv.fr/'],
  ['le bon chemin sur le site public', `https://www.dossierfacile.logement.gouv.fr/file/${jeton}`],
  ['un sous-domaine ressemblant', `https://${HOTE_DOSSIERFACILE}.exemple.fr/file/${jeton}`],
  ['un hote prefixe', `https://faux-${HOTE_DOSSIERFACILE}/file/${jeton}`],
  ['un hote masque par des identifiants', `https://${HOTE_DOSSIERFACILE}@exemple.fr/file/${jeton}`],
  ['des identifiants dans l adresse', `https://moi:secret@${HOTE_DOSSIERFACILE}/file/${jeton}`],
  ['du http', `http://${HOTE_DOSSIERFACILE}/file/${jeton}`],
  ['un autre port', `https://${HOTE_DOSSIERFACILE}:8443/file/${jeton}`],
  ['un autre chemin', `https://${HOTE_DOSSIERFACILE}/files/${jeton}`],
  ['un chemin plus long', `https://${HOTE_DOSSIERFACILE}/file/${jeton}/pieces`],
  ['un chemin qui remonte', `https://${HOTE_DOSSIERFACILE}/x/../file/${jeton}/..`],
  ['un identifiant tronque', `https://${HOTE_DOSSIERFACILE}/file/${jeton.slice(0, -1)}`],
  ['un identifiant sans tirets', `https://${HOTE_DOSSIERFACILE}/file/${jeton.replaceAll('-', '')}`],
  [
    'un identifiant hors hexadecimal',
    `https://${HOTE_DOSSIERFACILE}/file/${jeton.replace('0a', 'zz')}`,
  ],
  ['un script', `javascript:alert('${HOTE_DOSSIERFACILE}/file/${jeton}')`],
  ['une adresse demesuree', `${complet}?x=${'a'.repeat(500)}`],
  ['autre chose qu un texte', 12],
  ['un tableau', [complet]],
  ['une absence', null],
])('%s est refuse', (_cas, saisie) => {
  expect(lireLienDossierFacile(saisie)).toBeNull()
})

test("l'adresse rouverte est reconstruite : ni parametre, ni ancre, ni hote colle", () => {
  const lu = lireLienDossierFacile(`${synthese}/?suivi=1#haut`)
  expect(adresseDossierFacile(lu!)).toBe(synthese)
})

test('une adresse ne se construit pas sur un identifiant qui n en est pas un', () => {
  for (const mauvais of ['', '../../ailleurs', `${jeton}/x`, `${jeton}?a=1`, ` ${jeton}`])
    expect(() => adresseDossierFacile({ sorte: 'complet', jeton: mauvais })).toThrow(
      'Lien DossierFacile invalide',
    )
})

test('Visale se declare sans nom, et le nom saisi a cote est ignore', () => {
  expect(lireOrganisme('visale', undefined)).toEqual({ ok: true, organisme: 'visale', nom: null })
  expect(lireOrganisme('visale', 'Autre chose')).toEqual({
    ok: true,
    organisme: 'visale',
    nom: null,
  })
})

test.each([
  ['un nom simple', 'Garantme', 'Garantme'],
  ['des espaces en trop', '  Mutuelle   des  Étudiants ', 'Mutuelle des Étudiants'],
  ['une esperluette et des parentheses', 'Dupont & Fils (FSL 75)', 'Dupont & Fils (FSL 75)'],
  ['une apostrophe typographique', 'Caisse d\u2019Aide', 'Caisse d\u2019Aide'],
  ['deux caracteres', 'CE', 'CE'],
  ['soixante caracteres', 'A'.repeat(60), 'A'.repeat(60)],
  ['un accent decompose', 'Cre\u0301dit Logement', 'Cr\u00e9dit Logement'],
])('un autre organisme porte un nom : %s', (_cas, saisie, attendu) => {
  expect(lireOrganisme('autre', saisie)).toEqual({ ok: true, organisme: 'autre', nom: attendu })
})

test.each([
  ['absent', undefined],
  ['vide', '   '],
  ['un seul caractere', 'A'],
  ['soixante et un caracteres', 'A'.repeat(61)],
  ['une balise', '<b>Visale</b>'],
  ['une adresse', 'https://exemple.fr'],
  ['une adresse e-mail', 'aide@exemple.fr'],
  ['une ponctuation en tete', '-Garantme'],
  ['deux lignes qui font un nom trop long', `${'A'.repeat(40)}\n${'B'.repeat(40)}`],
  ['autre chose qu un texte', 42],
])('un autre organisme sans nom lisible est refuse : %s', (_cas, saisie) => {
  expect(lireOrganisme('autre', saisie)).toEqual({ ok: false, motif: 'nom' })
})

test.each([undefined, null, '', 'Visale', 'physique', 'visale ', 3])(
  'un choix inconnu (%s) est refuse avant de lire le nom',
  (choix) => {
    expect(lireOrganisme(choix, 'Garantme')).toEqual({ ok: false, motif: 'organisme' })
  },
)
