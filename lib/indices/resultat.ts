import { z } from 'zod'

/**
 * Les reponses rendues a l'agence, relues telles quelles dans le navigateur.
 *
 * Pour le fichier, deux etats seulement, comme pour le 2D-Doc : « PDF
 * d'origine » ou « non verifiable ». Il n'existe pas d'etat « faux ». Pour
 * l'employeur, ce que l'annuaire public en dit, ou qu'il n'en dit rien.
 */
const jour = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const instant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)

/**
 * L'application d'origine et le logiciel d'ecriture, joints : deux chaines que
 * le moteur borne a 80 caracteres, et leur separateur. La borne se compte en
 * caracteres, comme celle du moteur, pas en unites UTF-16 : un essai le garde.
 */
const logiciel = z.string().min(1).max(170)

/** Ce qui empeche de dire « PDF d'origine », un constat par raison. */
export const CONSTATS = [
  'sans_logiciel',
  'logiciel_non_reconnu',
  'proprietes_contradictoires',
  'sans_date',
  'modifie',
  'plusieurs_enregistrements',
  'structure_illisible',
  'signature_non_verifiee',
] as const

export type Constat = (typeof CONSTATS)[number]

export const indicePdf = z.discriminatedUnion('etat', [
  z
    .object({
      etat: z.literal('origine'),
      /** Le logiciel de paie reconnu, tel que l'exploitant l'a nomme dans son reglage. */
      reconnu: z.string().min(1).max(60),
      /** Ce que le fichier declare, nettoye et borne par le moteur. */
      logiciel,
      creeLe: instant,
    })
    .strict(),
  z
    .object({
      etat: z.literal('non_verifiable'),
      constats: z.array(z.enum(CONSTATS)).min(1).max(CONSTATS.length),
      logiciel: logiciel.nullable(),
      creeLe: instant.nullable(),
      modifieLe: instant.nullable(),
      enregistrements: z.number().int().min(0).max(99),
    })
    .strict(),
])

export type IndicePdf = z.infer<typeof indicePdf>

const etablissement = z
  .object({
    /** Rien quand l'annuaire ne dit pas l'etat : jamais « ferme » par defaut. */
    enActivite: z.boolean().nullable(),
    creeLe: jour.nullable(),
    fermeLe: jour.nullable(),
    commune: z.string().min(1).max(120).nullable(),
    codePostal: z
      .string()
      .regex(/^\d{5}$/)
      .nullable(),
    siege: z.boolean(),
    activite: z.string().min(1).max(12).nullable(),
  })
  .strict()

export const controleEmployeur = z.discriminatedUnion('etat', [
  z.object({ etat: z.literal('indisponible') }).strict(),
  z.object({ etat: z.literal('introuvable') }).strict(),
  z
    .object({
      etat: z.literal('trouve'),
      denomination: z.string().min(1).max(200),
      enActivite: z.boolean().nullable(),
      creeeLe: jour.nullable(),
      cesseeLe: jour.nullable(),
      activite: z.string().min(1).max(12).nullable(),
      /** Rien quand l'annuaire connait l'entreprise sans rendre cet etablissement. */
      etablissement: etablissement.nullable(),
    })
    .strict(),
])

export type ControleEmployeur = z.infer<typeof controleEmployeur>
export type EtablissementEmployeur = z.infer<typeof etablissement>
