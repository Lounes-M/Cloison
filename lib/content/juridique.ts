/**
 * Les textes des pages juridiques.
 *
 * Ils decrivent ce que le produit fait reellement, tel que les migrations le
 * fixent : durees, destinataires, chiffrement. Une regle changee dans le code
 * doit changer ici dans la meme PR. Ils doivent etre relus par un conseil
 * avant le premier dossier reel ; ce qui depend de l’identite de l’editeur
 * vient de `lib/juridique/editeur.ts`, jamais d’une valeur ecrite ici.
 *
 * Les pages juridiques vouvoient tout le monde : elles s’adressent a la fois
 * au locataire, au garant et a l’agence.
 */

import { prixActe, prixLocataire } from './tarifs'

export const versionConditions = 'conditions-2026-12-23'

export const juridique = {
  aCompleter: 'À compléter',
  immatriculation: 'En cours d’immatriculation',
  miseAJour: 'Dernière mise à jour : 23 décembre 2026.',
  navigation: 'Informations légales',
  liens: {
    mentions: { label: 'Mentions légales', href: '/mentions-legales' },
    confidentialite: { label: 'Confidentialité', href: '/confidentialite' },
    conditions: { label: 'Conditions', href: '/conditions' },
    accessibilite: { label: 'Accessibilité', href: '/accessibilite' },
  },
} as const

/**
 * L’identite de l’editeur, telle que le registre du commerce l’enregistre.
 *
 * Cloison est une marque exploitee par LM Services : c’est cette societe qui
 * edite le site et encaisse, et c’est elle que les pages juridiques nomment.
 * Ces valeurs sont ecrites ici, et traduites dans `en/juridique.ts`, plutot
 * que lues dans des variables : elles suivent ainsi la langue de la page. La
 * TVA n’y figure pas : elle depend du regime reel de la societe, et se declare
 * par `EDITEUR_TVA`.
 */
export const identiteEditeur = {
  denomination: 'LM Services',
  forme: 'SASU, société par actions simplifiée unipersonnelle',
  capital: '1 000 €',
  siren: '994 493 435',
  rcs: '994 493 435 R.C.S. Paris',
  adresse: '231 rue Saint-Honoré, 75001 Paris',
  courriel: 'contact@cloison.immo',
  directeurPublication: 'Le président de LM Services',
} as const

/** La mention fiscale du prix, selon que l’editeur facture la TVA ou non. */
export const mentionTva = {
  ttc: 'Prix toutes taxes comprises.',
  franchise: 'TVA non applicable, article 293 B du CGI.',
} as const

export const mentionsLegales = {
  titre: 'Mentions légales',
  description: 'Éditeur, directeur de la publication et hébergement du site Cloison.',
  editeur: 'Éditeur',
  libelles: {
    denomination: 'Dénomination',
    forme: 'Forme juridique',
    capital: 'Capital social',
    siren: 'SIREN',
    rcs: 'Immatriculation',
    tva: 'TVA intracommunautaire',
    adresse: 'Siège',
    telephone: 'Téléphone',
    courriel: 'Contact',
    directeurPublication: 'Directeur de la publication',
  },
  hebergement: 'Hébergement',
  hebergementTexte: [
    'Le site et ses fonctions serveur sont hébergés par Vercel Inc., 440 N Barranca Avenue #4133, Covina, CA 91723, États-Unis. L’application s’exécute dans la région de Francfort (Union européenne).',
    'La base de données, l’authentification et les pièces chiffrées sont hébergées par Supabase, dans l’Union européenne.',
  ],
  donnees: 'Données personnelles et cookies',
  donneesTexte:
    'Cloison traite des données personnelles en qualité de responsable de traitement. La page Confidentialité détaille les données concernées, leur durée de conservation, leurs destinataires et la manière d’exercer vos droits. Le site ne dépose que les cookies strictement nécessaires à son fonctionnement : aucun cookie publicitaire, aucune mesure d’audience.',
  autres: 'Propriété et signalement',
  propriete:
    'Le code, les textes, la marque et les éléments graphiques de Cloison sont protégés. Aucune licence n’est accordée par la consultation du site.',
  signalement:
    'Pour signaler un contenu ou une vulnérabilité, écrivez à l’adresse de contact ci-dessus. Les vulnérabilités peuvent aussi être signalées en privé depuis la page sécurité du dépôt public.',
} as const

type Section = { id: string; titre: string; paragraphes: readonly string[] }

