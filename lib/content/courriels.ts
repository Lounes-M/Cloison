/**
 * Ce que les courriels disent, statut par statut.
 *
 * Deux regles. Aucun courriel au locataire ou au garant ne contient de lien :
 * en emettre un nouveau revoquerait celui qu’ils tiennent, et une session en
 * cours tomberait. Ils reviennent par le lien qu’ils ont recu. Et aucun
 * libelle adresse au locataire ne contient de chiffre : le statut est tout ce
 * qu’il apprend, comme a l’ecran.
 */

export const locataire: Record<string, { sujet: string; texte: string }> = {
  complet: {
    sujet: 'Ton dossier est complet',
    texte:
      'Ton garant a déposé ses pièces et il est éligible. Si une agence suit ton dossier, elle a maintenant tout ce qu’il lui faut pour décider et revient vers toi. Sinon, rattache ton dossier à ton agence depuis ton espace pour qu’elle puisse le consulter.',
  },
  garant_insuffisant: {
    sujet: 'Ton dossier a besoin d’un autre garant',
    texte:
      'Le dossier n’ira pas plus loin avec ce garant. Pour solliciter une autre personne, ouvre un nouveau dossier : les données de ce garant restent isolées.',
  },
  transmis: {
    sujet: 'L’agence a pris ton dossier',
    texte:
      'L’agence a pris ton dossier pour décider dessus. Les pièces et la déclaration de ton garant sont maintenant figées. Tu seras prévenu de la suite.',
  },
  refuse: {
    sujet: 'Ton dossier n’a pas été retenu',
    texte:
      'L’agence n’a pas retenu ce dossier. Depuis ton espace, tu peux candidater auprès d’une autre agence ou pour un autre logement sans tout refaire : ton garant pourra y présenter les pièces qu’il a déjà déposées, avec son accord.',
  },
  // L’agence invitee par le locataire vient d’etre verifiee (migration 0114).
  agence_rejointe: {
    sujet: 'Ton agence a rejoint Cloison',
    texte:
      'L’agence que tu avais invitée est maintenant vérifiée sur Cloison. Ton dossier lui est rattaché, comme tu l’avais autorisé : elle peut le consulter. Reviens dans ton espace par le lien que tu as reçu pour suivre la suite.',
  },
  // Le garant a refuse de presenter son dossier a l’agence d’une autre
  // candidature (migration 0115). Rien d’autre n’est dit de son refus.
  presentation_refusee: {
    sujet: 'Ton garant ne présentera pas son dossier pour cette candidature',
    texte:
      'Ton garant a préféré ne pas présenter son dossier à l’agence de cette candidature. Rien n’a été copié. Reviens dans ton espace par le lien que tu as reçu pour désigner une autre personne.',
  },
}

export const garant: Record<string, { sujet: string; texte: string }> = {
  complement_demande: {
    sujet: 'Votre agence demande une correction',
    texte:
      'Une correction est attendue dans votre dépôt Cloison. Consultez la demande depuis votre lien habituel, déposez le nouveau fichier puis proposez-le à votre agence. Le motif reste dans votre espace privé.',
  },
  transmis: {
    sujet: 'L’agence a pris le dossier',
    texte:
      'L’agence a pris le dossier auquel vous vous portez garant. Vos pièces et votre déclaration sont figées. Vous pouvez consulter vos originaux et l’historique des accès depuis votre dépôt. Cette transmission ne constitue pas une signature.',
  },
  refuse: {
    sujet: 'Le dossier n’a pas été retenu',
    texte:
      'L’agence n’a pas retenu le dossier auquel vous vous portiez garant. Vos pièces seront détruites à l’échéance du dossier ; vous n’avez rien à faire.',
  },
}

