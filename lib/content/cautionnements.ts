const pluriel = (n: number, un: string, plusieurs: string) => (n > 1 ? plusieurs : un)

export const cautionnements = {
  titre: 'Cautionnements',
  etiquette: 'Registre',
  // L'entree de navigation, courte a dessein : au-dela de la longueur
  // d'« Archives », qu'elle remplace, l'en-tete de l'espace passe sur deux
  // lignes a partir de 1 440 px de large.
  lien: 'Actes',
  intro:
    'Chaque acte signé avec Cloison, avec ce qu’il dit du locataire, du logement et de l’engagement du garant. Ces informations sont conservées chiffrées avec l’acte, et effacées avec lui.',
  indisponible: 'Le registre n’est pas encore disponible. Réessayez dans quelques minutes.',
  archives: 'Voir les archives et leur durée de conservation',
  depuisArchives: 'Ouvrir le registre des cautionnements',
  filtres: {
    titre: 'Afficher',
    en_cours: 'En cours',
    fin_proche: 'Fin dans les 90 jours',
    termines: 'Terminés',
    tous: 'Tous',
  },
  recherche: {
    libelle: 'Rechercher un locataire, un garant ou un logement',
    bouton: 'Rechercher',
    effacer: 'Effacer la recherche',
    enCours: 'Recherche…',
    court: 'Saisissez au moins deux caractères.',
    erreur: 'La recherche a échoué. Réessayez dans un instant.',
    resultats: (n: number, q: string) =>
      `${n} ${pluriel(n, 'cautionnement correspond', 'cautionnements correspondent')} à « ${q} ».`,
    aucun: (q: string) => `Aucun cautionnement ne correspond à « ${q} ».`,
    tronquee: 'Seuls les 50 premiers résultats sont affichés. Précisez votre recherche.',
    limite: 'La recherche porte sur les 1 000 actes les plus récents.',
  },
  aucun: {
    en_cours: 'Aucun cautionnement en cours.',
    fin_proche: 'Aucun cautionnement ne prend fin dans les 90 jours.',
    termines: 'Aucun cautionnement terminé.',
    tous: 'Aucun cautionnement pour l’instant.',
  },
  aucunAide:
    'Un cautionnement apparaît ici dès que son acte est signé et archivé, et y reste aussi longtemps que l’acte est conservé.',
  suite: 'Page suivante',
  ligne: {
    locataire: 'Locataire',
    logement: 'Logement',
    garant: 'Garant',
    engagement: 'Engagement',
    duree: 'Durée',
    bien: 'Bien dans Cloison',
    solidaire: 'Caution solidaire',
    simple: 'Caution simple',
    couvre: { loyer: 'loyers', loyer_charges: 'loyers et charges' },
    plafond: (montant: string) => `plafond de ${montant}`,
    jusquAu: (date: string) => `Jusqu’au ${date}`,
    indeterminee: 'Durée indéterminée',
    inconnue: 'Durée non enregistrée : consultez l’acte',
    nonConserve: 'Non conservé pour cet acte : consultez le PDF',
    illisible: 'Les informations de cet acte ne peuvent pas être affichées pour le moment.',
    selonDossier:
      'D’après le dossier et votre saisie au dépôt du PDF. Cloison n’a pas lu ce PDF : seul l’acte fait foi.',
    selonActe: 'Tel que l’acte l’énonce.',
    signeLe: (date: string) => `Signé le ${date}`,
    suivi: 'Ouvrir le suivi de l’acte',
    test: 'Environnement de test : cet acte n’engage personne.',
    renouvelle: 'Cet acte renouvelle un cautionnement précédent',
    renouvelePar: 'Renouvelé par un nouvel acte',
    renouvellementEnCours: 'Renouvellement en cours',
    voirPrecedent: 'Voir l’acte précédent',
    voirSuivant: 'Voir le nouvel acte',
    voirDossier: 'Ouvrir le dossier de renouvellement',
  },
  etats: {
    en_cours: 'En cours',
    fin_proche: (jours: number) =>
      jours <= 0
        ? 'Prend fin aujourd’hui'
        : jours === 1
          ? 'Prend fin demain'
          : `Fin dans ${jours} jours`,
    termine: 'Terminé',
  },
  motifs: {
    echeance: 'Échéance de l’engagement',
    resiliation: 'Résiliation par le garant',
    fin_bail: 'Fin du bail',
    fin_solidarite: 'Fin de la solidarité du colocataire sortant',
  },
  fin: (motif: string, date: string) => `${motif} le ${date}`,
  // Le conge d'un colocataire sans remplacant note : la loi fixe un maximum.
  finAuPlusTard: (motif: string, date: string) => `${motif} au plus tard le ${date}`,
  termineAide:
    '« Terminé » signifie que la période couverte par l’engagement est passée. Les sommes dues pour cette période peuvent encore être réclamées à la caution. Cloison ne suit pas les paiements.',
  export: {
    titre: 'Exporter le registre',
    aide: 'Un fichier CSV des cautionnements de l’affichage choisi ci-dessus, dans la limite de 1 000 lignes, avec le nom des locataires et des garants. Chaque export est noté au journal des actes concernés.',
    telecharger: 'Télécharger le registre en CSV',
    colonnes: [
      'Référence acte',
      'Locataire',
      'Logement',
      'Garant',
      'Nature',
      'Garantie',
      'Plafond (euros)',
      'Durée',
      'Échéance',
      'État',
      'Fin le',
      'Motif de fin',
      'Résiliation reçue le',
      'Résiliation à effet le',
      'Fin du bail le',
      'Congé du colocataire à effet le',
      'Nouveau colocataire au bail le',
      'Signé le (UTC)',
      'Conservé jusqu’au (UTC)',
      'Origine des informations',
      'Environnement',
      'Exporté le (UTC)',
    ],
    origine: {
      modele: 'Acte rédigé par Cloison',
      saisie: 'Dossier et saisie de l’agence',
      aucune: '',
    },
    dureeDeterminee: 'Déterminée',
    dureeIndeterminee: 'Indéterminée',
    dureeInconnue: 'Non enregistrée',
  },
  acte: {
    titre: 'Cautionnement',
    registre: 'Retour au registre',
    evenements: 'Ce que vous avez noté',
    aucunEvenement: 'Rien pour l’instant.',
    resiliation: (recu: string, effet: string) =>
      `Résiliation reçue du garant le ${recu}, à effet le ${effet}`,
    finBail: (date: string) => `Fin du bail le ${date}`,
    conge: (date: string) => `Congé du colocataire garanti, à effet le ${date}`,
    remplacement: (date: string) => `Nouveau colocataire au bail le ${date}`,
    depuisColocation: 'Noté depuis la fiche de la colocation',
    voirColocation: 'Ouvrir la colocation',
    annuler: 'Annuler cette saisie',
    annulation: 'Annulation…',
    annule: 'Saisie annulée.',
    noter: {
      titre: 'Noter un événement',
      resiliation: {
        titre: 'Résiliation reçue du garant',
        aide: 'La caution peut résilier un engagement sans durée ou à durée indéterminée. La résiliation prend effet au terme du contrat de location, initial, reconduit ou renouvelé, au cours duquel le bailleur en reçoit la notification (article 22-1 de la loi du 6 juillet 1989). Indiquez ce terme.',
        recu: 'Notification reçue le',
        effet: 'Terme du bail en cours, où elle prend effet',
        bouton: 'Noter la résiliation',
        determinee:
          'Cet engagement est à durée déterminée : il prend fin à son échéance, et la résiliation par le garant ne s’y note pas.',
      },
      finBail: {
        titre: 'Fin du bail',
        aide: 'Le locataire a quitté le logement, ou le bail a pris fin autrement.',
        effet: 'Dernier jour du bail',
        bouton: 'Noter la fin du bail',
      },
      envoi: 'Enregistrement…',
      succes: 'C’est noté.',
      refus:
        'Cet événement n’a pas pu être noté. Vérifiez les dates : elles ne peuvent pas précéder la signature de l’acte, et une notification ne peut pas être reçue dans le futur ni après sa date d’effet.',
      doublon: 'Un événement de cette nature est déjà noté. Annulez-le avant de le corriger.',
      dejaNote: 'Déjà noté ci-dessus. Pour le corriger, annulez d’abord cette saisie.',
      erreur: 'L’enregistrement a échoué. Réessayez dans un instant.',
    },
    renouveler: {
      lien: 'Renouveler ce cautionnement',
      aide: 'Si le bail se poursuit au-delà de l’échéance, le garant doit signer un nouvel acte. Vous ouvrez pour cela un nouveau dossier.',
    },
    miseEnJeu: {
      titre: 'En cas d’impayé',
      rappel:
        'Le commandement de payer doit être signifié à la caution dans les quinze jours de sa signification au locataire. À défaut, la caution ne peut pas être tenue des pénalités ni des intérêts de retard (article 24 de la loi du 6 juillet 1989).',
      lien: 'Télécharger le dossier de mise en jeu',
      aide: 'Une archive ZIP à remettre à votre commissaire de justice ou à votre conseil : l’acte signé, sa preuve de signature, l’attestation de remise du bail si un bail a été remis par Cloison, et un bordereau qui décrit ces pièces. Chaque téléchargement est noté au journal de l’acte.',
    },
  },
  renouvellement: {
    titre: 'Renouveler un cautionnement',
    etiquette: 'Nouveau dossier',
    retour: 'Retour au suivi de l’acte',
    explication:
      'Un cautionnement ne se prolonge pas : le garant signe un nouvel acte. Ouvrez ici le dossier du même locataire. Le garant y dépose des justificatifs à jour et s’engage à nouveau, puis vous préparez le nouvel acte, où le locataire et le logement de l’acte précédent vous seront proposés.',
    precedent: 'L’acte à renouveler',
    tarif:
      'Ce dossier est gratuit pour le locataire. Le nouvel acte est facturé à votre agence comme tout acte signé et archivé.',
    dejaEnCours:
      'Un dossier de renouvellement est ouvert pour cet acte. Le locataire a reçu son lien par courriel.',
    impossible:
      'Ce cautionnement ne peut pas être renouvelé depuis cette page. Rechargez-la pour voir où il en est.',
    dejaRenouvele: 'Cet acte a déjà été renouvelé.',
    nonNote:
      'Le dossier est ouvert, mais son lien avec l’acte précédent n’a pas pu être noté : le nouvel acte ne sera pas prérempli, et le registre ne les reliera pas.',
    succes: 'Le dossier est relié à l’acte qu’il renouvelle.',
  },
  preremplissage:
    'Ce dossier renouvelle un cautionnement : le locataire et le logement de l’acte précédent sont proposés ci-dessous. Vérifiez-les.',
  rappelTableau: (n: number) =>
    `${n} ${pluriel(n, 'cautionnement prend fin', 'cautionnements prennent fin')} dans les 90 jours.`,
  rappelLien: 'Ouvrir le registre',
  courriel: {
    sujet: (n: number) =>
      pluriel(n, 'Un cautionnement arrive à échéance', 'Des cautionnements arrivent à échéance'),
    texte: (n: number, premiere: string) =>
      n > 1
        ? `${n} engagements de caution à durée déterminée, signés avec Cloison, prennent fin dans les 90 jours. Le premier se termine le ${premiere}. Si un bail se poursuit au-delà, le garant doit signer un nouvel acte : ouvrez le registre pour préparer le renouvellement.`
        : `Un engagement de caution à durée déterminée, signé avec Cloison, prend fin le ${premiere}. Si le bail se poursuit au-delà, le garant doit signer un nouvel acte : ouvrez le registre pour préparer le renouvellement.`,
    bouton: 'Ouvrir le registre',
    note: 'Ce rappel n’est envoyé qu’une fois par cautionnement. Vous réglez vos notifications dans votre espace.',
  },
} as const
