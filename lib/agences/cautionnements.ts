import 'server-only'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'

import { MODELE_CAUTIONNEMENT } from '@/lib/acte/modele-cautionnement'
import { ouvrirContexteActe, ouvrirContexteScelle } from '@/lib/signature/parcours'
import {
  dossierActe,
  engagementEnonce,
  type ContexteActe,
  type RegistreActe,
} from '@/lib/signature/parcours-types'

/**
 * Le registre des cautionnements de l'agence (migration 0111).
 *
 * La base rend une ligne par acte archive : la duree de l'engagement, ou il
 * en est, ce que l'agence a note, et la cle scellee avec le contexte chiffre
 * de l'acte. Ce module ouvre ce contexte, cote serveur, pour en tirer ce que
 * le registre montre des parties : le garant, et, depuis la version 4 du
 * contexte, le locataire, le logement et l'engagement.
 *
 * Rien n'est garde : chaque cle est effacee sitot le contexte lu, et un
 * contexte qui ne s'ouvre pas donne une ligne sans noms plutot qu'une page en
 * erreur.
 */

export const FILTRES = ['en_cours', 'fin_proche', 'termines', 'tous'] as const
export type Filtre = (typeof FILTRES)[number]
export const PAGE_REGISTRE = 20
/** La recherche et l'export lisent au plus mille actes, par pages de cent. */
export const LIMITE_REGISTRE = 1000
const PAGE_LARGE = 100
export const RESULTATS_MAX = 50

const jour = z.iso.date()
const instant = z.string().min(10).max(40)
const hex = z.string().regex(/^\\x[a-f0-9]+$/)

// `conge` et `remplacement` (0113) : le depart du colocataire que l'acte
// designe, note depuis la fiche de sa colocation, sur chacun de ses actes.
const evenement = z.object({
  id: z.uuid(),
  nature: z.enum(['resiliation', 'fin_bail', 'conge', 'remplacement']),
  effet_le: jour,
  recu_le: jour.nullable(),
  saisi_le: instant,
})
export type EvenementCautionnement = z.infer<typeof evenement>

export const ligneRegistre = z.object({
  id: z.uuid(),
  modele: z.string().min(1).max(120),
  archive_le: instant,
  conserver_jusqu_au: instant,
  environnement: z.enum(['sandbox', 'production']),
  cle_scellee: hex.nullable(),
  contexte_chiffre: hex.nullable(),
  duree: z.enum(['determinee', 'indeterminee', 'inconnue']),
  jusqu_au: jour.nullable(),
  fin_le: jour.nullable(),
  motif: z.enum(['echeance', 'resiliation', 'fin_bail', 'fin_solidarite']).nullable(),
  etat: z.enum(['en_cours', 'fin_proche', 'termine']),
  logement_id: z.uuid().nullable(),
  logement: z.string().max(200).nullable(),
  colocation_id: z.uuid().nullable(),
  renouvelle: z.uuid().nullable(),
  renouvele_par: z.uuid().nullable(),
  dossier_renouvellement: z.uuid().nullable(),
  // Un evenement en vigueur par nature : quatre au plus.
  evenements: z.array(evenement).max(4),
})
export type LigneRegistre = z.infer<typeof ligneRegistre>

export type Cautionnement = {
  id: string
  modele: string
  environnement: 'sandbox' | 'production'
  archiveLe: string
  conserverJusquAu: string
  /** Faux quand le contexte de l'acte n'a pas pu etre ouvert : la ligne n'a pas de noms. */
  lisible: boolean
  garant: string | null
  /** Le locataire, le logement et l'engagement scelles avec l'acte, depuis la version 4. */
  registre: RegistreActe | null
  /** Le libelle du bien dans Cloison, tant que le logement existe. */
  bien: string | null
  logementId: string | null
  duree: 'determinee' | 'indeterminee' | 'inconnue'
  jusquAu: string | null
  /** D'ou vient la duree : l'acte redige par Cloison, ou le dossier le jour de la signature. */
  selon: 'acte' | 'dossier' | null
  finLe: string | null
  /** `fin_solidarite` : le colocataire que l'acte designe a donne conge (0113). */
  motif: 'echeance' | 'resiliation' | 'fin_bail' | 'fin_solidarite' | null
  etat: 'en_cours' | 'fin_proche' | 'termine'
  evenements: EvenementCautionnement[]
  /** La colocation du dossier signe, tant qu'elle existe : le depart s'y note. */
  colocationId: string | null
  renouvelle: string | null
  renouvelePar: string | null
  dossierRenouvellement: string | null
}

