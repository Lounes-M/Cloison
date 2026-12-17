/**
 * La garantie d'organisme que declare le locataire (migration 0112).
 *
 * Une declaration, rien de plus : Cloison ne la verifie pas et ne prepare
 * aucun acte pour elle. Visale a son propre choix, parce que c'est le cas
 * courant et que l'agence le reconnait d'un mot ; tout autre organisme est
 * nomme par le locataire.
 */

export const ORGANISMES = ['visale', 'autre'] as const
export type Organisme = (typeof ORGANISMES)[number]

/**
 * Un nom d'organisme : des lettres, des chiffres et la ponctuation d'une
 * raison sociale, de deux a soixante caracteres. La base borne la longueur et
 * refuse les caracteres de controle ; ce filtre ecarte en plus ce qui n'a rien
 * d'un nom, une adresse ou une balise, puisque c'est l'agence qui le lira.
 */
const NOM = /^[\p{L}\p{N}][\p{L}\p{N} .,'’&()/+-]{1,59}$/u

export type OrganismeLu =
  | { ok: true; organisme: 'visale'; nom: null }
  | { ok: true; organisme: 'autre'; nom: string }
  | { ok: false; motif: 'organisme' | 'nom' }

/** Lit le choix du formulaire. Le nom ne compte que pour un autre organisme. */
export function lireOrganisme(organisme: unknown, nom: unknown): OrganismeLu {
  if (organisme === 'visale') return { ok: true, organisme, nom: null }
  if (organisme !== 'autre') return { ok: false, motif: 'organisme' }
  if (typeof nom !== 'string') return { ok: false, motif: 'nom' }
  const propre = nom.normalize('NFC').trim().replace(/\s+/g, ' ')
  if (!NOM.test(propre)) return { ok: false, motif: 'nom' }
  return { ok: true, organisme, nom: propre }
}
