import { z } from 'zod'

/**
 * Les cas ou la loi interdit de demander un cautionnement.
 *
 * L'article 22-1 de la loi du 6 juillet 1989 en pose deux, a peine de nullite :
 *
 *   - le bailleur deja couvert par une assurance ou une autre garantie ne peut
 *     pas demander de cautionnement, sauf si le logement est loue a un etudiant
 *     ou a un apprenti ;
 *   - le bailleur personne morale, hors societe civile constituee entre parents
 *     et allies jusqu'au quatrieme degre, ne peut le demander qu'a certains
 *     organismes, ou pour un etudiant sans bourse de l'enseignement superieur.
 *     Le garant de Cloison est une personne physique : seule la seconde branche
 *     le concerne.
 *
 * L'agence declare trois faits avant la preparation de l'acte. Cloison ne les
 * verifie pas : ils engagent l'agence et sont scelles dans le contexte de
 * l'acte. Une combinaison interdite arrete la preparation, sans contournement.
 *
 * Ce module ne depend ni du serveur ni du navigateur : le formulaire et
 * l'action lisent la meme regle.
 */
export const declarationsValidite = z.strictObject({
  bailleur: z.enum(['physique', 'societe_familiale', 'morale']),
  couverture: z.enum(['aucune', 'assurance']),
  locataire: z.enum(['autre', 'etudiant_non_boursier', 'etudiant_boursier', 'apprenti']),
})

export type DeclarationsValidite = z.infer<typeof declarationsValidite>

export type MotifInterdiction = 'personne_morale' | 'assurance'

/** Les noms des champs de formulaire, les memes dans les deux formulaires d'acte. */
export const CHAMPS_VALIDITE = {
  bailleur: 'validite_bailleur',
  couverture: 'validite_couverture',
  locataire: 'validite_locataire',
} as const satisfies Record<keyof DeclarationsValidite, string>

/** Les declarations lues dans un formulaire, ou rien si une reponse manque. */
export function lireDeclarations(form: FormData): DeclarationsValidite | null {
  const lu = declarationsValidite.safeParse({
    bailleur: form.get(CHAMPS_VALIDITE.bailleur),
    couverture: form.get(CHAMPS_VALIDITE.couverture),
    locataire: form.get(CHAMPS_VALIDITE.locataire),
  })
  return lu.success ? lu.data : null
}

/**
 * Le motif qui interdit le cautionnement, ou `null` quand la loi l'admet.
 *
 * La personne morale est lue d'abord : c'est la regle la plus etroite, et
 * l'agence qui la corrige voit ensuite, s'il y a lieu, celle de l'assurance.
 */
export function interdictionCautionnement(d: DeclarationsValidite): MotifInterdiction | null {
  if (d.bailleur === 'morale' && d.locataire !== 'etudiant_non_boursier') return 'personne_morale'
  if (d.couverture === 'assurance' && d.locataire === 'autre') return 'assurance'
  return null
}
