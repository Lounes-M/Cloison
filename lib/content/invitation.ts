/**
 * Inviter mon agence (migration 0114).
 *
 * `locataire` tutoie le locataire. `page` et `opposition` vouvoient celui qui
 * ouvre le lien : une agence, ou un bailleur qui loue sans elle.
 * `courrielInvitation` n’existe qu’en francais : il part a une agence qui n’a
 * pas encore de compte, donc pas de langue preferee.
 */
import { prixActe } from './tarifs'

export const invitation = {
  locataire: {
    /** Apres un rattachement qui n’a trouve aucune agence verifiee. */
    proposer: {
      titre: 'Cette agence n’est pas encore sur Cloison',
      texte: (designation: string) =>
        `Aucune agence vérifiée ne correspond à ${designation}. Tu peux l’inviter : ton dossier lui sera rattaché dès qu’elle sera inscrite et vérifiée, sans rien refaire de ton côté.`,
      limites:
        'La vérification d’une agence prend jusqu’à 48 heures après son inscription. D’ici là, rien de ton dossier ne lui est visible.',
      remplace: 'Cette invitation remplacera celle qui est en cours.',
      consentement:
        'J’autorise cette agence à consulter les informations et les pièces du dossier dès que Cloison l’aura vérifiée. Je peux retirer l’invitation tant que le dossier ne lui est pas rattaché.',
      bouton: 'Inviter mon agence',
      envoi: 'Invitation…',
    },
    enCours: {
      titre: 'Ton agence est invitée',
      texte: (cle: string, date: string) =>
        `Tu as invité ${cle} le ${date}. Dès qu’elle sera inscrite et vérifiée sur Cloison, ton dossier lui sera rattaché et tu recevras un e-mail.`,
      delai:
        'La vérification prend jusqu’à 48 heures après son inscription. D’ici là, rien de ton dossier ne lui est visible.',
      lienTitre: 'Le lien à lui transmettre',
      lienAide:
        'Joins ce lien à ta candidature, ou envoie-le à ton agence. Il ne montre rien de ton dossier : il lui explique comment le recevoir.',
      lienChamp: 'Lien d’invitation',
      copier: 'Copier le lien',
      copie: 'Lien copié.',
      copieImpossible: 'La copie a échoué. Sélectionne le lien et copie-le à la main.',
      courrielTitre: 'Cloison peut lui écrire une fois',
      courrielTitreParti: 'L’e-mail de Cloison',
      courrielAide:
        'Un seul e-mail, sans relance. Il donne ton adresse e-mail, pour que l’agence sache qui l’invite.',
      courrielChamp: (domaine: string) => `Adresse e-mail de l’agence, en @${domaine}`,
      courrielIndependante: (adresse: string) => `L’e-mail partira à ${adresse}.`,
      courrielBouton: 'Demander à Cloison de lui écrire',
      courrielEnvoi: 'Envoi…',
      courrielParti: (date: string) =>
        `Cloison lui a écrit le ${date}. Il n’y aura pas de relance : pense à lui transmettre le lien toi-même.`,
      retirerAide:
        'Tu peux retirer cette invitation tant que ton dossier n’est pas rattaché. Le lien cessera alors de fonctionner.',
      retirer: 'Retirer l’invitation',
      retrait: 'Retrait…',
    },
    messages: {
      invitee: 'Ton agence est invitée. Le lien à lui transmettre est plus haut sur cette page.',
      rattache: (agence: string) =>
        `${agence} vient d’être vérifiée sur Cloison : ton dossier lui est rattaché.`,
      designation:
        'Indique le domaine e-mail de ton agence, ou son adresse complète si elle utilise une adresse comme Gmail ou Orange.',
      accord: 'Coche la case pour inviter ton agence.',
      indisponible: 'Ce dossier ne peut plus inviter d’agence.',
      envoye: 'L’e-mail est parti. Cloison ne lui écrira pas une seconde fois.',
      deja: 'Cloison lui a déjà écrit pour cette invitation.',
      opposition:
        'Cette adresse a demandé à ne plus recevoir d’invitation de Cloison. Transmets-lui le lien toi-même.',
      plafond:
        'Cloison ne peut pas lui écrire pour l’instant : cette agence a déjà reçu une invitation récemment, ou la limite du jour est atteinte. Transmets-lui le lien toi-même.',
      adresse: (domaine: string) => `L’adresse doit être celle de l’agence, en @${domaine}.`,
      absente: 'Cette invitation n’est plus en cours.',
      retiree: 'L’invitation est retirée.',
      debit: 'Trop de demandes. Réessaie dans un quart d’heure.',
      erreur: 'Cette opération n’a pas abouti. Réessaie dans un instant.',
    },
  },
  /** La page du lien : ce que lit l’agence invitee, ou le bailleur qui a recu le lien. */
  page: {
    metaTitre: 'Invitation sur Cloison',
    metaTexte:
      'Un candidat à la location souhaite transmettre le dossier de son garant à votre agence par Cloison.',
    etiquette: 'Invitation',
    titre: 'Un candidat vous attend sur Cloison',
    intro: (cle: string) =>
      `Un candidat à la location a préparé le dossier de son garant sur Cloison. Il souhaite le transmettre à l’agence ${cle}.`,
    introIndependante: (cle: string) =>
      `Un candidat à la location a préparé le dossier de son garant sur Cloison. Il souhaite le transmettre à l’agence qui utilise l’adresse ${cle}.`,
    rien: 'Cette page ne montre rien de ce dossier. Rien n’est transmis tant que l’agence n’est pas vérifiée.',
    etapesTitre: 'Pour recevoir ce dossier',
    etapes: (cle: string, independante: boolean) => [
      {
        titre: 'Créez le compte de votre agence',
        texte: independante
          ? `Avec l’adresse ${cle} : c’est celle que le candidat a désignée.`
          : `Avec une adresse e-mail en @${cle} : c’est le domaine que le candidat a désigné.`,
      },
      {
        titre: 'Cloison vérifie votre agence',
        texte:
          'Votre SIREN et votre carte professionnelle sont contrôlés. Comptez jusqu’à 48 heures.',
      },
      {
        titre: 'Le dossier vous est rattaché',
        texte: `Automatiquement, dès la vérification. L’inscription et la consultation sont gratuites : vous ne payez que l’acte de cautionnement signé et archivé, ${prixActe}.`,
      },
    ],
    bouton: 'Créer le compte de mon agence',
    decouvrir: 'Découvrir Cloison pour les agences',
    bailleur: {
      titre: 'Vous louez sans agence ?',
      texte:
        'Cloison n’est ouvert qu’aux agences pour l’instant. Dites-le d’un geste : nous comptons ces demandes pour décider d’ouvrir le service aux bailleurs particuliers. Rien n’est enregistré sur vous.',
      bouton: 'Je suis bailleur particulier',
      envoi: 'Envoi…',
      merci:
        'C’est noté, merci. Cloison n’est pas encore ouvert aux bailleurs particuliers : le candidat peut vous transmettre son dossier par un autre moyen.',
      erreur: 'Cela n’a pas pu être noté. Réessayez dans un moment.',
    },
    terminee: {
      titre: 'Cette invitation n’est plus en cours',
      texte:
        'Le candidat l’a retirée, son dossier a rejoint une agence, ou il est arrivé à échéance. Aucune démarche n’est attendue de vous.',
    },
  },
  /** Le refus de toute nouvelle invitation, depuis le lien du courriel. */
  opposition: {
    metaTitre: 'Ne plus recevoir d’invitation',
    etiquette: 'Invitation',
    titre: 'Ne plus recevoir d’invitation',
    texte:
      'Cloison vous a écrit parce qu’un candidat à la location a donné votre adresse comme celle de son agence. En confirmant, plus aucune invitation ne lui sera envoyée, quel que soit le candidat.',
    garde:
      'Cloison ne garde de cette adresse qu’une empreinte, qui ne sert qu’à ne plus lui écrire.',
    bouton: 'Ne plus recevoir d’invitation',
    envoi: 'Enregistrement…',
    fait: 'C’est enregistré. Cloison n’enverra plus d’invitation à cette adresse.',
    erreur: 'Votre demande n’a pas pu être enregistrée. Réessayez dans un moment.',
    invalide: {
      titre: 'Ce lien n’est pas valide',
      texte: (adresse: string) =>
        `Il est incomplet, ou trop ancien. Pour ne plus recevoir d’invitation, écrivez à ${adresse} depuis l’adresse concernée.`,
    },
  },
} as const

