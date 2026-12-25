/**
 * Le bordereau du dossier de mise en jeu d'un cautionnement (migration 0111).
 *
 * En cas d'impaye, l'agence remet a son commissaire de justice ou a son
 * conseil l'acte signe, sa preuve de signature et, s'il y en a une,
 * l'attestation de remise du bail. Ce bordereau les accompagne : il designe
 * chaque piece par son empreinte, rappelle ce que l'acte dit de l'engagement,
 * rapporte le journal de l'acte, et rappelle le delai de l'article 24 de la
 * loi du 6 juillet 1989.
 *
 * Comme l'attestation, il dit aussi ce qu'il n'etablit pas : Cloison ne suit
 * ni les loyers ni les paiements, et ne dit rien de la dette.
 *
 * En francais seulement, comme l'acte. Pur : ni base, ni environnement, ni
 * date courante. Memes donnees, memes octets.
 */
import { z } from 'zod'

import { dateLongue, euros } from '@/lib/acte/modele-cautionnement'
import { composerDocument, dateDeParis, nomImprimable, type BlocDocument } from './document-blocs'

const instant = z.iso.datetime({ offset: true })
const jour = z.iso.date()

/** Les faits que le journal des signatures connait (0058, 0107, 0108, 0111). */
export const ACTIONS_JOURNAL = [
  'prepare',
  'valide',
  'refuse',
  'ouvert',
  'archive',
  'bail_attendu',
  'bail_differe',
  'bail_depose',
  'bail_ouvert',
  'bail_consulte',
  'acces_emis',
  'registre_exporte',
  'mise_en_jeu',
] as const

export const faitJournal = z.strictObject({
  action: z.enum(ACTIONS_JOURNAL),
  quand: instant,
  /** Le fait vient d'un membre de l'agence, connecte a son compte. */
  agence: z.boolean(),
  /** Le fait vient de la caution, par son acces durable a l'acte (0108). */
  acces: z.boolean(),
})
export type FaitJournal = z.infer<typeof faitJournal>
/** Le journal rapporte au plus ses trois cents premiers faits (`journal_de_l_acte`). */
export const JOURNAL_MAX = 300

