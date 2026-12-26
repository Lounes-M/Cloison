/**
 * Le justificatif d’identite a usage unique de France Identite (ADR 0038).
 *
 * Une autre forme de la piece d’identite, que le garant choisit : un PDF signe
 * par le ministere de l’Interieur, limite a un destinataire et a une date.
 * Cloison le recoit comme toute piece et ne le verifie pas. Ces textes disent
 * au garant comment le creer, a l’agence ce qu’elle peut y controler, et rien
 * de plus : jamais « authentique », jamais « verifie ».
 *
 * Releve sur les sites officiels en decembre 2026. Deux phrases tiennent a la
 * facon dont Cloison montre les pieces : l’agence n’ouvre qu’une image
 * filigranee, qui n’a plus la signature du fichier depose. Elle ne peut donc
 * pas la soumettre au service de verification en ligne, et il faut le lui
 * dire avant qu’elle n’y lise un refus.
 */
export const justificatifIdentite = {
  /** La page officielle qui presente le justificatif, et rien d’autre. */
  site: {
    libelle: 'france-identite.gouv.fr',
    href: 'https://france-identite.gouv.fr/justificatif/',
  },
  nouvelOnglet: 'nouvel onglet',
  garant: {
    titre: 'Déposer un justificatif France Identité à la place',
    quoi: 'Avec une carte d’identité au format carte bancaire et l’application France Identité, vous pouvez créer un justificatif d’identité à usage unique. C’est un PDF signé par le ministère de l’Intérieur : il ne reproduit pas votre carte et ne vaut que pour le destinataire et jusqu’à la date que vous indiquez.',
    reglagesTitre: 'Ce qu’il faut indiquer dans l’application',
    destinataire: (agence: string) => `Destinataire : ${agence}, l’agence qui examine ce dossier.`,
    // Le nom peut manquer sans que le dossier soit sans agence (demonstration,
    // lecture en panne) : la phrase ne dit donc pas pourquoi il manque.
    destinataireInconnu:
      'Destinataire : l’agence qui examinera ce dossier. Son nom ne s’affiche pas encore ici : attendez de le connaître, ou déposez la copie de votre carte.',
    duree:
      'Durée de validité : trois mois, ou la plus longue proposée, pour qu’il vaille encore le jour où l’agence l’examine.',
    motif: 'Motif : cautionnement d’une location.',
    depot:
      'Déposez ensuite ci-dessous le PDF tel que l’application vous le remet. Imprimé, photographié ou capturé à l’écran, il perd sa signature.',
    limites:
      'Ce justificatif ne vaut que pour cette agence : pour un autre dossier, créez-en un nouveau. L’agence peut aussi vous demander la copie de votre carte ou de votre passeport, car tous les organismes ne l’acceptent pas encore.',
    copieDemandee:
      'Pour ce dossier, l’agence attend la copie de votre carte d’identité ou de votre passeport : un justificatif France Identité ne la remplacera pas.',
    // La piece vient d'un autre dossier du garant (0056, 0115). Un justificatif
    // y nomme l'agence de cet autre dossier : celle de ce dossier la lirait,
    // et apprendrait ou le locataire candidate aussi.
    copiee:
      'Cette pièce d’identité a été copiée depuis un autre de vos dossiers. Si c’est un justificatif France Identité, il porte le nom d’une autre agence, que l’agence de ce dossier lirait. Retirez-le, puis déposez un justificatif à son nom ou la copie de votre carte.',
  },
  agence: {
    titre: 'Si c’est un justificatif France Identité',
    quoi: 'À la place de la copie d’un titre, le garant peut déposer un justificatif d’identité à usage unique, créé dans l’application France Identité et signé par le ministère de l’Intérieur. Il nomme son destinataire, porte une date limite d’utilisation, un numéro et un QR code, et donne l’identité du garant sans reproduire sa carte.',
    controlesTitre: 'Ce que vous pouvez y contrôler',
    controles: [
      'Le destinataire nommé est votre agence.',
      'La date limite d’utilisation n’est pas dépassée.',
      'Les nom et prénoms sont ceux que le garant a déclarés dans ce dossier.',
    ],
    authenticite:
      'Pour en contrôler l’authenticité, scannez son QR code à l’écran avec l’application France Identité. Si le code ne se lit pas sur cette image, ce contrôle ne peut pas se faire depuis Cloison.',
    copie:
      'Ne soumettez pas la copie ouverte ici au service de vérification en ligne de France Identité : c’est une image filigranée, sans la signature électronique du fichier que le garant a déposé, et ce service ne la reconnaîtrait pas.',
    decision: (motif: string) =>
      `Cloison ne vérifie pas ce justificatif. Si vous préférez la copie d’un titre, demandez un remplacement avec le motif « ${motif} ».`,
  },
} as const
