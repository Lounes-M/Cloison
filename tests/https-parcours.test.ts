import { expect, test, vi } from 'vitest'
import { createServer } from 'node:http'
import { request } from 'node:https'
import { once } from 'node:events'
import { ouvrirRelaisLocal, TRACES_GARDEES_MS } from '../scripts/https-parcours-local.mjs'

test.each(['https://127.0.0.1', 'http://example.invalid', 'http://192.0.2.1'])(
  'le relais refuse une origine autre que le serveur HTTP local : %s',
  async (site) => {
    const accepte = await ouvrirRelaisLocal(site).then(
      async (relais) => {
        await relais.fermer()
        return true
      },
      () => false,
    )
    expect(accepte).toBe(false)
  },
)

test.runIf(process.platform === 'linux')(
  'le relais conserve CSP, redirection et corps sans devenir un proxy libre',
  async () => {
    const appels: string[] = []
    const autre = createServer((_entree, sortie) => sortie.end('interdit'))
    autre.listen(0, '127.0.0.1')
    await once(autre, 'listening')
    const adresseAutre = autre.address()
    if (!adresseAutre || typeof adresseAutre === 'string')
      throw new Error('Adresse de fixture absente')
    const amont = createServer(async (entree, sortie) => {
      let corps = ''
      for await (const bloc of entree) corps += bloc
      appels.push(`${entree.method} ${entree.url} ${corps}`)
      sortie.writeHead(307, {
        location: '/suivant',
        'content-security-policy': "default-src 'none'; upgrade-insecure-requests",
      })
      sortie.end('fixture')
    })
    amont.listen(0, '127.0.0.1')
    await once(amont, 'listening')
    const adresse = amont.address()
    if (!adresse || typeof adresse === 'string') throw new Error('Adresse de fixture absente')
    const relais = await ouvrirRelaisLocal(`http://127.0.0.1:${adresse.port}`)
    const envoyer = (path: string) =>
      new Promise<{ statut?: number; csp?: string | string[]; location?: string; corps: string }>(
        (resolve, reject) => {
          // Exception TLS limitee au certificat ephemere de la fixture boucle locale.
          const req = request(
            relais.site,
            { path, method: 'POST', rejectUnauthorized: false, agent: false },
            async (res) => {
              try {
                let corps = ''
                for await (const bloc of res) corps += bloc
                resolve({
                  statut: res.statusCode,
                  csp: res.headers['content-security-policy'],
                  location: res.headers.location,
                  corps,
                })
              } catch (erreur) {
                reject(erreur)
              }
            },
          )
          req.on('error', reject)
          req.end('fictif')
        },
      )
    try {
      expect(await envoyer('/formulaire?test=1')).toEqual({
        statut: 307,
        csp: "default-src 'none'; upgrade-insecure-requests",
        location: '/suivant',
        corps: 'fixture',
      })
      // Le port alternatif est local : aucun acces externe, meme pendant le sabotage.
      expect((await envoyer(`http://127.0.0.1:${adresseAutre.port}/interdit`)).statut).toBe(400)
      expect(appels).toEqual(['POST /formulaire?test=1 fictif'])
    } finally {
      await relais.fermer()
      amont.closeAllConnections()
      await new Promise<void>((resolve) => amont.close(() => resolve()))
      autre.closeAllConnections()
      await new Promise<void>((resolve) => autre.close(() => resolve()))
    }
  },
)

