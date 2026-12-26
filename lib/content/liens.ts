export const liens = {
  validite:
    'Ce lien est réutilisable pendant sept jours au maximum, dans la limite de validité du dossier. Un nouveau lien remplace le précédent.',
  fin: (date: string) =>
    `Ce lien est réutilisable jusqu’au ${date} (heure de Paris), sauf révocation ou expiration du dossier. Un nouveau lien remplace le précédent.`,
  retrouver: 'Si tu le perds, demande un nouveau lien depuis la page Retrouver mon dossier.',
  locataire: {
    sujet: (reference: string) => `Ton dossier Cloison est ouvert (${reference})`,
    titre: 'Ton dossier de garantie est ouvert.',
    lien: 'Voici ton lien pour y revenir, désigner ton garant et suivre l’avancement :',
  },
  garant: {
    sujet: (demandePar: string, reference: string) =>
      `${demandePar} vous demande de vous porter garant (${reference})`,
    titre: 'On vous demande de vous porter garant.',
    designe: (demandePar: string) =>
      `${demandePar} constitue un dossier de location et vous a désigné comme garant.`,
    lien: 'Voici votre lien pour déposer vos pièces, de votre côté et en toute discrétion : le locataire ne verra jamais ce que vous déposez, seulement que le dossier avance.',
  },
  /**
   * Le même lien, quand il porte une demande (migration 0115) : le locataire
   * candidate ailleurs et demande au garant d’y présenter son dossier. Le
   * courriel nomme l’agence ; le garant répond depuis son espace.
   */
  presentation: {
    sujet: (demandePar: string, agence: string, reference: string) =>
      `${demandePar} vous demande de présenter votre dossier à ${agence} (${reference})`,
    titre: 'On vous demande de présenter votre dossier à une autre agence.',
    demande: (demandePar: string, agence: string) =>
      `${demandePar} candidate aussi auprès de ${agence} et vous demande d’y présenter le dossier de garant que vous avez déjà constitué.`,
    lien: 'Rien n’est transmis sans votre accord. Ouvrez votre espace avec le lien ci-dessous pour accepter ou refuser : si vous acceptez, vos pièces sont copiées dans la nouvelle candidature, et vous n’avez rien à déposer de nouveau.',
  },
  /**
   * Le lien de la nouvelle candidature, une fois que le garant a accepté d’y
   * présenter son dossier (migration 0115). Ses pièces y sont copiées : le
   * courriel ne l’invite pas à les déposer.
   */
  presentee: {
    sujet: (agence: string, reference: string) =>
      `Votre dossier présenté à ${agence} : votre lien (${reference})`,
    titre: 'Votre dossier est présenté à une autre agence.',
    accord: (demandePar: string, agence: string) =>
      `Vous avez accepté de présenter à ${agence} le dossier de garant que vous avez constitué pour ${demandePar}.`,
    lien: 'Voici votre lien vers cette nouvelle candidature. Vous y retrouvez les pièces copiées, et vous y déclarez votre engagement pour ce bail. Le locataire ne voit jamais ce que vous déposez, seulement que le dossier avance.',
  },
}
