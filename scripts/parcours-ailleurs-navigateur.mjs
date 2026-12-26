import assert from 'node:assert/strict'
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { SignJWT, decodeJwt } from 'jose'
import { PDFDocument } from 'pdf-lib'

/** La candidature que le locataire ouvre depuis celle du harnais. */
const NOUVELLE = '66666666-6666-4666-8666-666666666666'
const PIECES = ['77777777-7777-4777-8777-777777777771', '77777777-7777-4777-8777-777777777772']
const AGENCE_ORIGINE = { id: '88888888-8888-4888-8888-888888888881', nom: 'Agence du Centre' }
const AGENCE_NOUVELLE = { id: '88888888-8888-4888-8888-888888888882', nom: 'Agence des Lilas' }
const DOMAINE = 'agence-lilas.test'
const INCONNUE = 'agence-inconnue.test'
const LOCATAIRE = 'locataire@example.invalid'
const GARANT = 'garant@example.invalid'
const REFERENCES = { origine: 'OCRFICTIF', nouvelle: 'AILLEURS02' }
const NOMS_AUTRES_DOSSIERS = ['cloison_autre_1', 'cloison_autre_2', 'cloison_autre_3']

function sceller(octets, cle) {
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', cle, iv),
    b = Buffer.concat([c.update(octets), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), b])
}
function ouvrir(octets, cle) {
  const d = createDecipheriv('aes-256-gcm', cle, octets.subarray(0, 12))
  d.setAuthTag(octets.subarray(12, 28))
  return Buffer.concat([d.update(octets.subarray(28)), d.final()])
}

/**
 * Candidater ailleurs (migration 0115), cote faux fournisseur : la recherche
 * du locataire, la demande faite au garant, sa reponse, et la copie de ses
 * pieces d'une candidature a l'autre. Inactive, la fixture laisse passer
 * chaque requete.
 *
 * La candidature d'origine est le dossier du harnais. Ses deux pieces sont
 * chiffrees sous une cle qui n'est pas celle de la nouvelle candidature : la
 * copie n'aboutit que si l'application les rechiffre.
 */
