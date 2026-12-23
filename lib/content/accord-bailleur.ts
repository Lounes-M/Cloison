/**
 * L’accord du bailleur par lien (migration 0117).
 *
 * Trois lecteurs : le collaborateur de l’agence, dans la fiche du dossier ; le
 * bailleur, dans le courriel puis sur sa page ; et de nouveau l’agence, quand
 * elle relit la reponse. Tous sont vouvoyes.
 *
 * Deux regles. La page du bailleur ne dit jamais pourquoi un lien ne s’ouvre
 * plus. Et aucun texte ne presente la reponse comme une signature : c’est une
 * reponse donnee depuis un lien envoye a une adresse, et les ecrans le disent.
 */
export const accordBailleur = {
  agence: {
    titre: 'Accord du bailleur',
    aide: 'Envoyez au bailleur un lien vers la synthèse de ce dossier. Il y répond en ligne : il accepte le candidat, ou il demande à en parler avec vous. Le lien vaut sept jours au plus, sans dépasser la durée du dossier. Il ne montre aucun justificatif ni aucun montant de revenu.',
    demonstration:
      'Un dossier de démonstration ne fait partir aucun lien : ce courriel irait à une vraie personne.',
    indisponible: 'Les liens envoyés au bailleur sont momentanément indisponibles.',
    envoi: {
      adresse: 'Adresse e-mail du bailleur',
      adresseAide:
        'Cloison lui écrit directement et le lien ne passe pas par vous : c’est ce qui donne sa valeur à la réponse. L’adresse n’est pas conservée.',
      langue: 'Langue du message',
      langues: { fr: 'Français', en: 'Anglais' },
      bouton: 'Envoyer le lien au bailleur',
      enCours: 'Envoi…',
      succes: (adresse: string) =>
        `Le lien est parti à ${adresse}. La réponse du bailleur s’affichera ici, et un courriel vous l’annoncera selon vos préférences de notification.`,
    },
    erreurs: {
      adresse: 'Indiquez une adresse e-mail valide.',
      interdite:
        'Cette adresse ne peut pas recevoir le lien : c’est celle de votre agence, du locataire ou du garant. Indiquez celle du bailleur.',
      refus:
        'Le lien n’a pas pu être envoyé : ce dossier n’est plus à un stade où l’avis du bailleur se demande.',
      plafonds: {
        ouverts:
          'Trois liens sont déjà ouverts pour ce dossier. Retirez-en un pour en envoyer un autre.',
        dossier: 'Dix liens ont déjà été envoyés pour ce dossier : c’est le maximum.',
        agence: 'Votre agence a atteint la limite de quarante envois par jour. Réessayez demain.',
      } as Record<string, string>,
      echec: 'Le lien n’a pas pu être envoyé. Réessayez dans un instant.',
      retrait: 'Le lien n’a pas pu être retiré. Rechargez la page.',
    },
    fermes: {
      ferme: 'Ce dossier n’est pas à un stade où l’avis du bailleur se demande.',
      plafond:
        'La limite d’envois est atteinte. Retirez un lien encore ouvert pour en envoyer un autre, ou réessayez demain.',
    },
    liste: 'Liens envoyés',
    envoye: (date: string, adresse: string) => `Envoyé le ${date} à ${adresse}`,
    par: (auteur: string) => `par ${auteur}`,
    etats: {
      ouvert: (date: string) => `Lien valable jusqu’au ${date}`,
      expire: (date: string) => `Lien expiré le ${date}`,
      retire: (date: string) => `Lien retiré le ${date}`,
      ferme: () => 'Lien fermé : le dossier n’attend plus de réponse',
    },
    jamaisOuvert: 'Le bailleur n’a pas encore affiché la synthèse.',
    ouvert: (date: string, fois: number) =>
      fois > 1
        ? `Synthèse affichée ${fois} fois par le bailleur, la première le ${date}.`
        : `Synthèse affichée par le bailleur le ${date}.`,
    discussion: (date: string) => `Le bailleur souhaite en parler avec vous. Réponse du ${date}.`,
    accepte: (date: string) => `Le bailleur a accepté ce candidat le ${date}.`,
    change:
      'Le dossier a changé depuis cet accord : le loyer, le garant, son ratio ou son engagement ne sont plus ceux que le bailleur a vus. Envoyez-lui un nouveau lien si son accord doit porter sur le dossier actuel.',
    nature:
      'Une réponse est donnée depuis le lien envoyé à l’adresse indiquée. Ce n’est pas une signature.',
    retirer: 'Retirer le lien',
    retraitEnCours: 'Retrait…',
    retireSucces: 'Le lien est retiré : il ne s’ouvre plus.',
  },
  courriel: {
    sujet: (agence: string) => `${agence} vous présente une candidature`,
    titre: 'Une candidature attend votre avis',
    paragraphes: (agence: string, logement: string | null) => [
      logement
        ? `${agence} vous présente la synthèse d’une candidature pour le logement « ${logement} ».`
        : `${agence} vous présente la synthèse d’une candidature pour votre logement.`,
      'Vous y lisez qui candidate, qui se porte garant et pour quel engagement, et où en est la vérification du dossier. Vous répondez en ligne : vous acceptez le candidat, ou vous demandez à en parler avec l’agence.',
    ],
    bouton: 'Ouvrir la synthèse',
    notes: (date: string) => [
      `Ce lien vous est personnel et vaut jusqu’au ${date}. Ne le transférez pas.`,
      'Pour toute question, répondez à ce message : votre réponse arrive à l’agence.',
    ],
    pourquoi: (agence: string) =>
      `Vous recevez ce message parce que ${agence} a indiqué cette adresse comme celle du bailleur de ce logement. Si ce n’est pas vous, n’ouvrez pas le lien et prévenez l’agence, qui le retirera.`,
  },
  bailleur: {
    etiquette: 'Bailleur',
    porte: {
      titre: (agence: string) => `${agence} vous présente une candidature`,
      texte: (logement: string | null) =>
        logement
          ? `Cette page vous donne la synthèse d’un dossier de candidature pour le logement « ${logement} ».`
          : 'Cette page vous donne la synthèse d’un dossier de candidature pour votre logement.',
      contenu:
        'Vous y lirez le nom du candidat et de son garant, le loyer, la solvabilité du garant rapportée au loyer et l’état de la vérification du dossier. Aucun justificatif ni aucun montant de revenu n’y figure.',
      trace:
        'Chaque affichage de la synthèse est inscrit à l’historique du dossier, que le garant peut consulter. La synthèse reste affichée trente minutes.',
      bouton: 'Afficher la synthèse',
      reference: 'Référence du dossier',
      validite: (date: string) => `Ce lien vaut jusqu’au ${date}.`,
      epuise: 'Ce lien a été ouvert trop de fois. Demandez-en un nouveau à votre agence.',
      echec: 'La synthèse n’a pas pu être affichée. Réessayez dans un instant.',
      dejaAccepte: (date: string) => `Vous avez accepté ce candidat le ${date}.`,
      dejaDiscussion: (date: string) =>
        `Vous avez demandé à en parler avec l’agence le ${date}. Vous pouvez encore donner votre accord.`,
    },
    synthese: {
      sousTitre: (agence: string, date: string) =>
        `Présentée par ${agence}. Dossier tel qu’il est le ${date}.`,
      sousTitreAcceptee: (agence: string) =>
        `Présentée par ${agence}. Dossier tel que vous l’avez accepté.`,
      pied: 'Cette page ne contient aucun justificatif. Les pièces du garant restent chiffrées dans le coffre de Cloison et ne sont consultées que par l’agence.',
    },
    reponse: {
      titre: 'Votre réponse',
      aide: 'Votre réponse est transmise à l’agence, avec sa date. Ce n’est ni une signature ni un bail : l’agence poursuit la location avec vous.',
      lu: 'J’ai lu la synthèse ci-dessus.',
      accepter: 'J’accepte ce candidat',
      discuter: 'Je souhaite en parler avec l’agence',
      enCours: 'Envoi…',
      definitif: 'Un accord ne se retire pas ici : pour revenir dessus, contactez votre agence.',
      discrimination:
        'Le choix d’un locataire ne peut reposer sur aucun motif discriminatoire (article 1er de la loi du 6 juillet 1989).',
      accepte: (date: string) =>
        `Vous avez accepté ce candidat le ${date}. Votre agence en est informée.`,
      discussion: (date: string) =>
        `Vous avez demandé à en parler le ${date}. Votre agence est prévenue et vous recontacte. Vous pouvez donner votre accord ici ensuite.`,
      erreurs: {
        change:
          'Le dossier a changé depuis l’affichage de cette page. Relisez la synthèse ci-dessus avant de répondre.',
        relire: 'L’affichage a expiré. Affichez de nouveau la synthèse avant de répondre.',
        lu: 'Cochez la case pour confirmer que vous avez lu la synthèse.',
        echec: 'Votre réponse n’a pas pu être enregistrée. Réessayez dans un instant.',
      },
    },
    confidentialite: {
      texte:
        'Cloison traite l’adresse e-mail que votre agence a indiquée pour vous écrire, puis la date de vos consultations et votre réponse, pour les transmettre à l’agence. L’adresse n’est pas conservée après l’envoi ; le reste est effacé avec le dossier, trois mois au plus après son ouverture.',
      lien: 'Lire la politique de confidentialité',
    },
    invalide: {
      titre: 'Ce lien ne s’ouvre plus',
      texte:
        'Il a expiré, il a été retiré, ou le dossier n’attend plus de réponse. Si vous souhaitez encore répondre, demandez un nouveau lien à votre agence.',
    },
    indisponible: {
      titre: 'Cette page est momentanément indisponible',
      texte:
        'Votre lien reste valable. Rouvrez-le dans un instant, depuis le courriel de votre agence.',
    },
  },
}
