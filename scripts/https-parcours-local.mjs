import assert from 'node:assert/strict'
import { createServer } from 'node:https'
import { request } from 'node:http'
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'

/**
 * Le relais garde la trace de ses demandes pendant une minute : six fois le
 * delai d'un parcours. Une borne en temps, pas en nombre : tant qu'une demande
 * a moins d'une minute, son absence des traces prouve qu'elle n'est pas arrivee.
 */
export const TRACES_GARDEES_MS = 60_000

/** Sans un octet de l'application pendant ce temps, le relais renonce. */
const PATIENCE_MS = 10_000

// WebKit applique upgrade-insecure-requests meme sur la boucle locale Linux.
// Garder la vraie CSP : seul le certificat ephemere de ce relais est fictif.
//
// Quand un parcours depasse son delai, ses traces sont le seul endroit qui dit
// si la demande du navigateur est arrivee jusqu'au serveur, et si elle y a recu
// sa reponse.
export async function ouvrirRelaisLocal(site, { patienceMs = PATIENCE_MS } = {}) {
  const origine = new URL(site)
  assert(origine.protocol === 'http:' && origine.hostname === '127.0.0.1')
  const demandes = []
  const repertoire = await mkdtemp(join(tmpdir(), 'cloison-https-'))
  const cle = join(repertoire, 'cle.pem'),
    certificat = join(repertoire, 'certificat.pem')
  let serveur
  async function fermer() {
    if (serveur?.listening) {
      serveur.closeAllConnections()
      await new Promise((resolve) => serveur.close(resolve))
    }
    await rm(cle, { force: true })
    await rm(certificat, { force: true })
    await rmdir(repertoire)
  }
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        cle,
        '-out',
        certificat,
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=IP:127.0.0.1,DNS:localhost',
      ],
      { stdio: 'ignore', timeout: 15000, windowsHide: true },
    )
    serveur = createServer(
      { key: await readFile(cle), cert: await readFile(certificat) },
      (entree, sortie) => {
        const cible = new URL(entree.url, origine)
        if (cible.origin !== origine.origin) {
          sortie.writeHead(400).end()
          return
        }
        const trace = {
          methode: entree.method,
          cible: cible.pathname + cible.search,
          recue: Date.now(),
          statut: null,
          fermee: null,
          entiere: false,
          defaut: null,
        }
        while (demandes.length && demandes[0].recue < trace.recue - TRACES_GARDEES_MS)
          demandes.shift()
        demandes.push(trace)
        // L'application fait defaut : la reponse ne peut plus qu'etre coupee. Si
        // elle est deja fermee, c'est le navigateur qui a renonce le premier.
        const lacher = (defaut) => {
          if (trace.fermee === null) trace.defaut ??= defaut
          sortie.destroy()
        }
        const amont = request(
          cible,
          {
            method: entree.method,
            headers: entree.headers,
            agent: false,
          },
          (reponse) => {
            trace.statut = reponse.statusCode
            sortie.writeHead(reponse.statusCode, reponse.headers)
            reponse.on('error', () => lacher('injoignable'))
            reponse.pipe(sortie)
          },
        )
        amont.setTimeout(patienceMs, () => {
          if (trace.fermee === null) trace.defaut ??= 'muette'
          amont.destroy()
        })
        amont.on('error', () => lacher('injoignable'))
        sortie.on('close', () => {
          trace.fermee = Date.now()
          trace.entiere = sortie.writableFinished
          amont.destroy()
        })
        entree.on('error', () => amont.destroy())
        entree.pipe(amont)
      },
    )
    serveur.listen(0, '127.0.0.1')
    await once(serveur, 'listening')
    return {
      site: `https://127.0.0.1:${serveur.address().port}`,
      fermer,
      demandes: () => demandes.map((trace) => ({ ...trace })),
    }
  } catch (erreur) {
    await fermer()
    throw erreur
  }
}
