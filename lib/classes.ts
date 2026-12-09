/**
 * Joint des classes sans arbitrer leurs conflits.
 *
 * `cn` (voir `lib/utils.ts`) embarque `tailwind-merge`, soit 9 Ko compresses
 * dans tout composant client qui l'importe. Les composants client du site
 * public n'en ont pas besoin : leurs classes ne se contredisent pas, ou la
 * valeur par defaut vit dans la couche `components` du CSS, que n'importe
 * quelle classe utilitaire surcharge sans calcul.
 */
export function joindre(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ')
}
