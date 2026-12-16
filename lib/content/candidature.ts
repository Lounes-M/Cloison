/**
 * Le lien de candidature d’un logement (migration 0070).
 *
 * `agence` vouvoie l’agence ; `page` et `espace` tutoient le locataire.
 */
export const candidature = {
  agence: {
    titre: 'Lien de candidature',
    aide: 'Collez ce lien dans votre annonce. Le candidat qui l’utilise ouvre son dossier Cloison, qui rejoint directement ce logement et votre agence avec son accord. La page ne montre que le libellé, le loyer et le nom de l’agence.',
    nonVerifiee:
      'Le lien de candidature s’ouvre une fois votre agence vérifiée : le candidat doit savoir à qui il transmet son dossier.',
    ferme: 'Aucun lien ouvert pour ce logement.',
    champ: 'Lien à partager',
    ouvrir: 'Ouvrir un lien de candidature',
    renouveler: 'Changer de lien',
    renouvelerAide: 'Changer de lien rend l’ancien inutilisable.',
    fermer: 'Fermer le lien',
    archive: 'Le lien se ferme de lui-même quand le logement est archivé.',
    copier: 'Copier le lien',
    copie: 'Lien copié.',
    copieImpossible: 'La copie a échoué. Sélectionnez le lien et copiez-le à la main.',
    messageTitre: 'Message à envoyer aux candidats',
    messageAide:
      'Un texte prêt à coller dans votre annonce ou dans vos réponses aux candidats. Adaptez-le si besoin.',
    message: (libelle: string, lien: string) =>
      `Bonjour,\n\nPour candidater au logement « ${libelle} », créez votre dossier de location sur Cloison : ${lien}\n\nVous recevrez un lien par e-mail, sans compte ni mot de passe. Votre garant déposera ses justificatifs de son côté, et le dossier nous parviendra avec votre accord.\n\nBien cordialement`,
    copierMessage: 'Copier le message',
    messageCopie: 'Message copié.',
    messageCopieImpossible: 'La copie a échoué. Sélectionnez le message et copiez-le à la main.',
    qr: {
      titre: 'QR code et fiche de visite',
      aide: 'Le même lien, à scanner. Montrez ce code sur votre écran en fin de visite, ou imprimez la fiche pour la remettre au candidat ou l’afficher en vitrine.',
      alt: (libelle: string) => `QR code du lien de candidature du logement « ${libelle} »`,
      fiche: 'Télécharger la fiche de visite (PDF)',
      ficheAutre: 'Fiche en anglais (PDF)',
      image: 'Télécharger le QR code (PNG)',
      note: 'Les fiches déjà imprimées portent ce lien : elles cessent de fonctionner si vous le changez ou le fermez.',
      indisponible: 'Fiche indisponible pour ce logement.',
    },
  },
  /**
   * La fiche de visite : une page A4 que l’agence remet ou affiche. Elle parle
   * au candidat avec la voix de l’agence, qui le vouvoie.
   */
  fiche: {
    fichier: 'fiche-visite',
    fichierQr: 'qr-candidature',
    titreDocument: (libelle: string) => `Fiche de visite, ${libelle}`,
    surtitre: 'Dossier de location',
    titre: 'Candidatez à ce logement',
    proposePar: (agence: string) => `Proposé par ${agence}`,
    scanner: 'Scannez ce code avec l’appareil photo de votre téléphone.',
    etapesTitre: 'Ensuite',
    etapes: [
      'Ouvrez votre dossier avec votre adresse e-mail. Vous recevez un lien, sans compte ni mot de passe.',
      'Invitez votre garant. Il dépose ses justificatifs de son côté, dans un espace que vous ne voyez pas.',
      'Nous recevons le dossier pour ce logement, avec votre accord.',
    ],
    gratuit: 'Gratuit pour vous et pour votre garant.',
    adresse: 'Sans appareil photo, saisissez cette adresse :',
    pied: 'Cloison, le coffre à trois clés : le locataire, son garant et l’agence ont chacun leur espace. Vous ne voyez ni les pièces ni les revenus de votre garant.',
    edition: (jour: string) =>
      `Fiche éditée le ${jour}. Si le code ne fonctionne plus, demandez-nous le lien à jour.`,
  },
  description: {
    titre: 'Description du bien',
    aide: 'Ces informations s’affichent sur la page du lien de candidature. Toutes sont facultatives. Ne décrivez que le bien, jamais le propriétaire ni l’occupant actuel.',
    ville: 'Ville ou quartier',
    villeAide: 'Par exemple « Lyon 7e ». Évitez l’adresse exacte.',
    surface: 'Surface (m²)',
    pieces: 'Nombre de pièces',
    meuble: 'Ameublement',
    meubleInconnu: 'Non précisé',
    meubleOui: 'Meublé',
    meubleNon: 'Non meublé',
    disponible: 'Disponible à partir du',
    bouton: 'Enregistrer la description',
    envoi: 'Enregistrement…',
    succes: 'Description enregistrée.',
    erreurs: {
      ville: 'La ville doit faire au plus 80 caractères.',
      surface: 'La surface se donne en mètres carrés entiers, entre 5 et 1000.',
      pieces: 'Le nombre de pièces va de 1 à 20.',
      date: 'La date de disponibilité ne se lit pas.',
    },
  },
  page: {
    titre: 'Candidater pour ce logement',
    apercuTitre: (libelle: string, agence: string) => `${libelle}, avec ${agence}`,
    apercuTexte: (agence: string) =>
      `Crée ton dossier de location sur Cloison et transmets-le à ${agence} pour ce logement.`,
    etiquette: 'Candidature',
    loyer: 'Loyer de référence',
    sansLoyer: 'Non renseigné',
    agence: 'Agence',
    ville: 'Ville',
    surface: 'Surface',
    pieces: 'Pièces',
    meuble: 'Ameublement',
    meubleOui: 'Meublé',
    meubleNon: 'Non meublé',
    disponible: 'Disponible',
    disponibleDes: 'Dès maintenant',
    intro: (agence: string) =>
      `Crée ton dossier Cloison : il sera transmis à ${agence} pour ce logement, et à personne d’autre.`,
    accord: (agence: string) =>
      `J’autorise ${agence} à consulter les informations et les pièces de mon dossier pour ce logement. Ce rattachement est définitif.`,
    dejaTitre: 'Tu as déjà un dossier ?',
    dejaTexte:
      'Ouvre ton espace avec le lien reçu par e-mail, puis colle ce lien ou son code dans la section « Candidater à un logement ».',
    code: 'Code de candidature',
    rattache: 'Ton dossier a rejoint ce logement. Ouvre le lien reçu par e-mail pour le compléter.',
    nonRattache:
      'Ton dossier est ouvert, mais il n’a pas pu rejoindre ce logement. Depuis ton espace, colle le lien de l’annonce dans la section « Candidater à un logement ».',
    invalideTitre: 'Ce lien ne fonctionne plus',
    invalideTexte:
      'Le logement a peut-être été attribué, ou l’agence a changé de lien. Demande-lui le lien à jour, ou crée ton dossier sans agence : tu pourras le lui transmettre plus tard.',
    invalideBouton: 'Créer mon dossier',
  },
  espace: {
    titre: 'Candidater à un logement',
    aide: 'Colle le lien de candidature de l’annonce, ou seulement son code. Ton dossier rejoindra ce logement et son agence.',
    champ: 'Lien ou code de candidature',
    consentement:
      'J’autorise l’agence de ce logement à consulter les informations et les pièces de mon dossier. Ce rattachement est définitif.',
    bouton: 'Candidater',
    envoi: 'Envoi…',
    succes: (agence: string) => `Ton dossier est transmis à ${agence} pour ce logement.`,
    erreur:
      'Cette candidature n’a pas abouti. Vérifie le lien : il a peut-être été fermé, ou ton dossier est déjà suivi par une autre agence.',
    accord: 'Coche la case d’accord pour transmettre ton dossier.',
  },
  erreurs: {
    accord: 'Coche la case d’accord pour que ton dossier rejoigne ce logement.',
  },
} as const
