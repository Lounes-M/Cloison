/**
 * Les deux indices qu’une agence peut demander sur un bulletin de paie
 * (ADR 0039) : l’employeur a l’annuaire public, et les proprietes du fichier.
 *
 * Vouvoiement : ces textes ne s’adressent qu’a l’agence. Rien ici ne dit
 * « faux » : un resultat defavorable s’ecrit « non verifiable », et chaque
 * resultat dit ce qu’il ne prouve pas.
 */
export const indicesBulletin = {
  titre: 'Indices sur ce bulletin',
  aide: 'Deux contrôles sans IA, à votre demande. Chaque demande s’inscrit à l’historique des accès, que le garant peut lire, et aucun résultat n’est enregistré. Ce sont des indices, jamais une preuve : la décision vous appartient.',
  erreur:
    'Contrôle indisponible : accès, quota ou traitement impossible. Vous pouvez toujours ouvrir la pièce.',
  temporaire: 'Résultat temporaire, non enregistré dans le dossier. La décision vous appartient.',
  effacer: 'Effacer le résultat',
  oui: 'Oui',
  non: 'Non',
  employeur: {
    titre: 'Employeur à l’annuaire des entreprises',
    aide: 'Saisissez le numéro SIRET imprimé sur le bulletin. Cloison affiche ce que l’annuaire public des entreprises en dit. Seul ce numéro est envoyé à l’annuaire, un service de l’État.',
    champ: 'Numéro SIRET de l’employeur',
    format: '14 chiffres',
    lancer: 'Contrôler l’employeur',
    attente: 'Contrôle en cours…',
    forme: 'Un numéro SIRET compte 14 chiffres.',
    cle: 'Ce numéro ne passe pas le contrôle de sa clé : une faute de frappe suffit. Relisez-le sur le bulletin.',
    indisponible: 'Annuaire indisponible',
    indisponibleAide:
      'L’annuaire des entreprises n’a pas répondu. Cela ne dit rien de l’employeur : réessayez dans quelques minutes.',
    introuvable: 'Aucune entreprise trouvée à ce numéro',
    introuvableAide:
      'L’annuaire ne rend aucune entreprise pour ce numéro. Il ne diffuse pas toutes les entreprises : cela ne suffit pas à conclure. Relisez le numéro, puis examinez la pièce comme d’habitude.',
    trouve: 'Entreprise trouvée à l’annuaire',
    denomination: 'Dénomination',
    etat: 'État de l’entreprise',
    enActivite: 'En activité',
    cessee: 'Cessée',
    cesseeLe: (jour: string) => `Cessée le ${jour}`,
    creeeLe: 'Entreprise créée le',
    activite: 'Activité de l’entreprise (code APE)',
    etablissement: 'Établissement de ce numéro',
    etablissementOuvert: 'En activité',
    etablissementFerme: 'Fermé',
    etablissementFermeLe: (jour: string) => `Fermé le ${jour}`,
    etablissementCreeLe: 'Établissement créé le',
    etablissementActivite: 'Activité de l’établissement (code APE)',
    commune: 'Commune',
    siege: 'Siège de l’entreprise',
    sansEtablissement:
      'L’annuaire connaît cette entreprise, mais n’a pas rendu l’établissement qui porte ce numéro.',
    comparer:
      'À comparer avec le bulletin : le nom et l’adresse de l’employeur, son code APE, et les dates. Une paie antérieure à la création de l’entreprise, ou postérieure à sa cessation, mérite un examen.',
    limite:
      'Ce contrôle dit qu’un employeur existe. Il ne dit pas que le garant y travaille : n’importe qui peut citer une vraie entreprise.',
  },
  proprietes: {
    titre: 'Propriétés du fichier',
    aide: 'Un PDF déclare le logiciel qui l’a produit, ses dates et le nombre de fois où il a été enregistré. Cloison lit ces propriétés sur le fichier déposé. Aucune IA n’intervient et rien de la pièce n’est transmis à un tiers.',
    lancer: 'Lire les propriétés du fichier',
    attente: 'Lecture en cours…',
    image:
      'Non vérifiable : ce bulletin a été déposé en image. Une photo ou une capture d’écran ne porte pas les propriétés d’un PDF, et cela ne dit rien de la pièce.',
    origine: 'PDF d’origine',
    origineAide:
      'Ce fichier se présente tel qu’un logiciel de paie reconnu l’a produit : un seul enregistrement, aucune modification déclarée. C’est un indice, pas une preuve : ces propriétés se déclarent, et quelqu’un peut les remettre en ordre.',
    nonVerifiable: 'Non vérifiable',
    nonVerifiableAide:
      'Ces propriétés ne permettent pas de dire que le fichier est resté tel qu’un logiciel de paie l’a produit. C’est courant, et cela ne dit rien de la pièce : un bulletin imprimé en PDF, numérisé, fusionné avec d’autres ou retéléchargé depuis un espace en ligne sort ainsi. Examinez la pièce comme d’habitude.',
    constatsTitre: 'Ce que le fichier montre',
    constats: {
      sans_logiciel: 'Il ne déclare aucun logiciel.',
      logiciel_non_reconnu:
        'Le logiciel qu’il déclare ne figure pas parmi les logiciels de paie que Cloison reconnaît.',
      proprietes_contradictoires: 'Ses deux jeux de propriétés ne déclarent pas le même logiciel.',
      sans_date: 'Il ne déclare aucune date de création.',
      modifie: 'Il déclare une date de modification différente de sa date de création.',
      plusieurs_enregistrements: 'Il a été enregistré plus d’une fois.',
      structure_illisible: 'Le nombre de ses enregistrements n’a pas pu être lu.',
      signature_non_verifiee: 'Il porte une signature électronique, que Cloison ne vérifie pas.',
    },
    reconnu: 'Logiciel de paie reconnu',
    logiciel: 'Logiciel déclaré par le fichier',
    creeLe: 'Date de création déclarée',
    modifieLe: 'Date de modification déclarée',
    enregistrements: 'Nombre d’enregistrements',
    fuseau: 'temps universel',
  },
}
