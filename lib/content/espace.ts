/**
 * Ce que l’agence lit.
 *
 * Ici, et ici seulement, les chiffres apparaissent : le ratio, le seuil, le
 * montant. L’agence est celle qui decide, et elle decide sur des nombres. Le
 * vocabulaire vouvoie : c’est un espace de travail, pas un parcours.
 */

export const tableau = {
  connecte: 'Connecté en tant que',
  administrateur: ', administrateur',
  tri: 'Trier les dossiers',
  tris: {
    recent: 'Ouverts récemment',
    echeance: 'Échéance la plus proche',
    activite: 'Sans activité depuis le plus longtemps',
  },
  horizon: 'Échéance du coffre',
  horizons: {
    tous: 'Toutes les échéances',
    sept: 'Dans les 7 prochains jours',
    trente: 'Dans les 30 prochains jours',
  },
  aideEcheance:
    'Les périodes partent de maintenant. Cette échéance concerne le coffre documentaire ; elle ne décrit pas la durée de l’acte signé. Les dates sont affichées à l’heure de Paris.',
  ratioAVenir: 'à venir',
  finCoffre: (date: string) => `Fin du coffre : ${date}`,
  dateIndisponible: 'date indisponible',
  rechercheReference: 'Référence du dossier',
  rechercheEmail: 'E-mail du locataire',
  rechercheNom: 'Nom du locataire',
  rechercher: 'Rechercher',
  filtresAvances: 'Statut, responsable, échéance et suivi',
  remplacement: 'Seulement les dossiers avec un remplacement de pièce à examiner',
  pastilles: {
    remplacement: 'Remplacement à examiner',
    garantie_declaree: 'Garantie déclarée',
    sans_nouvelles: 'Sans nouvelles depuis 7 jours',
    relances_epuisees: 'Relances épuisées',
  },
  sansNouvelles:
    'Seulement les dossiers en attente du locataire ou du garant, sans activité depuis 7 jours',
  sansGarant:
    'Seulement les dossiers en attente dont le locataire n’a pas encore désigné de garant',
  relancesEpuisees:
    'Seulement les dossiers dont le garant a reçu ses 3 relances automatiques sans rien faire depuis',
  effacer: 'Effacer les filtres',
  aucunResultat:
    'Aucun dossier sur cette page. Modifiez les filtres ou revenez à la page précédente.',
  pagination: 'Pages des dossiers',
  precedente: 'Page précédente',
  suivante: 'Page suivante',
  page: (numero: number) => `Page ${numero}`,
  dossiers: 'Vos dossiers',
  aucun: 'Aucun dossier pour l’instant. Ouvrez-en un ci-dessous : le locataire reçoit son lien.',
  colonnes: {
    reference: 'Référence',
    locataire: 'Locataire',
    statut: 'Statut',
    ratio: 'Ratio',
    ouvert: 'Ouvert le',
  },
  nouveau: 'Ouvrir un dossier',
  nouveauAide:
    'Le locataire reçoit un lien pour désigner son garant. Vous n’avez rien d’autre à envoyer.',
  nouveauChamp: 'Adresse e-mail du locataire',
  nouveauLoyer: 'Loyer mensuel, charges comprises (facultatif)',
  nouveauLoyerAide:
    'Si vous le connaissez, le locataire n’aura pas à le saisir. Il reste modifiable jusqu’à la déclaration du garant.',
  nouveauLoyerInvalide: 'Le loyer ne se lit pas. Exemple : 850 ou 850,50.',
  nouveauComplementEchec:
    'Le loyer ou le logement n’a pas pu être enregistré : complétez-les depuis la fiche du dossier.',
  nouveauBouton: 'Envoyer le lien',
  nouveauEnvoi: 'Envoi…',
  nouveauSucces: (email: string) => `Dossier ouvert. L’envoi du lien à ${email} est programmé.`,
  nonVerifieeTitre: 'Espace non vérifié',
  nonVerifieeTexte:
    'Vous avez accès au produit entier sur un dossier de démonstration. L’ouverture d’un dossier pour un vrai locataire attend la vérification de votre SIREN et de votre carte professionnelle.',
  seuilTitre: 'Votre seuil',
  seuilAide:
    'Le revenu net du garant, en multiples du loyer charges comprises, à partir duquel un dossier est jugé complet. Trois est la pratique la plus répandue. Le changer rejuge vos dossiers encore ouverts.',
  seuilChamp: 'Fois le loyer',
  seuilBouton: 'Enregistrer',
  seuilEnvoi: 'Enregistrement…',
  seuilSucces: 'Seuil enregistré. Vos dossiers ouverts ont été rejugés.',
  seuilLecture: (seuil: string) =>
    `Seuil de l’agence : ${seuil} fois le loyer. Seul un administrateur le modifie.`,
  demonstration: 'démonstration',
  demoTitre: 'Voir le produit sur un dossier de démonstration',
  demoAide:
    'Un garant fictif, ses pièces scellées et filigranées, son ratio, le journal des accès : tout, sauf l’envoi d’un lien réel. Il apparaît dans votre liste, marqué comme tel.',
  demoBouton: 'Ouvrir la démonstration',
  demoBanniere:
    'Dossier de démonstration. Rien ici n’est réel : les pièces le disent en travers de chaque page.',
} as const

