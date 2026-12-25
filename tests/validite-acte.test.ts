import { expect, test } from 'vitest'
import {
  CHAMPS_VALIDITE,
  declarationsValidite,
  interdictionCautionnement,
  lireDeclarations,
  type DeclarationsValidite,
} from '@/lib/acte/validite'

/**
 * La regle de l'article 22-1 de la loi du 6 juillet 1989, cas par cas.
 *
 * Les vingt-quatre combinaisons sont ecrites une a une : c'est une table de
 * verite, et une regle deduite d'un calcul dans le test ne prouverait que le
 * calcul. Chaque ligne se lit contre le texte de loi.
 */
const TABLE: [
  DeclarationsValidite['bailleur'],
  DeclarationsValidite['couverture'],
  DeclarationsValidite['locataire'],
  ReturnType<typeof interdictionCautionnement>,
][] = [
  // Bailleur personne physique, sans assurance : toujours admis.
  ['physique', 'aucune', 'autre', null],
  ['physique', 'aucune', 'etudiant_non_boursier', null],
  ['physique', 'aucune', 'etudiant_boursier', null],
  ['physique', 'aucune', 'apprenti', null],
  // Bailleur personne physique, couvert : seuls l'etudiant et l'apprenti.
  ['physique', 'assurance', 'autre', 'assurance'],
  ['physique', 'assurance', 'etudiant_non_boursier', null],
  ['physique', 'assurance', 'etudiant_boursier', null],
  ['physique', 'assurance', 'apprenti', null],
  // La societe civile familiale suit la regle de la personne physique.
  ['societe_familiale', 'aucune', 'autre', null],
  ['societe_familiale', 'aucune', 'etudiant_non_boursier', null],
  ['societe_familiale', 'aucune', 'etudiant_boursier', null],
  ['societe_familiale', 'aucune', 'apprenti', null],
  ['societe_familiale', 'assurance', 'autre', 'assurance'],
  ['societe_familiale', 'assurance', 'etudiant_non_boursier', null],
  ['societe_familiale', 'assurance', 'etudiant_boursier', null],
  ['societe_familiale', 'assurance', 'apprenti', null],
  // Autre personne morale : seul l'etudiant non boursier, avec ou sans assurance.
  ['morale', 'aucune', 'autre', 'personne_morale'],
  ['morale', 'aucune', 'etudiant_non_boursier', null],
  ['morale', 'aucune', 'etudiant_boursier', 'personne_morale'],
  ['morale', 'aucune', 'apprenti', 'personne_morale'],
  ['morale', 'assurance', 'autre', 'personne_morale'],
  ['morale', 'assurance', 'etudiant_non_boursier', null],
  ['morale', 'assurance', 'etudiant_boursier', 'personne_morale'],
  ['morale', 'assurance', 'apprenti', 'personne_morale'],
]

test.each(TABLE)(
  'bailleur %s, couverture %s, locataire %s',
  (bailleur, couverture, locataire, attendu) => {
    expect(interdictionCautionnement({ bailleur, couverture, locataire })).toBe(attendu)
  },
)

test('la table couvre toutes les combinaisons, une fois chacune', () => {
  const vues = new Set(TABLE.map(([b, c, l]) => `${b}/${c}/${l}`))
  expect(vues.size).toBe(TABLE.length)
  expect(TABLE.length).toBe(
    declarationsValidite.shape.bailleur.options.length *
      declarationsValidite.shape.couverture.options.length *
      declarationsValidite.shape.locataire.options.length,
  )
})

function formulaire(valeurs: Partial<Record<keyof DeclarationsValidite, string>>) {
  const form = new FormData()
  for (const [cle, valeur] of Object.entries(valeurs))
    form.set(CHAMPS_VALIDITE[cle as keyof DeclarationsValidite], valeur)
  return form
}

test('les trois reponses sont lues du formulaire', () => {
  expect(
    lireDeclarations(
      formulaire({ bailleur: 'physique', couverture: 'aucune', locataire: 'apprenti' }),
    ),
  ).toEqual({ bailleur: 'physique', couverture: 'aucune', locataire: 'apprenti' })
})

test('une reponse manquante ou inconnue ne donne aucune declaration', () => {
  expect(lireDeclarations(formulaire({ bailleur: 'physique', couverture: 'aucune' }))).toBeNull()
  expect(
    lireDeclarations(
      formulaire({ bailleur: 'physique', couverture: 'peut-etre', locataire: 'autre' }),
    ),
  ).toBeNull()
  expect(lireDeclarations(new FormData())).toBeNull()
})
