/**
 * Ce que le garant lit.
 *
 * Deux promesses gouvernent chaque phrase. La premiere, a lui : le locataire ne
 * verra jamais ce qu’il depose, seulement que le dossier avance. La seconde,
 * a lui aussi : il sait exactement ce qu’on attend, piece par piece, pour ne
 * pas avoir a deviner ni a redeposer.
 */

/**
 * Les natures de pieces, dans l’ordre ou on les demande.
 *
 * Miroir de la contrainte `type` de la table `pieces`, etendue en migration 0043.
 * Un test le verifie : une nature ajoutee ici et absente la-bas ne se verrait
 * qu’a l’execution, sous la forme d’un depot refuse sans explication.
 */
export const natures = [
  {
    valeur: 'bulletin_paie',
    libelle: 'Bulletins de paie',
    aide: 'Les trois derniers. Un fichier par bulletin, ou un seul PDF qui les contient.',
    attendu: 3,
  },
  {
    valeur: 'avis_imposition',
    libelle: 'Avis d’imposition',
    aide: 'Le dernier, toutes les pages.',
    attendu: 1,
  },
  {
    valeur: 'piece_identite',
    libelle: 'Pièce d’identité',
    aide: 'Carte d’identité recto et verso, ou passeport.',
    attendu: 1,
  },
  {
    valeur: 'justificatif_domicile',
    libelle: 'Justificatif de domicile',
    aide: 'Facture d’énergie, d’eau ou de téléphone de moins de trois mois.',
    attendu: 1,
  },
  {
    valeur: 'contrat_travail',
    libelle: 'Contrat de travail',
    aide: 'Ou attestation employeur. Facultatif si les bulletins suffisent.',
    attendu: 0,
  },
  {
    valeur: 'pension_retraite',
    libelle: 'Droits à la retraite',
    aide: 'Justificatif d’ouverture des droits établi par l’organisme payeur.',
    attendu: 1,
  },
  {
    valeur: 'bilan_comptable',
    libelle: 'Bilans comptables',
    aide: 'Les deux derniers bilans, séparés ou dans un PDF groupé. Une attestation de ressources peut les remplacer.',
    attendu: 2,
  },
  {
    valeur: 'attestation_ressources',
    libelle: 'Attestation de ressources',
    aide: 'Pour l’année en cours, établie par un comptable. Remplace les deux bilans.',
    attendu: 0,
  },
  {
    valeur: 'activite_independante',
    libelle: 'Activité professionnelle',
    aide: 'Justificatif récent adapté à votre activité : identification INSEE, immatriculation ou carte professionnelle.',
    attendu: 1,
  },
] as const

export type NatureValeur = (typeof natures)[number]['valeur']
export const profilsRessources = [
  { valeur: 'salarie', libelle: 'Salarié' },
  { valeur: 'retraite', libelle: 'Retraité' },
  { valeur: 'independant', libelle: 'Indépendant' },
] as const
export type ProfilRessources = (typeof profilsRessources)[number]['valeur']
type Nature = { valeur: NatureValeur; libelle: string; aide: string; attendu: number }
/** `liste` : les memes natures dans une autre langue ; le francais par defaut. */
export function naturesDuProfil(profil: ProfilRessources, liste: readonly Nature[] = natures) {
  const communes: NatureValeur[] = ['avis_imposition', 'piece_identite', 'justificatif_domicile']
  const propres: Record<ProfilRessources, NatureValeur[]> = {
    salarie: ['bulletin_paie', 'contrat_travail'],
    retraite: ['pension_retraite'],
    independant: ['bilan_comptable', 'attestation_ressources', 'activite_independante'],
  }
  return liste.filter((nature) => [...communes, ...propres[profil]].includes(nature.valeur))
}
/**
 * Ou trouver chaque piece : le chemin sur le site qui la delivre, quand il y
 * en a un. Releve sur les sites officiels en decembre 2026 (ADR 0031). Un
 * intitule de rubrique change sans prevenir : chaque phrase nomme le site et
 * la rubrique, rien de plus, et se relit a chaque campagne fiscale.
 */
