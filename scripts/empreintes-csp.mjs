import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

// A lancer apres `next build`.
//
// Les pages prerendues n'ont pas de nonce : leurs scripts en ligne sont
// autorises par leur empreinte SHA-256 dans la Content-Security-Policy. Or
// l'empreinte d'un script ne se connait qu'une fois le HTML produit, et
// `next.config.ts` declare les en-tetes avant. Ce script ferme la boucle : il
// lit le HTML que le build vient d'ecrire, releve les empreintes de chaque
// page, et remplace dans le manifeste des routes la valeur provisoire de son
// en-tete par la politique a empreintes. `next start` et Vercel lisent ce
// manifeste apres le build.
//
// Les empreintes viennent du HTML final, celui qui sera servi : il n'y a rien
// a reproduire d'un build a l'autre, donc rien qui puisse diverger.

const racine = process.cwd()
const sortie = join(racine, '.next')
const app = join(sortie, 'server/app')
const manifeste = join(sortie, 'routes-manifest.json')
const ENTETE = 'Content-Security-Policy'

function empreinte(contenu) {
  return `sha256-${createHash('sha256').update(contenu, 'utf8').digest('base64')}`
}

/**
 * Les blocs en ligne que le navigateur soumet a la politique : les scripts
 * sans `src` qu'il executerait, et les blocs `<style>`. Un bloc de donnees
 * (`application/ld+json`) n'est pas execute, donc pas concerne.
 */
export function blocsEnLigne(html) {
  const scripts = new Set()
  const styles = new Set()
  for (const [, attributs, contenu] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/\ssrc\s*=/.test(attributs)) continue
    const type = /\stype\s*=\s*["']?([^"'\s>]+)/.exec(attributs)?.[1]
    if (type && !/^(module|text\/javascript|application\/javascript)$/i.test(type)) continue
    scripts.add(empreinte(contenu))
  }
  for (const [, contenu] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) {
    styles.add(empreinte(contenu))
  }
  return { scripts: [...scripts].sort(), styles: [...styles].sort() }
}

/** Les pages que le build a prerendues, telles que leur adresse s'ecrit. */
function pagesPrerendues() {
  return readdirSync(app, { withFileTypes: true, recursive: true })
    .filter((entree) => entree.isFile() && entree.name.endsWith('.html'))
    .map((entree) => relative(app, join(entree.parentPath, entree.name)).split(sep).join('/'))
    .map((chemin) => chemin.replace(/\.html$/, ''))
    .filter((chemin) => !chemin.startsWith('_'))
    .map((chemin) => (chemin === 'index' ? '/' : `/${chemin}`))
    .sort()
}

function fichierDe(page) {
  return join(app, page === '/' ? 'index.html' : `${page.slice(1)}.html`)
}

const PROVISOIRE = /(^|;\s*)script-src 'self' 'unsafe-inline'(?=;|$)/
const STYLES = /(^|;\s*)style-src-elem 'self'(?=;|$)/
const EMPREINTE = /^sha256-[A-Za-z0-9+/]{43}=$/

/**
 * La politique d'une page, a partir de sa valeur provisoire : les empreintes
 * prennent la place d'`'unsafe-inline'`. Le reste de la politique n'est pas
 * reecrit ici : il reste celui de `lib/securite/csp.ts`, que ce script
 * n'importe pas pour ne dependre d'aucune lecture de TypeScript par Node.
 */
export function politiqueAvecEmpreintes(provisoire, blocs) {
  for (const e of [...blocs.scripts, ...blocs.styles]) assert.match(e, EMPREINTE)
  assert.match(provisoire, PROVISOIRE, 'La valeur provisoire a change de forme')
  assert.match(provisoire, STYLES, 'style-src-elem a change de forme')
  const liste = (empreintes) => ["'self'", ...empreintes.map((e) => `'${e}'`)].join(' ')
  return provisoire
    .replace(PROVISOIRE, (_, avant) => `${avant}script-src ${liste(blocs.scripts)}`)
    .replace(STYLES, (_, avant) => `${avant}style-src-elem ${liste(blocs.styles)}`)
}

if (import.meta.main) {
  assert.ok(existsSync(manifeste), 'Lancer `next build` avant ce script')
  // Diagnostic temporaire : chez Vercel, cette etape echoue sans journal
  // lisible d'ici. Hypothese : le HTML prerendu n'est plus sous `.next`.
  if (!existsSync(app) || pagesPrerendues().length === 0) {
    console.error('CSP : aucun HTML prerendu sous .next/server/app, empreintes non inscrites')
    process.exit(0)
  }
  const routes = JSON.parse(readFileSync(manifeste, 'utf8'))
  // Les regles a valeur provisoire sont celles des pages prerendues, une par
  // page, declarees par `next.config.ts` d'apres `PAGES_PRERENDUES`.
  const regles = routes.headers.filter((regle) =>
    regle.headers.some((e) => e.key === ENTETE && PROVISOIRE.test(e.value)),
  )
  assert.deepEqual(
    regles.map((regle) => regle.source).sort(),
    pagesPrerendues(),
    'PAGES_PRERENDUES (lib/securite/csp.ts) et le motif du proxy doivent lister exactement les pages prerendues',
  )
  let total = 0
  for (const regle of regles) {
    const blocs = blocsEnLigne(readFileSync(fichierDe(regle.source), 'utf8'))
    assert.ok(blocs.scripts.length > 0, `Aucun script en ligne dans ${regle.source}`)
    const entete = regle.headers.find((e) => e.key === ENTETE)
    entete.value = politiqueAvecEmpreintes(entete.value, blocs)
    total += blocs.scripts.length
  }
  // Rien ne doit rester sous la valeur provisoire.
  for (const regle of routes.headers) {
    for (const entete of regle.headers) {
      if (entete.key !== ENTETE) continue
      const scripts = /(?:^|;\s*)script-src ([^;]*)/.exec(entete.value)?.[1] ?? ''
      assert.ok(!scripts.includes("'unsafe-inline'"), `script-src garde 'unsafe-inline'`)
      assert.ok(!scripts.includes("'unsafe-eval'"), `script-src porte 'unsafe-eval'`)
    }
  }
  writeFileSync(manifeste, JSON.stringify(routes, null, 2))
  console.log(
    `CSP : ${regles.length} pages prerendues, ${total} scripts en ligne autorises par empreinte.`,
  )
}
