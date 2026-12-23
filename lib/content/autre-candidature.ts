/**
 * Candidater ailleurs sans tout refaire (migration 0115).
 *
 * `locataire` tutoie le locataire. `garant` vouvoie le garant, comme tout son
 * espace. Les courriels de cette fonctionnalite vivent avec les autres :
 * `liens` pour la demande faite au garant, `rappels` pour sa relance,
 * `courriels` pour le refus annonce au locataire.
 */
import { prixLocataire } from './tarifs'

const pieces = (n: number) => (n > 1 ? `${n} pièces` : `${n} pièce`)

export const autreCandidature = {
  locataire: {
    titre: 'Mes candidatures',
    aide: 'Tu peux candidater auprès d’une autre agence, ou pour un autre logement, sans tout refaire. Chaque candidature a son propre dossier et son propre suivi : aucune agence ne voit les autres.',
    aideRefus:
      'Cette candidature a été refusée, mais ton dossier n’est pas perdu : ouvre une nouvelle candidature ci-dessous, et ton garant pourra y présenter les pièces qu’il a déjà déposées.',
    apresRefus: 'Candidater ailleurs sans tout refaire',
    listeTitre: 'Tes candidatures',
    courante: 'Tu es ici',
    sansAgence: 'Sans agence',
    ouverteLe: (date: string) => `Ouverte le ${date}`,
    ouvrir: 'Ouvrir',
    couverte: 'Rien à régler pour cette candidature : le règlement de ta recherche la couvre déjà.',
    plafond:
      'Tu as cinq candidatures en cours : c’est le maximum. Tu pourras en ouvrir une autre dès que l’une d’elles sera refusée, signée ou arrivée à échéance.',
    nouvelle: {
      titre: 'Nouvelle candidature',
      champ: 'Lien de candidature de l’annonce, ou domaine e-mail de l’agence',
      aide: 'Colle le lien de candidature que l’agence a mis dans son annonce. Sans lien, indique son domaine e-mail exact, ou son adresse complète si elle utilise une adresse comme Gmail ou Orange. L’agence doit être vérifiée sur Cloison.',
      tarifRegle: 'Ta recherche est déjà réglée : cette candidature ne te fait rien payer de plus.',
      tarifARegler: `Avec le lien de candidature d’une annonce, c’est gratuit. En désignant toi-même l’agence, tu règles ${prixLocataire} une seule fois : ce règlement couvre ensuite toutes tes candidatures.`,
      garant: (adresse: string) =>
        `Ton garant (${adresse}) recevra une demande : présenter à cette agence le dossier qu’il a déjà constitué. Il l’accepte d’un geste, et rien n’est copié sans son accord.`,
      garantApresReglement: (adresse: string) =>
        `Ton garant (${adresse}) pourra présenter à cette agence le dossier qu’il a déjà constitué, d’un geste et avec son accord. Sa demande part dès l’ouverture avec un lien de candidature, et après ton règlement si tu désignes toi-même l’agence.`,
      consentement:
        'J’autorise cette agence à consulter les informations et les pièces de cette nouvelle candidature. Ce rattachement est définitif.',
      bouton: 'Ouvrir cette candidature',
      envoi: 'Ouverture…',
    },
    erreurs: {
      cible: 'Colle le lien de candidature de l’annonce, ou indique le domaine e-mail de l’agence.',
      accord: 'Coche la case d’accord pour ouvrir cette candidature.',
      agence:
        'Aucune agence vérifiée ne correspond. Vérifie son domaine, ou demande-lui son lien de candidature. Si elle n’est pas encore sur Cloison, ouvre un nouveau dossier depuis la page d’accueil pour l’inviter.',
      deja: 'Tu as déjà une candidature en cours pour ce logement.',
      debit: 'Trop de dossiers ouverts depuis cette connexion. Réessaie dans une heure.',
      echec:
        'La candidature n’a pas pu être ouverte. Vérifie le lien ou le domaine, puis réessaie dans un instant.',
      bascule:
        'Cette candidature ne peut pas être ouverte d’ici pour le moment. Utilise le lien que tu as reçu par e-mail pour elle.',
    },
    messages: {
      ouverte: (agence: string) =>
        `Ta nouvelle candidature auprès de ${agence} est ouverte, et tu es maintenant dans son dossier. Son lien vient de partir à ton adresse e-mail.`,
      ouverteSansNom:
        'Ta nouvelle candidature est ouverte, et tu es maintenant dans son dossier. Son lien vient de partir à ton adresse e-mail.',
      demandePartie: (garant: string) =>
        `${garant} a reçu ta demande par e-mail : présenter son dossier à cette agence.`,
      reglerDabord:
        'Règle cette candidature ci-dessous : tu pourras ensuite demander à ton garant d’y présenter son dossier.',
      garantADesigner: 'Il te reste à désigner ton garant, plus bas.',
      parCourriel:
        'Ta nouvelle candidature est ouverte. Son lien vient de partir à ton adresse e-mail : ouvre-le pour la rejoindre.',
    },
    presentation: {
      demandee: {
        texte: (garant: string, agence: string, date: string) =>
          `Le ${date}, tu as demandé à ${garant} de présenter son dossier à ${agence}. Il répond depuis son espace, d’un geste. S’il accepte, ses pièces sont copiées dans cette candidature : il n’a rien à redéposer.`,
        sansGarant: (agence: string, date: string) =>
          `Le ${date}, tu as demandé à ton garant de présenter son dossier à ${agence}. Il répond depuis son espace, d’un geste.`,
        renvoyer: 'Renvoyer la demande',
        autre: 'Choisir un autre garant',
        autreAide:
          'Renvoyer la demande lui adresse un nouveau lien, qui remplace le précédent. Choisir un autre garant retire la demande.',
      },
      acceptee: (agence: string, date: string) =>
        `Ton garant a accepté le ${date} de présenter son dossier à ${agence}. Ses pièces sont copiées dans cette candidature. Comme toujours, tu ne les vois pas.`,
      refusee:
        'Ton garant a préféré ne pas présenter son dossier à cette agence. Rien n’a été copié. Tu peux désigner une autre personne ci-dessous.',
      proposer: {
        texte: (garant: string) =>
          `${garant} a déjà constitué son dossier pour une autre de tes candidatures. Demande-lui de le présenter ici : il l’accepte d’un geste, sans rien redéposer.`,
        bouton: 'Lui demander de présenter son dossier',
        ou: 'Ou désigne une autre personne :',
      },
      messages: {
        demandee: 'La demande est partie vers ton garant.',
        retiree: 'La demande est retirée. Tu peux désigner un autre garant.',
        limite: 'Trop de demandes envoyées. Réessaie dans un quart d’heure.',
        indisponible:
          'Cette demande n’est plus possible. Recharge la page pour voir où en est ta candidature.',
      },
    },
  },
  garant: {
    titre: (n: number) => (n > 1 ? 'Des demandes vous attendent' : 'Une demande vous attend'),
    demande: (locataire: string, agence: string) =>
      `${locataire} candidate aussi auprès de ${agence} et vous demande d’y présenter votre dossier de garant.`,
    logement: (libelle: string) => `Logement concerné : ${libelle}.`,
    effet: (n: number) =>
      n > 0
        ? `Si vous acceptez, vos ${pieces(n)} ${n > 1 ? 'sont copiées' : 'est copiée'} dans cette nouvelle candidature et ${n > 1 ? 'chiffrées' : 'chiffrée'} sous sa propre clé. Vous n’avez rien à déposer de nouveau.`
        : 'Vous n’avez pas encore de pièce à copier : si vous acceptez, vous les déposerez dans la nouvelle candidature.',
    limites:
      'Seules vos pièces sont copiées. Votre déclaration et votre mention sont propres à chaque bail : vous les referez dans la nouvelle candidature. Cette agence aura son propre journal d’accès et son propre filigrane. La candidature que vous regardez ne change pas.',
    consentement: (agence: string) =>
      `En acceptant, j’autorise la copie de mes pièces dans cette candidature et leur consultation par ${agence}. Ces pièces me concernent et sont toujours à jour.`,
    accepter: (agence: string) => `Présenter mon dossier à ${agence}`,
    refuser: 'Refuser',
    refuserAide:
      'Si vous refusez, rien n’est copié. Le locataire est prévenu de votre refus, sans autre détail, et peut désigner un autre garant.',
    envoi: 'Un instant…',
    copie: {
      titre: 'Copie de vos pièces',
      avancement: (faites: number, total: number) =>
        `${faites} sur ${pieces(total)} ${faites > 1 ? 'copiées' : 'copiée'}.`,
      patience: 'Gardez cette page ouverte : la copie se poursuit pièce par pièce.',
      continuer: 'Continuer la copie',
      reprise: (agence: string, n: number) =>
        `Vous avez accepté de présenter votre dossier à ${agence}. Il reste ${pieces(n)} à copier.`,
      terminer: (agence: string) =>
        `Vous avez accepté de présenter votre dossier à ${agence}. Il reste à ouvrir la nouvelle candidature.`,
      reprendre: 'Reprendre la copie',
      ouvrir: 'Ouvrir la nouvelle candidature',
    },
    reponses: {
      titre: 'Vos réponses',
      acceptee: (agence: string, date: string, n: number) =>
        `Dossier présenté à ${agence} le ${date} : ${pieces(n)} ${n > 1 ? 'copiées' : 'copiée'}.`,
      refusee: (agence: string, date: string) => `Demande pour ${agence} refusée le ${date}.`,
    },
    messages: {
      refusee: 'Votre refus est enregistré. Rien n’a été copié.',
      indisponible:
        'Cette demande n’est plus disponible : la candidature a pu être fermée, ou le locataire a retiré sa demande.',
      erreur: 'Votre réponse n’a pas pu être enregistrée. Réessayez dans un instant.',
    },
    recue: {
      faite: (agence: string, n: number) =>
        `Votre dossier est présenté à ${agence} : ${pieces(n)} ${n > 1 ? 'ont été copiées' : 'a été copiée'} dans cette candidature. Il vous reste à y déclarer votre engagement pour ce bail.`,
      partielle: (agence: string, n: number, echecs: number) =>
        `Votre dossier est présenté à ${agence} : ${pieces(n)} ${n > 1 ? 'ont été copiées' : 'a été copiée'}, et ${pieces(echecs)} ${echecs > 1 ? 'n’ont pas pu l’être' : 'n’a pas pu l’être'}. Déposez ${echecs > 1 ? 'celles qui manquent' : 'celle qui manque'} ci-dessous.`,
      vide: (agence: string) =>
        `Vous avez accepté de présenter votre dossier à ${agence}. Aucune pièce n’était à copier : déposez-les ci-dessous.`,
      origine: (reference: string) =>
        `Vos pièces viennent de votre candidature ${reference}. Chaque copie est indépendante : en retirer une ici ne la retire pas là-bas.`,
      origineDisparue:
        'Vos pièces ont été copiées depuis une autre de vos candidatures. Chaque copie est indépendante.',
      retour:
        'Votre candidature d’origine reste ouverte dans ce navigateur : le bouton « Mon dossier de garant », en haut de page, y ramène.',
      // Le garant est arrivé ici par un autre chemin que sa réponse : la
      // demande, ou la suite de la copie, l’attend dans sa candidature d’origine.
      attendue: (agence: string) =>
        `Le locataire vous a demandé de présenter à ${agence} le dossier que vous avez déjà constitué pour une autre candidature. Pour répondre, ouvrez cette autre candidature avec le lien reçu avec sa demande : vous n’aurez rien à déposer de nouveau. Vous pouvez aussi déposer vos pièces ici.`,
      enCours: (agence: string) =>
        `Vous avez accepté de présenter votre dossier à ${agence}, mais la copie de vos pièces n’est pas terminée. Reprenez-la depuis votre candidature d’origine : ouvrez-la avec le lien reçu avec la demande.`,
    },
  },
}