export const confidentialite = {
  titre: 'Confidentialité',
  description:
    'Ce que Cloison fait des données du locataire, du garant et des agences, combien de temps et avec qui.',
  introduction:
    'Cloison sépare trois espaces : le locataire suit son dossier, le garant dépose ses pièces de son côté, l’agence consulte le dossier complet. Cette page dit quelles données chacun confie, pourquoi, pour combien de temps, et comment exercer vos droits.',
  responsable: (denomination: string) =>
    `Le responsable du traitement est ${denomination}, éditeur de Cloison. L’agence à qui un dossier est transmis décide seule de la suite donnée à la candidature : pour cette décision et ce qu’elle conserve dans ses propres outils, elle est responsable de son propre traitement.`,
  sections: [
    {
      id: 'donnees',
      titre: 'Les données traitées',
      paragraphes: [
        'Locataire : adresse e-mail, nom, montant du loyer, statut du dossier, et, si vous réglez le dossier, la trace du paiement transmise par Stripe. Cloison ne reçoit jamais votre numéro de carte.',
        'Garant : adresse e-mail, nom, prénom, adresse postale, revenu net mensuel déclaré, étendue de l’engagement, mention de cautionnement que vous saisissez vous-même, et les justificatifs que vous déposez (bulletins de paie, avis d’imposition, pièce d’identité, justificatif de domicile, contrat de travail).',
        'Pour préparer l’acte de cautionnement, l’agence indique aussi la civilité, la date et le lieu de naissance du garant, le nom du locataire, le nom et l’adresse du bailleur et l’adresse du logement. Ces informations ne figurent que dans l’acte, à l’exception du nom du locataire et de l’adresse du logement, que Cloison garde aussi avec l’acte, chiffrés, pour le registre de l’agence.',
        'L’agence peut aussi remettre le bail au garant par Cloison, comme la loi le prescrit au bailleur. Ce fichier est chiffré et n’est lu que par l’agence et par le garant : Cloison ne lit pas son contenu, et le locataire n’y accède pas ici. La date de son dépôt et celle de chaque ouverture par le garant sont enregistrées. Il est conservé avec l’acte et effacé avec lui.',
        // La candidature complete (migration 0112) : le lien DossierFacile et la garantie declaree.
        'Le locataire peut joindre à son dossier le lien de partage de son DossierFacile, le service public où il constitue son propre dossier de location. Cloison ne garde que ce lien, chiffré avant d’être enregistré : aucune pièce du locataire n’est copiée ni stockée ici. Seule l’agence rattachée au dossier peut l’ouvrir, sur le site de DossierFacile, auquel Cloison ne transmet rien. Chaque ouverture est comptée, et le locataire voit ce compte. Il peut remplacer ou retirer son lien. Le lien est effacé dès que le dossier est signé, refusé, clos ou confié à une autre agence, et au plus tard avec le dossier.',
        'Un locataire dont la garantie vient d’un organisme, et non d’une personne, peut le déclarer : Cloison enregistre le nom de l’organisme et la date, sans pièce ni numéro. C’est une déclaration, que Cloison ne vérifie pas. Seule l’agence rattachée au dossier la voit, et le locataire peut la retirer. Elle est effacée dès qu’un garant est désigné ou que le dossier n’est plus en cours, et au plus tard avec le dossier. Ce lien et cette déclaration sont facultatifs : ils font partie du dossier que le locataire transmet à l’agence, à sa demande.',
        // Inviter mon agence (migration 0114) : la designation, le courriel unique et le refus.
        'Le locataire dont l’agence n’est pas encore sur Cloison peut l’inviter, en la désignant par son domaine professionnel ou par son adresse e-mail. Cloison garde cette désignation avec le dossier, le temps de l’invitation, et le locataire peut la retirer. Rien du dossier n’est visible de cette agence tant que Cloison ne l’a pas vérifiée : le dossier lui est alors rattaché, comme le locataire l’a autorisé.',
        'À la demande du locataire, Cloison écrit une fois à l’agence invitée, sans relance, à l’adresse qui la désigne ou à celle que le locataire indique dans son domaine. Ce courriel lui donne l’adresse e-mail du locataire, pour qu’elle sache qui l’invite, et rien de son dossier. Une adresse indiquée pour ce seul envoi n’est conservée chez Cloison que chiffrée, le temps de l’envoi. Cloison garde ensuite des empreintes de l’adresse et de son domaine, calculées avec une clé secrète, pour ne pas écrire deux fois à la même adresse ni trop souvent à une même agence. Le destinataire peut refuser toute nouvelle invitation depuis ce courriel : Cloison garde alors une empreinte de son adresse, qui ne sert qu’à ne plus lui écrire.',
        // Candidater ailleurs (migration 0115) : la recherche du locataire, la demande faite au garant et sa reponse.
        'Le locataire peut ouvrir, depuis son dossier, une nouvelle candidature pour une autre agence ou un autre logement. Cloison garde alors le lien entre ses candidatures : lesquelles vont ensemble, quand chacune a été ouverte et depuis laquelle. Ce lien lui sert à passer de l’une à l’autre et à ne régler qu’une fois. Aucune agence ne voit les autres candidatures : chacune ne connaît que le dossier qui lui est adressé.',
        'Pour une nouvelle candidature, le locataire peut demander à son garant de présenter son dossier à la nouvelle agence : l’adresse e-mail du garant y figure dès cette demande, comme lorsqu’un locataire désigne son garant. Le garant reçoit une demande qui nomme cette agence et y répond lui-même, depuis son espace. S’il accepte, ses pièces sont copiées dans la nouvelle candidature et chiffrées à nouveau, sous la clé de celle-ci : la nouvelle agence les consulte comme celles de tout dossier, en images filigranées, et chaque ouverture est inscrite au journal. Seules les pièces sont copiées : le garant déclare ses revenus et écrit sa mention pour chaque bail. S’il refuse, rien n’est copié, son adresse est retirée de la nouvelle candidature et le locataire en est prévenu, sans motif.',
        'Cloison enregistre la réponse du garant, agence par agence : son accord ou son refus, sa date, la version du texte qu’il a approuvé et le bilan de la copie. Pour chaque pièce copiée, Cloison garde aussi la pièce dont elle vient, la date de son dépôt et une empreinte de son contenu : seul le garant les lit. Chaque pièce déchiffrée pour cette copie est inscrite au journal de la candidature d’où elle vient, comme une ouverture par le garant.',
        // L'accord du bailleur par lien (migration 0117) : ce que le bailleur lit, et ce qui est garde de lui.
        'L’agence peut envoyer au bailleur du logement un lien vers la synthèse d’un dossier complet. Cette synthèse donne le nom du locataire et celui du garant, le loyer, l’étendue de l’engagement du garant, sa solvabilité sous la forme d’un ratio rapporté au loyer, l’état de l’examen des pièces par l’agence et celui de l’acte. Elle ne contient aucun justificatif ni aucun montant de revenu. Le bailleur ne la lit qu’après l’avoir demandée sur la page de son lien, et chaque affichage est inscrit au journal du dossier, que le garant peut lire.',
        'Bailleur : l’adresse e-mail que l’agence indique pour lui écrire, la date de chaque affichage de la synthèse et sa réponse, c’est-à-dire son accord ou sa demande d’en parler avec l’agence. Cloison ne conserve pas son adresse : elle n’est gardée que chiffrée, le temps que le courriel parte, et il n’en reste ensuite qu’une forme masquée, sa première lettre et son domaine, que l’agence relit dans le dossier. Avec un accord, Cloison garde la synthèse telle que le bailleur l’a acceptée. Cette réponse est donnée depuis un lien envoyé à une adresse : ce n’est pas une signature.',
        'Agence : adresse e-mail professionnelle de chaque collaborateur, rôle dans l’agence, et pour la vérification de l’agence, son SIREN et son numéro de carte professionnelle.',
        'Pour tous : la langue choisie, français ou anglais, pour afficher votre espace et vous écrire dans cette langue.',
        'Pour tous : un journal des consultations (qui a ouvert quoi, et quand) et, contre les abus, des empreintes d’adresse IP et d’adresse e-mail calculées avec une clé secrète, sans l’adresse elle-même.',
        // La mesure du parcours (migrations 0109, 0110, 0112 et 0114) : ce que le journal porte, et rien de plus.
        'Pour mesurer comment le service fonctionne, Cloison tient un journal des étapes franchies par chaque dossier : création, agence invitée, garant désigné ou garantie d’organisme déclarée, dossier du locataire partagé, premier dépôt, dossier complet, décision de l’agence, acte préparé, validé, signé. Chaque ligne porte un identifiant tiré au hasard, l’agence et l’heure, sans les minutes : ni nom, ni adresse, ni montant, ni identifiant du dossier. Elle dit aussi qui a ouvert le dossier, l’agence ou le locataire, et par où il a rejoint l’agence : son domaine, le lien de candidature d’un logement, le QR code de ce lien ou une invitation. Quand la personne qui ouvre un lien d’invitation indique qu’elle loue sans agence, ce journal le compte une fois pour le dossier, sans rien enregistrer sur elle.',
        'Aucune donnée de santé, d’opinion ou biométrique n’est demandée. La pièce d’identité n’est ni lue automatiquement ni comparée à un visage.',
      ],
    },
    {
      id: 'finalites',
      titre: 'Pourquoi, et sur quelle base',
      paragraphes: [
        'Constituer un dossier de garantie locative à la demande du locataire et le transmettre à l’agence qu’il a choisie : mesures précontractuelles prises à sa demande. Pour le garant, qui dépose lui-même ses pièces : intérêt légitime de l’agence à vérifier la garantie qui lui est proposée.',
        'Écrire une fois à l’agence qu’un locataire invite, pour qu’elle puisse recevoir son dossier : intérêt légitime du locataire et de Cloison. Ce courriel s’adresse à un professionnel, au sujet de son activité, et son destinataire peut refuser toute nouvelle invitation : Cloison ne garde alors que ce qu’il faut pour respecter ce refus.',
        'Présenter à une autre agence le dossier d’un garant, quand le locataire candidate ailleurs : même base que pour tout dossier, l’intérêt légitime de cette agence à vérifier la garantie qui lui est proposée. La copie n’a lieu qu’avec l’accord du garant, donné pour cette agence et enregistré. Son refus ne change rien à ses autres dossiers.',
        'Présenter au bailleur la synthèse d’un dossier et recueillir sa réponse : intérêt légitime de l’agence, qui loue pour son compte, et du bailleur, avec qui le bail se conclut et envers qui le garant s’engage. La synthèse se limite à ce qu’il faut pour cette décision. Les données du bailleur sont traitées pour lui écrire et pour transmettre sa réponse à l’agence, sur la même base.',
        'Fournir l’espace agence et facturer le service : exécution du contrat avec l’agence.',
        'Encaisser le paiement du locataire et tenir la comptabilité : exécution du contrat et obligations légales.',
        'Sécuriser le service, limiter les abus et garder la trace des consultations : intérêt légitime de Cloison et des personnes dont les pièces sont protégées.',
        'Mesurer le parcours des dossiers, c’est-à-dire combien franchissent chaque étape et en combien de temps, pour améliorer le service : intérêt légitime de Cloison. Seule l’équipe de Cloison lit ces mesures, sous forme de nombres, et elles ne servent à aucune décision sur une personne.',
      ],
    },
    {
      id: 'destinataires',
      titre: 'Qui voit quoi',
      paragraphes: [
        'Le locataire ne voit jamais les pièces, le revenu ni le ratio du garant : la base de données le refuse, pas seulement l’écran.',
        'L’agence rattachée au dossier consulte les pièces sous forme d’images, filigranées au nom de la personne qui les ouvre. Chaque ouverture est inscrite au journal, que le garant peut lire. L’agence ne reçoit jamais le fichier d’origine.',
        'Une agence invitée par un locataire ne voit rien du dossier avant d’être vérifiée. L’équipe de Cloison voit quelles agences sont invitées, et par combien de dossiers, pour traiter leur inscription : l’adresse d’une agence qui n’a pas encore de compte lui est masquée.',
        'Quand un locataire candidate auprès de plusieurs agences, chacune ne voit que son propre dossier : ni les autres candidatures, ni les autres agences. Les pièces d’un garant ne sont présentées à une autre agence que s’il l’accepte ou les y dépose lui-même, agence par agence.',
        'Le bailleur à qui l’agence envoie un lien ne voit que la synthèse du dossier : ni les pièces, ni le revenu du garant, ni le journal. Le lien part dans un courriel de Cloison, à l’adresse que l’agence indique : l’agence ne le détient pas, et elle peut le retirer. La réponse du bailleur n’est transmise qu’à l’agence : ni le locataire ni le garant ne la voient ici. Le garant lit dans son historique qu’un lien a été envoyé au bailleur, et quand la synthèse a été affichée.',
        'Les pièces sont chiffrées avant d’être stockées. La clé qui les protège est conservée chez un autre hébergeur que les pièces elles-mêmes.',
        'Les équipes de Cloison n’ouvrent une pièce que pour répondre à une demande d’exercice de vos droits ou à une obligation légale.',
      ],
    },
    {
      id: 'durees',
      titre: 'Combien de temps',
      paragraphes: [
        'Un dossier sans pièce est effacé 30 jours après son ouverture. Un dossier avec pièces est effacé trois mois après son ouverture : pièces, clés de chiffrement, engagements et journal des consultations disparaissent ensemble.',
        'Un lien d’accès au dossier vaut sept jours au plus, dans la limite de la durée du dossier, et le renvoyer révoque le précédent. Un brouillon d’engagement est conservé sept jours au plus.',
        'L’historique des changements d’accès dans une agence est conservé 90 jours. Les empreintes utilisées contre les abus ne durent que le temps de leur fenêtre, d’une heure au plus. Une demande de démonstration envoyée par une agence est effacée douze mois au plus après son envoi.',
        'L’invitation d’une agence est effacée dès que le dossier rejoint une agence, que le locataire la retire ou que le dossier n’est plus en cours, et au plus tard avec le dossier. Les empreintes gardées après un courriel d’invitation sont effacées au bout de trente jours. L’empreinte d’une adresse qui a refusé toute invitation est conservée sans limite de durée : c’est elle qui permet de ne plus lui écrire.',
        'Le lien entre les candidatures d’un locataire est effacé avec chacune d’elles et disparaît avec la dernière. Une demande de présentation restée sans réponse est effacée si le locataire la retire ou change de garant. La réponse du garant, accord ou refus, est conservée avec la candidature à laquelle elle répond et effacée avec elle. Ni ce lien ni cette réponse ne survivent au dossier, même quand un acte signé est conservé plus longtemps.',
        'Un lien envoyé au bailleur vaut sept jours au plus, dans la limite de la durée du dossier, et l’agence peut le retirer avant. La synthèse reste affichée trente minutes après chaque demande du bailleur. Le lien, le décompte de ses affichages et la réponse du bailleur sont conservés avec le dossier et effacés avec lui, même quand un acte signé est conservé plus longtemps. Ils sont effacés aussi quand le dossier est confié à une autre agence : seules restent alors, dans l’historique du dossier, la mention de l’envoi et celle de chaque affichage.',
        'Le journal des étapes est détaché du dossier quand celui-ci est effacé : il ne reste que l’étape, l’agence et l’heure. Ces lignes sont effacées au bout de vingt-quatre mois.',
        'Les écritures comptables liées à un paiement sont conservées dix ans, comme l’exige la loi.',
      ],
    },
    {
      id: 'prestataires',
      titre: 'Où, et avec quels prestataires',
      paragraphes: [
        'Vercel exécute l’application dans la région de Francfort. Supabase héberge la base de données et les pièces chiffrées dans l’Union européenne. Resend achemine les courriels. Stripe traite le paiement par carte du locataire.',
        'Ces prestataires agissent sur instruction de Cloison, dans le cadre d’accords de traitement. Lorsqu’un prestataire relève d’un pays hors de l’Union européenne, le transfert est encadré par les clauses contractuelles types de la Commission européenne ou par le cadre de protection des données entre l’Union européenne et les États-Unis.',
      ],
    },
    {
      id: 'cookies',
      titre: 'Cookies et courriels',
      paragraphes: [
        'Cloison ne dépose aucun cookie publicitaire, aucun cookie de mesure d’audience et aucun traceur tiers. Les seuls cookies utilisés sont strictement nécessaires au service : celui qui porte votre lien d’accès au dossier, celui qui porte le lien d’un garant vers son acte signé, celui qui porte le lien envoyé à un bailleur, celui qui maintient la session d’un collaborateur d’agence, et celui qui retient la langue choisie. Ils sont exemptés de consentement, ce qui explique l’absence de bandeau.',
        'Les cookies d’accès au dossier, à l’acte signé et au lien d’un bailleur durent sept jours au plus, celui de la langue un an. Vous pouvez les supprimer depuis votre navigateur : il faudra alors rouvrir votre lien ou vous reconnecter.',
        'Les courriels envoyés par Cloison ne contiennent ni image distante ni pixel de suivi : leur ouverture n’est signalée à personne. Cloison ne demande jamais de pièce ni de mot de passe par courriel.',
      ],
    },
  ] satisfies readonly Section[],
  sauvegardes: (jours: number) =>
    `Les sauvegardes techniques sont conservées ${jours} jours au plus, puis écrasées : une donnée effacée disparaît aussi des sauvegardes au plus tard ${jours} jours après son effacement. Elles servent uniquement à rétablir le service après un incident, jamais à consulter un dossier effacé.`,
  facultatifs: {
    signature: {
      docage:
        'La signature électronique de l’acte de cautionnement est confiée à Docage, prestataire français de signature électronique, qui reçoit aussi le numéro de téléphone du garant, nécessaire à la signature. L’acte signé est conservé selon la durée indiquée au moment de la signature, distincte de celle des justificatifs.',
      youtrust:
        'La signature électronique de l’acte de cautionnement est confiée à Youtrust, prestataire de signature électronique hébergé en France, qui reçoit aussi le numéro de téléphone du garant, nécessaire à la signature. L’acte signé est conservé selon la durée indiquée au moment de la signature, distincte de celle des justificatifs.',
    },
    // L’acces durable du garant a son acte (migration 0108) : annonce avec la signature.
    accesDurable:
      'Tant que l’acte signé est conservé, le garant peut le retrouver depuis la page « Retrouver mon acte », en saisissant l’adresse e-mail à laquelle il avait été invité. Pour cela, Cloison garde avec l’acte cette adresse, chiffrée, et une empreinte de cette adresse calculée avec une clé secrète : elle permet de retrouver l’acte sans lire l’adresse. Le lien est envoyé à l’adresse conservée avec l’acte, jamais à celle qui vient d’être saisie. Il vaut sept jours au plus, et son émission comme chaque ouverture de l’acte sont enregistrées. Ce traitement repose sur l’intérêt légitime du garant à garder l’accès à l’acte qui l’engage. L’adresse, son empreinte et ces accès sont effacés avec l’acte.',
    // Le registre des cautionnements de l’agence (migration 0111) : annonce avec la signature.
    registre:
      'Une fois l’acte signé, l’agence qui l’a fait signer le retrouve dans son registre des cautionnements, aussi longtemps que l’acte est conservé. Pour cela, Cloison garde avec l’acte, chiffrés avec la même clé, le nom du locataire, l’adresse du logement, la nature de l’engagement, son plafond et sa date de fin : tels que l’acte les énonce quand Cloison l’a rédigé, tels que l’agence les a saisis quand elle a apporté son propre acte. Seule cette agence les lit. Elle peut y noter la fin du bail ou une résiliation reçue du garant et, pour une colocation, la date d’effet du congé d’un colocataire et celle où son remplaçant figure au bail. Elle peut aussi exporter son registre, ou réunir l’acte et sa preuve de signature en vue d’un recours : chaque export est inscrit au journal de l’acte. Quatre-vingt-dix jours avant la fin d’un engagement à durée déterminée, elle en est prévenue par un courriel qui ne nomme personne. Ce traitement repose sur l’intérêt légitime de l’agence à suivre les engagements qu’elle a fait signer. Ces informations sont effacées avec l’acte.',
    ocr: 'À la demande explicite d’une agence, une pièce autre que la pièce d’identité peut être lue par un service de reconnaissance de texte (OpenRouter) pour faciliter sa relecture. Cette lecture ne prend aucune décision et n’est jamais déclenchée automatiquement.',
    // Le moteur documentaire distant : nomme si l’hebergeur est declare.
    moteurDocumentaire: (hebergeur: string | null) =>
      `À leur dépôt, puis à chaque consultation, les pièces sont vérifiées et converties en images sur un serveur dédié à ce seul traitement, ${hebergeur ? `hébergé par ${hebergeur}` : 'chez un hébergeur distinct de ceux cités plus haut'}. Elles y passent en clair le temps du traitement et n’y sont pas conservées.`,
    // Le code 2D-Doc de l’avis : lu au depot pour le garant (ADR 0031), verifie a la demande de l’agence (ADR 0021).
    codeAvis:
      'Quand un avis d’imposition est déposé, Cloison lit le code 2D-Doc que l’administration y imprime, pour dire aussitôt au garant sur quelle année de revenus porte l’avis. À la demande explicite de l’agence, Cloison vérifie aussi la signature de ce code et lui montre les valeurs signées, pour qu’elle les compare à l’avis : cette demande est inscrite au journal du dossier. Aucune IA n’intervient. Pour vérifier la signature, Cloison télécharge le certificat de l’administration auprès de l’organisme qui l’a délivré, en ne lui transmettant que la référence de ce certificat : rien de la personne ni du contenu de l’avis. Le résultat de ces lectures n’est pas enregistré dans le dossier et ne décide de rien.',
    // Les deux indices sur un bulletin de paie (ADR 0039) : a la demande de l’agence, sans IA.
    controleEmployeur:
      'À la demande explicite d’une agence, Cloison peut interroger l’annuaire public des entreprises, un service de l’État, avec le numéro SIRET que l’agent lit sur un bulletin de paie et saisit lui-même. L’agence y lit ce que l’annuaire publie de cet employeur : sa dénomination, son état d’activité, sa date de création, son code d’activité et la commune de l’établissement. Seul ce numéro est transmis à l’annuaire : rien du garant ni de la pièce. La demande est inscrite au journal du dossier. Ni le numéro, ni la réponse ne sont enregistrés, et ce contrôle ne décide de rien.',
    proprietesPdf:
      'À la demande explicite d’une agence, Cloison peut lire les propriétés du fichier d’un bulletin de paie déposé en PDF : le logiciel qui l’a produit, ses dates de création et de modification, le nombre de ses enregistrements et la présence d’une signature électronique. L’agence apprend « PDF d’origine » ou « non vérifiable », avec ce que le fichier déclare de lui-même, et rien de plus. Aucune IA n’intervient et la pièce n’est envoyée à aucun destinataire de plus : la lecture se fait là où les pièces sont déjà vérifiées et converties en images. La demande est inscrite au journal du dossier. Le résultat n’est pas enregistré et ne décide de rien.',
    lectureGarant:
      'À votre demande explicite, une IA accessible par OpenRouter peut lire vos bulletins de paie et votre attestation de pension pour vous proposer un revenu net mensuel. Seuls le mois et le montant net payé sont extraits, sans conservation par le fournisseur. La proposition n’est enregistrée que si vous la reportez et l’enregistrez vous-même. La pièce d’identité n’est jamais envoyée.',
    comparaisonAgence:
      'À la demande explicite d’une agence, une IA accessible par OpenRouter peut lire les bulletins de paie et l’attestation de pension du garant, sur une copie filigranée, pour comparer le revenu déclaré aux pièces. Seuls le mois et le montant net payé sont extraits, sans conservation par le fournisseur. Le résultat n’est pas enregistré et ne prend aucune décision. La pièce d’identité n’est jamais envoyée.',
    // La facturation mensuelle des agences (migration 0116) : annoncee quand elle est ouverte.
    facturationMensuelle: [
      'Pour la facturation mensuelle des agences, Cloison enregistre les coordonnées de facturation de l’agence (raison sociale, adresse, numéro de TVA) et émet ses factures. Chaque facture désigne un acte par la date de sa signature et la référence du dossier, sans nommer le locataire ni le garant. Chaque facture, son prélèvement et un prélèvement refusé sont annoncés par courriel aux administrateurs de l’agence, quels que soient leurs réglages de notification ; la facture elle-même se télécharge depuis l’espace de l’agence. Les factures et leurs règlements sont conservés dix ans, comme l’exige la loi pour les pièces comptables ; l’historique des mandats est conservé avec eux.',
      'Le mandat de prélèvement SEPA se signe sur une page de Stripe, qui reçoit l’IBAN de l’agence, le nom du titulaire du compte et l’adresse e-mail de l’administrateur qui signe, puis présente les prélèvements à la banque. Cloison ne reçoit jamais l’IBAN : il n’en garde que les quatre derniers caractères, le pays du compte, la référence du mandat et sa date. Quand un mandat est retiré ou remplacé, Cloison demande à Stripe de détacher le compte correspondant.',
    ],
  },
  openRouter: {
    inactif:
      'Aucune pièce n’est envoyée à OpenRouter, Inc., société américaine, tant que la lecture automatique est désactivée. Cet envoi, lorsqu’il existe, n’est pas un hébergement en Europe.',
    actifEurope:
      'Lorsqu’une lecture est demandée, une copie de la pièce concernée est envoyée à OpenRouter, Inc., société américaine : ce n’est pas un hébergement européen. Le serveur de lecture est imposé en Europe, sans repli. La pièce d’identité n’est pas envoyée pour la lecture du revenu.',
    actifHorsEurope:
      'Lorsqu’une lecture est demandée, une copie de la pièce concernée est envoyée à OpenRouter, Inc., société américaine : ce n’est pas un hébergement européen, et le serveur de lecture n’est pas limité à l’Union européenne. Le transfert est encadré par les clauses contractuelles types. La pièce d’identité n’est pas envoyée pour la lecture du revenu.',
  },
  droits: {
    titre: 'Vos droits',
    paragraphes: [
      'Vous pouvez demander l’accès à vos données, leur rectification, leur effacement, leur portabilité ou la limitation de leur traitement, et vous opposer à un traitement fondé sur l’intérêt légitime. Le garant peut récupérer ses propres pièces telles qu’il les a déposées.',
      'Une réponse vous est apportée dans un délai d’un mois, que la loi permet de prolonger de deux mois pour une demande complexe ; vous en êtes alors informé avant la fin du premier mois. Aucun justificatif d’identité n’est demandé par principe.',
    ],
    contact: (courriel: string) => `Pour toute demande : ${courriel}.`,
    cnil: 'Si vous estimez que vos droits ne sont pas respectés, vous pouvez saisir la CNIL.',
    lienCnil: 'https://www.cnil.fr/fr/plaintes',
  },
} as const

