import { z } from 'zod'
import { declarationsValidite } from '@/lib/acte/validite'
import { referenceFichierActe } from './archive-format'
const partiesContexte = {
  id: z.uuid(),
  dossier: z.uuid(),
  prenom: z.string().min(1).max(100),
  nom: z.string().min(1).max(100),
  email: z.email().max(254),
  telephone: z.string().regex(/^\+[1-9]\d{7,14}$/),
  page: z.number().int().min(1).max(1000),
  x: z.number().int().min(0).max(10000),
  y: z.number().int().min(0).max(10000),
}
const declarationsContexte = { validite: declarationsValidite, declare_le: z.iso.datetime() }
/**
 * Le contexte scelle avec l'acte. La version 2 ajoute les declarations de
 * l'agence sur la validite du cautionnement (`lib/acte/validite.ts`) et leur
 * date : un acte prepare avant elles reste lisible en version 1, sans
 * declarations.
 *
 * La version 3 ajoute la duree de l'engagement telle que l'acte l'enonce,
 * pour la rappeler au garant quand le dossier n'existe plus (0108). Elle
 * n'est connue que pour un acte redige depuis le modele Cloison : une date de
 * fin, ou `null` pour une duree indeterminee. Pour un PDF apporte par
 * l'agence, `engagement` est `null` et seul l'acte dit sa duree.
 *
 * La version 4 ajoute ce que le registre des cautionnements montre de l'acte
 * a son agence (0111), longtemps apres la purge du dossier : `registre`.
 */
const engagementContexte = {
  engagement: z.strictObject({ jusqu_au: z.iso.date().nullable() }).nullable(),
}

/**
 * Ce que le registre montre d'un acte : le locataire, le logement et
 * l'engagement, scelles avec lui et effaces avec sa cle.
 *
 * `source` dit d'ou viennent ces valeurs. `modele` : le modele Cloison les a
 * ecrites dans l'acte, elles en sont la copie. `saisie` : pour un PDF apporte
 * par l'agence, le locataire et le logement qu'elle a saisis en le deposant,
 * et l'engagement tel que le dossier l'enoncait. Cloison n'a pas lu ce PDF :
 * seul l'acte fait foi.
 */
export const registreActe = z.strictObject({
  source: z.enum(['modele', 'saisie']),
  locataire: z.string().min(2).max(240),
  logement: z.string().min(5).max(400),
  solidaire: z.boolean(),
  couvre: z.enum(['loyer', 'loyer_charges']),
  plafond_cents: z.number().int().positive().max(99_999_999_999).nullable(),
  jusqu_au: z.iso.date().nullable(),
})
export type RegistreActe = z.infer<typeof registreActe>

export const contexteActe = z.discriminatedUnion('version', [
  z.strictObject({ version: z.literal(1), ...partiesContexte }),
  z.strictObject({ version: z.literal(2), ...partiesContexte, ...declarationsContexte }),
  z.strictObject({
    version: z.literal(3),
    ...partiesContexte,
    ...declarationsContexte,
    ...engagementContexte,
  }),
  z.strictObject({
    version: z.literal(4),
    ...partiesContexte,
    ...declarationsContexte,
    ...engagementContexte,
    registre: registreActe,
  }),
])
export const dossierActe = z.object({
  acte: z.object({
    id: z.uuid(),
    agence_id: z.uuid(),
    modele: z.string(),
    version_conditions: z.number().int().positive(),
    cle_scellee: z.string().regex(/^\\x[a-f0-9]+$/),
    contexte_chiffre: z.string().regex(/^\\x[a-f0-9]+$/),
    etape: z.enum([
      'preparation',
      'a_valider',
      'valide',
      'document',
      'signataire',
      'activation',
      'en_cours',
      'archive',
      'refuse',
      'incertain',
    ]),
    expire_signature: z.string(),
    conserver_jusqu_au: z.string(),
    document_fournisseur: z.uuid().nullable(),
    signataire_fournisseur: z.uuid().nullable(),
    operation: z.uuid().nullable(),
    operation_jusqu_au: z.string().nullable().optional(),
    // Les dates que rapporte l'attestation de remise du bail, et l'annonce de
    // l'agence (0107). Facultatives : une base d'avant la 0107 ne rend pas
    // `bail_attendu`, et l'acte se lit quand meme.
    valide_le: z.string().nullable().optional(),
    archive_le: z.string().nullable().optional(),
    bail_attendu: z.boolean().optional(),
  }),
  demande: z.object({
    id: z.uuid(),
    environnement: z.enum(['sandbox', 'production']),
    etat: z.string(),
    empreinte_acte: z.string().regex(/^[a-f0-9]{64}$/),
    revision: z.number().int().nonnegative().optional(),
    source_dossier: z.uuid().optional(),
    reference_fournisseur: z.uuid().nullable().optional(),
    anomalie: z.boolean().optional(),
  }),
  fichiers: z.array(referenceFichierActe).max(3),
})
export type DossierActe = z.infer<typeof dossierActe>
export type ContexteActe = z.infer<typeof contexteActe>

/**
 * La duree que l'acte enonce, quand le contexte la porte : depuis la
 * version 3, et seulement pour un acte redige depuis le modele Cloison.
 */
export function engagementEnonce(contexte: ContexteActe) {
  return contexte.version === 3 || contexte.version === 4 ? contexte.engagement : null
}
