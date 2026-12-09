import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { PAGES_PRERENDUES } from '../lib/securite/csp.ts'

// Le build de production, en deux passes.
//
// Les pages prerendues n'ont pas de nonce : leurs scripts en ligne sont
// autorises par leur empreinte SHA-256 dans la Content-Security-Policy. Or
// l'empreinte d'un script ne se connait qu'une fois le HTML produit, et les
// en-tetes se declarent avant. D'ou deux passes : la premiere releve les
// empreintes, la seconde les inscrit dans l'en-tete, avec le meme identifiant
// de build pour produire le meme HTML. Une derniere lecture verifie que le
// HTML final ne porte aucun bloc en ligne que l'en-tete ignore : un ecart
// ferait echouer le build ici, pas l'hydratation chez un visiteur.

const racine = process.cwd()
const sortie = join(racine, '.next')
const VARIABLES = ['CSP_EMPREINTES_SCRIPTS', 'CSP_EMPREINTES_STYLES', 'CSP_IDENTIFIANT_BUILD']

function construire(supplement) {
  const env = { ...process.env }
  for (const nom of VARIABLES) delete env[nom]
  const resultat = spawnSync(
    process.execPath,
    [join(racine, 'node_modules/next/dist/bin/next'), 'build'],
    { cwd: racine, stdio: 'inherit', env: { ...env, ...supplement } },
  )
  if (resultat.status !== 0) process.exit(resultat.status ?? 1)
}

function fichiersHtml(dossier) {
  return readdirSync(dossier, { withFileTypes: true, recursive: true })
    .filter((entree) => entree.isFile() && entree.name.endsWith('.html'))
    .map((entree) => join(entree.parentPath, entree.name))
    .sort()
}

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
  return { scripts, styles }
}

function releverEmpreintes() {
  const scripts = new Set()
  const styles = new Set()
  for (const fichier of fichiersHtml(join(sortie, 'server'))) {
    const blocs = blocsEnLigne(readFileSync(fichier, 'utf8'))
    for (const e of blocs.scripts) scripts.add(e)
    for (const e of blocs.styles) styles.add(e)
  }
  return { scripts: [...scripts].sort(), styles: [...styles].sort() }
}

/** Les pages que le build a prerendues, telles que leur adresse s'ecrit. */
function pagesPrerendues() {
  const app = join(sortie, 'server/app')
  return fichiersHtml(app)
    .map((fichier) =>
      relative(app, fichier)
        .split(sep)
        .join('/')
        .replace(/\.html$/, ''),
    )
    .filter((chemin) => !chemin.startsWith('_'))
    .map((chemin) => (chemin === 'index' ? '/' : `/${chemin}`))
    .sort()
}

function politiqueStatiqueDuManifeste() {
  const manifeste = JSON.parse(readFileSync(join(sortie, 'routes-manifest.json'), 'utf8'))
  const politiques = manifeste.headers.flatMap((regle) =>
    regle.headers.filter((entete) => entete.key === 'Content-Security-Policy'),
  )
  assert.equal(politiques.length, 1, 'Une seule politique statique est attendue')
  return new Map(
    politiques[0].value.split(';').map((directive) => {
      const [nom, ...valeurs] = directive.trim().split(/\s+/)
      return [nom, valeurs]
    }),
  )
}

if (import.meta.main) {
  construire({})
  assert.deepEqual(
    pagesPrerendues(),
    [...PAGES_PRERENDUES].sort(),
    'PAGES_PRERENDUES (lib/securite/csp.ts) et le motif du proxy doivent lister exactement les pages prerendues',
  )
  const releve = releverEmpreintes()
  assert.ok(releve.scripts.length > 0, 'Aucun script en ligne releve : le HTML a change de forme')
  const identifiant = readFileSync(join(sortie, 'BUILD_ID'), 'utf8').trim()

  console.log(
    `\nCSP : ${releve.scripts.length} scripts et ${releve.styles.length} styles en ligne releves, seconde passe.\n`,
  )
  construire({
    CSP_EMPREINTES_SCRIPTS: releve.scripts.join(' '),
    CSP_EMPREINTES_STYLES: releve.styles.join(' '),
    CSP_IDENTIFIANT_BUILD: identifiant,
  })

  const final = releverEmpreintes()
  const politique = politiqueStatiqueDuManifeste()
  const scripts = politique.get('script-src') ?? []
  const styles = politique.get('style-src-elem') ?? []
  assert.ok(!scripts.includes("'unsafe-inline'"), "script-src garde 'unsafe-inline'")
  assert.ok(!scripts.includes("'unsafe-eval'"), "script-src porte 'unsafe-eval'")
  assert.ok(!styles.includes("'unsafe-inline'"), "style-src-elem porte 'unsafe-inline'")
  for (const e of final.scripts) {
    assert.ok(scripts.includes(`'${e}'`), 'Un script en ligne du HTML final manque a la politique')
  }
  for (const e of final.styles) {
    assert.ok(styles.includes(`'${e}'`), 'Un style en ligne du HTML final manque a la politique')
  }
  assert.deepEqual(pagesPrerendues(), [...PAGES_PRERENDUES].sort())
  console.log('CSP : chaque bloc en ligne des pages prerendues est couvert par son empreinte.')
}
