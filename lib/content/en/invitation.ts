import type { Textes } from '@/lib/i18n'
import type { invitation as Fr } from '../invitation'
import { prixActe } from './tarifs'

export const invitation: Textes<typeof Fr> = {
  locataire: {
    proposer: {
      titre: 'This agency is not on Cloison yet',
      texte: (designation) =>
        `No verified agency matches ${designation}. You can invite it: your file will be linked to it as soon as it has signed up and been verified, with nothing to redo on your side.`,
      limites:
        'Verifying an agency takes up to 48 hours after it signs up. Until then, nothing in your file is visible to it.',
      remplace: 'This invitation will replace the one in progress.',
      consentement:
        'I authorise this agency to review the information and documents of the file as soon as Cloison has verified it. I can withdraw the invitation as long as the file is not linked to it.',
      bouton: 'Invite my agency',
      envoi: 'Inviting…',
    },
    enCours: {
      titre: 'Your agency is invited',
      texte: (cle, date) =>
        `You invited ${cle} on ${date}. As soon as it has signed up and been verified on Cloison, your file will be linked to it and you will receive an email.`,
      delai:
        'Verification takes up to 48 hours after it signs up. Until then, nothing in your file is visible to it.',
      lienTitre: 'The link to pass on',
      lienAide:
        'Attach this link to your application, or send it to your agency. It shows nothing from your file: it explains how to receive it.',
      lienChamp: 'Invitation link',
      copier: 'Copy the link',
      copie: 'Link copied.',
      copieImpossible: 'Copying failed. Select the link and copy it by hand.',
      courrielTitre: 'Cloison can write to it once',
      courrielTitreParti: 'Cloison’s email',
      courrielAide:
        'A single email, with no reminder. It gives your email address, so the agency knows who is inviting it.',
      courrielChamp: (domaine) => `The agency’s email address, at @${domaine}`,
      courrielIndependante: (adresse) => `The email will go to ${adresse}.`,
      courrielBouton: 'Ask Cloison to write to it',
      courrielEnvoi: 'Sending…',
      courrielParti: (date) =>
        `Cloison wrote to it on ${date}. There will be no reminder: remember to pass the link on yourself.`,
      retirerAide:
        'You can withdraw this invitation as long as your file is not linked. The link will then stop working.',
      retirer: 'Withdraw the invitation',
      retrait: 'Withdrawing…',
    },
    messages: {
      invitee: 'Your agency is invited. The link to pass on is further up this page.',
      rattache: (agence) =>
        `${agence} has just been verified on Cloison: your file is linked to it.`,
      designation:
        'Enter your agency’s email domain, or its full address if it uses an address such as Gmail or Orange.',
      accord: 'Tick the box to invite your agency.',
      indisponible: 'This file can no longer invite an agency.',
      envoye: 'The email has been sent. Cloison will not write to it a second time.',
      deja: 'Cloison has already written to it for this invitation.',
      opposition:
        'This address has asked not to receive invitations from Cloison any more. Pass the link on yourself.',
      plafond:
        'Cloison cannot write to it right now: this agency has already received an invitation recently, or today’s limit has been reached. Pass the link on yourself.',
      adresse: (domaine) => `The address must be the agency’s, at @${domaine}.`,
      absente: 'This invitation is no longer in progress.',
      retiree: 'The invitation has been withdrawn.',
      debit: 'Too many requests. Try again in a quarter of an hour.',
      erreur: 'This did not go through. Try again in a moment.',
    },
  },
  page: {
    metaTitre: 'Invitation on Cloison',
    metaTexte:
      'A rental applicant would like to send their guarantor’s file to your agency through Cloison.',
    etiquette: 'Invitation',
    titre: 'An applicant is waiting for you on Cloison',
    intro: (cle) =>
      `A rental applicant has prepared their guarantor’s file on Cloison. They would like to send it to the agency ${cle}.`,
    introIndependante: (cle) =>
      `A rental applicant has prepared their guarantor’s file on Cloison. They would like to send it to the agency that uses the address ${cle}.`,
    rien: 'This page shows nothing from that file. Nothing is sent until the agency has been verified.',
    etapesTitre: 'To receive this file',
    etapes: (cle, independante) => [
      {
        titre: 'Create your agency’s account',
        texte: independante
          ? `With the address ${cle}: it is the one the applicant named.`
          : `With an email address at @${cle}: it is the domain the applicant named.`,
      },
      {
        titre: 'Cloison verifies your agency',
        texte: 'Your SIREN number and your professional licence are checked. Allow up to 48 hours.',
      },
      {
        titre: 'The file is linked to you',
        texte: `Automatically, as soon as you are verified. Signing up and reviewing are free: you only pay for the signed and archived guarantee deed, ${prixActe}.`,
      },
    ],
    bouton: 'Create my agency’s account',
    decouvrir: 'Discover Cloison for agencies',
    bailleur: {
      titre: 'Letting without an agency?',
      texte:
        'Cloison is only open to agencies for now. Tell us in one click: we count these requests to decide whether to open the service to private landlords. Nothing is recorded about you.',
      bouton: 'I am a private landlord',
      envoi: 'Sending…',
      merci:
        'Noted, thank you. Cloison is not open to private landlords yet: the applicant can send you their file another way.',
      erreur: 'This could not be noted. Try again in a moment.',
    },
    terminee: {
      titre: 'This invitation is no longer in progress',
      texte:
        'The applicant withdrew it, their file joined an agency, or it reached its end date. Nothing is expected from you.',
    },
  },
  opposition: {
    metaTitre: 'Stop receiving invitations',
    etiquette: 'Invitation',
    titre: 'Stop receiving invitations',
    texte:
      'Cloison wrote to you because a rental applicant gave your address as their agency’s. By confirming, no further invitation will be sent to it, whoever the applicant.',
    garde: 'Cloison keeps only a fingerprint of this address, used solely to stop writing to it.',
    bouton: 'Stop receiving invitations',
    envoi: 'Saving…',
    fait: 'Saved. Cloison will not send any more invitations to this address.',
    erreur: 'Your request could not be saved. Try again in a moment.',
    invalide: {
      titre: 'This link is not valid',
      texte: (adresse) =>
        `It is incomplete, or too old. To stop receiving invitations, write to ${adresse} from the address concerned.`,
    },
  },
}
