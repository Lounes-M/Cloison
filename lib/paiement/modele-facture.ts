import { z } from 'zod'

import { mentionTva } from '@/lib/content/juridique'

/**
 * La facture mensuelle, telle que la base l'a figee (migration 0116).
 *
 * Ce module ne connait ni la base ni le prestataire de paiement : il decrit
 * ce qu'un releve emis affirme, verifie que ses montants se tiennent, et
 * porte les mots de la facture. Le dessin est dans `pdf-facture`.
 *
 * La facture est redigee en francais, quelle que soit la langue de l'espace
 * de l'agence : c'est la langue de la piece comptable. Ses mots vivent donc
 * ici, a cote du modele, et non dans `lib/content/`.
 */

/** Le taux normal, en pourcentage. Il ne sert que si l'editeur declare un numero de TVA. */
export const TAUX_TVA_NORMAL = 20

/**
 * Ce qu'une mention de facture peut contenir : le latin et ses accents, tel
 * que les polices standard du PDF savent l'ecrire. La base tient la meme
 * regle (`enregistrer_facturation`), pour qu'aucune facture ne reste sans
 * document a cause d'un caractere.
 */
export const MENTION_IMPRIMABLE = /^[\u0020-\u007e\u00a0-\u00ff\u0152\u0153\u0178\u2019]*$/

const cents = z.number().int().min(0).max(2_000_000_000)
const instant = z.iso.datetime({ offset: true })
const jour = z.iso.date()
const mention = z.string().min(1).max(200)
const tva = z
  .string()
  .regex(/^FR[0-9A-HJ-NP-Z]{2}[0-9]{9}$/)
  .nullable()

export const vendeurEmis = z.strictObject({
  denomination: mention,
  forme: mention,
  capital: mention,
  siren: z.string().regex(/^[0-9]{9}$/),
  rcs: mention,
  adresse: mention,
  courriel: z.email().max(200),
  tva,
})
export type VendeurDeFacture = z.infer<typeof vendeurEmis>

const acheteur = z.strictObject({
  raison_sociale: z.string().min(2).max(160),
  adresse: z.string().min(3).max(200),
  code_postal: z.string().regex(/^[0-9]{5}$/),
  ville: z.string().min(1).max(100),
  pays: z.literal('FR'),
  siren: z.string().regex(/^[0-9]{9}$/),
  tva,
})

const ligne = z.strictObject({
  facture: z.uuid(),
  // Nul quand le dossier a ete purge avant la cloture du mois.
  reference: z.string().min(1).max(64).nullable(),
  signe_le: instant,
  tarif: z.string().min(1).max(64),
  ttc_cents: cents.min(1),
  ht_cents: cents.min(1),
  tva_cents: cents,
  regle: z.boolean(),
})

export const releveEmis = z
  .strictObject({
    id: z.uuid(),
    numero: z.string().regex(/^F[0-9]{4}-[0-9]{6}$/),
    mois: jour,
    rang: z.number().int().min(1).max(99),
    emis_le: instant,
    actes: z.number().int().min(1).max(100_000),
    total_ht_cents: cents.min(1),
    total_tva_cents: cents,
    total_ttc_cents: cents.min(1),
    // Nul : franchise en base. La base rend un nombre, PostgREST parfois une chaine.
    tva_taux: z.coerce.number().gt(0).lt(100).nullable(),
    deja_regle_cents: cents,
    net_cents: cents,
    vendeur: vendeurEmis,
    acheteur,
    lignes: z.array(ligne).min(1).max(100_000),
    echeance_le: jour,
    prelevement_prevu_le: jour.nullable(),
    mandat: z
      .strictObject({
        reference: z.string().min(1).max(35),
        iban_fin: z.string().regex(/^[A-Za-z0-9]{4}$/),
      })
      .nullable(),
  })
  .refine(montantsCoherents)
export type ReleveEmis = z.infer<typeof releveEmis>

/**
 * Les montants d'une facture se tiennent : les totaux sont la somme des
 * lignes, la TVA suit le regime, et le net est ce qui reste apres les actes
 * deja regles par carte. Une facture qui ne tombe pas juste ne se dessine pas.
 */