/**
 * Le canal de support, tel que docs/exploitation/embarquement-agence.md le
 * promet : une adresse, un delai tenu, une personne. Affiche seulement quand
 * l’adresse est posee.
 */
export const support = {
  titre: 'Un dossier bloqué ?',
  texte: (adresse: string) =>
    `Écrivez à ${adresse}. Une personne vous répond sous quatre heures ouvrées pour un dossier bloqué, sous un jour ouvré pour le reste, du lundi au vendredi de 9 h à 18 h.`,
  limite:
    'Nous n’ouvrons jamais une pièce à votre place : le journal des accès est écrit au nom de qui agit.',
} as const

export const activation = {
  titre: 'Demander l’activation',
  texte:
    'Pour ouvrir des dossiers réels, votre agence doit être vérifiée : son SIREN, contrôlable publiquement, et sa carte professionnelle « Gestion immobilière ». Vous les déclarez, nous vérifions, et vous êtes activés sous 48 heures ouvrées.',
  siren: 'SIREN',
  cartePro: 'Numéro de carte professionnelle',
  aide: 'La carte « Gestion immobilière » délivrée par la CCI, au nom de l’agence.',
  bouton: 'Demander l’activation',
  envoi: 'Envoi…',
  succes: 'Demande envoyée. Nous vérifions et revenons vers vous sous 48 heures ouvrées.',
  enAttente: (date: string) =>
    `Demande envoyée le ${date}. Nous vérifions et revenons vers vous sous 48 heures ouvrées.`,
  membre: 'Seul un administrateur de l’agence peut demander l’activation.',
} as const