export const ouTrouver = {
  titre: 'Où trouver ce document',
  nouvelOnglet: 'nouvel onglet',
  natures: {
    bulletin_paie: {
      texte:
        'Votre employeur vous les remet chaque mois, sur papier ou dans le coffre-fort numérique dont il vous a donné l’adresse : téléchargez-les de là en PDF. Agent de l’État, vous les trouvez rangés par année dans votre espace de l’ENSAP.',
      liens: [{ libelle: 'ensap.gouv.fr', href: 'https://ensap.gouv.fr/' }],
    },
    avis_imposition: {
      texte:
        'Sur impots.gouv.fr, connectez-vous à votre espace Finances publiques, ouvrez l’onglet « Documents » et choisissez l’année : l’avis s’ouvre en PDF. Déposez ce PDF plutôt qu’une photo du papier.',
      liens: [{ libelle: 'impots.gouv.fr', href: 'https://www.impots.gouv.fr/' }],
    },
    piece_identite: {
      texte:
        'C’est l’original que vous avez entre les mains. Photographiez-le à plat et sans reflet, les quatre coins visibles : le recto puis le verso de la carte, ou la double page du passeport qui porte votre photo.',
      liens: [],
    },
    justificatif_domicile: {
      texte:
        'Dans l’espace client en ligne de votre fournisseur d’énergie, d’eau ou de téléphone, à la rubrique des factures : téléchargez la plus récente en PDF.',
      liens: [],
    },
    contrat_travail: {
      texte:
        'Votre employeur vous en a remis un exemplaire à l’embauche. Si vous ne le retrouvez pas, demandez à votre service du personnel une attestation d’employeur : elle le remplace.',
      liens: [],
    },
    pension_retraite: {
      texte:
        'Sur info-retraite.fr, connectez-vous à « Mon compte retraite » avec FranceConnect : une fois à la retraite, vous y téléchargez vos attestations de paiement. La notification de retraite que votre caisse vous a adressée à l’ouverture de vos droits est aussi un justificatif établi par l’organisme payeur.',
      liens: [{ libelle: 'info-retraite.fr', href: 'https://www.info-retraite.fr/' }],
    },
    bilan_comptable: {
      texte:
        'Votre expert-comptable les établit à la clôture de chaque exercice : demandez-lui les deux derniers en PDF.',
      liens: [],
    },
    attestation_ressources: {
      texte:
        'Elle est rédigée et signée par votre expert-comptable, pour l’exercice en cours : c’est à lui qu’il faut la demander.',
      liens: [],
    },
    activite_independante: {
      texte:
        'L’avis de situation au répertoire Sirene se télécharge sur le site de l’INSEE, avec votre numéro SIREN. L’attestation d’immatriculation au Registre national des entreprises se télécharge gratuitement sur le site de l’INPI, depuis la fiche de votre entreprise. La carte professionnelle, elle, est déjà entre vos mains : photographiez-la.',
      liens: [
        {
          libelle: 'avis-situation-sirene.insee.fr',
          href: 'https://avis-situation-sirene.insee.fr/',
        },
        { libelle: 'data.inpi.fr', href: 'https://data.inpi.fr/' },
      ],
    },
  },
} as const satisfies {
  titre: string
  nouvelOnglet: string
  natures: Record<
    NatureValeur,
    { texte: string; liens: readonly { libelle: string; href: string }[] }
  >
}

export const documentsDeclares = {
  profil: (libelle: string) => `Liste adaptée à votre situation : ${libelle.toLowerCase()}.`,
  changerProfil: 'Changer ma situation',
  nombre: 'Nombre de documents dans ce fichier',
  aide: 'Indiquez les justificatifs distincts, pas le nombre de pages. Le contenu sera examiné par l’agence.',
  bilan: (nombre: number) =>
    `${nombre} document${nombre > 1 ? 's' : ''} déclaré${nombre > 1 ? 's' : ''}`,
  presence:
    'Cette liste suit les pièces déclarées. Leur présence ne certifie ni leur contenu ni leur authenticité.',
  corriger: 'Corriger le nombre déclaré',
  invalide: 'Indiquez un nombre de documents adapté à cette pièce.',
  erreur: 'La déclaration du contenu n’a pas pu être enregistrée.',
}

