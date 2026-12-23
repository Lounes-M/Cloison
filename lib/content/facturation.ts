export const facturation = {
  etiquette: 'Gestion agence',
  lien: 'Règlements',
  titre: 'Règlements des actes',
  explication:
    'Un règlement est créé après la signature et l’archivage complet. Aucun règlement agence n’est créé en sandbox.',
  aucun: 'Aucun acte à régler.',
  aucunAide: 'Les règlements apparaissent ici après la signature et l’archivage complet des actes.',
  date: 'Créé le',
  montant: 'Montant',
  etat: 'État du règlement',
  payer: 'Régler par carte',
  suite: 'Page suivante',
  retour: 'Retour à l’espace agence',
  indisponible:
    'Le paiement n’a pas pu être confirmé. Le suivi reste disponible ; aucun nouvel essai incertain ne sera créé.',
  suspendu: 'Le règlement en ligne est momentanément indisponible.',
  anomalie: 'Rapprochement à examiner',
  etats: {
    a_regler: 'À régler',
    reserve: 'Paiement préparé',
    ouvert: 'Paiement en attente',
    paye: 'Réglé',
    rembourse: 'Remboursement à rapprocher',
    litige: 'Litige à examiner',
  } as Record<string, string>,
  // La facturation mensuelle (migration 0116) : une facture par mois, un mandat, la carte en repli.
  mensuel: {
    explication:
      'Au début de chaque mois, les actes signés le mois précédent sont regroupés sur une facture. Elle se règle par prélèvement SEPA ou par carte.',
    reserveAdmin:
      'Seul un administrateur de l’agence modifie ces coordonnées, signe le mandat et règle une facture.',
    coordonnees: {
      titre: 'Coordonnées de facturation',
      aide: 'Elles figurent sur vos factures, telles que vous les saisissez ici.',
      manquantes:
        'Aucune facture ne peut être émise tant que ces coordonnées manquent. Vos actes attendent leur facture.',
      raison: 'Raison sociale',
      adresse: 'Adresse',
      codePostal: 'Code postal',
      ville: 'Ville',
      siren: 'SIREN',
      sirenAide: 'Celui que vous avez déclaré à l’activation de votre agence.',
      tva: 'Numéro de TVA intracommunautaire',
      tvaAide: 'Facultatif. Il doit correspondre à votre SIREN.',
      enregistrer: 'Enregistrer les coordonnées',
      enregistrees: 'Coordonnées enregistrées. Elles figureront sur vos prochaines factures.',
      erreurs: {
        refuse: 'Seul un administrateur d’une agence vérifiée peut enregistrer ces coordonnées.',
        siren: 'Votre agence n’a pas de SIREN enregistré. Écrivez-nous pour le corriger.',
        invalide:
          'Vérifiez la saisie : une raison sociale, une adresse, un code postal à cinq chiffres et une ville, en lettres, chiffres et ponctuation courante.',
        tva: 'Ce numéro de TVA ne correspond pas au SIREN de votre agence.',
        indisponible: 'Les coordonnées n’ont pas pu être enregistrées. Réessayez dans un instant.',
      } as Record<string, string>,
    },
    mandat: {
      titre: 'Prélèvement SEPA',
      explication:
        'Avec un mandat, chaque facture est présentée au prélèvement cinq jours après son émission. Un courriel vous l’annonce avant, avec le montant et la date.',
      aucun: 'Aucun mandat signé. Vos factures se règlent par carte, depuis cette page.',
      actif: (fin: string, reference: string, date: string) =>
        `Mandat signé le ${date}, sur le compte se terminant par ${fin}. Référence du mandat : ${reference}.`,
      signer: 'Signer un mandat de prélèvement',
      signerAide:
        'Le mandat se signe sur la page sécurisée de Stripe, notre prestataire de paiement. Cloison ne reçoit jamais votre IBAN : il n’en garde que les quatre derniers caractères, pour vous désigner le compte.',
      remplacer: 'Changer de compte bancaire',
      retirer: 'Retirer le mandat',
      retirerAide:
        'Un prélèvement déjà présenté suit son cours. Les factures suivantes se régleront par carte.',
      enCours:
        'Votre mandat est en cours d’enregistrement. Rechargez cette page dans quelques minutes.',
      coordonneesDAbord: 'Enregistrez d’abord vos coordonnées de facturation.',
      retire: 'Mandat retiré. Vos prochaines factures se régleront par carte.',
      indisponible: 'Le mandat n’a pas pu être ouvert. Réessayez dans un instant.',
    },
    mois: {
      titre: 'Mois en cours',
      aucun: 'Aucun acte signé ce mois-ci.',
      resume: (n: number, total: string) =>
        n > 1
          ? `${n} actes signés ce mois-ci, pour ${total}.`
          : `1 acte signé ce mois-ci, pour ${total}.`,
      dejaRegle: (montant: string) => `Dont ${montant} déjà réglés par carte.`,
      prochaine: 'Leur facture sera émise au début du mois prochain.',
      attente: (n: number) =>
        n > 1
          ? `${n} actes d’un mois terminé attendent leur facture.`
          : '1 acte d’un mois terminé attend sa facture.',
      attenteAide:
        'Elle est émise dès que vos coordonnées sont enregistrées et qu’aucun règlement par carte n’est en cours sur ces actes.',
    },
    releves: {
      titre: 'Factures',
      aucune: 'Aucune facture pour l’instant.',
      aucuneAide: 'La première sera émise au début du mois qui suit votre prochain acte signé.',
      periode: (mois: string) => `Actes signés en ${mois}`,
      complementaire: 'Facture complémentaire',
      actes: (n: number) => (n > 1 ? `${n} actes` : '1 acte'),
      numero: (numero: string) => `Facture n° ${numero}`,
      emise: (date: string) => `Émise le ${date}`,
      total: 'Total',
      dejaRegle: 'Déjà réglé par carte',
      net: 'Reste à régler',
      echeance: (date: string) => `Échéance le ${date}`,
      telecharger: 'Télécharger la facture',
      preparation: 'Le document de cette facture est en préparation.',
      etat: 'État du règlement',
      etats: {
        regle: 'Réglée',
        prelevementPrevu: (date: string) => `Prélèvement prévu à partir du ${date}`,
        prelevementEnCours: 'Prélèvement en cours',
        carteEnCours: 'Paiement par carte en attente',
        aRegler: 'À régler',
        aExaminer: 'Règlement à examiner',
      },
      prelevementDelai:
        'Un prélèvement SEPA met plusieurs jours ouvrés à être confirmé par votre banque.',
      prelevementPresente:
        'Le prélèvement a été présenté à votre banque. Sa confirmation prend plusieurs jours ouvrés.',
      echecs: {
        provision: 'Le prélèvement a été refusé : provision insuffisante.',
        mandat: 'Le prélèvement n’a pas abouti : le mandat n’est plus actif.',
        compte: 'Le prélèvement a été refusé : le compte est clos ou bloqué.',
        conteste: 'Le prélèvement a été contesté auprès de votre banque.',
        autre: 'Le prélèvement a été refusé par votre banque.',
      } as Record<string, string>,
      payerCarte: 'Régler par carte',
      payerPrelevement: 'Régler par prélèvement',
      plusDePrelevement:
        'Trois prélèvements ont déjà été tentés pour cette facture : elle se règle maintenant par carte.',
      examiner:
        'Ce règlement demande une vérification de notre part. Écrivez-nous si vous avez une question.',
      suite: 'Factures plus anciennes',
    },
    actes: {
      titre: 'Actes',
      surFacture: (numero: string) => `Facture n° ${numero}`,
      aVenir: 'Sur la facture du mois',
    },
    courriels: {
      releve: {
        sujet: (mois: string) => `Votre facture Cloison de ${mois}`,
        texte: (n: number, mois: string, numero: string, total: string) =>
          n > 1
            ? `Votre facture n° ${numero} regroupe les ${n} actes signés en ${mois}, pour un total de ${total}.`
            : `Votre facture n° ${numero} porte sur l’acte signé en ${mois}, pour un total de ${total}.`,
        acquittee: 'Ces actes ont déjà été réglés par carte : il ne reste rien à payer.',
        prelevement: (net: string, date: string, fin: string, reference: string) =>
          `${net} seront présentés au prélèvement à partir du ${date}, sur le compte se terminant par ${fin}, au titre du mandat ${reference}.`,
        aRegler: (net: string, echeance: string) =>
          `Il reste ${net} à régler avant le ${echeance}, par carte ou par prélèvement, depuis votre espace.`,
        bouton: 'Voir la facture',
        note: 'La facture se télécharge depuis la rubrique Règlements de votre espace. Ce message est envoyé aux administrateurs de l’agence, quels que soient leurs réglages de notification.',
      },
      echec: {
        sujet: (numero: string) => `Le prélèvement de la facture ${numero} n’a pas abouti`,
        texte: (numero: string, net: string) =>
          `Le prélèvement de ${net} pour la facture n° ${numero} n’a pas abouti.`,
        suite: (echeance: string) =>
          `Vous pouvez la régler par carte depuis votre espace, avant le ${echeance}.`,
        bouton: 'Régler la facture',
        note: 'Ce message est envoyé aux administrateurs de l’agence, quels que soient leurs réglages de notification.',
      },
    },
  },
}