/**
 * Une ligne telle que la page la montre. `contexte` : deja ouvert par
 * l'appelant, pour la page d'un acte ; sinon il est ouvert ici, depuis la cle
 * et le chiffre que porte la ligne.
 */
export function presenter(ligne: LigneRegistre, contexte?: ContexteActe | null): Cautionnement {
  let ouvert = contexte ?? null
  if (!ouvert && ligne.cle_scellee && ligne.contexte_chiffre) {
    try {
      const r = ouvrirContexteScelle(ligne.id, ligne.cle_scellee, ligne.contexte_chiffre)
      r.cle.fill(0)
      ouvert = r.contexte
    } catch {
      // Une cle retiree du trousseau, un contexte abime : la ligne reste, sans noms.
      ouvert = null
    }
  }
  // La duree que l'acte enonce n'est connue que pour le modele Cloison.
  const enonce = ouvert && ligne.modele === MODELE_CAUTIONNEMENT ? engagementEnonce(ouvert) : null
  return {
    id: ligne.id,
    modele: ligne.modele,
    environnement: ligne.environnement,
    archiveLe: ligne.archive_le,
    conserverJusquAu: ligne.conserver_jusqu_au,
    lisible: ouvert !== null,
    garant: ouvert ? `${ouvert.prenom} ${ouvert.nom}` : null,
    registre: ouvert?.version === 4 ? ouvert.registre : null,
    bien: ligne.logement,
    logementId: ligne.logement_id,
    duree: enonce ? (enonce.jusqu_au ? 'determinee' : 'indeterminee') : ligne.duree,
    jusquAu: enonce ? enonce.jusqu_au : ligne.jusqu_au,
    selon: enonce ? 'acte' : ligne.duree === 'inconnue' ? null : 'dossier',
    finLe: ligne.fin_le,
    motif: ligne.motif,
    etat: ligne.etat,
    evenements: ligne.evenements,
    colocationId: ligne.colocation_id,
    renouvelle: ligne.renouvelle,
    renouvelePar: ligne.renouvele_par,
    dossierRenouvellement: ligne.dossier_renouvellement,
  }
}

/** Vrai quand la base ne connait pas encore la fonction : la migration n'est pas appliquee. */
export function fonctionAbsente(erreur: unknown): boolean {
  return (
    typeof erreur === 'object' && erreur !== null && 'code' in erreur && erreur.code === 'PGRST202'
  )
}

type Base = Pick<SupabaseClient, 'rpc'>

export type PageRegistre =
  { etat: 'absent' } | { etat: 'lu'; lignes: Cautionnement[]; suite: string | null }

/** Une page du registre. `absent` : la base d'avant la 0111, ce n'est pas une panne. */
export async function lireRegistre(
  db: Base,
  filtre: Filtre,
  avant: string | null,
): Promise<PageRegistre> {
  const r = await db.rpc('cautionnements_de_mon_agence', {
    le_filtre: filtre,
    avant,
    la_limite: PAGE_REGISTRE,
  })
  if (r.error) {
    if (fonctionAbsente(r.error)) return { etat: 'absent' }
    throw new Error('Registre indisponible')
  }
  const lignes = z.array(ligneRegistre).max(PAGE_REGISTRE).parse(r.data)
  return {
    etat: 'lu',
    lignes: lignes.map((l) => presenter(l)),
    suite: lignes.length === PAGE_REGISTRE ? lignes.at(-1)!.id : null,
  }
}

/** La ligne d'un acte, ou rien : acte d'une autre agence, non archive, ou base d'avant la 0111. */
export async function lireCautionnement(
  db: Base,
  id: string,
  contexte: ContexteActe,
): Promise<Cautionnement | null> {
  const r = await db.rpc('cautionnement_de_l_acte', { le_id: id })
  if (r.error) {
    if (fonctionAbsente(r.error)) return null
    throw new Error('Registre indisponible')
  }
  if (r.data === null) return null
  const ligne = ligneRegistre.parse(r.data)
  if (ligne.id !== id) throw new Error('Registre indisponible')
  return presenter(ligne, contexte)
}

/**
 * Ce que l'acte precedent dit du locataire et du logement, quand ce dossier
 * renouvelle un cautionnement : de quoi preremplir le nouvel acte. Rien si le
 * dossier n'en renouvelle aucun, si l'acte precedent date d'avant la version 4
 * du contexte, ou si la lecture echoue : un preremplissage manque ne doit pas
 * empecher de preparer l'acte.
 */