export const conditions = {
  titre: 'Conditions',
  description:
    'Ce que Cloison fournit au locataire, au garant et à l’agence, et ce que chacun s’engage à faire.',
  introduction:
    'Cloison prépare un dossier de garantie locative dans trois espaces séparés. Il transmet un dossier : il ne décide pas de la candidature, et ne garantit ni un logement ni la solvabilité d’un garant. Le projet d’acte de cautionnement qu’il prépare pour l’agence reprend un modèle public et les données du dossier : l’agence le relit, le complète et en reste responsable.',
  sections: [
    {
      id: 'locataire',
      titre: 'Le locataire',
      paragraphes: [
        'Vous obtenez un dossier valable trois mois à compter de son ouverture, dans lequel votre garant dépose ses pièces sans que vous les voyiez, et dont vous suivez l’avancement.',
        `Un dossier que vous ouvrez vous-même coûte ${prixLocataire}, une fois, payé par carte avant que le lien de votre garant parte. Un dossier ouvert par une agence ne vous coûte rien.`,
        // Candidater ailleurs (migration 0115) : un seul paiement par recherche.
        'Ce paiement vaut pour toute votre recherche : les candidatures que vous ouvrez ensuite depuis votre dossier, pour une autre agence ou un autre logement, ne vous coûtent rien de plus. Chaque candidature reste un dossier à part, valable trois mois à compter de sa propre ouverture.',
        'Vous fournissez une adresse e-mail à laquelle vous avez accès, désignez comme garant une personne qui a accepté de l’être et saisissez un loyer exact. Votre lien d’accès est personnel : ne le transmettez pas.',
      ],
    },
    {
      id: 'retractation',
      titre: 'Droit de rétractation du locataire',
      paragraphes: [
        'Vous disposez de quatorze jours à compter du paiement pour vous rétracter, sans avoir à vous justifier, en écrivant à l’adresse de contact indiquée dans les mentions légales.',
        'Au moment de payer, vous demandez expressément que le service commence tout de suite, pour que votre garant reçoive son lien sans attendre. Si vous vous rétractez ensuite dans les quatorze jours, vous êtes remboursé du prix, déduction faite de la part correspondant à la durée déjà écoulée sur les trois mois du dossier. Le remboursement intervient dans les quatorze jours, par le moyen de paiement utilisé.',
        'Passé ce délai, le prix reste acquis même si le dossier expire sans décision de l’agence : vous payez trois mois de coffre, pas un résultat.',
      ],
    },
    {
      id: 'garant',
      titre: 'Le garant',
      paragraphes: [
        'Vous ne payez rien, dans aucun cas.',
        'Vous déposez des pièces authentiques et qui vous concernent, déclarez un revenu exact et écrivez vous-même votre mention de cautionnement. Elle n’est jamais pré-remplie.',
        'L’acte de cautionnement que vous signerez éventuellement est un contrat entre vous et le bailleur, distinct de ces conditions. Il vous engage au-delà de la durée du dossier.',
      ],
    },
    {
      id: 'agence',
      titre: 'L’agence',
      paragraphes: [
        `Consulter un dossier est gratuit. Chaque acte signé et archivé coûte ${prixActe}. Les collaborateurs sont illimités. Un collaborateur rejoint l’espace de l’agence avec une adresse de son domaine, après accord d’un administrateur. L’ouverture de dossiers réels suit la vérification du SIREN et de la carte professionnelle de l’agence.`,
        'L’agence ne consulte que les dossiers qui lui sont transmis, dans le cadre d’une location réelle, et ne diffuse pas les pièces. Le ratio affiché est calculé sur un revenu déclaré : la vérification des pièces lui revient.',
        'Cloison peut suspendre l’accès d’une agence en cas de consultation anormale, de diffusion de pièces ou de déclaration inexacte.',
        // La facturation mensuelle (migration 0116). Ces deux paragraphes sont permanents :
        // des conditions de reglement ne dependent pas d'un drapeau, et la version acceptee au
        // paiement designe ainsi un seul texte. Les delais sont ceux de `cloturer_releves` et de
        // `prelevements_a_presenter` ; les penalites, celles que la facture porte.
        'Lorsque la facturation mensuelle est en service, les actes signés au cours d’un mois sont regroupés sur une facture émise au début du mois suivant, payable dans les trente jours de son émission, par prélèvement SEPA ou par carte. Un acte déjà réglé par carte y figure comme réglé. Si l’agence a signé un mandat de prélèvement, la facture est présentée au prélèvement au plus tôt cinq jours après son émission. Cloison l’annonce par courriel, avec le montant et la date, au moins deux jours avant de la présenter. L’agence peut retirer son mandat à tout moment depuis son espace ; un prélèvement déjà présenté suit son cours.',
        'En cas de retard de paiement d’une facture, des pénalités sont exigibles sans rappel, au taux directeur de la Banque centrale européenne majoré de dix points, ainsi qu’une indemnité forfaitaire de 40 € pour frais de recouvrement. Aucun escompte n’est accordé pour un paiement anticipé.',
      ],
    },
    {
      id: 'responsabilite',
      titre: 'Disponibilité et responsabilité',
      paragraphes: [
        'Le service peut être interrompu pour maintenance. Cloison met en œuvre les mesures décrites dans la page Confidentialité pour protéger les pièces ; sa responsabilité ne couvre pas la décision prise par l’agence ni le contenu des pièces déposées.',
      ],
    },
    {
      id: 'litiges',
      titre: 'Litiges',
      paragraphes: [
        'Ces conditions sont soumises au droit français. En cas de difficulté, écrivez d’abord à l’adresse de contact : une réponse vous est apportée sous un mois.',
      ],
    },
  ] satisfies readonly Section[],
  mediateur: (nom: string) =>
    `Si vous êtes consommateur et que votre réclamation n’a pas abouti, vous pouvez recourir gratuitement au médiateur de la consommation : ${nom}.`,
  mediation:
    'Si vous êtes consommateur et que votre réclamation écrite n’a pas abouti dans un délai de deux mois, vous pouvez recourir gratuitement à un médiateur de la consommation, conformément à l’article L. 612-1 du code de la consommation. Ses coordonnées vous sont communiquées avec la réponse à votre réclamation, et à tout moment sur simple demande à l’adresse de contact.',
  tribunaux:
    'Vous pouvez aussi saisir les tribunaux compétents ; un consommateur peut saisir celui de son domicile.',
} as const

