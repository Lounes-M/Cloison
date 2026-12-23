export const journal = {
  titre: 'Historique des accès',
  aide: 'Consultez l’historique des accès à votre dossier.',
  indisponible: 'L’historique est momentanément indisponible.',
  aucun: 'Aucun accès enregistré.',
  navigation: 'Navigation dans l’historique des accès',
  anciens: 'Accès plus anciens',
  recents: 'Accès les plus récents',
  acces: 'Accès',
  inconnu: 'Utilisateur',
  par: ' par ',
  /** Le lecteur du journal, quand la ligne est la sienne. */
  vous: 'vous',
  fuseau: 'heure de Paris',
  /**
   * L'agence, avec son nom quand le dossier le donne deja au garant, et le
   * courriel professionnel quand le journal a le droit de le rendre.
   */
  agence: (nom: string | null, identite: string | null) => {
    const base = nom ? `l’agence ${nom}` : 'l’agence'
    return identite ? `${base} (${identite})` : base
  },
  actions: {
    dossier_consulte: 'Dossier consulté',
    piece_deposee: 'Pièce déposée',
    piece_retiree: 'Pièce retirée',
    piece_ouverte: 'Pièce ouverte',
    complement_demande: 'Remplacement demandé',
    complement_fourni: 'Remplacement fourni',
    complement_valide: 'Remplacement validé',
    complement_refuse: 'Nouvelle correction demandée',
    dossier_transmis: 'Dossier transmis',
    relances_reprises: 'Nouvelle série de relances lancée',
    loyer_corrige: 'Loyer corrigé par l’agence',
    dossier_refuse: 'Dossier refusé',
    ocr_demande: 'Transcription d’une pièce par IA demandée',
    lecture_ia_garant: 'Lecture IA d’un justificatif de revenus demandée',
    comparaison_revenus: 'Comparaison du revenu déclaré à un justificatif par IA demandée',
    code_2ddoc_verifie: 'Vérification du code 2D-Doc d’un avis d’imposition demandée',
    employeur_controle:
      'Contrôle de l’employeur d’un bulletin de paie à l’annuaire des entreprises demandé',
    proprietes_pdf_lues: 'Lecture des propriétés du fichier d’un bulletin de paie demandée',
    synthese_bailleur: 'Synthèse pour le bailleur téléchargée',
    accord_bailleur_demande: 'Lien vers la synthèse envoyé au bailleur',
    accord_bailleur_ouvert: 'Synthèse affichée',
  } as Record<string, string>,
  acteurs: {
    agence: 'l’agence',
    garant: 'le garant',
    locataire: 'le locataire',
    bailleur: 'le bailleur',
  } as Record<string, string>,
}
