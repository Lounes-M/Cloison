import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { expect, test } from 'vitest'

/**
 * Le nombre de fonctions que Vercel deploie, tenu avant le deploiement.
 *
 * Vercel ne fait pas une fonction par route. Il range les routes de Next par
 * nature (page ou gestionnaire de route) et par duree maximale, et deploie une
 * fonction par groupe. `vercel build`, rejoue sur `main` le 25 decembre 2026,
 * en produit quatorze : cinq qui existent quoi qu'on declare (les pages, les
 * pages prerendues, les gestionnaires de route, les fichiers de metadonnees et
 * le proxy), puis une par duree declaree sur une page et une par duree
 * declaree sur un gestionnaire.
 *
 * Chacune pese pres de 180 Mo, parce que `outputFileTracingIncludes` embarque
 * le moteur documentaire avec toutes les routes. Une duree qu'aucune route de
 * meme nature ne porte, c'est donc une fonction de plus : 180 Mo a deployer et
 * un demarrage a froid qui lui est propre.
 *
 * Et rien dans la CI ne le voit. Le 25 decembre 2026, un gestionnaire a trente
 * secondes, duree qu'aucun autre ne portait, a fait une quinzieme fonction : le
 * deploiement d'apercu a echoue, tous controles verts. Ramene a quinze
 * secondes, le meme code s'est deploye. La cause la plus probable est un
 * plafond du nombre de fonctions par deploiement ; aucun journal ne l'a
 * confirmee. Quatorze est donc le plus grand nombre dont on sait qu'il passe.
 *
 * Ce test lit les sources, pas la sortie de `vercel build`. Il compte ce que
 * les durees declarees ajoutent et refuse ce qu'il ne sait pas compter. Il ne
 * voit pas ce qui decouperait autrement les fonctions : une page prerendue qui
 * declarerait une duree, un autre moteur d'execution, un groupe de routes qui
 * depasserait la taille permise.
 */

/** Les fonctions que Vercel cree quelles que soient les durees declarees. */
const FONCTIONS_SANS_DUREE = 5

/** Le plus grand nombre de fonctions dont on sait qu'il se deploie. */
const FONCTIONS_AU_PLUS = 14

const racine = join(import.meta.dirname, '..')

function sources(dossier: string): string[] {
  return readdirSync(join(racine, dossier), { withFileTypes: true }).flatMap((entree) => {
    const chemin = `${dossier}/${entree.name}`
    if (entree.isDirectory()) return sources(chemin)
    return /\.(ts|tsx)$/.test(entree.name) ? [chemin] : []
  })
}

const NATURES: Record<string, 'page' | 'route'> = { 'page.tsx': 'page', 'route.ts': 'route' }

/** Toute ligne qui exporte le reglage, sous quelque forme que ce soit. */
const EXPORT = /^export\b.*\bmaxDuration\b.*$/gm

/** La seule forme que ce test sait lire, et la seule que le depot emploie. */
const DUREE = /^export const maxDuration = (\d+)$/

type Declaration = { fichier: string; nature: 'page' | 'route'; duree: number }

const declarations: Declaration[] = []
const illisibles: string[] = []

for (const fichier of sources('app')) {
  const nature = NATURES[basename(fichier)]
  for (const ligne of readFileSync(join(racine, fichier), 'utf8').match(EXPORT) ?? []) {
    const lue = DUREE.exec(ligne)
    if (!lue) illisibles.push(`${fichier} : « ${ligne} »`)
    else if (!nature) illisibles.push(`${fichier} : ni une page ni un gestionnaire de route`)
    else declarations.push({ fichier, nature, duree: Number(lue[1]) })
  }
}

test('les durees declarees sont bien relues', () => {
  // Trente-sept au 26 decembre 2026. Sans ce plancher, un dossier `app` deplace
  // laisserait le test vert sans qu'il ait rien lu.
  expect(declarations.length).toBeGreaterThan(20)
})

test('chaque duree maximale se declare sur sa page ou sa route, sous la forme attendue', () => {
  // `export const maxDuration = 15`, seule sur sa ligne. Declaree dans une mise
  // en page, la duree vaudrait pour toutes les pages qu'elle enveloppe et le
  // compte ci-dessous ne la verrait pas.
  expect(illisibles).toEqual([])
})

test('les durees declarees ne creent pas plus de fonctions qu il ne s en deploie', () => {
  const routes = new Map<string, string[]>()
  for (const { fichier, nature, duree } of declarations) {
    const couple = `${nature} a ${duree} s`
    routes.set(couple, [...(routes.get(couple) ?? []), fichier])
  }
  const couples = [...routes.keys()].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }))
  const seules = couples.filter((couple) => routes.get(couple)!.length === 1)
  const total = FONCTIONS_SANS_DUREE + couples.length

  expect(
    total,
    `${total} fonctions pour ${FONCTIONS_AU_PLUS} au plus. ` +
      `Chaque couple en cree une : ${couples.join(', ')}. ` +
      `Ceux qu'une seule route porte : ` +
      `${seules.map((couple) => `${couple} (${routes.get(couple)![0]})`).join(', ')}. ` +
      `Donner a la route ajoutee une duree qu'une route de meme nature porte deja, ` +
      `ou relever le plafond apres avoir vu passer un deploiement d'apercu.`,
  ).toBeLessThanOrEqual(FONCTIONS_AU_PLUS)
})
