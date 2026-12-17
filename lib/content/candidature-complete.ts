/**
 * La candidature complete (migration 0112) : le lien DossierFacile que partage
 * le locataire, et la garantie d’organisme qu’il declare quand aucune personne
 * ne se porte garante.
 *
 * `locataire` tutoie, `agence` vouvoie. Deux regles tiennent chaque phrase :
 * Cloison ne recoit aucune piece du locataire, et une garantie declaree n’est
 * ni verifiee ni suivie d’un acte. Ce qui est dit de DossierFacile et de Visale
 * a ete releve sur leurs pages officielles en decembre 2026 (ADR 0032), et rien
 * de plus : aucune condition d’eligibilite, aucun delai. Cloison n’est
 * partenaire ni de l’un ni de l’autre, et n’en reprend ni logo ni bouton.
 */
export const candidatureComplete = {
  nouvelOnglet: 'nouvel onglet',
  locataire: {
    dossierfacile: {
      titre: 'Ton dossier de locataire',
      sommaire: 'Dossier de locataire',
      aide: 'Si tu as un DossierFacile, le service gratuit de l’État pour constituer un dossier de location, colle ici son lien de partage : ton agence le trouve à côté du dossier de ton garant.',
      garde:
        'Cloison ne reçoit aucune de tes pièces. Il garde seulement ce lien, chiffré, ne l’ouvre jamais lui-même, et l’efface quand ton dossier se termine.',
      champ: 'Ton lien de partage DossierFacile',
      exemple: 'https://locataire.dossierfacile.logement.gouv.fr/file/…',
      champAide:
        'Tu le copies depuis ton espace DossierFacile, là où tu partages ton dossier. Les deux formes conviennent : le dossier complet, ou sa synthèse sans les pièces.',
      bouton: 'Partager ce lien',
      remplacer: 'Remplacer ce lien',
      boutonRemplacer: 'Remplacer',
      envoi: 'Enregistrement…',
      succes: 'Ton lien est partagé avec ton agence.',
      partage: {
        complet: (date: string) => `Tu as partagé ton dossier complet le ${date}.`,
        synthese: (date: string) => `Tu as partagé la synthèse de ton dossier le ${date}.`,
      },
      ouvertures: {
        aucune: 'Ton agence ne l’a pas encore ouvert.',
        une: (date: string) => `Ton agence l’a ouvert une fois, le ${date}.`,
        plusieurs: (nombre: number, date: string) =>
          `Ton agence l’a ouvert ${nombre} fois, la dernière le ${date}.`,
      },
      retirer: 'Retirer ce lien',
      retrait: 'Retrait…',
      retire: 'Ton lien est retiré. Ton agence ne peut plus l’ouvrir depuis Cloison.',
      retraitAide:
        'Retirer le lien ici empêche ton agence de l’ouvrir depuis Cloison, mais ne le désactive pas : un lien DossierFacile se gère chez DossierFacile.',
      ferme: 'Ce dossier ne peut plus recevoir de nouveau lien.',
      creer: {
        libelle: 'Créer ou retrouver mon DossierFacile',
        href: 'https://www.dossierfacile.logement.gouv.fr/',
      },
      erreurs: {
        lien: 'Ce n’est pas un lien de partage DossierFacile. Il commence par https://locataire.dossierfacile.logement.gouv.fr/file/ ou par https://locataire.dossierfacile.logement.gouv.fr/public-file/.',
        refus: 'Ce dossier ne peut pas recevoir de lien pour l’instant.',
        retrait: 'Le retrait n’a pas abouti. Réessaie dans un instant.',
        expire: 'Ton accès à ce dossier a expiré. Demande un nouveau lien Cloison.',
      },
    },
    garantie: {
      ouvrir: 'Ta garantie vient d’un organisme, pas d’une personne ?',
      aide: 'Si un organisme se porte garant pour toi, Visale par exemple, dis-le ici plutôt que de désigner un garant. Ton agence le voit dans son suivi, et ton dossier figure parmi les candidatures du logement.',
      limite:
        'C’est une déclaration, pas une vérification : Cloison ne contrôle pas cette garantie et ne prépare aucun acte pour elle. Ton agence te demandera son justificatif.',
      legende: 'L’organisme',
      organismes: {
        visale: 'Visale (Action Logement)',
        autre: 'Un autre organisme',
      },
      nom: 'Le nom de l’organisme',
      nomAide: 'Tel qu’il figure sur le justificatif de ta garantie.',
      bouton: 'Déclarer cette garantie',
      envoi: 'Enregistrement…',
      succes: 'Ta garantie est déclarée. Ton agence le voit dans son suivi.',
      declaree: {
        visale: (date: string) => `Tu as déclaré une garantie Visale le ${date}.`,
        autre: (nom: string, date: string) => `Tu as déclaré une garantie de ${nom} le ${date}.`,
      },
      suite:
        'Ton agence voit cette déclaration et te demandera le justificatif de ta garantie. Cloison ne le reçoit pas et ne le vérifie pas.',
      visale: {
        texte:
          'Pour Visale, ce justificatif est le visa que tu télécharges depuis ton espace sur visale.fr.',
        libelle: 'La démarche Visale sur service-public.gouv.fr',
        href: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F33453',
      },
      retirer: 'Retirer cette déclaration',
      retrait: 'Retrait…',
      retire: 'Ta déclaration est retirée. Tu peux désigner un garant.',
      retraitAide:
        'Une personne se porte finalement garante ? Retire d’abord cette déclaration, puis désigne-la ici.',
      erreurs: {
        organisme: 'Choisis Visale ou un autre organisme.',
        nom: 'Indique le nom de l’organisme, en 2 à 60 caractères, sans symbole particulier.',
        refus:
          'Ce dossier ne peut pas recevoir de déclaration : il a déjà un garant, ou il n’en est plus à cette étape.',
        retrait: 'Le retrait n’a pas abouti. Réessaie dans un instant.',
        expire: 'Ton accès à ce dossier a expiré. Demande un nouveau lien Cloison.',
      },
    },
  },
  agence: {
    titre: 'Candidature du locataire',
    sommaire: 'Candidature',
    garantie: {
      titre: 'Garantie déclarée',
      declaree: {
        visale: (date: string) => `Le locataire a déclaré une garantie Visale le ${date}.`,
        autre: (nom: string, date: string) =>
          `Le locataire a déclaré une garantie de ${nom} le ${date}.`,
      },
      limite:
        'C’est une déclaration du locataire. Cloison ne la vérifie pas, ne reçoit pour elle ni pièce ni engagement, et ne prépare aucun acte : demandez son justificatif au locataire.',
      visale: {
        texte:
          'Pour Visale, d’après service-public.gouv.fr, le locataire remet son visa au bailleur, qui saisit son numéro dans son espace sur visale.fr et valide l’acte de cautionnement proposé avant la signature du bail.',
        libelle: 'La démarche Visale sur service-public.gouv.fr',
        href: 'https://www.service-public.gouv.fr/particuliers/vosdroits/F33453',
      },
      suite:
        'Si le locataire désigne ensuite un garant, cette déclaration s’efface et le parcours habituel reprend. Sinon, ce dossier reste ouvert jusqu’à sa date limite : vous pouvez le clore une fois le logement attribué.',
      carte: {
        visale: 'Garantie déclarée : Visale',
        autre: (nom: string) => `Garantie déclarée : ${nom}`,
        solvabilite: 'Aucun ratio : Cloison ne calcule rien pour une garantie déclarée.',
      },
    },
    dossierfacile: {
      titre: 'Dossier du locataire',
      partage: {
        complet: (date: string) => `Le locataire a partagé son DossierFacile complet le ${date}.`,
        synthese: (date: string) =>
          `Le locataire a partagé la synthèse de son DossierFacile le ${date}.`,
      },
      aide: 'Le lien s’ouvre chez DossierFacile, dans un nouvel onglet. Cloison ne reçoit aucune pièce du locataire. Chaque ouverture est comptée, et le locataire voit ce compte. Si DossierFacile répond que le lien n’est plus valable, demandez au locataire d’en partager un nouveau.',
      ouvrir: 'Ouvrir le DossierFacile',
      ouvertures: {
        aucune: 'Pas encore ouvert par votre agence.',
        une: (date: string) => `Ouvert une fois par votre agence, le ${date}.`,
        plusieurs: (nombre: number, date: string) =>
          `Ouvert ${nombre} fois par votre agence, la dernière le ${date}.`,
      },
      indisponible:
        'Ce lien n’a pas pu être ouvert. Le locataire l’a peut-être retiré ou remplacé : rechargez la page, puis réessayez.',
    },
    logement: {
      garantie: 'Garantie',
      dossierLocataire: 'Dossier du locataire',
      garant: 'Garant',
      garantADesigner: 'Garant à désigner',
      declaree: {
        visale: 'Visale, déclarée',
        autre: (nom: string) => `${nom}, déclarée`,
      },
      partage: {
        complet: 'DossierFacile partagé',
        synthese: 'Synthèse DossierFacile partagée',
      },
      aucun: 'Aucun',
      sansRatio: 'Sans ratio',
      note: 'Une garantie déclarée par le locataire n’est pas vérifiée par Cloison et ne donne lieu à aucun acte.',
    },
    tableau: {
      signal: (nombre: number) =>
        nombre > 1
          ? `${nombre} locataires ont déclaré une garantie d’organisme plutôt qu’un garant.`
          : 'Un locataire a déclaré une garantie d’organisme plutôt qu’un garant.',
      lien: (nombre: number) => (nombre > 1 ? 'Voir ces dossiers' : 'Voir ce dossier'),
      filtre: 'Seulement les dossiers ouverts dont le locataire a déclaré une garantie d’organisme',
      sansRatio: 'sans ratio',
    },
  },
} as const