export const depot = {
  vide: 'Choisissez un fichier non vide.',
  tropLourd:
    'Ce fichier dépasse 4 Mo. Réduisez sa taille ou choisissez une photo mieux cadrée avant de réessayer.',
  preparation: 'Préparation de la photo…',
  selection: 'Fichier sélectionné :',
  annulerSelection: 'Annuler la sélection',
  ajouterPage: 'Ajouter une page',
  retirerDernierePage: 'Retirer la dernière page',
  reunion: 'Réunion des pages…',
  reunies: (pages: number, taille: string) => `${pages} pages réunies en un seul PDF (${taille})`,
  melange:
    'Pour réunir plusieurs fichiers, choisissez uniquement des photos. Un PDF se dépose seul.',
  tropDePages: 'Une pièce réunit au plus 12 pages. Au-delà, déposez un PDF.',
  reunionTropLourde:
    'Ces pages réunies dépassent 4 Mo. Retirez-en une, ou déposez le document en PDF.',
  photoIllisible:
    'Une de ces photos ne peut pas être lue. Reprenez-la ou choisissez un autre fichier.',
  reunionImpossible:
    'Ce navigateur ne peut pas réunir vos photos. Déposez le document en un seul PDF.',
  // Un avis, jamais un refus : le depot reste possible (components/forms/nettete-photo.ts).
  photoFloue:
    'Cette photo semble floue. Vérifiez que le texte s’y lit avant de la déposer ; sinon, reprenez-la à plat, sans bouger.',
  pagesFloues: (pages: readonly number[]) =>
    pages.length > 1
      ? `Les pages ${pages.slice(0, -1).join(', ')} et ${pages.at(-1)} semblent floues. Vérifiez que le texte s’y lit avant de déposer ; sinon, reprenez-les à plat, sans bouger.`
      : `La page ${pages[0]} semble floue. Vérifiez que le texte s’y lit avant de déposer ; sinon, reprenez-la à plat, sans bouger.`,
  debit: 'Trop de documents ont été proposés récemment. Réessayez dans un quart d’heure.',
  original: 'Télécharger mon original',
  titre: 'Votre dépôt',
  demandePar: (email: string) => `${email} vous a désigné comme garant.`,
  reference: 'Référence',
  discretion:
    'Vos pièces sont chiffrées par notre serveur avant leur stockage, et le locataire n’y a pas accès. Il voit seulement que le dossier avance.',
  piecesTitre: 'Vos pièces',
  formats:
    'PDF, JPEG ou PNG, 4 Mo par fichier. Une photo bien cadrée suffit. Plusieurs pages ? Photographiez-les une à une : elles sont réunies en un seul PDF.',
  ajouter: 'Ajouter un fichier',
  deposer: 'Déposer le fichier sélectionné',
  depose: 'Pièce déposée.',
  /**
   * Ce que le code de l’avis vient de dire, au garant seul (ADR 0031). Jamais
   * « authentique », jamais « refuse » : la signature n’est pas verifiee ici,
   * et l’agence reste seule a decider.
   */
  avis: {
    reconnu: (annee: string) => `Avis d’impôt reconnu : il porte sur les revenus de ${annee}.`,
    reconnuSansAnnee: 'Avis d’impôt reconnu.',
    ancien: (annee: string, attendue: string) =>
      `Cet avis porte sur les revenus de ${annee}. L’agence attend le dernier, celui des revenus de ${attendue} : s’il vous est parvenu, déposez-le et retirez celui-ci.`,
    sansCode:
      'Le code que l’administration imprime sur chaque avis d’impôt, un carré de points appelé 2D-Doc, n’a pas pu être lu sur ce fichier. Ce n’est pas un refus : l’agence examinera la pièce. S’il s’agit d’une photo ou d’une capture d’écran, le PDF de votre espace Finances publiques se lira mieux.',
    autre:
      'Le code 2D-Doc lu sur ce fichier n’est pas celui d’un avis d’impôt sur le revenu. Vérifiez que vous avez choisi le bon document.',
  },
  rappelSelection:
    'Ce fichier n’est pas encore déposé. Terminez avec « Déposer le fichier sélectionné ».',
  envoi: 'Envoi…',
  retirer: 'Retirer',
  retraitEnCours: 'Retrait…',
  deposeLe: (date: string) => `déposé le ${date}`,
  fermeTitre: 'Le dépôt est clos',
  fermeTexte: 'Le dossier est parti à l’agence. Vos pièces ne bougent plus : elle décide dessus.',
  expire: (date: string) => `Ce dossier expire le ${date}.`,
} as const

