import 'server-only'

import { ANNUAIRE } from '@/lib/agences/controle-siren'
import { fetchBorne } from '@/lib/http/fetch-borne'

import type { ControleEmployeur, EtablissementEmployeur } from './resultat'
import { cleSiretValide } from './siret'

/**
 * Le controle d'un employeur, sur l'annuaire public des entreprises.
 *
 * L'agent saisit le numero SIRET qu'il lit sur un bulletin de paie ; Cloison
 * lui montre ce que l'Etat sait de ce numero : la denomination, l'etat
 * d'activite, la date de creation. C'est le meme annuaire que pour le SIREN
 * d'une agence (`lib/agences/controle-siren.ts`), et les memes regles :
 *  - une panne de l'annuaire donne « indisponible », jamais une erreur ;
 *  - seul le numero part, vers un service de l'Etat, sans cle ni compte ;
 *  - un resultat voisin ne passe jamais pour l'entreprise demandee.
 *
 * Ce controle dit qu'un employeur existe. Il ne dit pas que le garant y
 * travaille : un fraudeur peut citer une vraie entreprise.
 */

/** Une chaine de l'annuaire : une ligne, bornee, sans caractere de controle ni marque invisible. */
function chaine(valeur: unknown, maximum: number): string | null {
  if (typeof valeur !== 'string') return null
  const propre = valeur
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // La coupe ne laisse pas la moitie d'un caractere en bout de chaine.
  const coupe = propre
    .slice(0, maximum)
    .replace(/[\ud800-\udbff]$/, '')
    .trim()
  return coupe === '' ? null : coupe
}

/** Un jour qui existe au calendrier : la forme seule laisserait passer un 31 fevrier. */
function jour(valeur: unknown): string | null {
  if (typeof valeur !== 'string' || !/^[12]\d{3}-\d{2}-\d{2}$/.test(valeur)) return null
  const instant = Date.parse(`${valeur}T00:00:00Z`)
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === valeur
    ? valeur
    : null
}

/**
 * L'etat administratif : « A » pour actif, « C » pour une entreprise cessee,
 * « F » pour un etablissement ferme. Toute autre valeur, ou son absence, reste
 * inconnue : l'agent ne doit jamais lire « cessee » par defaut.
 */
const actif = (valeur: unknown): boolean | null =>
  valeur === 'A' ? true : valeur === 'C' || valeur === 'F' ? false : null

const objet = (valeur: unknown): Record<string, unknown> =>
  typeof valeur === 'object' && valeur !== null && !Array.isArray(valeur)
    ? (valeur as Record<string, unknown>)
    : {}

/** Les unites que l'annuaire rend pour une recherche, ou rien s'il ne repond pas. */
async function chercher(numero: string): Promise<Record<string, unknown>[] | null> {
  try {
    const reponse = await fetchBorne(`${ANNUAIRE}?q=${numero}&page=1&per_page=5`, {
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    })
    if (!reponse.ok) return null
    const resultats = objet(await reponse.json()).results
    return Array.isArray(resultats) ? resultats.map(objet) : null
  } catch {
    return null
  }
}

function etablissement(e: Record<string, unknown>, siege: boolean): EtablissementEmployeur {
  const codePostal = chaine(e.code_postal, 5)
  return {
    enActivite: actif(e.etat_administratif),
    creeLe: jour(e.date_creation),
    fermeLe: jour(e.date_fermeture),
    commune: chaine(e.libelle_commune, 120),
    codePostal: codePostal !== null && /^\d{5}$/.test(codePostal) ? codePostal : null,
    siege: siege || e.est_siege === true,
    activite: chaine(e.activite_principale, 12),
  }
}

export async function controlerEmployeur(siret: string): Promise<ControleEmployeur> {
  if (!cleSiretValide(siret)) return { etat: 'indisponible' }
  const siren = siret.slice(0, 9)

  // La recherche est plein texte : on ne retient que l'unite dont le SIREN est
  // exactement celui du numero saisi, jamais « le premier resultat ».
  let resultats = await chercher(siret)
  if (resultats === null) return { etat: 'indisponible' }
  let unite = resultats.find((resultat) => resultat.siren === siren)
  if (!unite) {
    // Rien a ce SIRET : l'entreprise peut exister sans que cet etablissement
    // soit rendu. On la cherche par son SIREN, comme pour une agence.
    resultats = await chercher(siren)
    if (resultats === null) return { etat: 'indisponible' }
    unite = resultats.find((resultat) => resultat.siren === siren)
    if (!unite) return { etat: 'introuvable' }
  }

  const siege = objet(unite.siege)
  const autres = Array.isArray(unite.matching_etablissements)
    ? unite.matching_etablissements.map(objet)
    : []
  const trouve =
    siege.siret === siret ? siege : (autres.find((autre) => autre.siret === siret) ?? null)

  return {
    etat: 'trouve',
    denomination:
      chaine(unite.nom_complet, 200) ?? chaine(unite.nom_raison_sociale, 200) ?? '(sans nom)',
    enActivite: actif(unite.etat_administratif),
    creeeLe: jour(unite.date_creation),
    cesseeLe: jour(unite.date_fermeture),
    activite: chaine(unite.activite_principale, 12),
    etablissement: trouve ? etablissement(trouve, trouve === siege) : null,
  }
}