export const donneesBordereau = z.strictObject({
  acte: z.uuid(),
  modele: z.string().min(1).max(120),
  agence: z.string().min(1).max(240),
  caution: z.string().min(1).max(201),
  environnement: z.enum(['sandbox', 'production']),
  archive_le: instant,
  conserver_jusqu_au: instant,
  /** Ce que l'acte dit des parties et de l'engagement ; nul pour un acte d'avant le registre. */
  registre: z
    .strictObject({
      source: z.enum(['modele', 'saisie']),
      locataire: z.string().min(2).max(240),
      logement: z.string().min(5).max(400),
      solidaire: z.boolean(),
      couvre: z.enum(['loyer', 'loyer_charges']),
      plafond_cents: z.number().int().positive().nullable(),
    })
    .nullable(),
  duree: z.enum(['determinee', 'indeterminee', 'inconnue']),
  jusqu_au: jour.nullable(),
  /** D'ou vient la duree : l'acte redige par Cloison, ou le dossier le jour de la signature. */
  selon: z.enum(['acte', 'dossier']).nullable(),
  evenements: z
    .array(
      z.strictObject({
        nature: z.enum(['resiliation', 'fin_bail', 'conge', 'remplacement']),
        effet_le: jour,
        recu_le: jour.nullable(),
      }),
    )
    .max(4),
  /** Les fichiers de l'archive, hors ce bordereau. */
  pieces: z
    .array(
      z.strictObject({
        nom: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}$/),
        titre: z.string().min(1).max(120),
        taille: z.number().int().positive(),
        empreinte: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .min(2)
    .max(8),
  journal: z.array(faitJournal).max(JOURNAL_MAX),
  etabli_le: instant,
})
export type DonneesBordereau = z.infer<typeof donneesBordereau>

/** Un fait du journal, en clair. Qui l'a produit se dit sans nommer personne. */
export function faitEnClair(fait: FaitJournal): string {
  switch (fait.action) {
    case 'prepare':
      return 'Projet d’acte préparé par l’agence'
    case 'valide':
      return 'Projet d’acte validé par la caution'
    case 'refuse':
      return 'Projet d’acte refusé par la caution'
    case 'ouvert':
      return fait.agence
        ? 'Document de l’acte ouvert par l’agence'
        : fait.acces
          ? 'Document de l’acte ouvert par la caution, par son accès durable'
          : 'Document de l’acte ouvert par la caution, depuis son espace'
    case 'archive':
      return 'Acte signé, archivé avec sa preuve de signature'
    case 'bail_attendu':
      return 'L’agence a annoncé un bail à remettre avant la validation de l’acte'
    case 'bail_differe':
      return 'L’agence a indiqué que le bail serait remis plus tard'
    case 'bail_depose':
      return 'Bail déposé par l’agence'
    case 'bail_ouvert':
      return fait.acces
        ? 'Bail ouvert par la caution, par son accès durable'
        : 'Bail ouvert par la caution, depuis son espace'
    case 'bail_consulte':
      return 'Bail relu par l’agence'
    case 'acces_emis':
      return 'Accès durable à l’acte émis à la caution'
    case 'registre_exporte':
      return 'Registre des cautionnements exporté par l’agence'
    case 'mise_en_jeu':
      return 'Dossier de mise en jeu exporté par l’agence'
  }
}

/** Ce que le bordereau dit, bloc par bloc. */
export function redigerBordereau(
  saisie: DonneesBordereau,
  /** Un nom a du etre ecrit sans certains de ses signes (`nomImprimable`). */
  nomRetouche = false,
): { titre: string; pied: string; blocs: BlocDocument[] } {
  const d = donneesBordereau.parse(saisie)
  const titre = 'Dossier de mise en jeu du cautionnement'
  const blocs: BlocDocument[] = [
    { type: 'titre', texte: titre },
    {
      type: 'sous-titre',
      texte: `Bordereau établi par Cloison à partir de l’acte et de son journal, le ${dateDeParis(d.etabli_le)}.`,
    },
  ]
  if (d.environnement === 'sandbox')
    blocs.push({
      type: 'avertissement',
      texte:
        'Environnement de test : cet acte n’a pas été signé pour de vrai, et ce dossier ne prouve rien.',
    })

  blocs.push(
    { type: 'rubrique', texte: 'L’acte de cautionnement' },
    { type: 'champ', libelle: 'Identifiant de l’acte chez Cloison', valeur: d.acte, chasse: true },
    { type: 'champ', libelle: 'Modèle d’acte', valeur: d.modele },
    { type: 'champ', libelle: 'Agence', valeur: d.agence },
    { type: 'champ', libelle: 'Caution', valeur: d.caution },
    { type: 'champ', libelle: 'Signé et archivé le', valeur: dateDeParis(d.archive_le) },
    {
      type: 'champ',
      libelle: 'Conservé par Cloison jusqu’au',
      valeur: dateDeParis(d.conserver_jusqu_au),
    },
  )

  blocs.push({ type: 'rubrique', texte: 'L’engagement, tel que Cloison l’a enregistré' })
  if (d.registre) {
    const r = d.registre
    blocs.push(
      { type: 'champ', libelle: 'Locataire', valeur: r.locataire },
      { type: 'champ', libelle: 'Logement', valeur: r.logement },
      {
        type: 'champ',
        libelle: 'Nature',
        valeur: r.solidaire ? 'Caution solidaire' : 'Caution simple',
      },
      {
        type: 'champ',
        libelle: 'Garantie',
        valeur: r.couvre === 'loyer' ? 'Loyers' : 'Loyers et charges',
      },
    )
    if (r.plafond_cents)
      blocs.push({ type: 'champ', libelle: 'Montant maximum', valeur: euros(r.plafond_cents) })
  }
  blocs.push({
    type: 'champ',
    libelle: 'Durée',
    valeur:
      d.duree === 'determinee' && d.jusqu_au
        ? `Jusqu’au ${dateLongue(d.jusqu_au)}`
        : d.duree === 'indeterminee'
          ? 'Indéterminée'
          : 'Non enregistrée',
  })
  blocs.push({
    type: 'paragraphe',
    texte: !d.registre
      ? `Cet acte a été préparé avant que Cloison ne conserve le locataire, le logement et la nature de l’engagement : reportez-vous à l’acte.${
          d.selon === 'acte'
            ? ' La durée ci-dessus est celle que l’acte énonce.'
            : d.selon === 'dossier'
              ? ' La durée ci-dessus est celle que le dossier énonce ; seul l’acte fait foi.'
              : ''
        }`
      : d.registre.source === 'modele'
        ? 'Ces informations sont celles que Cloison a écrites dans l’acte en le rédigeant. Seul l’acte signé fait foi.'
        : 'Le locataire et le logement ont été saisis par l’agence en déposant son propre acte ; la nature, le montant et la durée sont ceux que le dossier énonçait le jour de la signature. Cloison n’a pas lu cet acte : lui seul fait foi.',
  })
  if (nomRetouche)
    blocs.push({
      type: 'paragraphe',
      texte:
        'Un nom ou une adresse ci-dessus contient des signes que ce document ne sait pas imprimer : ils sont remplacés par leur lettre de base ou par un point d’interrogation. L’acte fait foi.',
    })

  if (d.evenements.length) {
    blocs.push({ type: 'rubrique', texte: 'Ce que l’agence a noté depuis la signature' })
    for (const e of d.evenements)
      blocs.push(
        e.nature === 'resiliation'
          ? {
              type: 'champ',
              libelle: 'Résiliation reçue de la caution',
              valeur: `Notification reçue le ${e.recu_le ? dateLongue(e.recu_le) : 'date non saisie'}, à effet le ${dateLongue(e.effet_le)}`,
            }
          : e.nature === 'conge'
            ? {
                type: 'champ',
                libelle: 'Congé du colocataire garanti',
                valeur: `À effet le ${dateLongue(e.effet_le)}`,
              }
            : e.nature === 'remplacement'
              ? {
                  type: 'champ',
                  libelle: 'Nouveau colocataire au bail',
                  valeur: `Le ${dateLongue(e.effet_le)}`,
                }
              : { type: 'champ', libelle: 'Fin du bail', valeur: `Le ${dateLongue(e.effet_le)}` },
      )
    blocs.push({
      type: 'paragraphe',
      texte: 'Ces mentions ont été saisies par l’agence. Cloison ne les a pas vérifiées.',
    })
  }

  blocs.push({ type: 'rubrique', texte: 'Les pièces de ce dossier' })
  for (const p of d.pieces)
    blocs.push(
      {
        type: 'champ',
        libelle: p.nom,
        valeur: `${p.titre}, PDF de ${p.taille.toLocaleString('fr-FR')} octets`,
        lie: true,
      },
      { type: 'champ', libelle: 'Empreinte SHA-256', valeur: p.empreinte, chasse: true },
    )
  blocs.push({
    type: 'paragraphe',
    texte:
      'Ce bordereau accompagne ces pièces. L’empreinte SHA-256 permet de vérifier qu’un fichier présenté plus tard est, octet pour octet, celui de ce dossier.',
  })

  blocs.push({ type: 'rubrique', texte: 'Journal de l’acte' })
  for (const fait of d.journal)
    blocs.push({ type: 'champ', libelle: dateDeParis(fait.quand), valeur: faitEnClair(fait) })
  if (d.journal.length === 0)
    blocs.push({ type: 'paragraphe', texte: 'Le journal de cet acte ne rapporte aucun fait.' })
  if (d.journal.length >= JOURNAL_MAX)
    blocs.push({
      type: 'paragraphe',
      texte: 'Seuls les trois cents premiers faits du journal sont rapportés ici.',
    })

  blocs.push(
    { type: 'rubrique', texte: 'Un délai à connaître' },
    {
      type: 'paragraphe',
      texte:
        'Lorsque le bail est garanti par un cautionnement, le commandement de payer doit être signifié à la caution dans les quinze jours de sa signification au locataire. À défaut, la caution ne peut pas être tenue au paiement des pénalités ni des intérêts de retard (article 24 de la loi du 6 juillet 1989).',
    },
    { type: 'rubrique', texte: 'Ce que ce dossier établit' },
    {
      type: 'paragraphe',
      texte:
        'L’acte signé et sa preuve de signature sont les fichiers que Cloison a reçus du prestataire de signature et archivés chiffrés. Ils sont joints tels quels, sans modification.',
    },
    {
      type: 'paragraphe',
      texte:
        'Le journal rapporte les faits que Cloison a enregistrés sur cet acte, dans l’ordre où ils se sont produits, sans nommer les personnes.',
    },
    { type: 'rubrique', texte: 'Ce qu’il n’établit pas' },
    {
      type: 'paragraphe',
      texte:
        'Ce dossier ne dit rien de la dette : ni son existence, ni son montant, ni son exigibilité. Cloison ne suit ni les loyers ni les paiements.',
    },
    {
      type: 'paragraphe',
      texte:
        'Il ne contient pas le contrat de location. Si un bail a été remis à la caution par Cloison, l’attestation jointe le désigne par son empreinte.',
    },
    {
      type: 'paragraphe',
      texte:
        'Il ne vaut pas avis juridique sur la validité, l’étendue ou la durée du cautionnement.',
    },
  )

  return { titre, pied: `Dossier de mise en jeu · acte ${d.acte}`, blocs }
}

export async function genererBordereau(saisie: DonneesBordereau): Promise<Uint8Array> {
  const d = donneesBordereau.parse(saisie)
  return composerDocument(d.etabli_le, (regulier) => {
    const agence = nomImprimable(d.agence, regulier)
    const caution = nomImprimable(d.caution, regulier)
    const locataire = d.registre ? nomImprimable(d.registre.locataire, regulier) : null
    const logement = d.registre ? nomImprimable(d.registre.logement, regulier) : null
    return redigerBordereau(
      {
        ...d,
        agence: agence.texte,
        caution: caution.texte,
        registre:
          d.registre && locataire && logement
            ? { ...d.registre, locataire: locataire.texte, logement: logement.texte }
            : null,
      },
      [agence, caution, locataire, logement].some((n) => n?.retouche),
    )
  })
}
