import type * as Fr from '../courriels'

/**
 * Les courriels de statut, en anglais. Memes regles qu’en francais : aucun
 * lien pour le locataire ou le garant, aucun chiffre pour le locataire.
 */

export const locataire: typeof Fr.locataire = {
  complet: {
    sujet: 'Your file is complete',
    texte:
      'Your guarantor has uploaded their documents and is eligible. If an agency is following your file, it now has everything it needs to decide and will get back to you. If not, attach your file to your agency from your space so that it can view it.',
  },
  garant_insuffisant: {
    sujet: 'Your file needs another guarantor',
    texte:
      'The file will not go any further with this guarantor. To ask someone else, open a new file: this guarantor’s data stays isolated.',
  },
  transmis: {
    sujet: 'The agency has taken your file',
    texte:
      'The agency has taken your file to decide on it. Your guarantor’s documents and declaration are now frozen. You will be told what happens next.',
  },
  refuse: {
    sujet: 'Your file was not selected',
    texte:
      'The agency did not select this file. From your space, you can apply to another agency or for another home without starting over: your guarantor will be able to present the documents they have already uploaded, with their consent.',
  },
  agence_rejointe: {
    sujet: 'Your agency has joined Cloison',
    texte:
      'The agency you invited is now verified on Cloison. Your file is linked to it, as you authorised: it can review it. Return to your space through the link you received to follow what happens next.',
  },
  presentation_refusee: {
    sujet: 'Your guarantor will not present their file for this application',
    texte:
      'Your guarantor preferred not to present their file to the agency of this application. Nothing was copied. Return to your space through the link you received to name someone else.',
  },
}

export const garant: typeof Fr.garant = {
  complement_demande: {
    sujet: 'Your agency is asking for a correction',
    texte:
      'A correction is expected in your Cloison upload. Read the request from your usual link, upload the new file, then submit it to your agency. The reason stays in your private space.',
  },
  transmis: {
    sujet: 'The agency has taken the file',
    texte:
      'The agency has taken the file you are guaranteeing. Your documents and your declaration are frozen. You can view your originals and the access history from your space. This handover is not a signature.',
  },
  refuse: {
    sujet: 'The file was not selected',
    texte:
      'The agency did not select the file you were guaranteeing. Your documents will be destroyed when the file expires; you have nothing to do.',
  },
}

export const agence: typeof Fr.agence = {
  rattache: {
    sujet: (reference) => `File ${reference} sent to your agency`,
    texte:
      'A tenant has attached their file to your agency, with their consent. Their guarantor may not have uploaded their documents yet: another email will follow once the file is complete.',
  },
  complement_fourni: {
    sujet: (reference) => `File ${reference}: replacement to review`,
    texte:
      'The guarantor has submitted a replacement. Review it in your space before validating it or asking for another correction.',
  },
  complet: {
    sujet: (reference) => `File ${reference} complete`,
    texte:
      'The guarantor has uploaded their documents and their ratio is above your threshold. The file is ready to be taken.',
  },
  garant_insuffisant: {
    sujet: (reference) => `File ${reference}: insufficient guarantor`,
    texte:
      'The guarantor has uploaded their documents, but their ratio is below your threshold. The tenant has been informed. Another guarantor requires a new file.',
  },
  bailleur_accepte: {
    sujet: (reference) => `File ${reference}: the landlord accepts the applicant`,
    texte:
      'The landlord has answered from the link your agency sent them: they accept this applicant. Their answer and its date appear on the file page. It is an answer given online, not a signature.',
  },
  bailleur_discussion: {
    sujet: (reference) => `File ${reference}: the landlord would like to discuss it`,
    texte:
      'The landlord has displayed the summary from the link your agency sent them, and would like to discuss it with you before deciding. They can still give their agreement online afterwards.',
  },
}

export const cloture: { [P in keyof typeof Fr.cloture]: { sujet: string; texte: string } } = {
  locataire: {
    sujet: 'Your file has been closed',
    texte:
      'The agency closed this file before its end date. Your link no longer works and your guarantor’s documents have been erased. For another property, open a new file.',
  },
  garant: {
    sujet: 'The file has been closed',
    texte:
      'The agency closed the file you were guaranteeing, before its end date. Your link no longer works and your documents have been erased: the key that protected them has been destroyed. You have nothing to do.',
  },
}

export const actes: { [P in keyof typeof Fr.actes]: { sujet: string; texte: string } } = {
  pret: {
    sujet: 'Your guarantee deed is ready to review',
    texte:
      'Your agency has prepared the draft guarantee deed. Come back to your space with the link you received, read the draft, then approve or reject it. Nothing is signed at this stage.',
  },
  bailAvantValidation: {
    sujet: 'Your agency is handing you the lease',
    texte:
      'Your agency is handing you a copy of the lease, along with the draft guarantee deed. Come back to your space with the link you received: open the lease, keep a copy, then review the draft deed. You will be able to approve or reject it.',
  },
  bailRemis: {
    sujet: 'Your agency is handing you the lease',
    texte:
      'Your agency is handing you a copy of the lease. Come back to your space with the link you received to open it and keep a copy.',
  },
  bailApresSignature: {
    sujet: 'Your agency is handing you the lease',
    texte:
      'Your agency is handing you a copy of the lease. Come back to your space with the link you received to open it and keep a copy. If that link no longer opens, the page shown in its place offers to find your deed: the lease is there with it.',
  },
}

export const pied = 'Cloison'
