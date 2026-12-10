export const codesRecuperation = {
  titre: 'Codes de récupération',
  aide: 'Dix codes à usage unique, à préparer avant de perdre votre téléphone. Avec le lien de connexion reçu par e-mail, un code vous permet de retirer vos applications perdues et d’en enregistrer une nouvelle, sans attendre un administrateur.',
  aucun: 'Aucun jeu de codes n’est préparé.',
  restant: (n: number) =>
    n === 0
      ? 'Tous vos codes ont été utilisés. Préparez un nouveau jeu.'
      : `${n} code${n > 1 ? 's' : ''} encore disponible${n > 1 ? 's' : ''}.`,
  creer: 'Créer mes codes de récupération',
  remplacer: 'Remplacer mes codes de récupération',
  confirmer: 'Je confirme le remplacement : mes anciens codes deviendront inutilisables.',
  accordRequis: 'Cochez la confirmation pour remplacer vos codes actuels.',
  attente: 'Préparation en cours…',
  liste: 'Vos codes à usage unique',
  conserver:
    'Ces codes ne seront plus jamais affichés. Conservez-les maintenant, à l’écart de votre téléphone : gestionnaire de mots de passe ou papier rangé. Ne les envoyez à personne, pas même au support.',
  telecharger: 'Télécharger mes codes',
  fichier: 'cloison-codes-recuperation.txt',
  enteteFichier:
    'Cloison : codes de récupération à usage unique. À conserver à l’écart de votre téléphone. Ne les communiquez à personne.',
  masquer: 'J’ai conservé mes codes, les masquer',
  masques: 'Codes masqués. Actualisez la page pour voir combien il vous en reste.',
  erreur:
    'Opération impossible. Actualisez la page et réessayez. Vos codes actuels restent valables.',
  indisponible: 'Les codes de récupération sont indisponibles pour le moment.',
  connexion: {
    titre: 'Téléphone perdu ? Utiliser un code de récupération',
    aide: 'Le code retire vos applications d’authentification et déconnecte vos autres appareils. Vous enregistrerez ensuite une nouvelle application avant d’accéder à votre espace.',
    code: 'Code de récupération',
    aideCode: 'Seize caractères, avec ou sans tirets.',
    valider: 'Utiliser ce code',
    attente: 'Vérification en cours…',
    accepte:
      'Code accepté. Vos anciennes applications sont retirées : configurez maintenant une nouvelle application pour accéder à votre espace, puis remplacez vos codes depuis les réglages.',
  },
  invalide: 'Code non reconnu ou déjà utilisé. Vérifiez-le et réessayez.',
  limite: 'Trop d’essais. Patientez un quart d’heure avant de réessayer.',
}
