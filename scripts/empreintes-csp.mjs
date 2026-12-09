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

async function inscrire() {
  const { PAGES_PRERENDUES, politiquePrerendue } = await import('../lib/securite/csp.ts')
  assert.ok(existsSync(manifeste), 'Lancer `next build` avant ce script')
  assert.deepEqual(
    pagesPrerendues(),
    [...PAGES_PRERENDUES].sort(),
    'PAGES_PRERENDUES (lib/securite/csp.ts) et le motif du proxy doivent lister exactement les pages prerendues',
  )
  const routes = JSON.parse(readFileSync(manifeste, 'utf8'))
  let total = 0
  for (const page of PAGES_PRERENDUES) {
    const blocs = blocsEnLigne(readFileSync(fichierDe(page), 'utf8'))
    assert.ok(blocs.scripts.length > 0, `Aucun script en ligne dans ${page} : le HTML a change`)
    const regles = routes.headers.filter(
      (regle) => regle.source === page && regle.headers.some((e) => e.key === ENTETE),
    )
    assert.equal(regles.length, 1, `Une regle d'en-tete et une seule est attendue pour ${page}`)
    const entete = regles[0].headers.find((e) => e.key === ENTETE)
    entete.value = politiquePrerendue(true, blocs)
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
    `CSP : ${PAGES_PRERENDUES.length} pages prerendues, ${total} scripts en ligne autorises par empreinte.`,
  )
}

// Diagnostic temporaire : l'apercu Vercel echoue sans journal lisible d'ici.
// Avec `--tolerant`, un echec de ce script ne fait pas echouer le build.
if (import.meta.main) {
  try {
    await inscrire()
  } catch (erreur) {
    if (!process.argv.includes('--tolerant')) throw erreur
    console.error('CSP : empreintes non inscrites', erreur)
  }
}
