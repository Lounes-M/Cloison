/**
 * Les questions frequentes du site public.
 *
 * Chaque reponse redit ce que les pages juridiques et le code fixent deja :
 * durees, prix, destinataires. Une regle changee ailleurs doit changer ici
 * dans la meme PR. Le locataire est tutoye ; le garant et l’agence vouvoyes.
 */

import { prixActe, prixLocataire } from './tarifs'

export const questions = {
  titre: 'Questions fréquentes',
  description:
    'Prix, confidentialité des pièces, durée de conservation, liens d’accès : les réponses aux questions du locataire, du garant et de l’agence.',
  introduction:
    'Les réponses courtes aux questions qu’on nous pose le plus. Le détail fait foi dans les conditions et la politique de confidentialité.',
  sommaire: 'Aller aux questions',
  liste: ['Ce qu’on nous demande', 'le plus'],
  groupes: [
    {
      id: 'locataire',
      titre: 'Je cherche un logement',
      questions: [
        {
          question: 'Combien ça coûte ?',
          reponse: `${prixLocataire}, une fois, pour un dossier que tu ouvres toi-même, valable trois mois. C’est gratuit quand ton agence t’invite, par un lien ou depuis son annonce. L’agence paie ${prixActe} par acte signé et archivé. Le garant ne paie rien. Tu peux te rétracter pendant quatorze jours : tu es alors remboursé, moins la part des trois mois déjà écoulée.`,
        },
        {
          question: 'Est-ce que je vois les pièces de mon garant ?',
          reponse:
            'Non. Tu suis l’avancement du dossier, jamais les pièces ni les montants. C’est la base de données qui l’interdit, pas seulement l’écran.',
        },
        {
          question: 'Mon garant n’a pas reçu son lien, ou il a expiré.',
          reponse:
            'Un lien vaut sept jours au plus. Tu peux le renvoyer depuis ton espace : le nouveau lien remplace le précédent, qui ne fonctionne plus.',
        },
        {
          question: 'Je peux avoir deux garants ?',
          reponse:
            'Oui, quand ton dossier est suivi par une agence. Tu désignes alors un second garant depuis ton espace. Chacun dépose ses pièces de son côté, sans voir celles de l’autre, et l’agence juge les deux ensemble.',
        },
        {
          // Candidater ailleurs (migration 0115) : une autre candidature, le meme garant, un seul paiement.
          question: 'Je candidate auprès d’une autre agence : je dois tout refaire ?',
          reponse:
            'Non. Depuis ton espace, ouvre une nouvelle candidature pour une autre agence ou un autre logement. Ton garant reçoit une demande : s’il l’accepte, ses pièces sont présentées à la nouvelle agence sans qu’il les dépose à nouveau. Chaque agence ne voit que son propre dossier, et tu ne règles qu’une fois pour toutes tes candidatures.',
        },
        {
          question: 'J’ai perdu le lien de mon dossier.',
          reponse:
            'Passe par « Retrouver mon dossier » avec ton adresse et la référence reçue par e-mail : si le dossier est encore actif, un nouveau lien t’est envoyé.',
        },
      ],
    },
    {
      id: 'garant',
      titre: 'Je me porte caution',
      questions: [
        {
          question: 'Est-ce que je paie quelque chose ?',
          reponse: `Jamais. Le garant ne paie rien, à aucune étape. Le locataire paie ${prixLocataire} quand il ouvre lui-même son dossier, et l’agence paie ${prixActe} par acte signé et archivé.`,
        },
        {
          question: 'Qui voit mes pièces ?',
          reponse:
            'L’agence rattachée à votre dossier voit des copies filigranées, et chaque consultation est enregistrée à son nom. Le locataire ne voit ni vos pièces ni vos montants.',
          // Ajoutes a la reponse seulement quand la lecture correspondante est activee.
          complements: {
            lectureGarant:
              'Si vous le demandez vous-même, une IA lit vos bulletins de paie ou votre attestation de pension pour vous proposer un revenu, sans les conserver.',
            ocr: 'Si l’agence le demande, une pièce autre que la pièce d’identité peut être lue par un service de reconnaissance de texte pour faciliter sa relecture.',
          },
        },
        {
          question: 'Combien de temps sont-elles conservées ?',
          reponse:
            'Trois mois au plus après l’ouverture du dossier. Si l’agence clôt le dossier plus tôt, l’accès est coupé tout de suite et les données partent à la purge suivante.',
        },
        {
          // Le justificatif d’identite a usage unique (ADR 0038) : accepte, jamais exige, jamais verifie par nous.
          question:
            'Puis-je déposer un justificatif France Identité à la place de ma carte d’identité ?',
          reponse:
            'Oui. Dans l’application France Identité, créez un justificatif d’identité à usage unique au nom de l’agence qui suit votre dossier, puis déposez le PDF tel quel : votre espace vous indique quoi y inscrire. L’agence le consulte comme vos autres pièces, en copie filigranée. Elle peut encore vous demander la copie de votre carte ou de votre passeport, car tous les organismes n’acceptent pas ce justificatif.',
        },
        {
          question: 'On me demande de présenter mon dossier à une autre agence.',
          reponse:
            'Le locataire candidate ailleurs et vous demande d’y présenter les pièces que vous avez déjà déposées. Vous choisissez. Si vous acceptez, elles sont copiées pour cette agence, qui les consulte comme la première, en copies filigranées : seul le dépôt vous est épargné, vous déclarez vos revenus et écrivez votre mention pour chaque bail. Si vous refusez, rien n’est transmis et rien ne change pour le premier dossier.',
        },
        {
          question: 'Mon lien ne fonctionne plus.',
          reponse:
            'Un seul lien vaut à la fois, sept jours au plus. Passez par « Retrouver mon dossier » avec votre adresse et la référence reçue dans l’invitation : si le dossier est encore actif, un nouveau lien vous est envoyé. Le locataire peut aussi vous le renvoyer depuis son dossier.',
        },
        {
          question: 'Mes pièces sont-elles protégées ?',
          reponse:
            'Elles sont chiffrées avant d’être stockées, avec une clé propre au dossier. Vous retrouvez vos originaux à l’identique ; le filigrane ne concerne que les copies montrées à l’agence.',
        },
      ],
    },
    {
      id: 'agence',
      titre: 'Je suis une agence',
      questions: [
        {
          question: 'Combien ça coûte ?',
          reponse: `Consulter les dossiers est gratuit. ${prixActe} par acte signé et archivé. Le locataire paie ${prixLocataire} seulement s’il ouvre lui-même son dossier ; le garant ne paie rien.`,
        },
        {
          question: 'Comment mes collaborateurs rejoignent-ils l’espace ?',
          reponse:
            'Avec une adresse du domaine de votre agence, puis l’accord d’un administrateur. La double authentification est obligatoire pour tout le monde.',
        },
        {
          question: 'Un collaborateur a perdu son téléphone.',
          reponse:
            'Un administrateur réinitialise sa double authentification depuis la page des collaborateurs. Il en enregistre une nouvelle à sa prochaine connexion.',
        },
        {
          question: 'Un garant a déposé un justificatif France Identité.',
          reponse:
            'C’est un justificatif d’identité à usage unique : un PDF signé par le ministère de l’Intérieur, qui nomme son destinataire et porte une date limite d’utilisation. La fiche du dossier indique ce que vous pouvez y contrôler. Cloison ne le vérifie pas à votre place, et vous restez libre de demander au garant la copie de sa carte ou de son passeport.',
        },
        {
          question: 'Le candidat s’est retiré, ou le logement est loué.',
          reponse:
            'Vous pouvez clore le dossier avant son échéance : l’accès de chacun est coupé tout de suite et la clé de chiffrement des pièces est détruite.',
        },
      ],
    },
  ],
} as const

type Question = {
  question: string
  reponse: string
  complements?: { lectureGarant: string; ocr: string }
}

/**
 * Les questions telles que la page les affiche, selon ce qui tourne vraiment.
 *
 * « L’agence seulement » ne suffit plus des qu’une lecture automatique est
 * activee : la reponse le dit alors, comme la politique de confidentialite.
 * Une lecture coupee n’ajoute rien.
 */
export function groupesAffiches(
  groupes: readonly { id: string; titre: string; questions: readonly Question[] }[],
  actifs: { lectureGarant: boolean; ocr: boolean },
) {
  return groupes.map((g) => ({
    ...g,
    questions: g.questions.map(({ question, reponse, complements }) => ({
      question,
      reponse: [
        reponse,
        ...(complements && actifs.lectureGarant ? [complements.lectureGarant] : []),
        ...(complements && actifs.ocr ? [complements.ocr] : []),
      ].join(' '),
    })),
  }))
}