export const dossier = {
  couvreLibelle: 'Couvre',
  nature: 'Nature',
  profilDeclare: 'Profil déclaré :',
  ouvertLe: 'Ouvert le',
  expireLe: ', expire le',
  derniereActivite: (date: string) => `Dernière activité sur le dossier : ${date}.`,
  relancesGarant: (nombre: number, date: string) =>
    `Relances automatiques au garant : ${nombre} sur 3, la dernière le ${date}.`,
  prochaineRelance: (date: string) =>
    `Prochaine relance automatique au garant à partir du ${date}.`,
  relancesDesactivees: 'Les relances automatiques du garant sont désactivées pour votre agence.',
  retour: 'Tous les dossiers',
  reference: 'Référence',
  locataire: 'Locataire',
  garant: 'Garant',
  garantAucun: 'pas encore désigné',
  loyer: 'Loyer, charges comprises',
  loyerAucun: 'pas encore saisi par le locataire',
  engagementTitre: 'Ce que le garant couvre',
  engagementAucun: 'Le garant n’a rien déclaré pour l’instant.',
  couvre: { loyer: 'Le loyer seul', loyer_charges: 'Le loyer et les charges' },
  montant: 'Montant maximum, au total',
  sansPlafond: 'montant maximum à préciser',
  jusquAu: 'Jusqu’au',
  dureeDuBail: 'la durée du bail',
  solidaire: 'Caution solidaire',
  simple: 'Caution simple',
  revenu: 'Revenu net mensuel déclaré',
  revenuAucun: 'pas encore déclaré',
  ratioTitre: 'Solvabilité',
  ratioAttente: 'En attente du loyer et du revenu déclaré.',
  ratio: (ratio: string, seuil: string) => `${ratio} fois le loyer, pour un seuil à ${seuil}.`,
  piecesTitre: 'Pièces',
  piecesAucune: 'Aucune pièce déposée pour l’instant.',
  piecesEnAttente:
    'Le garant dépose ses pièces de son côté. Elles vous parviennent quand le dossier est complet.',
  ouvrir: 'Ouvrir',
  nouvelOnglet: 'nouvel onglet',
  ouvrirAide:
    'Chaque ouverture est inscrite au journal, et la pièce vous parvient filigranée à votre nom. Le garant peut voir que vous l’avez consultée.',
  journalTitre: 'Journal des accès',
  journalAucun: 'Personne n’a encore ouvert ce dossier.',
  actionsTitre: 'Décision',
  prendre: 'Prendre le dossier',
  prendreAide:
    'Fige les pièces : le garant ne peut plus rien retirer. À faire quand vous avez ce qu’il vous faut pour décider.',
  refuser: 'Refuser le dossier',
  refuserAide:
    'Le locataire est informé du refus, sans le motif. Le refus est définitif et inscrit au journal.',
  refuserConfirmer: 'Je confirme le refus de ce dossier.',
  refuserConfirmationRequise: 'Cochez la case de confirmation pour refuser ce dossier.',
  acteIncomplet:
    'Le garant n’a pas encore écrit sa mention de cautionnement ni déclaré son plafond. Une fois le dossier pris, il ne pourra plus le faire, et l’acte de cautionnement ne pourra pas être préparé ici.',
  prendreSansActe: 'Prendre le dossier sans mention de cautionnement',
  prendreSansActeRequis:
    'Le garant n’a pas écrit sa mention de cautionnement. Cochez la case pour prendre le dossier sans elle, ou attendez qu’il l’ait écrite.',
  mentionLibelle: 'Mention de cautionnement',
  mentionEcrite: (date: string) => `Écrite par le garant le ${date}`,
  mentionAbsente: 'Pas encore écrite par le garant',
  prisTexte:
    'Dossier pris. Les pièces sont figées ; vous pouvez maintenant préparer l’acte de cautionnement.',
  refuseTexte: 'Dossier refusé.',
} as const

/** Clore un dossier avant son echeance : le geste est definitif. */
/** Le loyer saisi par l’agence sur un dossier. */
/** Relancer le garant a la main une fois les relances automatiques epuisees (0079). */
export const relanceGarant = {
  aide: 'Le garant n’a pas réagi à ses trois relances automatiques. Après un échange avec lui, vous pouvez relancer un nouveau cycle de trois relances : la première part dans les prochaines heures.',
  bouton: 'Relancer à nouveau le garant',
  envoi: 'Relance en cours…',
  succes: 'C’est noté : un nouveau cycle de relances commence.',
  erreur:
    'Relance impossible. Seuls un administrateur ou le responsable du dossier peuvent relancer, et seulement un dossier dont les relances sont épuisées.',
} as const

export const loyerAgence = {
  titre: 'Loyer du logement',
  champ: 'Loyer mensuel, charges comprises',
  bouton: 'Enregistrer le loyer',
  envoi: 'Enregistrement…',
  succes: 'Loyer enregistré. Le locataire le voit dans son dossier.',
  invalide: 'Le loyer ne se lit pas. Exemple : 850 ou 850,50.',
  erreur: 'Le loyer n’a pas pu être enregistré. Réessayez dans un instant.',
  fige: 'Le loyer est figé : le dossier n’est plus en cours.',
  correction:
    'Le garant a déjà déclaré ses revenus sur ce loyer. Vous pouvez encore le corriger : la solvabilité est recalculée et la correction est inscrite au journal.',
  second: 'Le loyer se saisit sur le dossier du premier garant et se recopie ici.',
} as const

/** Deux garants, deux dossiers lies (0067). */
export const groupe = {
  principal: (reference: string) =>
    `Ce dossier est celui du second garant. Le premier garant est dans le dossier ${reference}.`,
  second: (reference: string) =>
    `Un second garant est désigné, dans le dossier ${reference}. Les deux revenus sont jugés ensemble.`,
  lien: 'Ouvrir l’autre dossier',
  ratio: (valeur: string) => `Solvabilité des deux garants ensemble : ${valeur}× le loyer.`,
  ratioAttente:
    'La solvabilité commune s’affichera quand les deux garants auront déclaré leurs revenus.',
  decision: 'Prendre, refuser ou clore ce dossier s’applique aux deux garants.',
} as const