export async function fixtureAilleurs(id, cleMaitresse) {
  const clairs = []
  for (const texte of ['Piece d identite fictive', 'Bulletin de paie fictif']) {
    const pdf = await PDFDocument.create()
    pdf.addPage().drawText(texte)
    clairs.push(Buffer.from(await pdf.save()))
  }
  const cleOrigine = Buffer.alloc(32, 9)
  // La cle que le harnais rend pour tout autre dossier : celle de la nouvelle candidature.
  const cleNouvelle = Buffer.alloc(32, 8)
  const chiffres = clairs.map((clair) => sceller(clair, cleOrigine))
  const empreintes = clairs.map((clair) => createHash('sha256').update(clair).digest('hex'))
  const cleScellee = '\\x' + sceller(cleOrigine, cleMaitresse).toString('hex')
  const sources = PIECES.map((pieceId, i) => ({
    id: pieceId,
    dossier_id: id,
    type: i === 0 ? 'piece_identite' : 'bulletin_paie',
    type_reel: 'application/pdf',
    taille_octets: clairs[i].length,
    nombre_documents: 1,
    depose_le: `2026-12-0${i + 1}T10:00:00Z`,
    chemin: `${id}/${pieceId}`,
  }))
  const instant = () => new Date().toISOString()
  const echeance = () => new Date(Date.now() + 20 * 86400000).toISOString()

  let active = false,
    ouverte = false,
    // null, 'demandee', 'acceptee' ou 'refusee'.
    demande = null,
    demandeeLe = null,
    repondueLe = null,
    termineeLe = null,
    echecs = null,
    copies = [],
    objets = new Map(),
    ouvertures = [],
    entrees = [],
    demandes = 0,
    appels = 0,
    debits = [],
    journal = [],
    lenteur = 0,
    liens = new Map()

  const dossier = (lequel) =>
    lequel === id
      ? {
          id,
          reference: REFERENCES.origine,
          statut: 'complet',
          email_locataire: LOCATAIRE,
          email_garant: GARANT,
          loyer_cents: 100000,
          paye_le: '2026-12-01T09:00:00Z',
          agence_id: AGENCE_ORIGINE.id,
          demonstration: false,
          rattache_par_locataire: true,
          loyer_verrouille: true,
          garant_verrouille: true,
          cree_le: '2026-12-01T08:00:00Z',
          expire_le: echeance(),
        }
      : {
          id: NOUVELLE,
          reference: REFERENCES.nouvelle,
          statut: copies.length ? 'depot_en_cours' : 'ouvert',
          email_locataire: LOCATAIRE,
          email_garant: demande === 'demandee' || demande === 'acceptee' ? GARANT : null,
          loyer_cents: null,
          paye_le: null,
          agence_id: AGENCE_NOUVELLE.id,
          demonstration: false,
          rattache_par_locataire: true,
          loyer_verrouille: false,
          garant_verrouille: demande === 'acceptee',
          cree_le: '2026-12-20T08:00:00Z',
          expire_le: echeance(),
        }
  const candidatures = (courante) =>
    ouverte
      ? [
          {
            dossier: id,
            reference: REFERENCES.origine,
            agence: AGENCE_ORIGINE.nom,
            logement: null,
            statut: 'complet',
            ouverte_le: '2026-12-01T08:00:00Z',
            courante: courante === id,
          },
          {
            dossier: NOUVELLE,
            reference: REFERENCES.nouvelle,
            agence: AGENCE_NOUVELLE.nom,
            logement: null,
            statut: dossier(NOUVELLE).statut,
            ouverte_le: '2026-12-20T08:00:00Z',
            courante: courante === NOUVELLE,
          },
        ]
      : []
  /** Ce que `mes_candidatures` rend au locataire de ce dossier. */
  const recherche = (courante) => {
    const proposable = courante === NOUVELLE && ouverte && demande === null
    return {
      // Le paiement de l'origine vaut pour toute la recherche.
      a_regler: false,
      reglee: true,
      ouvrable: true,
      candidatures: candidatures(courante),
      presentation:
        courante === NOUVELLE && demande
          ? {
              etat: demande,
              demandee_le: demandeeLe,
              repondue_le: repondueLe,
              agence: AGENCE_NOUVELLE.nom,
              garant: GARANT,
            }
          : null,
      proposable,
      garant_origine: proposable ? GARANT : null,
    }
  }
  /** Ce que `mes_presentations` rend au garant de ce dossier. */
  const presentations = (courante) => ({
    demandes:
      courante === id && demande
        ? [
            {
              dossier: NOUVELLE,
              agence: AGENCE_NOUVELLE.nom,
              logement: null,
              locataire: LOCATAIRE,
              etat: demande,
              demandee_le: demandeeLe,
              repondue_le: repondueLe,
              terminee_le: termineeLe,
              copiees: copies.length,
              echecs,
              a_copier:
                demande === 'refusee' || termineeLe
                  ? 0
                  : sources.filter((s) => !copies.some((c) => c.source === s.id)).length,
            },
          ]
        : [],
    recue:
      courante === NOUVELLE && demande === 'acceptee'
        ? {
            agence: AGENCE_NOUVELLE.nom,
            acceptee_le: repondueLe,
            terminee_le: termineeLe,
            copiees: termineeLe ? copies.length : null,
            echecs,
            origine: REFERENCES.origine,
          }
        : null,
    attendue: courante === NOUVELLE && demande === 'demandee' ? AGENCE_NOUVELLE.nom : null,
  })
  /** Le lien que la base tire, ou rend s'il vit encore. */
  const emission = (lequel, partie) => {
    const cle = `${lequel}/${partie}`
    if (!liens.has(cle)) liens.set(cle, randomUUID())
    return { jti: liens.get(cle), expire_le: new Date(Date.now() + 7 * 86400000).toISOString() }
  }
  const inscrire = (rang, chemin, entree = {}) =>
    copies.push({
      id: randomUUID(),
      source: sources[rang].id,
      version: 'presentation-v1',
      empreinte: empreintes[rang],
      chemin,
      type: entree.type ?? sources[rang].type,
      type_reel: entree.type_reel ?? sources[rang].type_reel,
      taille_octets: entree.taille_octets ?? sources[rang].taille_octets,
      nombre_documents: entree.nombre_documents ?? 1,
      depose_le: instant(),
    })
  const remettreAZero = () => {
    ouverte = false
    demande = null
    demandeeLe = null
    repondueLe = null
    termineeLe = null
    echecs = null
    copies = []
    objets = new Map()
    ouvertures = []
    entrees = []
    demandes = 0
    appels = 0
    debits = []
    journal = []
    lenteur = 0
    liens = new Map()
  }

  return {
    nouvelle: NOUVELLE,
    pieces: PIECES,
    agences: { origine: AGENCE_ORIGINE.nom, nouvelle: AGENCE_NOUVELLE.nom },
    domaine: DOMAINE,
    inconnue: INCONNUE,
    locataire: LOCATAIRE,
    garant: GARANT,
    references: REFERENCES,
    /** Une recherche qui n'existe pas encore : une seule candidature, celle du harnais. */
    activer() {
      active = true
      remettreAZero()
    },
    arreter() {
      active = false
    },
    /** Une recherche deja ouverte, dont la demande attend le garant. */
    demander() {
      remettreAZero()
      ouverte = true
      demande = 'demandee'
      demandeeLe = instant()
    },
    /** Un accord donne, une piece copiee sur deux, et la page fermee avant la fin. */
    interrompre() {
      this.demander()
      demande = 'acceptee'
      repondueLe = instant()
      const chemin = `${NOUVELLE}/${randomUUID()}`
      objets.set(chemin, sceller(clairs[0], cleNouvelle))
      inscrire(0, chemin)
    },
    /** Retarde la lecture des originaux : la copie ne tient plus en un appel. */
    ralentir(ms) {
      lenteur = ms
    },
    etat: () => ({ ouverte, demande, terminee: termineeLe !== null, echecs }),
    ouvertures: () => ouvertures,
    entrees: () => entrees,
    demandes: () => demandes,
    /** Le nombre d'appels de copie : un par envoi du formulaire du garant. */
    appels: () => appels,
    debits: () => debits,
    journal: () => journal.map((l) => [l.l_action, l.dossier]),
    /** Les copies inscrites, et l'objet depose pour chacune, ouvert sous la cle de la nouvelle candidature. */
    copies: () =>
      copies.map((c) => ({
        source: c.source,
        version: c.version,
        clair: ouvrir(objets.get(c.chemin), cleNouvelle),
        chiffre: objets.get(c.chemin),
      })),
    clairs: () => clairs,
    chiffres: () => chiffres,
    traiter(req, res, brut) {
      if (!active) return false
      const url = new URL(req.url, 'http://127.0.0.1'),
        path = url.pathname
      let droits
      try {
        droits = decodeJwt(String(req.headers.authorization).replace('Bearer ', ''))
      } catch {
        return false
      }
      const porteur = droits.role === 'porteur_lien'
      const locataire = porteur && droits.role_partie === 'locataire'
      const garant = porteur && droits.role_partie === 'garant'
      const depot = droits.role === 'depot_piece'
      const courant = droits.dossier_id
      const rendre = (valeur, statut = 200) => {
        res.statusCode = statut
        res.setHeader('Content-Type', 'application/json')
        res.end(
          JSON.stringify(
            req.headers.accept?.includes('vnd.pgrst.object') && Array.isArray(valeur)
              ? (valeur[0] ?? null)
              : valeur,
          ),
        )
        return true
      }
      const indisponible = () =>
        rendre({ code: '42501', message: 'Presentation indisponible.' }, 403)

      // Le stockage : l'original sort chiffre sous la cle de l'origine, la
      // copie entre chiffree sous celle de la nouvelle candidature.
      if (path.startsWith('/storage/v1/object/')) {
        const chemin = decodeURIComponent(path.split('/storage/v1/object/pieces/')[1] ?? '')
        if (req.method === 'GET') {
          const rang = sources.findIndex((s) => s.chemin === chemin)
          if (rang < 0) return false
          assert.equal(courant, id, 'Original lu avec un autre lien que celui de l origine')
          assert(garant, 'Original lu par un autre que le garant')
          const envoyer = () =>
            res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(chiffres[rang])
          // La premiere lecture depasse le budget d'un appel ; les suivantes
          // laissent le temps de lire l'avancement.
          if (lenteur) setTimeout(envoyer, rang === 0 ? lenteur : lenteur / 5)
          else envoyer()
          return true
        }
        if (!depot || courant !== NOUVELLE) return false
        // La capacite de depot porte la provenance : la base l'inscrit avec la piece.
        assert.equal(droits.copie_version, 'presentation-v1')
        assert.equal(droits.copie_dossier, id)
        assert.equal(droits.copie_jti, liens.get(`${id}/garant`) ?? droits.copie_jti)
        assert(PIECES.includes(droits.copie_piece), 'Copie d une piece inconnue')
        assert.equal(droits.copie_empreinte, empreintes[PIECES.indexOf(droits.copie_piece)])
        objets.set(chemin, Buffer.from(brut))
        return rendre({ Key: `pieces/${chemin}` })
      }
      if (!path.startsWith('/rest/v1/')) return false
      const entree =
        brut.length && req.headers['content-type']?.includes('json')
          ? JSON.parse(brut.toString('utf8'))
          : {}

      if (path.endsWith('/rpc/consommer_debit') && droits.role === 'serveur') {
        debits.push(entree.le_sujet)
        return rendre(true)
      }
      // Les courriels se composent ailleurs (tests unitaires) : ici, rien n'attend.
      if (
        droits.role === 'serveur' &&
        ['liens_a_livrer', 'notifications_a_livrer'].some((f) => path.endsWith(`/rpc/${f}`))
      )
        return rendre([])
      if (path.endsWith('/dossiers') && req.method === 'GET' && porteur)
        return rendre([dossier(courant)])
      // Ce que les deux espaces lisent d'autre dans un dossier d'agence : ni
      // second garant, ni colocation, ni invitation, ni candidature complete.
      if (
        locataire &&
        ['mon_second_garant', 'mon_invitation'].some((f) => path.endsWith(`/rpc/${f}`))
      )
        return rendre(null)
      if (porteur && path.endsWith('/rpc/ma_colocation')) return rendre([])
      // Chaque candidature dit a ses deux parties quelle agence la suit.
      if (porteur && path.endsWith('/rpc/agence_de_mon_dossier'))
        return rendre([
          {
            agence: (courant === id ? AGENCE_ORIGINE : AGENCE_NOUVELLE).nom,
            logement: null,
            ville: null,
          },
        ])
      if (locataire && path.endsWith('/rpc/ma_candidature'))
        return rendre({
          partageable: false,
          declarable: false,
          dossierfacile: null,
          garantie: null,
        })
      if (path.endsWith('/rpc/journaliser') && porteur) {
        journal.push({ dossier: courant, ...entree })
        return rendre(randomUUID())
      }

      // Le locataire : sa recherche, une nouvelle candidature, la demande a son garant.
      if (path.endsWith('/rpc/mes_candidatures'))
        return rendre(locataire ? recherche(courant) : null)
      if (path.endsWith('/rpc/ouvrir_autre_candidature') && locataire) {
        assert.equal(courant, id)
        ouvertures.push(entree)
        if (entree.l_agence !== DOMAINE)
          return rendre({ code: '42501', message: 'Agence verifiee introuvable.' }, 403)
        ouverte = true
        demande = 'demandee'
        demandeeLe = instant()
        return rendre({
          dossier: NOUVELLE,
          reference: REFERENCES.nouvelle,
          ...emission(NOUVELLE, 'locataire'),
          agence: AGENCE_NOUVELLE.nom,
          demande: true,
        })
      }
      if (path.endsWith('/rpc/entrer_dans_candidature') && locataire) {
        entrees.push({ depuis: courant, vers: entree.le_dossier })
        return rendre([emission(entree.le_dossier, 'locataire')])
      }
      if (path.endsWith('/rpc/demander_presentation') && locataire) {
        assert.equal(courant, NOUVELLE)
        if (demande === 'acceptee' || demande === 'refusee') return indisponible()
        demandes++
        demande = 'demandee'
        demandeeLe = instant()
        // La candidature d'origine, dont le lien repart vers le garant.
        return rendre(id)
      }
      if (path.endsWith('/rpc/retirer_demande_presentation') && locataire) {
        assert.equal(courant, NOUVELLE)
        if (demande !== 'demandee') return indisponible()
        demande = null
        return rendre(true)
      }

      // Le garant : la demande, sa reponse, et la copie.
      if (path.endsWith('/rpc/mes_presentations'))
        return rendre(garant ? presentations(courant) : null)
      const geste = ['accepter', 'refuser', 'ouvrir', 'terminer'].find((g) =>
        path.endsWith(`/rpc/${g}_presentation`),
      )
      if (geste && garant) {
        // Il repond avec le lien de sa candidature d'origine, pour la nouvelle.
        assert.equal(courant, id)
        assert.equal(entree.le_dossier, NOUVELLE)
        if (geste === 'accepter' || geste === 'refuser') {
          if (demande !== 'demandee') return indisponible()
          demande = geste === 'accepter' ? 'acceptee' : 'refusee'
          repondueLe = instant()
          return rendre(true)
        }
        if (demande !== 'acceptee' || termineeLe) return indisponible()
        if (geste === 'ouvrir') appels++
        else {
          termineeLe = instant()
          echecs = entree.les_echecs
        }
        return rendre([emission(NOUVELLE, 'garant')])
      }
      if (path.endsWith('/cles_dossier') && url.searchParams.get('dossier_id') === `eq.${id}`)
        return rendre([{ cle_scellee: cleScellee }])
      if (path.endsWith('/rpc/reserver_depot')) return rendre(null)
      if (path.endsWith('/provenances_pieces') && req.method === 'GET') {
        const source = url.searchParams.get('source_piece_id')?.replace('eq.', '')
        return rendre(
          copies
            .filter((c) => !source || c.source === source)
            .map((c) => ({
              piece_id: c.id,
              dossier_id: NOUVELLE,
              source_piece_id: c.source,
              source_deposee_le: sources.find((s) => s.id === c.source).depose_le,
              empreinte_original: c.empreinte,
              consentement_version: c.version,
              copiee_le: c.depose_le,
            })),
        )
      }
      if (path.endsWith('/pieces')) {
        if (req.method === 'POST') {
          if (!depot) return false
          assert.equal(courant, NOUVELLE)
          assert.equal(entree.dossier_id, NOUVELLE)
          assert(objets.has(entree.chemin), 'Piece inscrite sans objet depose')
          // Tant que l'accord vaut et que la copie n'est pas declaree finie.
          assert(demande === 'acceptee' && !termineeLe, 'Copie hors d un accord en cours')
          const rang = PIECES.indexOf(droits.copie_piece)
          assert.equal(entree.type, sources[rang].type)
          assert.equal(entree.taille_octets, sources[rang].taille_octets)
          inscrire(rang, entree.chemin, entree)
          return rendre({ id: copies.at(-1).id }, 201)
        }
        if (req.method !== 'GET' || !porteur) return false
        const filtre = url.searchParams.get('id')?.replace('eq.', '')
        const lignes =
          courant === id
            ? sources
            : copies.map((c) => ({
                id: c.id,
                dossier_id: NOUVELLE,
                type: c.type,
                type_reel: c.type_reel,
                taille_octets: c.taille_octets,
                nombre_documents: c.nombre_documents,
                depose_le: c.depose_le,
                chemin: c.chemin,
              }))
        return rendre(filtre ? lignes.filter((l) => l.id === filtre) : lignes)
      }
      return false
    },
  }
}