export async function lirePrecedent(
  db: Base,
  dossier: string,
): Promise<{ acte: string; locataire: string; logement: string } | null> {
  try {
    const lien = await db.rpc('renouvellement_du_dossier', { le_dossier: dossier })
    const acte = z.uuid().safeParse(lien.data)
    if (lien.error || !acte.success) return null
    const lu = await db.rpc('lire_acte_signature', { le_id: acte.data })
    if (lu.error) return null
    const d = dossierActe.parse(lu.data)
    if (d.acte.id !== acte.data) return null
    const { cle, contexte } = ouvrirContexteActe(d)
    cle.fill(0)
    if (contexte.version !== 4) return null
    return {
      acte: acte.data,
      locataire: contexte.registre.locataire,
      logement: contexte.registre.logement,
    }
  } catch {
    return null
  }
}

/** Sans accents ni casse, pour comparer une recherche a un nom. */
export function normaliser(texte: string): string {
  return texte
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Vrai quand chaque mot de la recherche figure dans ce que la ligne dit des parties. */
export function correspond(c: Cautionnement, recherche: string): boolean {
  const mots = normaliser(recherche).split(' ').filter(Boolean)
  if (mots.length === 0) return false
  const texte = normaliser(
    [c.garant, c.registre?.locataire, c.registre?.logement, c.bien].filter(Boolean).join(' '),
  )
  return mots.every((mot) => texte.includes(mot))
}

/**
 * Lit le registre par pages de cent, mille actes au plus, par la fonction
 * que `lire` appelle. `complet` est faux quand il restait des actes au-dela.
 */
async function parcourir(
  lire: (avant: string | null) => Promise<unknown>,
  signal?: AbortSignal,
): Promise<{ lignes: LigneRegistre[]; complet: boolean }> {
  const lignes: LigneRegistre[] = []
  const vus = new Set<string>()
  let avant: string | null = null
  for (;;) {
    signal?.throwIfAborted()
    const page = z
      .array(ligneRegistre)
      .max(PAGE_LARGE)
      .parse(await lire(avant))
    for (const ligne of page) {
      if (vus.has(ligne.id)) throw new Error('Pagination incoherente')
      vus.add(ligne.id)
      lignes.push(ligne)
    }
    // Mille actes exactement sont un registre complet : seul le mille et unieme le dit trop grand.
    if (lignes.length > LIMITE_REGISTRE)
      return { lignes: lignes.slice(0, LIMITE_REGISTRE), complet: false }
    if (page.length < PAGE_LARGE) return { lignes, complet: true }
    avant = page.at(-1)!.id
  }
}

export type RechercheRegistre =
  { etat: 'absent' } | { etat: 'lu'; lignes: Cautionnement[]; total: number; complet: boolean }

/**
 * Cherche un nom ou une adresse dans le registre. Les noms sont chiffres : la
 * base ne peut pas les filtrer, alors le serveur ouvre les mille actes les
 * plus recents et compare. Cinquante resultats au plus sont rendus.
 */
export async function chercherRegistre(
  db: Base,
  filtre: Filtre,
  recherche: string,
  signal?: AbortSignal,
): Promise<RechercheRegistre> {
  let absent = false
  const { lignes, complet } = await parcourir(async (avant) => {
    const r = await db.rpc('cautionnements_de_mon_agence', {
      le_filtre: filtre,
      avant,
      la_limite: PAGE_LARGE,
    })
    if (r.error) {
      if (!fonctionAbsente(r.error)) throw new Error('Registre indisponible')
      absent = true
      return []
    }
    return r.data
  }, signal)
  if (absent) return { etat: 'absent' }
  const trouves = lignes.map((l) => presenter(l)).filter((c) => correspond(c, recherche))
  return { etat: 'lu', lignes: trouves.slice(0, RESULTATS_MAX), total: trouves.length, complet }
}

export class RegistreTropGrand extends Error {}

/**
 * Toutes les lignes a exporter, par la fonction qui note chaque acte au
 * journal avant de le rendre. Au-dela de mille actes, rien n'est exporte :
 * un fichier partiel passerait pour le registre entier. La base le refuse
 * avant de rien noter ; le compte fait ici n'est qu'un second garde-fou.
 */
export async function lireExport(
  db: Base,
  filtre: Filtre,
  signal?: AbortSignal,
): Promise<Cautionnement[]> {
  const { lignes, complet } = await parcourir(async (avant) => {
    const r = await db.rpc('exporter_cautionnements', { le_filtre: filtre, avant })
    if (r.error) throw new Error('Registre indisponible')
    // `null` : la base compte plus de mille lignes, et n'en a note aucune au journal.
    if (r.data === null) throw new RegistreTropGrand()
    return r.data
  }, signal)
  if (!complet) throw new RegistreTropGrand()
  return lignes.map((l) => presenter(l))
}
