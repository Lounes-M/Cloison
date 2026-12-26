import type { Textes } from '@/lib/i18n'
import type { autreCandidature as Fr } from '../autre-candidature'
import { prixLocataire } from './tarifs'

const documents = (n: number) => (n === 1 ? `${n} document` : `${n} documents`)

export const autreCandidature: Textes<typeof Fr> = {
  locataire: {
    titre: 'My applications',
    aide: 'You can apply to another agency, or for another home, without starting over. Each application has its own file and its own progress: no agency sees the others.',
    aideRefus:
      'This application was declined, but your file is not lost: open a new application below, and your guarantor will be able to present the documents they have already uploaded.',
    apresRefus: 'Apply elsewhere without starting over',
    listeTitre: 'Your applications',
    courante: 'You are here',
    sansAgence: 'No agency',
    ouverteLe: (date) => `Opened on ${date}`,
    ouvrir: 'Open',
    couverte: 'Nothing to pay for this application: the payment for your search already covers it.',
    plafond:
      'You have five applications in progress: that is the maximum. You will be able to open another one as soon as one of them is declined, signed or has expired.',
    nouvelle: {
      titre: 'New application',
      champ: 'Application link from the listing, or the agency’s email domain',
      aide: 'Paste the application link the agency put in its listing. Without a link, enter its exact email domain, or its full address if it uses an address such as Gmail or Outlook. The agency must be verified on Cloison.',
      tarifRegle: 'Your search is already paid for: this application costs you nothing more.',
      tarifARegler: `With the application link from a listing, it is free. If you name the agency yourself, you pay ${prixLocataire} once: that payment then covers all your applications.`,
      garant: (adresse) =>
        `Your guarantor (${adresse}) will receive a request: to present to this agency the file they have already put together. They accept in one step, and nothing is copied without their consent.`,
      garantApresReglement: (adresse) =>
        `Your guarantor (${adresse}) will be able to present to this agency the file they have already put together, in one step and with their consent. Their request is sent as soon as the application opens with an application link, and after your payment if you name the agency yourself.`,
      consentement:
        'I allow this agency to view the information and documents of this new application. This link to the agency is permanent.',
      bouton: 'Open this application',
      envoi: 'Opening…',
    },
    erreurs: {
      cible: 'Paste the application link from the listing, or enter the agency’s email domain.',
      accord: 'Tick the consent box to open this application.',
      agence:
        'No verified agency matches. Check its domain, or ask it for its application link. If it is not on Cloison yet, open a new file from the home page to invite it.',
      deja: 'You already have an application in progress for this home.',
      debit: 'Too many files opened from this connection. Try again in an hour.',
      echec:
        'The application could not be opened. Check the link or the domain, then try again in a moment.',
      bascule:
        'This application cannot be opened from here for now. Use the link you received by email for it.',
    },
    messages: {
      ouverte: (agence) =>
        `Your new application to ${agence} is open, and you are now in its file. Its link has just been sent to your email address.`,
      ouverteSansNom:
        'Your new application is open, and you are now in its file. Its link has just been sent to your email address.',
      demandePartie: (garant) =>
        `${garant} has received your request by email: to present their file to this agency.`,
      reglerDabord:
        'Pay for this application below: you will then be able to ask your guarantor to present their file here.',
      garantADesigner: 'You still need to name your guarantor, further down.',
      parCourriel:
        'Your new application is open. Its link has just been sent to your email address: open it to get to the application.',
    },
    presentation: {
      demandee: {
        texte: (garant, agence, date) =>
          `On ${date}, you asked ${garant} to present their file to ${agence}. They answer from their space, in one step. If they accept, their documents are copied into this application: they have nothing to upload again.`,
        sansGarant: (agence, date) =>
          `On ${date}, you asked your guarantor to present their file to ${agence}. They answer from their space, in one step.`,
        renvoyer: 'Send the request again',
        autre: 'Choose another guarantor',
        autreAide:
          'Sending the request again gives them a new link, which replaces the previous one. Choosing another guarantor withdraws the request.',
      },
      acceptee: (agence, date) =>
        `On ${date}, your guarantor agreed to present their file to ${agence}. Their documents are copied into this application. As always, you do not see them.`,
      refusee:
        'Your guarantor preferred not to present their file to this agency. Nothing was copied. You can name someone else below.',
      proposer: {
        texte: (garant) =>
          `${garant} has already put their file together for another of your applications. Ask them to present it here: they accept in one step, with nothing to upload again.`,
        bouton: 'Ask them to present their file',
        ou: 'Or name someone else:',
      },
      messages: {
        demandee: 'The request has been sent to your guarantor.',
        retiree: 'The request is withdrawn. You can name another guarantor.',
        limite: 'Too many requests sent. Try again in a quarter of an hour.',
        indisponible:
          'This request is no longer possible. Reload the page to see where your application stands.',
      },
    },
  },
  garant: {
    titre: (n) => (n > 1 ? 'Requests are waiting for you' : 'A request is waiting for you'),
    demande: (locataire, agence) =>
      `${locataire} is also applying to ${agence} and asks you to present your guarantor file there.`,
    logement: (libelle) => `Home concerned: ${libelle}.`,
    effet: (n) =>
      n > 0
        ? `If you accept, your ${documents(n)} ${n === 1 ? 'is' : 'are'} copied into this new application and encrypted under its own key. You have nothing to upload again.`
        : 'You have no document to copy yet: if you accept, you will upload them in the new application.',
    limites:
      'Only your documents are copied. Your declaration and your written statement are specific to each lease: you will complete them again in the new application. This agency will have its own access log and its own watermark. The application you are looking at does not change.',
    consentement: (agence) =>
      `By accepting, I authorise the copy of my documents into this application and their review by ${agence}. These documents concern me and are still up to date.`,
    accepter: (agence) => `Present my file to ${agence}`,
    refuser: 'Decline',
    refuserAide:
      'If you decline, nothing is copied. The tenant is told that you declined, with no other detail, and can name another guarantor.',
    envoi: 'One moment…',
    copie: {
      titre: 'Copying your documents',
      avancement: (faites, total) => `${faites} of ${documents(total)} copied.`,
      patience: 'Keep this page open: the copy continues one document at a time.',
      continuer: 'Continue the copy',
      reprise: (agence, n) =>
        `You agreed to present your file to ${agence}. ${documents(n)} ${n === 1 ? 'is' : 'are'} still to be copied.`,
      terminer: (agence) =>
        `You agreed to present your file to ${agence}. All that remains is to open the new application.`,
      reprendre: 'Resume the copy',
      ouvrir: 'Open the new application',
    },
    reponses: {
      titre: 'Your answers',
      acceptee: (agence, date, n) =>
        `File presented to ${agence} on ${date}: ${documents(n)} copied.`,
      refusee: (agence, date) => `Request for ${agence} declined on ${date}.`,
    },
    messages: {
      refusee: 'Your refusal is recorded. Nothing was copied.',
      indisponible:
        'This request is no longer available: the application may have been closed, or the tenant has withdrawn the request.',
      erreur: 'Your answer could not be recorded. Try again in a moment.',
    },
    recue: {
      faite: (agence, n) =>
        `Your file is presented to ${agence}: ${documents(n)} ${n === 1 ? 'has' : 'have'} been copied into this application. You still need to declare your commitment for this lease here.`,
      partielle: (agence, n, echecs) =>
        `Your file is presented to ${agence}: ${documents(n)} ${n === 1 ? 'has' : 'have'} been copied, and ${documents(echecs)} could not be. Upload the missing ${echecs === 1 ? 'one' : 'ones'} below.`,
      vide: (agence) =>
        `You agreed to present your file to ${agence}. There was no document to copy: upload them below.`,
      origine: (reference) =>
        `Your documents come from your application ${reference}. Each copy is independent: removing one here does not remove it there.`,
      origineDisparue:
        'Your documents were copied from another of your applications. Each copy is independent.',
      retour:
        'Your original application stays open in this browser: the “My guarantor file” button at the top of the page takes you back to it.',
      attendue: (agence: string) =>
        `The tenant has asked you to present to ${agence} the file you already put together for another application. To answer, open that other application with the link you received with their request: you will have nothing to upload again. You can also upload your documents here.`,
      enCours: (agence: string) =>
        `You agreed to present your file to ${agence}, but the copy of your documents is not finished. Resume it from your original application: open it with the link you received with the request.`,
    },
  },
}