test.runIf(process.platform === 'linux')(
  'le relais garde la trace de ce qu il a servi, de ce qui reste sans reponse et de ce qui a ete coupe',
  async () => {
    const amont = createServer((entree, sortie) => {
      // Une application qui se tait : la demande arrive, rien ne repart.
      if (entree.url === '/muette') return
      if (entree.url === '/inachevee') {
        sortie.writeHead(200, { 'content-length': '1000' })
        sortie.write('debut')
        return
      }
      sortie.end('servie')
    })
    amont.listen(0, '127.0.0.1')
    await once(amont, 'listening')
    const adresse = amont.address()
    if (!adresse || typeof adresse === 'string') throw new Error('Adresse de fixture absente')
    const relais = await ouvrirRelaisLocal(`http://127.0.0.1:${adresse.port}`)
    // Exception TLS limitee au certificat ephemere de la fixture boucle locale.
    const demander = (path: string) => {
      const req = request(relais.site, { path, rejectUnauthorized: false, agent: false })
      req.on('error', () => {})
      req.end()
      return req
    }
    const traces = () =>
      relais.demandes().map(({ methode, cible, statut, fermee, entiere, defaut, recue }) => ({
        methode,
        cible,
        statut,
        ouverte: fermee === null,
        entiere,
        defaut,
        datee: Number.isInteger(recue) && (fermee === null || fermee >= recue),
      }))
    try {
      const servie = demander('/servie?page=2')
      servie.on('response', (reponse) => reponse.resume())
      await once(servie, 'close')
      const muette = demander('/muette')
      const inachevee = demander('/inachevee')
      // Le statut de la reponse inachevee prouve que les trois demandes sont arrivees.
      await vi.waitFor(() =>
        expect(traces()).toEqual([
          {
            methode: 'GET',
            cible: '/servie?page=2',
            statut: 200,
            ouverte: false,
            entiere: true,
            defaut: null,
            datee: true,
          },
          {
            methode: 'GET',
            cible: '/muette',
            statut: null,
            ouverte: true,
            entiere: false,
            defaut: null,
            datee: true,
          },
          {
            methode: 'GET',
            cible: '/inachevee',
            statut: 200,
            ouverte: true,
            entiere: false,
            defaut: null,
            datee: true,
          },
        ]),
      )
      // Le navigateur renonce : les deux reponses se ferment sans etre parties en
      // entier, et rien n'en est impute a l'application.
      muette.destroy()
      inachevee.destroy()
      await vi.waitFor(() =>
        expect(traces().slice(1)).toEqual([
          {
            methode: 'GET',
            cible: '/muette',
            statut: null,
            ouverte: false,
            entiere: false,
            defaut: null,
            datee: true,
          },
          {
            methode: 'GET',
            cible: '/inachevee',
            statut: 200,
            ouverte: false,
            entiere: false,
            defaut: null,
            datee: true,
          },
        ]),
      )
      // Des copies : les modifier ne change pas ce que le relais a retenu.
      for (const trace of relais.demandes()) trace.statut = 500
      expect(relais.demandes().map((trace) => trace.statut)).toEqual([200, null, 200])
    } finally {
      await relais.fermer()
      amont.closeAllConnections()
      await new Promise<void>((resolve) => amont.close(() => resolve()))
    }
  },
)