function montantsCoherents(r: {
  actes: number
  total_ht_cents: number
  total_tva_cents: number
  total_ttc_cents: number
  tva_taux: number | null
  deja_regle_cents: number
  net_cents: number
  vendeur: { tva: string | null }
  lignes: { ttc_cents: number; ht_cents: number; tva_cents: number; regle: boolean }[]
  prelevement_prevu_le: string | null
  mandat: unknown
}): boolean {
  const somme = (cle: 'ttc_cents' | 'ht_cents' | 'tva_cents', regle?: boolean) =>
    r.lignes.reduce((s, l) => (regle === undefined || l.regle === regle ? s + l[cle] : s), 0)
  return (
    r.lignes.length === r.actes &&
    r.lignes.every(
      (l) =>
        l.ht_cents + l.tva_cents === l.ttc_cents &&
        (r.tva_taux === null
          ? l.tva_cents === 0
          : l.ht_cents === Math.round((l.ttc_cents * 100) / (100 + r.tva_taux))),
    ) &&
    somme('ttc_cents') === r.total_ttc_cents &&
    somme('ht_cents') === r.total_ht_cents &&
    somme('tva_cents') === r.total_tva_cents &&
    somme('ttc_cents', true) === r.deja_regle_cents &&
    r.total_ttc_cents - r.deja_regle_cents === r.net_cents &&
    (r.tva_taux === null) === (r.vendeur.tva === null) &&
    (r.prelevement_prevu_le === null) === (r.mandat === null)
  )
}

/** Les mots de la facture. Tout ce qui varie passe par une fonction. */
export const motsFacture = {
  titre: 'Facture',
  numero: (numero: string) => `Facture n° ${numero}`,
  emise: (date: string) => `Émise le ${date}`,
  periode: (mois: string, complementaire: boolean) =>
    complementaire
      ? `Relevé complémentaire des actes signés en ${mois}`
      : `Relevé des actes signés en ${mois}`,
  vendeur: {
    capital: (forme: string, capital: string) => `${forme} au capital de ${capital}`,
    tva: (numero: string) => `TVA intracommunautaire ${numero}`,
  },
  acheteur: {
    titre: 'Facturé à',
    siren: (siren: string) => `SIREN ${siren}`,
    tva: (numero: string) => `TVA intracommunautaire ${numero}`,
  },
  colonnes: {
    date: 'Date',
    designation: 'Désignation',
    montant: 'Montant',
    ht: 'Prix HT',
    tva: (taux: string) => `TVA ${taux} %`,
    ttc: 'Prix TTC',
  },
  acte: (reference: string | null) =>
    reference ? `Acte de cautionnement signé, dossier ${reference}` : 'Acte de cautionnement signé',
  dejaRegle: 'déjà réglé par carte',
  totaux: {
    ht: 'Total hors taxes',
    tva: (taux: string) => `TVA à ${taux} %`,
    ttc: 'Total toutes taxes comprises',
    total: 'Total',
    dejaRegle: 'Déjà réglé par carte',
    net: 'Net à payer',
  },
  reglement: {
    acquittee: 'Facture acquittée : tous les actes du relevé ont été réglés par carte.',
    echeance: (date: string) => `Échéance : ${date}.`,
    prelevement: (date: string, fin: string, reference: string) =>
      `Prélèvement SEPA présenté à partir du ${date} sur le compte se terminant par ${fin}, au titre du mandat ${reference}.`,
    espace:
      'Règlement par prélèvement SEPA ou par carte bancaire, depuis la rubrique Règlements de votre espace Cloison.',
  },
  mentions: {
    nature: 'Nature des opérations : prestations de services.',
    franchise: mentionTva.franchise,
    retard:
      'En cas de retard de paiement : pénalités au taux directeur de la Banque centrale européenne majoré de dix points, exigibles sans rappel, et indemnité forfaitaire pour frais de recouvrement de 40 €.',
    escompte: 'Pas d’escompte pour paiement anticipé.',
  },
  pied: (denomination: string, forme: string, capital: string, rcs: string) =>
    `${denomination}, ${forme} au capital de ${capital}, ${rcs}`,
  page: (n: number, total: number) => `Page ${n} sur ${total}`,
} as const