export const engagement = {
  resume: {
    loyer: 'Le loyer seul',
    loyerCharges: 'Le loyer et les charges',
    plafond: ', jusqu’à',
    auTotal: '€ au total',
    jusquAu: ', jusqu’au',
    solidaire: ', caution solidaire',
    aucun: 'Aucun engagement déclaré.',
  },
  titre: 'Ce que vous couvrez',
  aide: 'Ce que vous déclarez ici figurera dans l’acte de cautionnement. Vous pouvez le corriger tant que le dossier n’est pas parti.',
  revenu: 'Votre revenu net mensuel',
  profil: 'Votre situation professionnelle',
  profilInvalide: 'Choisissez une situation professionnelle proposée.',
  profilAide:
    'Enregistrez votre situation pour adapter la liste des justificatifs. Les revenus restent déclarés et seront comparés aux pièces par l’agence.',
  revenuAide:
    'En euros, ce que vous touchez au total après impôt à la source. L’agence compare cette déclaration à vos justificatifs de revenus. Vide, le dossier reste en attente.',
  couvre: 'Vous couvrez',
  couvreOptions: [
    { valeur: 'loyer_charges', libelle: 'Le loyer et les charges' },
    { valeur: 'loyer', libelle: 'Le loyer seul' },
  ] as const,
  montant: 'Montant maximum, au total',
  montantAide:
    'En euros, pour la totalité de votre engagement. Un montant maximum est nécessaire pour préparer votre mention. Les centimes sont acceptés.',
  jusquAu: 'Jusqu’au',
  jusquAuAide: 'Laissez vide pour la durée du bail.',
  solidaire: 'Caution solidaire',
  solidaireAide:
    'L’agence peut vous demander de payer dès le premier impayé, sans poursuivre le locataire d’abord. C’est ce que demandent presque toutes les agences.',
  bouton: 'Enregistrer',
  envoi: 'Enregistrement…',
  succes: 'Votre engagement est enregistré.',
  avertissementLoyer: (loyer: string) =>
    `Ce montant est inférieur au loyer mensuel du dossier (${loyer} par mois, charges comprises). Vous pouvez l’enregistrer quand même.`,
  erreurs: {
    couvre: 'Indiquez ce que vous couvrez.',
    montant: 'Le montant ne se lit pas. Exemple : 1 200 ou 1200,50.',
    date: 'La date de fin doit être à venir, au format AAAA-MM-JJ.',
    revenu: 'Le revenu ne se lit pas. Exemple : 3 200 ou 3200,50.',
  },
} as const

/**
 * La mention : guidee, jamais fournie.
 *
 * Aucune phrase modele ici, ni dans le formulaire, ni dans une aide, ni dans
 * un `placeholder`. La loi exige que la caution l’appose elle-meme, et
 * l’ADR 0005 tient qu’un texte pre-suggere d’un peu trop pres suffirait a
 * faire tomber l’engagement. On decrit ce qu’elle doit contenir ; on ne
 * l’ecrit pas.
 */
export const mention = {
  titre: 'Votre mention',
  figee:
    'Le dossier a été transmis : votre mention est figée. La voici, telle que vous l’avez écrite.',
  intro:
    'Vous pouvez préparer votre mention avant la transmission du dossier. Cette étape n’est pas une signature et le contrôle automatique ne certifie pas la validité juridique du texte.',
  prenom: 'Votre prénom',
  nom: 'Votre nom',
  adresse: 'Votre adresse',
  elementsTitre: 'Ce que votre mention doit contenir',
  elements: {
    caution: 'Que vous vous engagez en qualité de caution.',
    paiement: 'Que vous paierez le bailleur si le locataire ne paie pas.',
    montant:
      'Le montant maximum que vous garantissez, écrit deux fois : en chiffres et en toutes lettres. Les deux doivent dire la même chose.',
    solidarite:
      'Comme vous avez choisi une caution solidaire : que vous renoncez au bénéfice de discussion et au bénéfice de division.',
  },
  elementsAide:
    'La formulation est libre. Ce qui compte, c’est que ces éléments y soient, dans vos mots.',
  champ: 'Votre mention, écrite par vous',
  bouton: 'Apposer ma mention',
  corriger: 'Corriger ma mention',
  envoi: 'Vérification…',
  succes:
    'Mention enregistrée. Les éléments repérés automatiquement restent à examiner avant la signature.',
  manques: {
    caution: 'On ne lit pas que vous vous engagez en qualité de caution.',
    paiement: 'On ne lit pas que vous paierez en cas de défaillance du locataire.',
    montant: 'On ne trouve pas un montant écrit en chiffres et en lettres qui concordent.',
    solidarite:
      'On ne lit pas la renonciation aux bénéfices de discussion et de division, exigée pour une caution solidaire.',
  },
} as const

