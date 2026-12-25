import type { Textes } from '@/lib/i18n'
import type { accesActe as Fr } from '../acces-acte'

export const accesActe: Textes<typeof Fr> = {
  porte: {
    etiquette: 'Guarantor',
    titre: 'Find my deed',
    texte:
      'You signed a guarantee deed with Cloison and the link to your file no longer opens? Enter the address at which you received that link. If a signed deed is attached to it, a new link is sent there, valid for seven days.',
    ouvre:
      'This link opens a space limited to the deed: the signed deed, its proof of signature and the lease the agency handed you. It opens neither your former file nor your supporting documents, which are erased when the file ends.',
    email: 'Your email address',
    envoyer: 'Send me my link',
    resultat:
      'If a signed deed is attached to this address, a link has just been sent to it. It is valid for seven days. If it does not arrive, check your junk mail.',
    lienInvalide:
      'This link no longer opens: it has expired or it has been closed. Request a new one below.',
    ferme: 'This access is closed. The link you received no longer opens.',
    fermetureErreur: 'The access could not be closed. Try again in a moment.',
    enCours: 'Your deed is not signed yet?',
    enCoursLien: 'Request a new guarantor link',
  },
  espace: {
    etiquette: 'Guarantor',
    titre: (nombre) => (nombre > 1 ? 'Your guarantee deeds' : 'Your guarantee deed'),
    texte:
      'Download here your signed deed, its proof of signature and the lease the agency handed you. Each download is recorded, with its date.',
    fermeture: (date) =>
      `This access closes on ${date} (Paris time). You can request a new one from this same page.`,
    acte: (rang) => `Deed ${rang}`,
    agence: 'Prepared by',
    archive: 'Signed and archived on',
    conserve: 'Kept by Cloison until',
    documents: 'Documents of the deed',
    engagement: {
      titre: 'Duration of your commitment',
      determinee: (date) =>
        `The deed sets the end of your commitment on ${date}. It states that you cannot terminate it before that date.`,
      indeterminee:
        'The deed sets no end date: your commitment is of indefinite duration. It states that you can terminate it unilaterally, and reproduces, in French, the penultimate paragraph of article 22-1 of the French law of 6 July 1989, which sets when this termination takes effect:',
      inconnue:
        'The duration of your commitment and the way to end it are written in the deed. Open the signed deed to read them.',
      faitFoi: 'This reminder does not replace the deed: only the signed deed is authoritative.',
    },
    indisponible:
      'Your deed cannot be displayed at the moment. Try again in a moment: your link is still valid.',
    fermer: 'Close this access',
    fermerAide:
      'On a device you share, close the access when you are done: the link you received will no longer open, on any device.',
  },
  courriel: {
    sujet: 'Your link to find your guarantee deed',
    titre: 'Here is the link to your deed.',
    texte:
      'Someone asked to find the guarantee deed you signed with Cloison, by entering this address. This link opens a space where you can download the signed deed, its proof of signature and the lease the agency handed you.',
    bouton: 'Open my deed',
    fin: (date) =>
      `This link can be reused until ${date} (Paris time). You can close it yourself from that space.`,
    pasVous:
      'Was it not you? Do nothing: this link was sent to this address only, and it expires by itself.',
  },
  rappel: {
    texte:
      'Your guarantor link expires with the file. After that, you can find this deed, its proof and the lease from the “Find my deed” page, with the address at which you received your invitation.',
    lien: 'Find my deed',
  },
  lienExpire: {
    texte: 'Looking for a guarantee deed you have already signed?',
    lien: 'Find my deed',
  },
}