test.runIf(process.platform === 'linux')(
  'le relais dit quand c est l application qui s est tue ou qui manquait',
  async () => {
    const amont = createServer((entree, sortie) => {
      if (entree.url === '/muette') return
      sortie.writeHead(200, { 'content-length': '1000' })
      sortie.write('debut')
      // La liaison se rompt au milieu de la reponse, bien avant la patience du relais.
      if (entree.url === '/rompue') setTimeout(() => sortie.destroy(), 20)
    })
    amont.listen(0, '127.0.0.1')
    await once(amont, 'listening')
    const adresse = amont.address()
    if (!adresse || typeof adresse === 'string') throw new Error('Adresse de fixture absente')
    const site = `http://127.0.0.1:${adresse.port}`
    // Exception TLS limitee au certificat ephemere de la fixture boucle locale.
    // Chaque demande finit ici par une coupure : on attend sa fermeture, sans
    // `once`, qui rejetterait a la premiere erreur.
    const attendre = (relais: { site: string }, path: string) =>
      new Promise<void>((resolve) => {
        const req = request(relais.site, { path, rejectUnauthorized: false, agent: false })
        req.on('error', () => {})
        req.on('response', (reponse) => reponse.on('error', () => {}).resume())
        req.on('close', () => resolve())
        req.end()
      })
    const sorts = (relais: Awaited<ReturnType<typeof ouvrirRelaisLocal>>) =>
      relais.demandes().map(({ cible, statut, fermee, entiere, defaut }) => ({
        cible,
        statut,
        ouverte: fermee === null,
        entiere,
        defaut,
      }))
    const durees = (relais: Awaited<ReturnType<typeof ouvrirRelaisLocal>>) =>
      relais.demandes().map(({ recue, fermee }) => (fermee ?? Infinity) - recue)
    // Une patience d'un quart de seconde au lieu de dix : l'essai n'attend pas.
    const presse = await ouvrirRelaisLocal(site, { patienceMs: 250 })
    try {
      await attendre(presse, '/muette')
      await attendre(presse, '/inachevee')
      await attendre(presse, '/rompue')
      await vi.waitFor(() =>
        expect(sorts(presse)).toEqual([
          { cible: '/muette', statut: null, ouverte: false, entiere: false, defaut: 'muette' },
          { cible: '/inachevee', statut: 200, ouverte: false, entiere: false, defaut: 'muette' },
          {
            cible: '/rompue',
            statut: 200,
            ouverte: false,
            entiere: false,
            defaut: 'injoignable',
          },
        ]),
      )
      // Le relais a renonce au bout de sa patience : ni avant, ni aux dix
      // secondes qu'il attend d'ordinaire.
      for (const duree of durees(presse).slice(0, 2)) {
        expect(duree).toBeGreaterThanOrEqual(240)
        expect(duree).toBeLessThan(5000)
      }
    } finally {
      await presse.fermer()
      amont.closeAllConnections()
      await new Promise<void>((resolve) => amont.close(() => resolve()))
    }
    // Le serveur est ferme : plus personne n'ecoute a cette adresse.
    const orphelin = await ouvrirRelaisLocal(site)
    try {
      await attendre(orphelin, '/absente')
      await vi.waitFor(() =>
        expect(sorts(orphelin)).toEqual([
          {
            cible: '/absente',
            statut: null,
            ouverte: false,
            entiere: false,
            defaut: 'injoignable',
          },
        ]),
      )
    } finally {
      await orphelin.fermer()
    }
  },
)

test.runIf(process.platform === 'linux')(
  'le relais garde une demande une minute, pas davantage',
  async () => {
    const amont = createServer((_entree, sortie) => sortie.end('servie'))
    amont.listen(0, '127.0.0.1')
    await once(amont, 'listening')
    const adresse = amont.address()
    if (!adresse || typeof adresse === 'string') throw new Error('Adresse de fixture absente')
    const relais = await ouvrirRelaisLocal(`http://127.0.0.1:${adresse.port}`)
    const servir = async (path: string) => {
      // Exception TLS limitee au certificat ephemere de la fixture boucle locale.
      const req = request(relais.site, { path, rejectUnauthorized: false, agent: false })
      req.on('response', (reponse) => reponse.resume())
      req.end()
      await once(req, 'close')
    }
    const cibles = () => relais.demandes().map((trace) => trace.cible)
    const depart = Date.parse('2026-12-27T12:00:00Z')
    // Seule l'horloge est fausse : les echanges restent de vrais echanges.
    vi.useFakeTimers({ toFake: ['Date'], now: depart })
    try {
      await servir('/ancienne')
      vi.setSystemTime(depart + TRACES_GARDEES_MS)
      await servir('/a-la-minute')
      expect(cibles()).toEqual(['/ancienne', '/a-la-minute'])
      vi.setSystemTime(depart + TRACES_GARDEES_MS + 1)
      await servir('/apres')
      expect(cibles()).toEqual(['/a-la-minute', '/apres'])
      expect(TRACES_GARDEES_MS).toBe(60_000)
    } finally {
      vi.useRealTimers()
      await relais.fermer()
      amont.closeAllConnections()
      await new Promise<void>((resolve) => amont.close(() => resolve()))
    }
  },
)