export const cloture = {
  titre: 'Clore le dossier',
  aide: 'Le candidat s’est retiré ou le logement est attribué ? Clore le dossier efface tout de suite l’accès de chacun et détruit la clé de chiffrement des pièces. Les données restantes partent à la prochaine purge. Le locataire et le garant sont prévenus par courriel. Ce geste est définitif.',
  reserve:
    'Réservé à un administrateur ou au responsable attribué. Un dossier pris doit d’abord être refusé.',
  champ: (reference: string) => `Retapez la référence ${reference} pour confirmer`,
  bouton: 'Clore et effacer le dossier',
  envoi: 'Clôture…',
  erreur:
    'La clôture n’a pas eu lieu. Vérifiez la référence ; seul un administrateur ou le responsable du dossier peut le clore, et un dossier pris doit d’abord être refusé.',
  succes: (reference: string) =>
    `Dossier ${reference} clos. Ses accès sont fermés et ses pièces seront purgées.`,
} as const

/** Les statuts vus par l’agence : ici, dire pourquoi est permis. */
export const statuts: Record<
  string,
  { libelle: string; ton: 'sky' | 'sun' | 'mint' | 'flame' | 'paper' }
> = {
  ouvert: { libelle: 'Ouvert', ton: 'sky' },
  depot_en_cours: { libelle: 'Dépôt en cours', ton: 'sun' },
  complet: { libelle: 'Complet', ton: 'mint' },
  garant_insuffisant: { libelle: 'Garant insuffisant', ton: 'flame' },
  transmis: { libelle: 'Pris', ton: 'mint' },
  signe: { libelle: 'Signé', ton: 'mint' },
  refuse: { libelle: 'Refusé', ton: 'paper' },
  expire: { libelle: 'Expiré', ton: 'paper' },
}

export const natures: Record<string, string> = {
  bulletin_paie: 'Bulletin de paie',
  avis_imposition: 'Avis d’imposition',
  piece_identite: 'Pièce d’identité',
  justificatif_domicile: 'Justificatif de domicile',
  contrat_travail: 'Contrat de travail',
  pension_retraite: 'Droits à la retraite',
  bilan_comptable: 'Bilan comptable',
  attestation_ressources: 'Attestation de ressources',
  activite_independante: 'Activité professionnelle',
}

export const actions: Record<string, string> = {
  dossier_consulte: 'a consulté le dossier',
  piece_deposee: 'a déposé une pièce',
  piece_retiree: 'a retiré une pièce',
  piece_ouverte: 'a ouvert une pièce',
  ocr_demande: 'a demandé une transcription par IA',
  lecture_ia_garant: 'a demandé une lecture IA de ses revenus',
  comparaison_revenus: 'a comparé le revenu déclaré à un justificatif par IA',
  code_2ddoc_verifie: 'a vérifié le code 2D-Doc d’un avis d’imposition',
  employeur_controle: 'a contrôlé l’employeur d’un bulletin de paie à l’annuaire des entreprises',
  proprietes_pdf_lues: 'a lu les propriétés du fichier d’un bulletin de paie',
  synthese_bailleur: 'a téléchargé la synthèse pour le bailleur',
  accord_bailleur_demande: 'a envoyé au bailleur un lien vers la synthèse',
  accord_bailleur_ouvert: 'a affiché la synthèse',
  complement_demande: 'a demandé le remplacement d’une pièce',
  complement_fourni: 'a fourni une pièce de remplacement',
  complement_valide: 'a validé une pièce de remplacement',
  complement_refuse: 'a demandé une nouvelle correction',
  dossier_transmis: 'a pris le dossier',
  relances_reprises: 'a relancé à nouveau le garant',
  loyer_corrige: 'a corrigé le loyer après la déclaration du garant',
  dossier_refuse: 'a refusé le dossier',
}

export const acteurs: Record<string, string> = {
  agence: 'L’agence',
  garant: 'Le garant',
  locataire: 'Le locataire',
  bailleur: 'Le bailleur',
}