/**
 * La declaration d’accessibilite.
 *
 * Elle ne dit que ce que le depot verifie reellement : les regles viennent de
 * `scripts/audit-accessibilite.mjs` et de ses complements, executes par la CI
 * dans trois moteurs. Elle n’affirme pas une conformite que seul un audit
 * manuel etablirait ; un controle ajoute ou retire la-bas se reporte ici.
 */
export const accessibilite = {
  titre: 'Accessibilité',
  description:
    'Ce que Cloison vérifie pour rester utilisable par tous, ce que ces contrôles ne couvrent pas, et comment signaler une difficulté.',
  etablie: 'Déclaration établie le 9 décembre 2026.',
  introduction:
    'Cloison vise le niveau AA des règles pour l’accessibilité des contenus web (WCAG 2.2), sur le site public comme dans les espaces du locataire, du garant et de l’agence.',
  sections: [
    {
      id: 'controles',
      titre: 'Ce qui est vérifié',
      paragraphes: [
        'Les pages du site public et les principaux écrans des trois espaces passent les contrôles automatiques d’axe-core sur les règles WCAG 2.2 de niveaux A et AA, contrastes compris. Ces contrôles s’exécutent à chaque modification du site, dans trois moteurs de navigateur (Chromium, Firefox et WebKit), en largeur de téléphone et d’ordinateur.',
        'Des contrôles complémentaires vérifient ce qu’axe-core ne voit pas : la langue annoncée par la page, la hiérarchie des titres, la taille des zones cliquables, le parcours au clavier avec un focus toujours visible, la commande de pause des animations et la lisibilité du texte quand les lignes sont écartées.',
      ],
    },
    {
      id: 'limites',
      titre: 'Ce que ces contrôles ne disent pas',
      paragraphes: [
        'Un contrôle automatique ne détecte qu’une partie des obstacles. Le site n’a pas encore fait l’objet d’un audit manuel complet, ni d’un audit selon le référentiel français RGAA : cette page n’affirme donc pas une conformité totale.',
        'Les justificatifs déposés sont montrés à l’agence sous forme d’images filigranées, pour protéger le garant. Le contenu de ces images ne peut pas être lu par une synthèse vocale.',
      ],
    },
    {
      id: 'contact',
      titre: 'Signaler une difficulté',
      paragraphes: [
        'Si une page, un formulaire ou une étape vous est inaccessible, écrivez-nous en indiquant la page concernée et l’outil que vous utilisez. Nous vous répondrons et chercherons avec vous une autre manière d’accomplir la démarche.',
      ],
    },
  ] satisfies readonly Section[],
  contact: 'Contact :',
} as const
