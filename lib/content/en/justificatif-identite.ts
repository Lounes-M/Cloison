import type { Textes } from '@/lib/i18n'
import type { justificatifIdentite as Fr } from '../justificatif-identite'

/**
 * Le justificatif d’identite a usage unique, en anglais. Le nom francais du
 * document et celui de son motif restent cites : ce sont eux que le garant
 * lit dans l’application, et l’agence sur le justificatif.
 */
export const justificatifIdentite: Textes<typeof Fr> = {
  site: {
    libelle: 'france-identite.gouv.fr',
    href: 'https://france-identite.gouv.fr/justificatif/',
  },
  nouvelOnglet: 'new tab',
  garant: {
    titre: 'Upload a France Identité proof of identity instead',
    quoi: 'With a credit-card-sized French identity card and the France Identité app, you can create a single-use proof of identity (“justificatif d’identité à usage unique”). It is a PDF signed by the French Ministry of the Interior: it does not reproduce your card and is only valid for the recipient and until the date you set.',
    reglagesTitre: 'What to enter in the app',
    destinataire: (agence: string) => `Recipient: ${agence}, the agency reviewing this file.`,
    destinataireInconnu:
      'Recipient: the agency that will review this file. Its name is not shown here yet: wait until you know it, or upload a copy of your card.',
    duree:
      'Validity: three months, or the longest offered, so that it is still valid on the day the agency reviews it.',
    motif: 'Reason: guarantee for a rental (“cautionnement d’une location”).',
    depot:
      'Then upload below the PDF exactly as the app gives it to you. Printed, photographed or captured from the screen, it loses its signature.',
    limites:
      'This proof is only valid for this agency: for another file, create a new one. The agency may also ask you for a copy of your card or passport, as not every organisation accepts it yet.',
    copieDemandee:
      'For this file, the agency expects a copy of your identity card or passport: a France Identité proof of identity will not replace it.',
    copiee:
      'This identity document was copied from another of your files. If it is a France Identité proof of identity, it names another agency, which the agency for this file would read. Remove it, then upload a new one made out to this agency, or a copy of your card.',
  },
  agence: {
    titre: 'If it is a France Identité proof of identity',
    quoi: 'Instead of a copy of an identity document, the guarantor may upload a single-use proof of identity, created in the France Identité app and signed by the French Ministry of the Interior. It names its recipient, carries a use-by date, a number and a QR code, and gives the guarantor’s identity without reproducing their card.',
    controlesTitre: 'What you can check on it',
    controles: [
      'The recipient named is your agency.',
      'The use-by date has not passed.',
      'The surname and first names are those the guarantor declared in this file.',
    ],
    authenticite:
      'To check its authenticity, scan its QR code on screen with the France Identité app. If the code cannot be read on this image, this check cannot be done from Cloison.',
    copie:
      'Do not submit the copy opened here to France Identité’s online verification service: it is a watermarked image, without the electronic signature of the file the guarantor uploaded, and that service would not recognise it.',
    decision: (motif: string) =>
      `Cloison does not verify this proof. If you prefer a copy of an identity document, request a replacement with the reason “${motif}”.`,
  },
}
