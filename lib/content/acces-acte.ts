/**
 * L’accès durable du garant à son acte (migration 0108) : la page « Retrouver
 * mon acte », l’espace réduit à l’acte et le courriel qui porte le lien.
 *
 * Le garant est vouvoyé. La page répond la même chose que l’adresse soit
 * connue ou non : aucun de ces textes ne doit laisser deviner le contraire.
 */
export const accesActe = {
  porte: {
    etiquette: 'Garant',
    titre: 'Retrouver mon acte',
    texte:
      'Vous avez signé un acte de cautionnement avec Cloison et le lien de votre dossier ne s’ouvre plus ? Saisissez l’adresse à laquelle vous aviez reçu ce lien. Si un acte signé lui est rattaché, un nouveau lien lui est envoyé, valable sept jours.',
    ouvre:
      'Ce lien ouvre un espace réduit à l’acte : l’acte signé, sa preuve de signature et le bail que l’agence vous a remis. Il n’ouvre ni votre ancien dossier ni vos justificatifs, qui sont effacés à la fin du dossier.',
    email: 'Votre adresse e-mail',
    envoyer: 'Recevoir mon lien',
    resultat:
      'Si un acte signé est rattaché à cette adresse, un lien vient de lui être envoyé. Il est valable sept jours. S’il n’arrive pas, regardez dans vos courriers indésirables.',
    lienInvalide:
      'Ce lien ne s’ouvre plus : il a expiré ou il a été fermé. Demandez-en un nouveau ci-dessous.',
    ferme: 'Cet accès est fermé. Le lien que vous aviez reçu ne s’ouvre plus.',
    fermetureErreur: 'La fermeture n’a pas abouti. Réessayez dans un instant.',
    enCours: 'Votre acte n’est pas encore signé ?',
    enCoursLien: 'Demander un nouveau lien de garant',
  },
  espace: {
    etiquette: 'Garant',
    titre: (nombre: number) =>
      nombre > 1 ? 'Vos actes de cautionnement' : 'Votre acte de cautionnement',
    texte:
      'Téléchargez ici votre acte signé, sa preuve de signature et le bail que l’agence vous a remis. Chaque téléchargement est enregistré, avec sa date.',
    fermeture: (date: string) =>
      `Cet accès se ferme le ${date} (heure de Paris). Vous pourrez en demander un nouveau depuis cette même page.`,
    acte: (rang: number) => `Acte ${rang}`,
    agence: 'Préparé par',
    archive: 'Signé et archivé le',
    conserve: 'Conservé par Cloison jusqu’au',
    documents: 'Documents de l’acte',
    engagement: {
      titre: 'Durée de votre engagement',
      determinee: (date: string) =>
        `L’acte fixe la fin de votre engagement au ${date}. Il énonce que vous ne pouvez pas le résilier avant cette date.`,
      indeterminee:
        'L’acte ne fixe pas de date de fin : votre engagement est à durée indéterminée. Il énonce que vous pouvez le résilier unilatéralement, et reproduit l’avant-dernier alinéa de l’article 22-1 de la loi du 6 juillet 1989, qui fixe l’effet de cette résiliation :',
      inconnue:
        'La durée de votre engagement et la façon d’y mettre fin sont écrites dans l’acte. Ouvrez l’acte signé pour les lire.',
      faitFoi: 'Ce rappel ne remplace pas l’acte : seul l’acte signé fait foi.',
    },
    indisponible:
      'Votre acte ne peut pas être affiché pour le moment. Réessayez dans un instant : votre lien reste valable.',
    fermer: 'Fermer cet accès',
    fermerAide:
      'Sur un appareil que vous partagez, fermez l’accès quand vous avez terminé : le lien que vous avez reçu ne s’ouvrira plus, sur aucun appareil.',
  },
  courriel: {
    sujet: 'Votre lien pour retrouver votre acte de cautionnement',
    titre: 'Voici le lien vers votre acte.',
    texte:
      'Quelqu’un a demandé à retrouver l’acte de cautionnement que vous avez signé avec Cloison, en saisissant cette adresse. Ce lien ouvre un espace où vous pouvez télécharger l’acte signé, sa preuve de signature et le bail que l’agence vous a remis.',
    bouton: 'Ouvrir mon acte',
    fin: (date: string) =>
      `Ce lien est réutilisable jusqu’au ${date} (heure de Paris). Vous pouvez le fermer vous-même depuis cet espace.`,
    pasVous:
      'Ce n’était pas vous ? Ne faites rien : ce lien n’a été envoyé qu’à cette adresse, et il s’éteint de lui-même.',
  },
  /** Dans le suivi de l’acte, côté garant, une fois l’acte archivé. */
  rappel: {
    texte:
      'Votre lien de garant s’éteint avec le dossier. Vous pourrez ensuite retrouver cet acte, sa preuve et le bail depuis la page « Retrouver mon acte », avec l’adresse à laquelle vous avez reçu votre invitation.',
    lien: 'Retrouver mon acte',
  },
  /** Sur la page d’un lien de dossier expiré. */
  lienExpire: {
    texte: 'Vous cherchez un acte de cautionnement que vous avez déjà signé ?',
    lien: 'Retrouver mon acte',
  },
} as const