export const agence: Record<string, { sujet: (reference: string) => string; texte: string }> = {
  rattache: {
    sujet: (reference) => `Dossier ${reference} transmis à votre agence`,
    texte:
      'Un locataire a rattaché son dossier à votre agence, avec son accord. Son garant n’a peut-être pas encore déposé ses pièces : un autre courriel suivra quand le dossier sera complet.',
  },
  complement_fourni: {
    sujet: (reference) => `Dossier ${reference} : remplacement à examiner`,
    texte:
      'Le garant a proposé un remplacement. Consultez-le dans votre espace avant de le valider ou de demander une nouvelle correction.',
  },
  complet: {
    sujet: (reference) => `Dossier ${reference} complet`,
    texte:
      'Le garant a déposé ses pièces et son ratio passe votre seuil. Le dossier est prêt à être pris.',
  },
  garant_insuffisant: {
    sujet: (reference) => `Dossier ${reference} : garant insuffisant`,
    texte:
      'Le garant a déposé ses pièces, mais son ratio est sous votre seuil. Le locataire en est informé. Un autre garant nécessite un nouveau dossier.',
  },
  // La réponse du bailleur (migration 0117). Seule l’agence a un courriel pour
  // elle : ni le locataire ni le garant n’ont de message sous ces deux clés.
  bailleur_accepte: {
    sujet: (reference) => `Dossier ${reference} : le bailleur accepte le candidat`,
    texte:
      'Le bailleur a répondu depuis le lien que votre agence lui a envoyé : il accepte ce candidat. Sa réponse et sa date figurent dans la fiche du dossier. C’est une réponse donnée en ligne, pas une signature.',
  },
  bailleur_discussion: {
    sujet: (reference) => `Dossier ${reference} : le bailleur souhaite en parler`,
    texte:
      'Le bailleur a affiché la synthèse depuis le lien que votre agence lui a envoyé, et il souhaite en parler avec vous avant de se décider. Il pourra encore donner son accord en ligne ensuite.',
  },
}

/** La cloture avant echeance : un courriel par porteur, jamais de lien. */
export const cloture = {
  locataire: {
    sujet: 'Ton dossier a été clos',
    texte:
      'L’agence a clos ce dossier avant son échéance. Ton lien ne fonctionne plus et les pièces de ton garant sont effacées. Pour un autre logement, ouvre un nouveau dossier.',
  },
  garant: {
    sujet: 'Le dossier a été clos',
    texte:
      'L’agence a clos le dossier auquel vous vous portiez garant, avant son échéance. Votre lien ne fonctionne plus et vos pièces sont effacées : la clé qui les protégeait est détruite. Vous n’avez rien à faire.',
  },
} as const

/**
 * L’acte de cautionnement et le bail : ce que le garant apprend par courriel,
 * sans lien. Le projet d’acte pret a relire, le bail remis avant sa
 * validation, le bail remis apres, et le bail remis une fois l’acte signe :
 * le lien du garant peut alors s’etre eteint avec le dossier, et l’avis dit
 * par ou revenir (migration 0108).
 */
export const actes = {
  pret: {
    sujet: 'Votre acte de cautionnement est prêt à relire',
    texte:
      'Votre agence a préparé le projet d’acte de cautionnement. Revenez dans votre espace par le lien que vous avez reçu, lisez le projet, puis validez-le ou refusez-le. Rien n’est signé à cette étape.',
  },
  bailAvantValidation: {
    sujet: 'Votre agence vous remet le bail',
    texte:
      'Votre agence vous remet un exemplaire du contrat de location, avec le projet d’acte de cautionnement. Revenez dans votre espace par le lien que vous avez reçu : ouvrez le bail, gardez-en une copie, puis relisez le projet d’acte. Vous pourrez le valider ou le refuser.',
  },
  bailRemis: {
    sujet: 'Votre agence vous remet le bail',
    texte:
      'Votre agence vous remet un exemplaire du contrat de location. Revenez dans votre espace par le lien que vous avez reçu pour l’ouvrir et en garder une copie.',
  },
  bailApresSignature: {
    sujet: 'Votre agence vous remet le bail',
    texte:
      'Votre agence vous remet un exemplaire du contrat de location. Revenez dans votre espace par le lien que vous avez reçu pour l’ouvrir et en garder une copie. Si ce lien ne s’ouvre plus, la page qui s’affiche à sa place vous propose de retrouver votre acte : le bail s’y trouve avec lui.',
  },
} as const

export const pied = 'Cloison'
