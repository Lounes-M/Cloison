import type { Textes } from '@/lib/i18n'
import type { accordBailleur as Fr } from '../accord-bailleur'

export const accordBailleur: Textes<typeof Fr> = {
  agence: {
    titre: 'Landlord’s agreement',
    aide: 'Send the landlord a link to the summary of this file. They answer online: they accept the applicant, or they ask to discuss it with you. The link is valid for seven days at most, and never beyond the life of the file. It shows no supporting document and no income amount.',
    demonstration: 'A demo file sends no link: this email would reach a real person.',
    indisponible: 'The links sent to the landlord are temporarily unavailable.',
    envoi: {
      adresse: 'Landlord’s email address',
      adresseAide:
        'Cloison writes to them directly and the link does not go through you: that is what gives the answer its value. The address is not kept.',
      langue: 'Language of the message',
      langues: { fr: 'French', en: 'English' },
      bouton: 'Send the link to the landlord',
      enCours: 'Sending…',
      succes: (adresse) =>
        `The link has been sent to ${adresse}. The landlord’s answer will appear here, and an email will tell you, depending on your notification preferences.`,
    },
    erreurs: {
      adresse: 'Enter a valid email address.',
      interdite:
        'This address cannot receive the link: it belongs to your agency, the tenant or the guarantor. Enter the landlord’s address.',
      refus:
        'The link could not be sent: this file is no longer at a stage where the landlord’s opinion is asked.',
      plafonds: {
        ouverts: 'Three links are already open for this file. Withdraw one to send another.',
        dossier: 'Ten links have already been sent for this file: that is the maximum.',
        agence: 'Your agency has reached the limit of forty sends per day. Try again tomorrow.',
      },
      echec: 'The link could not be sent. Try again in a moment.',
      retrait: 'The link could not be withdrawn. Reload the page.',
    },
    fermes: {
      ferme: 'This file is not at a stage where the landlord’s opinion is asked.',
      plafond:
        'The sending limit has been reached. Withdraw a link that is still open to send another, or try again tomorrow.',
    },
    liste: 'Links sent',
    envoye: (date, adresse) => `Sent on ${date} to ${adresse}`,
    par: (auteur) => `by ${auteur}`,
    etats: {
      ouvert: (date) => `Link valid until ${date}`,
      expire: (date) => `Link expired on ${date}`,
      retire: (date) => `Link withdrawn on ${date}`,
      ferme: () => 'Link closed: the file no longer awaits an answer',
    },
    jamaisOuvert: 'The landlord has not displayed the summary yet.',
    ouvert: (date, fois) =>
      fois > 1
        ? `Summary displayed ${fois} times by the landlord, first on ${date}.`
        : `Summary displayed by the landlord on ${date}.`,
    discussion: (date) => `The landlord would like to discuss it with you. Answered on ${date}.`,
    accepte: (date) => `The landlord accepted this applicant on ${date}.`,
    change:
      'The file has changed since this agreement: the rent, the guarantor, their ratio or their commitment are no longer those the landlord saw. Send them a new link if their agreement must cover the current file.',
    nature: 'An answer is given from the link sent to the address entered. It is not a signature.',
    retirer: 'Withdraw the link',
    retraitEnCours: 'Withdrawing…',
    retireSucces: 'The link has been withdrawn: it no longer opens.',
  },
  courriel: {
    sujet: (agence) => `${agence} is presenting an application to you`,
    titre: 'An application awaits your opinion',
    paragraphes: (agence, logement) => [
      logement
        ? `${agence} is presenting the summary of an application for the property “${logement}”.`
        : `${agence} is presenting the summary of an application for your property.`,
      'It tells you who is applying, who stands as guarantor and for what commitment, and how far the file has been checked. You answer online: you accept the applicant, or you ask to discuss it with the agency.',
    ],
    bouton: 'Open the summary',
    notes: (date) => [
      `This link is personal to you and is valid until ${date}. Do not forward it.`,
      'If you have any question, reply to this message: your reply goes to the agency.',
    ],
    pourquoi: (agence) =>
      `You are receiving this message because ${agence} gave this address as that of the landlord of this property. If that is not you, do not open the link and tell the agency, which will withdraw it.`,
  },
  bailleur: {
    etiquette: 'Landlord',
    porte: {
      titre: (agence) => `${agence} is presenting an application to you`,
      texte: (logement) =>
        logement
          ? `This page gives you the summary of an application file for the property “${logement}”.`
          : 'This page gives you the summary of an application file for your property.',
      contenu:
        'You will read the name of the applicant and of their guarantor, the rent, the guarantor’s solvency relative to the rent and how far the file has been checked. It contains no supporting document and no income amount.',
      trace:
        'Each display of the summary is recorded in the file’s history, which the guarantor can consult. The summary stays displayed for thirty minutes.',
      bouton: 'Display the summary',
      reference: 'File reference',
      validite: (date) => `This link is valid until ${date}.`,
      epuise: 'This link has been opened too many times. Ask your agency for a new one.',
      echec: 'The summary could not be displayed. Try again in a moment.',
      dejaAccepte: (date) => `You accepted this applicant on ${date}.`,
      dejaDiscussion: (date) =>
        `You asked to discuss it with the agency on ${date}. You can still give your agreement.`,
    },
    synthese: {
      sousTitre: (agence, date) => `Presented by ${agence}. File as it stands on ${date}.`,
      sousTitreAcceptee: (agence) => `Presented by ${agence}. File as you accepted it.`,
      pied: 'This page contains no supporting document. The guarantor’s documents remain encrypted in Cloison’s vault and are consulted only by the agency.',
    },
    reponse: {
      titre: 'Your answer',
      aide: 'Your answer is passed on to the agency, with its date. It is neither a signature nor a lease: the agency continues the letting with you.',
      lu: 'I have read the summary above.',
      accepter: 'I accept this applicant',
      discuter: 'I would like to discuss it with the agency',
      enCours: 'Sending…',
      definitif: 'An agreement cannot be withdrawn here: to go back on it, contact your agency.',
      discrimination:
        'The choice of a tenant cannot rest on any discriminatory ground (article 1 of the French Act of 6 July 1989).',
      accepte: (date) => `You accepted this applicant on ${date}. Your agency has been informed.`,
      discussion: (date) =>
        `You asked to discuss it on ${date}. Your agency has been told and will contact you. You can give your agreement here afterwards.`,
      erreurs: {
        change:
          'The file has changed since this page was displayed. Read the summary above again before answering.',
        relire: 'The display has expired. Display the summary again before answering.',
        lu: 'Tick the box to confirm that you have read the summary.',
        echec: 'Your answer could not be recorded. Try again in a moment.',
      },
    },
    confidentialite: {
      texte:
        'Cloison processes the email address your agency gave in order to write to you, then the date of your consultations and your answer, in order to pass them on to the agency. The address is not kept after sending; the rest is erased with the file, at most three months after it was opened.',
      lien: 'Read the privacy policy',
    },
    invalide: {
      titre: 'This link no longer opens',
      texte:
        'It has expired, it has been withdrawn, or the file no longer awaits an answer. If you still wish to answer, ask your agency for a new link.',
    },
    indisponible: {
      titre: 'This page is temporarily unavailable',
      texte: 'Your link is still valid. Open it again in a moment, from your agency’s email.',
    },
  },
}
