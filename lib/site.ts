/** Configuration globale du site : importée par les métadonnées et la navigation. */
export const site = {
  name: 'Cloison',
  tagline: 'Le coffre à trois clés',
  description:
    "Cloison prépare le dossier de caution locative dans trois espaces séparés. Tu crées ton dossier, ton garant dépose ses pièces de son côté, l'agence reçoit un dossier complet. Personne ne voit ce qu'il ne doit pas voir.",
  // Resolue au build dans `next.config.ts` : domaine explicite, sinon domaine
  // de production Vercel, sinon localhost. Toujours definie.
  url: process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000',
  locale: 'fr_FR',
} as const

export const navLinks = [
  { label: 'Comment ça marche', href: '/#parcours' },
  { label: 'Produit', href: '/#produit' },
  { label: 'Tarifs', href: '/#tarifs' },
  { label: 'Agences', href: '/agences' },
  { label: 'Connexion', href: '/connexion' },
] as const

export const footerLinks = [
  { label: 'Comment ça marche', href: '/#parcours' },
  { label: 'Produit', href: '/#produit' },
  { label: 'Tarifs', href: '/#tarifs' },
  { label: 'Agences', href: '/agences' },
  { label: 'Notre usage de l’IA', href: '/intelligence-artificielle' },
  { label: 'Questions fréquentes', href: '/questions' },
  { label: 'Connexion agence', href: '/connexion' },
  { label: 'Retrouver mon dossier', href: '/lien-invalide' },
  { label: 'Mentions légales', href: '/mentions-legales' },
  { label: 'Confidentialité', href: '/confidentialite' },
  { label: 'Conditions', href: '/conditions' },
  { label: 'Accessibilité', href: '/accessibilite' },
] as const

/** Les libelles d'interface qui ne vivent dans aucun fichier de contenu. */
export const chrome = {
  navigationPrincipale: 'Navigation principale',
  navigationPied: 'Navigation de pied de page',
  logo: 'Cloison, accueil',
  langue: 'Langue',
  principe: 'Le principe',
  principeTexte:
    'Un dossier commun, trois espaces séparés. Le locataire suit, le garant dépose, l’agence examine.',
  principeNote: 'Le garant ne paie jamais rien.',
  pauseAnimations: 'Mettre les animations en pause',
  relancerAnimations: 'Relancer les animations',
} as const
