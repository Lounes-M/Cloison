import type { Textes } from '@/lib/i18n'
import type { cautionnements as Fr } from '../cautionnements'

const pluriel = (n: number, un: string, plusieurs: string) => (n > 1 ? plusieurs : un)

export const cautionnements: Textes<typeof Fr> = {
  titre: 'Guarantees',
  etiquette: 'Register',
  lien: 'Deeds',
  intro:
    'Every deed signed with Cloison, with what it says about the tenant, the property and the guarantor’s commitment. This information is kept encrypted with the deed, and erased with it.',
  indisponible: 'The register is not available yet. Try again in a few minutes.',
  archives: 'See the archives and how long they are kept',
  depuisArchives: 'Open the register of guarantees',
  filtres: {
    titre: 'Show',
    en_cours: 'Current',
    fin_proche: 'Ending within 90 days',
    termines: 'Ended',
    tous: 'All',
  },
  recherche: {
    libelle: 'Search for a tenant, a guarantor or a property',
    bouton: 'Search',
    effacer: 'Clear the search',
    enCours: 'Searching…',
    court: 'Enter at least two characters.',
    erreur: 'The search failed. Try again in a moment.',
    resultats: (n, q) => `${n} ${pluriel(n, 'guarantee matches', 'guarantees match')} “${q}”.`,
    aucun: (q) => `No guarantee matches “${q}”.`,
    tronquee: 'Only the first 50 results are shown. Narrow your search.',
    limite: 'The search covers the 1,000 most recent deeds.',
  },
  aucun: {
    en_cours: 'No current guarantee.',
    fin_proche: 'No guarantee ends within 90 days.',
    termines: 'No ended guarantee.',
    tous: 'No guarantee yet.',
  },
  aucunAide:
    'A guarantee appears here as soon as its deed is signed and archived, and stays for as long as the deed is kept.',
  suite: 'Next page',
  ligne: {
    locataire: 'Tenant',
    logement: 'Property',
    garant: 'Guarantor',
    engagement: 'Commitment',
    duree: 'Term',
    bien: 'Property in Cloison',
    solidaire: 'Joint and several guarantee',
    simple: 'Simple guarantee',
    couvre: { loyer: 'rent', loyer_charges: 'rent and charges' },
    plafond: (montant) => `capped at ${montant}`,
    jusquAu: (date) => `Until ${date}`,
    indeterminee: 'Open-ended',
    inconnue: 'Term not recorded: see the deed',
    nonConserve: 'Not kept for this deed: see the PDF',
    illisible: 'The details of this deed cannot be displayed at the moment.',
    selonDossier:
      'From the file and from what you entered when uploading the PDF. Cloison has not read that PDF: only the deed is authoritative.',
    selonActe: 'As stated in the deed.',
    signeLe: (date) => `Signed on ${date}`,
    suivi: 'Open the deed tracking page',
    test: 'Test environment: this deed binds no one.',
    renouvelle: 'This deed renews an earlier guarantee',
    renouvelePar: 'Renewed by a new deed',
    renouvellementEnCours: 'Renewal in progress',
    voirPrecedent: 'See the earlier deed',
    voirSuivant: 'See the new deed',
    voirDossier: 'Open the renewal file',
  },
  etats: {
    en_cours: 'Current',
    fin_proche: (jours) =>
      jours <= 0 ? 'Ends today' : jours === 1 ? 'Ends tomorrow' : `Ends in ${jours} days`,
    termine: 'Ended',
  },
  motifs: {
    echeance: 'End of the commitment',
    resiliation: 'Termination by the guarantor',
    fin_bail: 'End of the lease',
    fin_solidarite: 'End of the departing flatmate’s joint liability',
  },
  fin: (motif, date) => `${motif} on ${date}`,
  finAuPlusTard: (motif, date) => `${motif} on ${date} at the latest`,
  termineAide:
    '“Ended” means the period covered by the commitment is over. Sums owed for that period may still be claimed from the guarantor. Cloison does not track payments.',
  export: {
    titre: 'Export the register',
    aide: 'A CSV file of the guarantees in the view chosen above, up to 1,000 rows, with the names of tenants and guarantors. Every export is recorded in the log of the deeds concerned.',
    telecharger: 'Download the register as CSV',
    colonnes: [
      'Deed reference',
      'Tenant',
      'Property',
      'Guarantor',
      'Type',
      'Covers',
      'Cap (euros)',
      'Term',
      'End date',
      'Status',
      'Ends on',
      'Reason for ending',
      'Termination received on',
      'Termination effective on',
      'Lease ended on',
      'Flatmate’s notice effective on',
      'New flatmate on the lease on',
      'Signed on (UTC)',
      'Kept until (UTC)',
      'Source of the details',
      'Environment',
      'Exported on (UTC)',
    ],
    origine: { modele: 'Deed drafted by Cloison', saisie: 'File and agency entry', aucune: '' },
    dureeDeterminee: 'Fixed',
    dureeIndeterminee: 'Open-ended',
    dureeInconnue: 'Not recorded',
  },
  acte: {
    titre: 'Guarantee',
    registre: 'Back to the register',
    evenements: 'What you have recorded',
    aucunEvenement: 'Nothing yet.',
    resiliation: (recu, effet) =>
      `Termination received from the guarantor on ${recu}, effective on ${effet}`,
    finBail: (date) => `Lease ended on ${date}`,
    conge: (date) => `Notice of the guaranteed flatmate, effective on ${date}`,
    remplacement: (date) => `New flatmate on the lease on ${date}`,
    depuisColocation: 'Recorded from the flat share page',
    voirColocation: 'Open the flat share',
    annuler: 'Cancel this entry',
    annulation: 'Cancelling…',
    annule: 'Entry cancelled.',
    noter: {
      titre: 'Record an event',
      resiliation: {
        titre: 'Termination received from the guarantor',
        aide: 'A guarantor may terminate a commitment that has no term or is open-ended. Termination takes effect at the end of the lease, whether initial, tacitly renewed or renewed, during which the landlord receives the notice (article 22-1 of the French law of 6 July 1989). Enter that end date.',
        recu: 'Notice received on',
        effet: 'End of the current lease term, when it takes effect',
        bouton: 'Record the termination',
        determinee:
          'This commitment has a fixed term: it ends on its end date, and a termination by the guarantor cannot be recorded for it.',
      },
      finBail: {
        titre: 'End of the lease',
        aide: 'The tenant has left the property, or the lease has ended otherwise.',
        effet: 'Last day of the lease',
        bouton: 'Record the end of the lease',
      },
      envoi: 'Saving…',
      succes: 'Recorded.',
      refus:
        'This event could not be recorded. Check the dates: they cannot come before the deed was signed, and a notice cannot be received in the future or after its effective date.',
      doublon: 'An event of this kind is already recorded. Cancel it before correcting it.',
      dejaNote: 'Already recorded above. To correct it, cancel that entry first.',
      erreur: 'Saving failed. Try again in a moment.',
    },
    renouveler: {
      lien: 'Renew this guarantee',
      aide: 'If the lease continues beyond the end date, the guarantor must sign a new deed. You open a new file for that.',
    },
    miseEnJeu: {
      titre: 'In case of unpaid rent',
      rappel:
        'The order to pay must be served on the guarantor within fifteen days of being served on the tenant. Otherwise, the guarantor cannot be held liable for penalties or late-payment interest (article 24 of the French law of 6 July 1989).',
      lien: 'Download the enforcement file',
      aide: 'A ZIP archive to hand to your bailiff or legal adviser: the signed deed, its proof of signature, the certificate of lease delivery if a lease was delivered through Cloison, and a cover sheet describing these documents. Every download is recorded in the deed log.',
    },
  },
  renouvellement: {
    titre: 'Renew a guarantee',
    etiquette: 'New file',
    retour: 'Back to the deed tracking page',
    explication:
      'A guarantee is not extended: the guarantor signs a new deed. Open the file of the same tenant here. The guarantor uploads up-to-date documents and commits again, then you prepare the new deed, where the tenant and the property of the earlier deed will be suggested to you.',
    precedent: 'The deed to renew',
    tarif:
      'This file is free for the tenant. The new deed is billed to your agency like any signed and archived deed.',
    dejaEnCours:
      'A renewal file is open for this deed. The tenant has received their link by email.',
    impossible:
      'This guarantee cannot be renewed from this page. Reload it to see where it stands.',
    dejaRenouvele: 'This deed has already been renewed.',
    nonNote:
      'The file is open, but its link to the earlier deed could not be recorded: the new deed will not be pre-filled, and the register will not connect them.',
    succes: 'The file is linked to the deed it renews.',
  },
  preremplissage:
    'This file renews a guarantee: the tenant and the property of the earlier deed are suggested below. Check them.',
  rappelTableau: (n) => `${n} ${pluriel(n, 'guarantee ends', 'guarantees end')} within 90 days.`,
  rappelLien: 'Open the register',
  courriel: {
    sujet: (n) => pluriel(n, 'A guarantee is about to end', 'Guarantees are about to end'),
    texte: (n, premiere) =>
      n > 1
        ? `${n} fixed-term guarantee commitments signed with Cloison end within 90 days. The first one ends on ${premiere}. If a lease continues beyond that date, the guarantor must sign a new deed: open the register to prepare the renewal.`
        : `A fixed-term guarantee commitment signed with Cloison ends on ${premiere}. If the lease continues beyond that date, the guarantor must sign a new deed: open the register to prepare the renewal.`,
    bouton: 'Open the register',
    note: 'This reminder is sent only once per guarantee. You can change your notifications in your workspace.',
  },
}