/**
 * Candidater ailleurs sans tout refaire, du locataire au garant : le locataire
 * ouvre une candidature aupres d'une autre agence et se retrouve dans son
 * dossier ; son garant lit la demande, l'accepte d'un geste, ses pieces sont
 * copiees et rechiffrees, et il arrive dans la nouvelle candidature ; une
 * copie interrompue reprend ou elle s'etait arretee ; un refus ne copie rien.
 *
 * `visiter` applique a chaque etat les controles de surface, de debordement
 * et d'accessibilite du parcours d'interface.
 */
export async function parcourirAilleurs(page, site, id, moteur, largeur, fixture, visiter) {
  const contexte = page.context()
  const nom = (etape) => `${etape} ${moteur.name()} ${largeur}`
  const sansDebordement = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  const acces = (await contexte.cookies(site)).find((c) => c.name === 'cloison_capacite')
  const lien = (dossier, partie) =>
    new SignJWT({ role: 'porteur_lien', dossier_id: dossier, role_partie: partie })
      .setProtectedHeader({ alg: 'HS256' })
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('fixture'))
  /** Ouvre l'espace d'une partie sur un dossier, sans autre dossier dans le trousseau. */
  const entrer = async (dossier, partie) => {
    await contexte.clearCookies({ name: /^cloison_autre_/ })
    await contexte.addCookies([
      { name: 'cloison_capacite', value: await lien(dossier, partie), url: site, httpOnly: true },
    ])
  }
  /** Le dossier et le role que porte le cookie de capacite, tel que l'application l'a signe. */
  const dossierActif = async () => {
    const cookie = (await contexte.cookies(site)).find((c) => c.name === 'cloison_capacite')
    const droits = decodeJwt(cookie.value)
    return `${droits.dossier_id}/${droits.role_partie}`
  }
  const trousseau = async () =>
    (await contexte.cookies(site))
      .filter((c) => NOMS_AUTRES_DOSSIERS.includes(c.name))
      .map((c) => {
        const droits = decodeJwt(c.value)
        return `${droits.dossier_id}/${droits.role_partie}`
      })
  /** Le message de statut qui contient ce texte, lu en entier. */
  const annonce = async (fragment) => {
    const message = page.getByRole('status').filter({ hasText: fragment })
    await message.waitFor({ timeout: 30000 })
    return (await message.textContent()).trim()
  }
  const { agences } = fixture
  const panneau = page.locator('#candidatures')
  const suivi = page.locator('#garant')
  const demande = page.locator('#presentation')
  const reponses = page.locator('details').filter({ hasText: 'Vos réponses' })
  const bilan = `Votre dossier est présenté à ${agences.nouvelle} : 2 pièces ont été copiées dans cette candidature. Il vous reste à y déclarer votre engagement pour ce bail.`
  const provenance = `Vos pièces viennent de votre candidature ${fixture.references.origine}. Chaque copie est indépendante : en retirer une ici ne la retire pas là-bas.`
  fixture.activer()
  try {
    // 1. Le locataire, dans sa candidature en cours : une seule, et de quoi en ouvrir une autre.
    await entrer(id, 'locataire')
    await visiter('/locataire', 'ailleurs-origine')
    await panneau.getByRole('heading', { name: 'Mes candidatures', exact: true }).waitFor()
    await panneau
      .getByText('Chaque candidature a son propre dossier et son propre suivi', { exact: false })
      .waitFor()
    await page
      .locator('.navigation-sections')
      .getByRole('link', { name: 'Mes candidatures', exact: true })
      .waitFor({ state: 'attached' })
    // Une seule candidature : rien a lister.
    assert.equal(await panneau.getByRole('heading', { name: 'Tes candidatures' }).count(), 0)
    await panneau.getByRole('heading', { name: 'Nouvelle candidature', exact: true }).waitFor()
    // Le prix et le garant sont dits avant le geste.
    await panneau
      .getByText(
        'Ta recherche est déjà réglée : cette candidature ne te fait rien payer de plus.',
        {
          exact: true,
        },
      )
      .waitFor()
    await panneau
      .getByText(`Ton garant (${fixture.garant}) recevra une demande`, { exact: false })
      .waitFor()
    const champ = panneau.getByLabel(
      'Lien de candidature de l’annonce, ou domaine e-mail de l’agence',
      { exact: true },
    )
    const accord = panneau.getByRole('checkbox', {
      name: /^J’autorise cette agence à consulter les informations et les pièces de cette nouvelle candidature\. Ce rattachement est définitif\.$/,
    })
    const ouvrir = panneau.getByRole('button', { name: 'Ouvrir cette candidature', exact: true })

    // 2. Les refus rendent la saisie : sans accord, puis vers une agence inconnue.
    await champ.fill(fixture.inconnue)
    await ouvrir.click()
    await panneau
      .getByRole('alert')
      .filter({ hasText: 'Coche la case d’accord pour ouvrir cette candidature.' })
      .waitFor()
    assert.equal(await champ.inputValue(), fixture.inconnue, nom('Saisie non rendue sans accord'))
    assert.equal(await accord.getAttribute('aria-invalid'), 'true')
    assert.deepEqual(fixture.ouvertures(), [], nom('Ouverture sans accord'))
    await accord.check()
    await ouvrir.click()
    await panneau
      .getByRole('alert')
      .filter({ hasText: 'Aucune agence vérifiée ne correspond.' })
      .waitFor()
    assert.equal(await champ.inputValue(), fixture.inconnue, nom('Saisie non rendue apres refus'))
    assert.equal(await champ.getAttribute('aria-invalid'), 'true')
    assert.deepEqual(fixture.ouvertures(), [{ l_agence: fixture.inconnue }])
    assert.equal(fixture.etat().ouverte, false)
    assert.equal(await dossierActif(), `${id}/locataire`, nom('Bascule apres un refus'))
    assert(await sansDebordement(), nom('Debordement refus d ouverture'))

    // 3. L'ouverture, au clavier : le locataire se retrouve dans la nouvelle candidature.
    await champ.fill(`  ${fixture.domaine.toUpperCase()} `)
    // Le refus a rendu le formulaire : l'accord se redonne, il ne se presume pas.
    assert.equal(await accord.isChecked(), false, nom('Accord garde apres un refus'))
    await accord.focus()
    await page.keyboard.press('Space')
    assert(await accord.isChecked(), nom('Accord hors clavier'))
    await ouvrir.focus()
    await page.keyboard.press('Enter')
    assert.equal(
      await annonce('Ta nouvelle candidature'),
      `Ta nouvelle candidature auprès de ${agences.nouvelle} est ouverte, et tu es maintenant dans son dossier. Son lien vient de partir à ton adresse e-mail. ${fixture.garant} a reçu ta demande par e-mail : présenter son dossier à cette agence.`,
      nom('Annonce de l ouverture'),
    )
    assert.equal(new URL(page.url()).pathname, '/locataire')
    assert.deepEqual(
      fixture.ouvertures().at(-1),
      { l_agence: fixture.domaine },
      nom('Designation non normalisee'),
    )
    assert(fixture.debits().includes('ouverture_dossier'), nom('Ouverture sans limite de debit'))
    assert.equal(await dossierActif(), `${fixture.nouvelle}/locataire`, nom('Bascule du locataire'))
    // La candidature quittee ne reste pas dans le trousseau : la liste y ramene.
    assert.deepEqual(await trousseau(), [], nom('Candidature quittee gardee au trousseau'))

    // 4. La nouvelle candidature : la liste, ce qui est deja regle, la demande en cours.
    await visiter('/locataire', 'ailleurs-nouvelle')
    await panneau.getByRole('heading', { name: 'Tes candidatures', exact: true }).waitFor()
    const lignes = panneau.getByRole('listitem')
    assert.equal(await lignes.count(), 2, nom('Liste des candidatures'))
    await lignes
      .filter({ hasText: agences.nouvelle })
      .getByText('Tu es ici', { exact: true })
      .waitFor()
    await lignes
      .filter({ hasText: agences.origine })
      .getByText(fixture.references.origine, { exact: false })
      .waitFor()
    await panneau
      .getByText(
        'Rien à régler pour cette candidature : le règlement de ta recherche la couvre déjà.',
        { exact: true },
      )
      .waitFor()
    assert.equal(await page.locator('#paiement').count(), 0, nom('Paiement propose deux fois'))
    const enAttente = suivi.getByText(
      `tu as demandé à ${fixture.garant} de présenter son dossier à ${agences.nouvelle}.`,
      { exact: false },
    )
    await enAttente.waitFor()

    // 5. Le locataire renvoie sa demande, la retire, puis la refait : chaque
    //    envoi passe par la limite de debit des liens du garant.
    await suivi.getByRole('button', { name: 'Renvoyer la demande', exact: true }).click()
    assert.equal(await annonce('La demande est partie'), 'La demande est partie vers ton garant.')
    assert.equal(fixture.demandes(), 1, nom('Demande renvoyee'))
    await enAttente.waitFor()
    assert(await sansDebordement(), nom('Debordement demande renvoyee'))
    await suivi.getByRole('button', { name: 'Choisir un autre garant', exact: true }).click()
    assert.equal(
      await annonce('La demande est retirée'),
      'La demande est retirée. Tu peux désigner un autre garant.',
    )
    assert.equal(fixture.etat().demande, null, nom('Demande non retiree'))
    await suivi
      .getByText(
        `${fixture.garant} a déjà constitué son dossier pour une autre de tes candidatures.`,
        { exact: false },
      )
      .waitFor()
    await suivi.getByText('Ou désigne une autre personne :', { exact: true }).waitFor()
    assert(await sansDebordement(), nom('Debordement presentation proposee'))
    await suivi
      .getByRole('button', { name: 'Lui demander de présenter son dossier', exact: true })
      .click()
    assert.equal(await annonce('La demande est partie'), 'La demande est partie vers ton garant.')
    await enAttente.waitFor()
    assert.equal(fixture.demandes(), 2, nom('Demande refaite'))
    assert.equal(
      fixture.debits().filter((sujet) => sujet === 'lien_garant').length,
      2,
      nom('Demande sans limite de debit'),
    )

    // 6. Le locataire repasse dans sa premiere candidature par la liste, au clavier.
    const retour = panneau
      .getByRole('listitem')
      .filter({ hasText: agences.origine })
      .getByRole('button', { name: `Ouvrir (${agences.origine})`, exact: true })
    await retour.focus()
    await page.keyboard.press('Enter')
    await panneau
      .getByRole('listitem')
      .filter({ hasText: agences.origine })
      .getByText('Tu es ici', { exact: true })
      .waitFor()
    assert.deepEqual(fixture.entrees(), [{ depuis: fixture.nouvelle, vers: id }])
    assert.equal(await dossierActif(), `${id}/locataire`, nom('Retour a la premiere candidature'))
    assert.deepEqual(await trousseau(), [], nom('Candidature quittee gardee au trousseau'))

    // 7. Le garant, dans sa candidature d'origine : la demande, ce qu'elle
    //    copie, ce qu'elle ne copie pas, et les deux reponses possibles.
    await entrer(id, 'garant')
    await visiter('/garant', 'ailleurs-demande')
    await demande.getByRole('heading', { name: 'Une demande vous attend', exact: true }).waitFor()
    await demande
      .getByText(
        `${fixture.locataire} candidate aussi auprès de ${agences.nouvelle} et vous demande d’y présenter votre dossier de garant.`,
        { exact: true },
      )
      .waitFor()
    await demande
      .getByText(
        'Si vous acceptez, vos 2 pièces sont copiées dans cette nouvelle candidature et chiffrées sous sa propre clé. Vous n’avez rien à déposer de nouveau.',
        { exact: true },
      )
      .waitFor()
    await demande
      .getByText('Votre déclaration et votre mention sont propres à chaque bail', { exact: false })
      .waitFor()
    await demande
      .getByText(
        `En acceptant, j’autorise la copie de mes pièces dans cette candidature et leur consultation par ${agences.nouvelle}. Ces pièces me concernent et sont toujours à jour.`,
        { exact: true },
      )
      .waitFor()
    await demande.getByRole('button', { name: 'Refuser', exact: true }).waitFor()
    assert.deepEqual(fixture.copies(), [], nom('Copie avant l accord'))
    assert.deepEqual(fixture.journal(), [], nom('Original ouvert avant l accord'))

    // 8. L'accord, au clavier : les pieces sont copiees, et le garant arrive
    //    dans la nouvelle candidature. Sur grand ecran, la premiere lecture
    //    tarde : la copie ne tient plus en un appel, et la page l'enchaine
    //    d'elle-meme, sans un geste de plus.
    const enDeuxAppels = largeur === 1280
    if (enDeuxAppels) fixture.ralentir(3700)
    const accepter = demande.getByRole('button', {
      name: `Présenter mon dossier à ${agences.nouvelle}`,
      exact: true,
    })
    await accepter.focus()
    await page.keyboard.press('Enter')
    if (enDeuxAppels) {
      await demande.getByRole('heading', { name: 'Copie de vos pièces', exact: true }).waitFor()
      assert.equal(await annonce('pièces copiée'), '1 sur 2 pièces copiée.')
    }
    assert.equal(await annonce('Votre dossier est présenté'), bilan, nom('Bilan de la copie'))
    await page
      .getByText(
        `${provenance} Votre candidature d’origine reste ouverte dans ce navigateur : le bouton « Mon dossier de garant », en haut de page, y ramène.`,
        { exact: true },
      )
      .waitFor()
    assert.equal(new URL(page.url()).pathname, '/garant')
    assert.equal(fixture.appels(), enDeuxAppels ? 2 : 1, nom('Appels de copie'))
    assert.equal(await dossierActif(), `${fixture.nouvelle}/garant`, nom('Bascule du garant'))
    // La candidature d'origine attend dans le trousseau.
    assert.deepEqual(await trousseau(), [`${id}/garant`], nom('Origine absente du trousseau'))
    // Ce que le fournisseur a recu : deux objets, chacun rechiffre sous la
    // cle de la nouvelle candidature, a l'identique de l'original.
    const copiees = fixture.copies()
    assert.deepEqual(
      copiees.map((c) => [c.source, c.version]),
      fixture.pieces.map((p) => [p, 'presentation-v1']),
      nom('Pieces copiees'),
    )
    for (const [rang, copie] of copiees.entries()) {
      assert.deepEqual(copie.clair, fixture.clairs()[rang], nom('Copie alteree'))
      assert.notDeepEqual(copie.chiffre, fixture.chiffres()[rang], nom('Copie non rechiffree'))
    }
    assert.deepEqual(fixture.etat(), {
      ouverte: true,
      demande: 'acceptee',
      terminee: true,
      echecs: 0,
    })
    // Chaque original ouvert est inscrit au journal de la candidature
    // d'origine, chaque copie a celui de la nouvelle.
    assert.deepEqual(
      fixture.journal(),
      [
        ['piece_ouverte', id],
        ['piece_deposee', fixture.nouvelle],
        ['piece_ouverte', id],
        ['piece_deposee', fixture.nouvelle],
      ],
      nom('Journaux des deux candidatures'),
    )
    // Chaque copie passe par les limites de depot de la nouvelle candidature.
    assert.equal(
      fixture.debits().filter((sujet) => sujet === 'depot_dossier').length,
      2,
      nom('Copie sans limite de depot'),
    )
    assert(await sansDebordement(), nom('Debordement bilan de copie'))

    // 9. Dans la nouvelle candidature : d'ou viennent les pieces, et le chemin du retour.
    await visiter('/garant', 'ailleurs-recue')
    await page.getByText(provenance, { exact: true }).waitFor()
    // Sa piece d'identite est une copie : si c'est un justificatif France
    // Identite, il nomme l'agence d'origine, et un avis le dit ici, avant que
    // la nouvelle agence ne lise quoi que ce soit (ADR 0038).
    await page
      .locator('#piece-piece_identite')
      .getByText('a été copiée depuis un autre de vos dossiers', { exact: false })
      .waitFor()
    assert.equal(
      await page.getByText('a été copiée depuis un autre de vos dossiers').count(),
      1,
      nom('Avis de copie hors de la piece d identite'),
    )
    assert.equal(await demande.count(), 0, nom('Demande encore proposee'))
    await page.getByRole('button', { name: 'Mon dossier de garant', exact: true }).click()
    await reponses.waitFor()
    assert.equal(await dossierActif(), `${id}/garant`, nom('Retour a la candidature d origine'))
    assert.deepEqual(await trousseau(), [`${fixture.nouvelle}/garant`])
    await reponses.locator('summary').click()
    await reponses
      .getByText(new RegExp(`^Dossier présenté à ${agences.nouvelle} le .+ : 2 pièces copiées\\.$`))
      .waitFor()
    assert.equal(await demande.count(), 0, nom('Demande repondue reproposee'))

    // 10. Une copie interrompue : l'accord est donne, une piece sur deux est
    //     copiee. Elle reprend ou elle s'etait arretee, sans rouvrir la premiere.
    fixture.interrompre()
    await entrer(id, 'garant')
    await visiter('/garant', 'ailleurs-reprise')
    await demande.getByRole('heading', { name: 'Copie de vos pièces', exact: true }).waitFor()
    assert.equal(
      await annonce('Vous avez accepté'),
      `Vous avez accepté de présenter votre dossier à ${agences.nouvelle}. Il reste 1 pièce à copier.`,
    )
    assert.equal(await demande.getByRole('button', { name: 'Refuser' }).count(), 0)
    await demande.getByRole('button', { name: 'Reprendre la copie', exact: true }).click()
    assert.equal(await annonce('Votre dossier est présenté'), bilan, nom('Bilan de la reprise'))
    assert.deepEqual(
      fixture.copies().map((c) => c.source),
      fixture.pieces,
      nom('Pieces copiees a la reprise'),
    )
    assert.deepEqual(
      fixture.journal(),
      [
        ['piece_ouverte', id],
        ['piece_deposee', fixture.nouvelle],
      ],
      nom('Piece deja copiee rouverte'),
    )
    assert.deepEqual(fixture.copies()[1].clair, fixture.clairs()[1], nom('Reprise alteree'))
    assert.equal(await dossierActif(), `${fixture.nouvelle}/garant`, nom('Bascule a la reprise'))

    // 11. Une autre demande, que le garant refuse : rien n'est lu, rien n'est copie.
    fixture.demander()
    // Arrive dans la nouvelle candidature par un autre chemin, il lit ou repondre.
    await entrer(fixture.nouvelle, 'garant')
    await page.goto(`${site}/garant`)
    await page
      .getByText(
        `Le locataire vous a demandé de présenter à ${agences.nouvelle} le dossier que vous avez déjà constitué pour une autre candidature.`,
        { exact: false },
      )
      .waitFor()
    assert(await sansDebordement(), nom('Debordement demande attendue ailleurs'))
    await entrer(id, 'garant')
    await page.goto(`${site}/garant`)
    await demande.getByRole('button', { name: 'Refuser', exact: true }).click()
    assert.equal(await annonce('Votre refus'), 'Votre refus est enregistré. Rien n’a été copié.')
    assert.deepEqual(fixture.etat(), {
      ouverte: true,
      demande: 'refusee',
      terminee: false,
      echecs: null,
    })
    assert.equal(fixture.appels(), 0, nom('Copie ouverte apres un refus'))
    assert.deepEqual(fixture.copies(), [], nom('Copie apres un refus'))
    assert.deepEqual(fixture.journal(), [], nom('Original ouvert apres un refus'))
    assert.equal(await dossierActif(), `${id}/garant`, nom('Bascule apres un refus'))
    assert.equal(await demande.count(), 0, nom('Demande refusee reproposee'))
    await visiter('/garant', 'ailleurs-refusee')
    await reponses.locator('summary').click()
    await reponses
      .getByText(new RegExp(`^Demande pour ${agences.nouvelle} refusée le .+\\.$`))
      .waitFor()

    // 12. Le locataire lit le refus, sans motif, et peut designer quelqu'un d'autre.
    await entrer(fixture.nouvelle, 'locataire')
    await page.goto(`${site}/locataire`)
    await suivi
      .getByText(
        'Ton garant a préféré ne pas présenter son dossier à cette agence. Rien n’a été copié. Tu peux désigner une autre personne ci-dessous.',
        { exact: true },
      )
      .waitFor()
    assert.equal(
      await suivi.getByRole('button', { name: 'Lui demander de présenter son dossier' }).count(),
      0,
      nom('Demande reproposee apres un refus'),
    )
    assert(await sansDebordement(), nom('Debordement refus lu par le locataire'))
    console.log(
      `OK : candidature ailleurs ${moteur.name()} ${largeur}, ouverte au clavier, demande retiree puis refaite, accord du garant, deux pieces rechiffrees${enDeuxAppels ? ' en deux appels enchaines' : ''}, copie interrompue reprise, refus sans copie`,
    )
  } finally {
    fixture.arreter()
    await contexte.clearCookies({ name: /^cloison_autre_/ })
    // Les parcours suivants retrouvent l'acces qu'ils avaient.
    if (acces) await contexte.addCookies([acces])
  }
}
