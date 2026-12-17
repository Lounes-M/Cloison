import type { Textes } from '@/lib/i18n'
import type { colocation as Fr } from '../colocation'
import { euros } from './tarifs'

/** Flat share, as seen by the agency, the flatmate and their guarantor. */
export const colocation: Textes<typeof Fr> = {
  titre: 'Flat share',
  retour: 'All files',
  etendues: {
    part: 'Each guarantor commits to their flatmate’s share',
    loyer_entier: 'Each guarantor commits to the whole rent (joint tenancy)',
  },
  solvabilites: {
    individuelle: 'Each flatmate is assessed with their own guarantors',
    commune: 'All guarantors are assessed together, against the total rent',
  },
  commune: {
    ratio: (ratio) => `Pooled affordability: ${ratio}× the total rent.`,
    attente: 'Pooled affordability: waiting for every guarantor’s income.',
    aide: 'The result is the same for every file, and only comes once each guarantor has uploaded everything.',
  },
  reglages: {
    solvabilite: 'Affordability',
    communIndisponible:
      'Assessing guarantors together requires each of them to commit to the whole rent.',
    garantTitre: 'Shared guarantor',
    garantAide:
      'Do several flatmates have the same guarantor? Keep a single file for them and say how many it covers: the guarantor uploads and signs once, and their deed names them all. Then decline or close the files no longer needed.',
    dossier: 'File',
    garantis: 'Flatmates covered by its guarantor',
    bouton: 'Save',
    envoi: 'Saving…',
    fait: 'Saved.',
    impossible: 'The setting could not be saved. Try again in a moment.',
    fige: 'A file has already been accepted: affordability can no longer be changed.',
    garantFige:
      'This file has been accepted, or its guarantor has already written their statement: the shared guarantor can no longer be changed.',
    garantRemplacant:
      'Together, the replacements’ guarantors cannot cover more flatmates than the departing flatmate’s guarantor did.',
  },
  entete: (total, n) => `${euros(total)} total rent, ${n} flatmate${n > 1 ? 's' : ''}`,
  logement: 'Property',
  etat: {
    complete: 'Every file is complete: the flat share can be reviewed.',
    enCours: (complets, n) => `${complets} of ${n} file${n > 1 ? 's' : ''} complete.`,
    vide: 'No open file in this flat share.',
  },
  decision:
    'Accepting, declining or closing is done file by file: a declined flatmate can be replaced without touching the others.',
  tableau: {
    titre: 'Flatmates',
    locataire: 'Flatmate',
    reference: 'File',
    statut: 'Status',
    loyer: 'Guaranteed rent',
    ratio: 'Affordability',
    attente: 'Pending',
    sansLoyer: 'To be entered',
    partis: 'Declined or closed files',
    garantis: (n) => `Guarantor shared by ${n} flatmates`,
    depart: (date) => `Departure recorded: notice effective on ${date}`,
    remplace: (reference) => `Replaces the flatmate of file ${reference}`,
  },
  parts: {
    ecart: (somme, total) =>
      `The shares add up to ${euros(somme)} for a total rent of ${euros(total)}. Correct the rent on each file.`,
    incompletes: 'The share of some flatmates still has to be entered on their file.',
  },
  departs: {
    titre: 'Departures and replacements',
    aide: 'Is a flatmate giving notice? Record the date their notice takes effect, then open the file of their replacement: the replacement’s guarantor uploads their documents and signs a new deed. The files and deeds of the other flatmates do not change.',
    loi: 'Every flat-share deed reproduces section VI of article 8-1 of the French law of 6 July 1989: the joint liability of the departing flatmate and that of their guarantor end on the date the notice takes effect once a new flatmate is named on the lease, and at the latest six months after that date. Cloison works out the dates below from what you record: only the lease, the notice and the law are authoritative.',
    sansClause:
      'Cloison does not know whether this lease contains a joint liability clause between the flatmates. If it does not, the departing flatmate and their guarantor only answer for the sums due up to the date the notice takes effect: the dates below are then a maximum.',
    indisponible:
      'The departures of this flat share cannot be displayed at the moment. Reload the page in a moment.',
    membre: {
      aucun: 'No departure recorded.',
      sansActe:
        'No signed deed of this flatmate is kept in your register: their departure cannot be recorded here.',
      conge: (date) => `Notice effective on ${date}.`,
      arrivee: (date) => `A new flatmate has been named on the lease since ${date}.`,
      fin: (date) =>
        `The joint liability of the departing flatmate and of their guarantor ends on ${date}.`,
      auPlusTard: (date) =>
        `Without a new flatmate on the lease, the joint liability of the departing flatmate and of their guarantor lapses on ${date} at the latest. Record the arrival of the replacement as soon as the lease amendment is signed: it may end it earlier.`,
      commun: (n) =>
        `The guarantor of this file covers ${n} flatmates, and the departure of the flatmate their deed designates ends their commitment for all of them. Open a file for the replacement, and one for each remaining flatmate who needs a guarantor again.`,
      remplacants: 'Files opened after this departure',
    },
    conge: {
      titre: 'Record their departure',
      libelle: 'Date the notice takes effect',
      aide: 'The last day of the notice period. It cannot come before the deed was signed.',
      bouton: 'Record the departure',
      succes: 'The departure is recorded on this flatmate’s deeds, in your register.',
      refus:
        'The departure could not be recorded. Check the date: it cannot come before the deed was signed, nor be more than two years away.',
      annuler: 'Cancel this departure',
      annule: 'The departure is cancelled.',
      fige: 'This departure can no longer be cancelled while a file opened after it is in progress or signed. Decline or close that file first.',
    },
    arrivee: {
      titre: 'Record the replacement’s arrival on the lease',
      libelle: 'Date they are named on the lease',
      aide: 'The date of the lease amendment or of the new lease that names them. A future date is refused: record it once the amendment is signed.',
      bouton: 'Record the arrival',
      succes: 'The replacement’s arrival on the lease is recorded.',
      refus:
        'The arrival could not be recorded. Check the date: it cannot come before the deed was signed, nor be in the future.',
      annuler: 'Cancel this arrival',
      annule: 'The arrival is cancelled.',
    },
    remplacant: {
      titre: 'Open the replacement’s file',
      aidePart:
        'The replacement receives their link and invites their guarantor. Their share of the rent is suggested as the same as the departing flatmate’s, and can be corrected on their file.',
      aideEntier:
        'The replacement receives their link and invites their guarantor, who will commit to the whole rent, like the others.',
      courriel: 'Replacement’s email address',
      bouton: 'Send the link',
      envoi: 'Sending…',
      succes:
        'The replacement’s file is open in this flat share. Their link is scheduled for sending.',
      voir: 'Open their file',
      horsColocation:
        'The file is open and its tenant will receive their link, but it could not join the flat share: it remains a standalone file, in your list.',
      adresse: 'Enter one valid email address, and only one.',
      impossible:
        'This flatmate cannot be replaced from this page. Reload it to see where things stand.',
      echec: 'The replacement’s file could not be opened. Try again in a moment.',
    },
    envoi: 'Saving…',
    annulation: 'Cancelling…',
    doublon: 'This is already recorded for this flatmate. Reload the page.',
    erreur: 'Saving failed. Try again in a moment.',
  },
  formulaire: {
    titre: 'Open a flat share',
    aide: 'Several tenants on one lease, each with their own guarantor. Each receives their own link and file: none of them sees the documents or progress of the others.',
    courriels: 'Flatmates’ email addresses',
    courrielsAide: 'One address per line, two to eight flatmates.',
    courrielsAjout: 'New flatmate’s email address',
    courrielsAjoutAide: 'One address per line if several flatmates join together.',
    loyer: 'Total rent of the lease, charges included',
    loyerAide:
      'When guarantors commit to a share, the rent is split equally. You can correct each share on the flatmate’s file.',
    etendue: 'Commitment of each guarantor',
    solvabilite: 'Affordability',
    solvabiliteAide: 'Guarantors can only be assessed together if each commits to the whole rent.',
    garantCommun: 'Guarantor shared by several flatmates',
    garantCommunAide:
      'If several flatmates have the same guarantor, they share one file and one deed: enter a single address for them, first, and say how many they are.',
    garantCommunChoix: (n) =>
      n === 1
        ? 'No: each flatmate has their own guarantor'
        : `The guarantor of the first address covers ${n} flatmates`,
    bouton: 'Send the links',
    boutonAjout: 'Add to the flat share',
    envoi: 'Sending…',
    ajoutTitre: 'Add a flatmate',
    ajoutAide:
      'For one more flatmate or the replacement of a declined one. Their share is suggested as an equal split and can be corrected on their file.',
    succes: (n) => `${n} file${n > 1 ? 's' : ''} opened. The links are scheduled for sending.`,
    voir: 'View the flat share',
    echecs: (adresses) =>
      `These addresses could not be added: ${adresses}. Try again from the flat share page.`,
  },
  erreurs: {
    adresses:
      'Enter two to eight valid email addresses, one per line. One is enough if its guarantor covers several flatmates.',
    adresse: 'Enter at least one valid email address.',
    doublon: 'Each flatmate has their own address: one address appears twice.',
    dejaPresente: 'One of these addresses is already in the flat share.',
    trop: 'A flat share has at most eight flatmates.',
    loyer: 'The total rent cannot be read. Example: 1200 or 1200.50.',
    impossible: 'The flat share could not be opened. Try again in a moment.',
    nonVerifiee: 'Your agency is not verified yet: opening a flat share waits for verification.',
    session: 'Session expired.',
  },
  fiche: {
    lien: (n) => `This file is part of a flat share of ${n} people.`,
    ouvrir: 'View the flat share',
    garantCommun: (n) =>
      `Its guarantor covers ${n} flatmates of this lease: a single deed will name them.`,
    commune: 'Affordability is assessed across the whole flat share.',
    depart: (date) =>
      `This flatmate’s departure is recorded: notice effective on ${date}. It is followed from the flat share page.`,
    remplacant: 'This file replaces a flatmate who has left the lease.',
  },
  acteCommun: (n) =>
    `The guarantor of this file covers ${n} flatmates. Name the others under “Other guaranteed flatmates”: the flatmate entered under “Tenant’s first and last name” is the one whose departure ends the commitment.`,
  acteRemplacant:
    'This file replaces a flatmate who has left the lease: the deed counts the flatmates of the lease without the one leaving. Do not name the departing flatmate’s guarantor among the other guarantors.',
  acte: 'This file is part of a flat share. The deed will name the guaranteed flatmate and reproduce article 8-1 of the 1989 act. Enter the rent of the whole lease, and name the other flatmates’ guarantors under “Other guarantors”.',
  locataire: {
    titre: 'Flat share',
    texte: (n, total) =>
      `You are part of a flat share of ${n} people, for a total rent of ${total}. Each flatmate has their own file and their own guarantor: you do not see theirs, and they do not see yours.`,
    montant: (montant) => `Amount used for your file: ${montant}.`,
    loyerPart: 'Your share of the rent is set by the agency. If it is wrong, write to them.',
    loyerEntier:
      'The tenancy is joint: your guarantor commits to the whole rent. This amount is set by the agency.',
    garantCommun: (n) =>
      `Your guarantor is shared by ${n} flatmates: this file covers all of you, and they upload and sign only once.`,
    commune:
      'The agency assesses all the guarantors of the flat share together: the result comes once each of them has finished.',
  },
  garant: {
    part: (n, total) =>
      `This lease is a flat share of ${n} people, for a total rent of ${total}. You guarantee one flatmate only, for their share of the rent.`,
    loyerEntier: (n, total) =>
      `This lease is a joint flat share of ${n} people, for a total rent of ${total}. You guarantee one flatmate only, but for the whole rent.`,
    communPart: (k, n, total) =>
      `This lease is a flat share of ${n} people, for a total rent of ${total}. You guarantee ${k} flatmates, for their shares of the rent, in a single deed.`,
    communEntier: (k, n, total) =>
      `This lease is a joint flat share of ${n} people, for a total rent of ${total}. You guarantee ${k} flatmates, for the whole rent, in a single deed.`,
    commune:
      'The agency assesses all the guarantors of the flat share together: the result comes once each of them has finished.',
  },
}