/** Le seul courriel que Cloison ecrit a une agence invitee. */
export const courrielInvitation = {
  sujet: 'Un candidat à la location vous invite sur Cloison',
  titre: 'Un candidat souhaite vous transmettre le dossier de son garant',
  paragraphes: (locataire: string, cle: string, independante: boolean) => [
    `Un candidat à la location, joignable à l’adresse ${locataire}, a préparé le dossier de son garant sur Cloison et vous a désigné comme son agence. Il nous a demandé de vous écrire. C’est le seul message que vous recevrez pour cette invitation.`,
    'Cloison est un coffre pour le cautionnement locatif. Le garant y dépose ses justificatifs, votre agence les consulte sans les recevoir par e-mail, et l’acte de cautionnement se signe en ligne. L’inscription et la consultation sont gratuites.',
    independante
      ? 'Rien de ce dossier ne vous est accessible pour l’instant. Il sera rattaché à votre agence dès qu’elle sera inscrite avec cette adresse et vérifiée par Cloison, ce qui prend jusqu’à 48 heures.'
      : `Rien de ce dossier ne vous est accessible pour l’instant. Il sera rattaché à votre agence dès qu’elle sera inscrite avec une adresse en @${cle} et vérifiée par Cloison, ce qui prend jusqu’à 48 heures.`,
  ],
  bouton: 'Voir l’invitation',
  pourquoi:
    'Vous recevez ce message parce qu’un candidat à la location a donné cette adresse comme celle de son agence. Cloison ne s’en sert pour rien d’autre et ne vous relancera pas.',
  opposition: 'Ne plus recevoir d’invitation de Cloison à cette adresse',
} as const