/** L’encart du haut : ce qu’il reste, sans verdict et sans chiffre de solvabilite. */
export const resteAFaire = {
  titre: 'Ce qu’il vous reste à faire',
  aide: 'Chaque ligne mène à l’endroit de la page où la compléter.',
  termine:
    'Tout ce qu’on attend de vous est là. L’agence examinera vos pièces ; vous pouvez encore les corriger tant que le dossier n’est pas parti.',
  attenteAgence:
    'Tout ce qu’on attend de vous est là. Le locataire doit encore rattacher ce dossier à une agence pour qu’elle puisse l’examiner. Vous pouvez encore corriger vos pièces tant que le dossier n’est pas parti.',
  engagement: 'Indiquez ce que vous couvrez, votre revenu net mensuel et un montant maximum.',
  complement: (nombre: number) =>
    nombre > 1
      ? `Remplacez les ${nombre} pièces que l’agence vous a demandé de redéposer.`
      : 'Remplacez la pièce que l’agence vous a demandé de redéposer.',
  piece: (libelle: string, manque: number, attendu: number) =>
    attendu > 1
      ? `${libelle} : ${manque} document${manque > 1 ? 's' : ''} manquant${manque > 1 ? 's' : ''} sur ${attendu}.`
      : `${libelle} : à déposer.`,
  mention: 'Apposez votre mention, écrite par vous.',
} as const

/** Proposition du revenu par lecture IA : une aide, jamais une saisie a sa place. */
export const lectureRevenus = {
  titre: 'Proposer mon revenu à partir de mes justificatifs',
  explication:
    'Une IA lit les bulletins de paie et l’attestation de pension que vous avez déjà déposés, puis propose un revenu net mensuel. Rien n’est enregistré tant que vous ne cliquez pas sur Enregistrer.',
  accord:
    'J’accepte que ces fichiers soient envoyés à OpenRouter et à son fournisseur d’IA, sans conservation, pour y lire seulement le mois et le montant net payé.',
  lancer: 'Lire mes justificatifs',
  attente: 'Lecture en cours, cela peut prendre une demi-minute…',
  erreur: 'La lecture n’a pas abouti. Vous pouvez toujours saisir votre revenu vous-même.',
  quota: 'Trop de lectures en peu de temps. Réessayez dans une dizaine de minutes.',
  aucun: 'Aucun montant net payé n’a pu être lu. Saisissez votre revenu vous-même.',
  proposition: (montant: string) => `Revenu proposé : ${montant} € par mois.`,
  salaire: (montant: string, mois: string) =>
    `Moyenne des salaires nets payés (${mois}) : ${montant} €.`,
  pension: (montant: string, mois: string) => `Pension nette versée (${mois}) : ${montant} €.`,
  variable:
    'Vos salaires varient de plus de 20 % d’un mois à l’autre : vérifiez que cette moyenne vous correspond.',
  contradictoires: (mois: string) =>
    `Deux montants différents ont été lus pour ${mois} : ce mois n’est pas compté.`,
  illisibles: (n: number) =>
    n > 1 ? `${n} fichiers n’ont pas pu être lus.` : 'Un fichier n’a pas pu être lu.',
  utiliser: 'Reporter ce montant dans le champ',
  reporte: 'Montant reporté. Vérifiez-le, puis enregistrez.',
  verifier:
    'Comparez ce montant à vos justificatifs : l’IA peut se tromper, et l’agence comparera votre déclaration à vos pièces.',
}
