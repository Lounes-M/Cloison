import assert from 'node:assert/strict'
import { createDecipheriv, createHash, randomUUID } from 'node:crypto'
import { SignJWT, decodeJwt } from 'jose'

/** Le bailleur a qui l'agence ecrit : il n'a ni compte ni dossier sur Cloison. */
const BAILLEUR = 'pierre.martin@bailleur.test'
const BAILLEUR_ANGLOPHONE = 'anne.durand@bailleur.test'
/** L'adresse du garant, telle que la base la connait : elle la refuse. */
const GARANT = 'garant@famille.test'
const AGENT = 'essai@example.invalid'
const EMPREINTE = /^[0-9a-f]{64}$/
const LIEN = /\/bailleur\/lien\/([A-Za-z0-9_-]{43})/
const sha = (texte) => createHash('sha256').update(texte).digest('hex')

/**
 * L'accord du bailleur par lien (migration 0117), cote faux fournisseur : ce
 * que la base retient d'un lien, de son courriel, des affichages et de la
 * reponse. Inactive, la fixture laisse passer chaque requete.
 *
 * Elle tient les memes regles que la base la ou l'ecran en depend : rien du
 * candidat hors de l'affichage, trente minutes par geste, une reponse refusee
 * si le dossier a change, un accord rendu tel qu'il a ete donne.
 */
export function fixtureBailleur(id, cleMaitresse) {
  let active = false,
    liens = [],
    courriels = [],
    journal = [],
    jetons = [],
    demandes = 0,
    loyer = 100000,
    plafond = false
  const instant = (decalage = 0) => new Date(Date.now() + decalage).toISOString()
  // Un courriel mis en file, ouvert avec la cle maitresse.
  const ouvrirCourriel = (chiffre) => {
    const octets = Buffer.from(chiffre, 'base64')
    const dechiffre = createDecipheriv('aes-256-gcm', cleMaitresse, octets.subarray(0, 12))
    dechiffre.setAuthTag(octets.subarray(12, 28))
    return JSON.parse(
      Buffer.concat([dechiffre.update(octets.subarray(28)), dechiffre.final()]).toString(),
    )
  }
  /** Ce que la synthese dit du dossier : ni revenu, ni justificatif. */
  const synthese = () => ({
    reference: 'OCRFICTIF',
    statut: 'complet',
    demonstration: false,
    locataire: 'Camille Fictif',
    loyer_cents: loyer,
    logement: 'T2 fictif, 3e étage',
    agence: 'Agence fictive',
    seuil: 3,
    engagement: {
      garant: 'Dominique Fictif',
      couvre: 'loyer_charges',
      plafond_cents: 3600000,
      jusqu_au: '2029-12-31',
      solidaire: true,
      mention_le: null,
      ratio: Math.trunc(34200000 / loyer) / 100,
      calcule_le: '2026-12-01T09:00:00+00:00',
    },
    groupe: null,
    pieces: [
      {
        type: 'bulletin_paie',
        documents: 3,
        depose_le: '2026-11-28T10:00:00+00:00',
        examen: 'examine',
        examine_le: '2026-11-30T15:30:00+00:00',
      },
      {
        type: 'avis_imposition',
        documents: 1,
        depose_le: '2026-11-28T10:05:00+00:00',
        examen: null,
        examine_le: null,
      },
    ],
    acte: null,
  })
  /** Comme la base : l'empreinte de ce sur quoi le bailleur se decide. */
  const empreinteDe = (s) =>
    sha(JSON.stringify([s.locataire, s.loyer_cents, s.logement, s.seuil, s.engagement]))
  const vivant = (l) => l.etat === 'envoye' && new Date(l.expire_le) > new Date()
  const affiche = (l) =>
    l.consultable_jusqu_au !== null && new Date(l.consultable_jusqu_au) > new Date()
  return {
    activer() {
      active = true
      liens = []
      courriels = []
      journal = []
      jetons = []
      demandes = 0
      loyer = 100000
      plafond = false
    },
    arreter() {
      active = false
    },
    liens: () => liens,
    /** Les courriels mis en file, ouverts, avec le jeton que chacun porte. */
    courriels: () => courriels,
    journal: () => journal,
    /** Les reservations demandees par l'agence, abouties ou non. */
    demandes: () => demandes,
    /** L'agence corrige le loyer : la synthese n'est plus celle qui etait affichee. */
    corrigerLoyer(cents) {
      loyer = cents
    },
    /** Les trente minutes d'affichage sont passees. */
    fermerAffichage() {
      for (const l of liens) if (l.consultable_jusqu_au) l.consultable_jusqu_au = instant(-1000)
    },
    /** La base annonce un plafond atteint : plus aucun lien ne part. */
    plafonner(oui) {
      plafond = oui
    },
    traiter(req, res, brut) {
      if (!active) return false
      const url = new URL(req.url, 'http://127.0.0.1'),
        path = url.pathname
      if (!path.startsWith('/rest/v1/rpc/')) return false
      let droits
      try {
        droits = decodeJwt(String(req.headers.authorization).replace('Bearer ', ''))
      } catch {
        return false
      }
      const agence = droits.role === 'authenticated'
      const serveur = droits.role === 'serveur'
      const garant = droits.role === 'porteur_lien' && droits.role_partie === 'garant'
      // Un jeton emis ne revient jamais vers la base : seule son empreinte y va.
      for (const jeton of jetons)
        assert(
          !brut.includes(Buffer.from(jeton)) && !req.url.includes(jeton),
          'Jeton du bailleur en clair vers la base',
        )
      const entree = brut.length ? JSON.parse(brut.toString('utf8')) : {}
      const rendre = (valeur) => {
        res.statusCode = 200
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(valeur))
        return true
      }
      const fonction = path.slice('/rest/v1/rpc/'.length)
      /** Le lien que porte une empreinte, s'il vaut encore. */
      const lienDe = (empreinte) => {
        assert.equal(droits.role, 'serveur', 'Le bailleur ne lit que par le serveur')
        assert.match(empreinte, EMPREINTE)
        return liens.find((l) => l.empreinte_jeton === empreinte && vivant(l)) ?? null
      }

      // L'historique que lisent l'agence et le garant.
      if (fonction === 'journal_du_dossier' && (agence || garant)) return rendre(journal)

      if (fonction === 'accords_bailleur_du_dossier' && agence) {
        assert.equal(entree.le_dossier, id)
        const actuelle = empreinteDe(synthese())
        return rendre({
          envoi: plafond || liens.filter(vivant).length >= 3 ? 'plafond' : 'ouvert',
          liens: liens
            .filter((l) => l.etat !== 'reserve')
            .sort((a, b) => b.envoye_le.localeCompare(a.envoye_le))
            .map((l) => ({
              id: l.id,
              destinataire: l.destinataire,
              langue: l.langue,
              par: AGENT,
              envoye_le: l.envoye_le,
              expire_le: l.expire_le,
              etat: l.etat === 'retire' ? 'retire' : 'ouvert',
              ouvert_le: l.ouvert_le,
              ouvertures: l.ouvertures,
              discussion_le: l.discussion_le,
              accepte_le: l.accepte_le,
              a_jour: l.accepte_le ? l.empreinte_vue === actuelle : null,
              retire_le: l.retire_le,
            })),
        })
      }
      if (fonction === 'demander_accord_bailleur' && agence) {
        // La reservation ne porte ni adresse ni jeton : le dossier et la langue.
        assert.deepEqual(Object.keys(entree).sort(), ['la_langue', 'le_dossier'])
        assert.equal(entree.le_dossier, id)
        assert(['fr', 'en'].includes(entree.la_langue))
        demandes++
        if (plafond || liens.filter(vivant).length >= 3)
          return rendre({ issue: 'plafond', motif: 'ouverts' })
        const reserve = {
          id: randomUUID(),
          etat: 'reserve',
          langue: entree.la_langue,
          expire_le: instant(7 * 86400000),
          empreinte_jeton: null,
          destinataire: null,
          envoye_le: null,
          ouvert_le: null,
          consultable_jusqu_au: null,
          ouvertures: 0,
          discussion_le: null,
          accepte_le: null,
          vu: null,
          empreinte_vue: null,
          retire_le: null,
        }
        liens.push(reserve)
        return rendre({
          issue: 'reserve',
          id: reserve.id,
          expire_le: reserve.expire_le,
          reference: 'OCRFICTIF',
          agence: 'Agence fictive',
          logement: 'T2 fictif, 3e étage',
        })
      }
      if (fonction === 'retirer_accord_bailleur' && agence) {
        const lien = liens.find((l) => l.id === entree.l_accord && l.etat === 'envoye')
        if (!lien) return rendre(false)
        lien.etat = 'retire'
        lien.retire_le = instant()
        return rendre(true)
      }

      if (fonction === 'emettre_accord_bailleur') {
        assert.equal(droits.role, 'serveur', 'Seul le serveur emet un lien')
        assert.deepEqual(Object.keys(entree).sort(), [
          'chiffre',
          'identifiant',
          'l_accord',
          'l_adresse',
          'l_empreinte',
          'le_destinataire',
        ])
        const courriel = ouvrirCourriel(entree.chiffre)
        const [adresse] = courriel.to
        const jeton = courriel.text.match(LIEN)?.[1]
        assert(jeton, 'Lien absent du courriel')
        // La base ne recoit en clair ni l'adresse du bailleur ni le jeton :
        // ils ne voyagent que scelles, dans le courriel.
        for (const secret of [adresse, adresse.split('@')[0], jeton])
          assert(!brut.includes(Buffer.from(secret)), 'Adresse ou jeton en clair vers la base')
        assert.equal(entree.l_empreinte, sha(jeton))
        assert.equal(entree.l_adresse, sha(adresse))
        assert.equal(entree.le_destinataire, `${adresse[0]}***@${adresse.split('@')[1]}`)
        const reserve = liens.find((l) => l.id === entree.l_accord && l.etat === 'reserve')
        if (!reserve) return rendre('absente')
        // Comme la base : le garant ne recoit pas la synthese de son propre
        // dossier, et la reservation qui n'a pas servi ne reste pas.
        if (entree.l_adresse === sha(GARANT)) {
          liens = liens.filter((l) => l !== reserve)
          return rendre('adresse')
        }
        Object.assign(reserve, {
          etat: 'envoye',
          empreinte_jeton: entree.l_empreinte,
          destinataire: entree.le_destinataire,
          envoye_le: instant(),
        })
        jetons.push(jeton)
        courriels.push({ ...courriel, identifiant: entree.identifiant, accord: reserve.id, jeton })
        journal.unshift({
          id: randomUUID(),
          action: 'accord_bailleur_demande',
          acteur: 'agence',
          identite: AGENT,
          quand: instant(),
          piece_id: null,
        })
        return rendre('envoye')
      }
      // Le courriel est en file : rien ne part chez le fournisseur d'e-mails.
      if (fonction === 'etat_file_courriels' && serveur) return rendre(0)
      if (fonction === 'prendre_courriels' && serveur) return rendre([])

      if (fonction === 'lire_accord_bailleur') {
        const lien = lienDe(entree.l_empreinte)
        if (!lien) return rendre(null)
        const s = affiche(lien) ? (lien.vu ?? synthese()) : null
        return rendre({
          id: lien.id,
          langue: lien.langue,
          expire_le: lien.expire_le,
          reference: 'OCRFICTIF',
          agence: 'Agence fictive',
          logement: 'T2 fictif, 3e étage',
          consultable: s !== null,
          epuise: false,
          discussion_le: lien.discussion_le,
          accepte_le: lien.accepte_le,
          synthese: s,
          empreinte: s ? empreinteDe(s) : null,
        })
      }
      if (fonction === 'ouvrir_accord_bailleur') {
        const lien = lienDe(entree.l_empreinte)
        if (!lien) return rendre(false)
        if (affiche(lien)) return rendre(true)
        lien.ouvert_le ??= instant()
        lien.consultable_jusqu_au = instant(30 * 60000)
        lien.ouvertures++
        // Le geste, et lui seul, s'inscrit a l'historique du dossier.
        journal.unshift({
          id: randomUUID(),
          action: 'accord_bailleur_ouvert',
          acteur: 'bailleur',
          identite: null,
          quand: instant(),
          piece_id: null,
        })
        return rendre(true)
      }
      if (fonction === 'repondre_accord_bailleur') {
        assert.deepEqual(Object.keys(entree).sort(), [
          'l_empreinte',
          'l_empreinte_vue',
          'la_reponse',
        ])
        assert(['accepte', 'discussion'].includes(entree.la_reponse))
        assert.match(entree.l_empreinte_vue, EMPREINTE)
        const lien = lienDe(entree.l_empreinte)
        if (!lien) return rendre('absent')
        if (lien.accepte_le) return rendre('deja')
        if (!affiche(lien)) return rendre('relire')
        const s = synthese()
        if (empreinteDe(s) !== entree.l_empreinte_vue) return rendre('change')
        if (entree.la_reponse === 'accepte') {
          Object.assign(lien, {
            accepte_le: instant(),
            vu: s,
            empreinte_vue: entree.l_empreinte_vue,
          })
          return rendre('accepte')
        }
        if (lien.discussion_le) return rendre('deja')
        lien.discussion_le = instant()
        return rendre('discussion')
      }
      return false
    },
  }
}

/**
 * L'accord du bailleur par lien, de la fiche du dossier a la reponse : l'agent
 * saisit une adresse, Cloison ecrit au bailleur sans que le lien passe par
 * l'agence ; le bailleur ouvre le lien, lit une porte qui ne dit rien du
 * candidat, demande la synthese, repond ; l'agence relit la reponse, retire un
 * autre lien, et celui-la ne s'ouvre plus.
 *
 * `visiter` applique a chaque etat les controles de surface, de debordement
 * et d'accessibilite du parcours d'interface.
 */
export async function parcourirBailleur(page, site, id, moteur, largeur, fixture, visiter) {
  const contexte = page.context()
  const nom = (etape) => `${etape} ${moteur.name()} ${largeur}`
  const sansDebordement = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  const avant = await contexte.cookies(site)
  const acces = avant.find((c) => c.name === 'cloison_capacite')
  const langueAvant = avant.find((c) => c.name === 'cloison_langue')
  /** Le cookie d'un lien voyage-t-il vers cette adresse ? */
  const cookieSous = async (chemin) =>
    (await contexte.cookies(site + chemin)).some((c) => c.name === 'cloison_bailleur')
  /** Suit un lien sans quitter la page : ou il renvoie, et le cookie qu'il pose. */
  const suivre = async (chemin) => {
    const reponse = await page.request.get(site + chemin, { maxRedirects: 0 })
    assert.equal(reponse.status(), 307)
    assert.equal(reponse.headers()['x-robots-tag'], 'noindex, nofollow')
    const destination = new URL(reponse.headers().location)
    return {
      destination: destination.pathname + destination.search,
      cookie: reponse
        .headersArray()
        .filter((entete) => entete.name.toLowerCase() === 'set-cookie')
        .map((entete) => entete.value)
        .find((valeur) => valeur.startsWith('cloison_bailleur=')),
    }
  }
  const fiche = `/espace/dossiers/${id}`
  const rubrique = page.locator('#bailleur')
  const adresse = rubrique.getByLabel('Adresse e-mail du bailleur', { exact: true })
  const langue = rubrique.getByLabel('Langue du message', { exact: true })
  const envoyer = rubrique.getByRole('button', { name: 'Envoyer le lien au bailleur', exact: true })
  const refusAdresse = rubrique
    .getByRole('alert')
    .filter({ hasText: 'Cette adresse ne peut pas recevoir le lien' })

  fixture.activer()
  try {
    // 1. La fiche du dossier : la rubrique, son entree au sommaire, et deux
    //    saisies refusees avant que la base ne soit sollicitee.
    await visiter(fiche, 'dossier-bailleur')
    await rubrique.getByRole('heading', { name: 'Accord du bailleur', exact: true }).waitFor()
    await page
      .locator('.navigation-sections')
      .getByRole('link', { name: 'Accord du bailleur', exact: true })
      .first()
      .waitFor({ state: 'attached' })
    assert.equal(await rubrique.getByRole('listitem').count(), 0, nom('Lien deja liste'))
    assert.equal(await langue.inputValue(), 'fr', nom('Langue du message par defaut'))
    await adresse.fill('pierre.martin')
    await envoyer.click()
    await rubrique
      .getByRole('alert')
      .filter({ hasText: 'Indiquez une adresse e-mail valide.' })
      .waitFor()
    assert.equal(await adresse.getAttribute('aria-invalid'), 'true')
    assert.equal(await adresse.inputValue(), 'pierre.martin', nom('Saisie non rendue'))
    // L'adresse de l'agence elle-meme : refusee sans rien reserver.
    await adresse.fill('Direction@Example.invalid')
    await adresse.press('Enter')
    await refusAdresse.waitFor()
    assert.equal(fixture.demandes(), 0, nom('Reservation pour une adresse de l agence'))
    assert(await sansDebordement(), nom('Debordement refus d adresse'))

    // 2. L'envoi : Cloison ecrit au bailleur, et le lien ne revient pas a l'agence.
    await adresse.fill(`  ${BAILLEUR.toUpperCase()} `)
    await envoyer.click()
    await rubrique
      .getByRole('status')
      .filter({ hasText: `Le lien est parti à ${BAILLEUR}.` })
      .waitFor()
    assert.equal(fixture.demandes(), 1)
    assert.equal(fixture.courriels().length, 1, nom('Un courriel par lien'))
    const courriel = fixture.courriels()[0]
    assert.deepEqual(courriel.to, [BAILLEUR])
    // Le bailleur repond a l'agent qui a demande l'envoi, pas a Cloison.
    assert.equal(courriel.replyTo, AGENT)
    assert.equal(courriel.subject, 'Agence fictive vous présente une candidature')
    const chemins = [courriel.text, courriel.html].map((version) => version.match(LIEN)?.[0])
    assert(chemins[0] && chemins[0] === chemins[1], nom('Le meme lien dans les deux versions'))
    const lien = chemins[0]
    for (const version of [courriel.text, courriel.html]) {
      assert(version.includes('T2 fictif, 3e étage'), nom('Le courriel ne nomme pas le logement'))
      assert(version.includes('OCRFICTIF'), nom('Le courriel ne porte pas la reference'))
      assert(version.includes('heure de Paris'), nom('Le courriel ne dit pas jusqu a quand'))
      // Rien du candidat ni de son garant : tout attend le geste du bailleur.
      for (const tu of ['Camille', 'Dominique', 'Fictif', '1 000', '3,42', id])
        assert(!version.includes(tu), nom(`Le courriel porte « ${tu} »`))
    }
    // La fiche liste le lien sous une adresse masquee, sans le lien lui-meme.
    const premier = rubrique.getByRole('listitem').filter({ hasText: 'p***@bailleur.test' })
    await premier
      .getByText(/^Envoyé le .+ à p\*\*\*@bailleur\.test par essai@example\.invalid$/)
      .waitFor()
    await premier.getByText(/^Lien valable jusqu’au /).waitFor()
    await premier
      .getByText('Le bailleur n’a pas encore affiché la synthèse.', { exact: true })
      .waitFor()
    await rubrique.getByText('Ce n’est pas une signature.', { exact: false }).last().waitFor()
    assert(!(await page.content()).includes(courriel.jeton), nom('Le lien est revenu a l agence'))
    const [ecrit] = fixture.liens()
    const pageDuLien = `/bailleur/${ecrit.id}`

    // 3. L'adresse du garant : c'est la base qui la refuse. Le refus rend la
    //    saisie et la langue choisie, et la reservation ne reste pas.
    await adresse.fill(GARANT)
    await langue.selectOption('en')
    await envoyer.click()
    await refusAdresse.waitFor()
    assert.equal(await adresse.inputValue(), GARANT, nom('Saisie non rendue apres le refus'))
    assert.equal(await langue.inputValue(), 'en', nom('Langue non rendue apres le refus'))
    assert.equal(fixture.demandes(), 2)
    assert.equal(fixture.liens().length, 1, nom('Reservation gardee apres un refus'))
    assert.equal(fixture.courriels().length, 1, nom('Courriel parti au garant'))
    // Un second lien, en anglais, a un autre bailleur.
    await adresse.fill(BAILLEUR_ANGLOPHONE)
    await envoyer.click()
    await rubrique
      .getByRole('status')
      .filter({ hasText: `Le lien est parti à ${BAILLEUR_ANGLOPHONE}.` })
      .waitFor()
    const anglais = fixture.courriels()[1]
    assert.equal(anglais.subject, 'Agence fictive is presenting an application to you')
    assert.equal(fixture.liens()[1].langue, 'en')
    // Rechargee, la fiche ne sait plus rien des adresses entieres.
    await visiter(fiche, 'dossier-bailleur-liens')
    await rubrique.getByRole('heading', { name: 'Liens envoyés', exact: true }).waitFor()
    assert.equal(await rubrique.getByRole('listitem').count(), 2)
    const texteRubrique = await rubrique.innerText()
    for (const tu of [BAILLEUR, BAILLEUR_ANGLOPHONE, 'pierre.martin', 'anne.durand'])
      assert(!texteRubrique.includes(tu), nom(`La fiche montre « ${tu} »`))
    assert(await sansDebordement(), nom('Debordement liens envoyes'))

    // 4. Le lien recu. Un jeton altere ne pose rien ; le bon quitte l'adresse
    //    des la premiere requete, et son cookie ne voyage que sous sa page.
    const altere = lien.slice(0, -1) + (lien.endsWith('A') ? 'B' : 'A')
    assert.deepEqual(await suivre(altere), { destination: '/bailleur', cookie: undefined })
    assert.deepEqual(await suivre('/bailleur/lien/pas-un-jeton'), {
      destination: '/bailleur',
      cookie: undefined,
    })
    const ouverture = await suivre(lien)
    assert.equal(ouverture.destination, pageDuLien)
    assert(ouverture.cookie, nom('Le lien ne pose pas son cookie'))
    for (const attribut of [
      new RegExp(`; Path=${pageDuLien}(;|$)`, 'i'),
      /; HttpOnly(;|$)/i,
      /; SameSite=lax(;|$)/i,
    ])
      assert.match(ouverture.cookie, attribut)
    assert(await cookieSous(pageDuLien))
    for (const ailleurs of ['/', '/bailleur', `/bailleur/${randomUUID()}`, '/espace', '/garant'])
      assert(!(await cookieSous(ailleurs)), nom(`Le cookie du lien voyage vers ${ailleurs}`))
    // Suivre le lien n'affiche rien et n'inscrit rien : un outil de messagerie
    // qui ouvre les liens d'un courriel ne laisse aucune trace.
    assert.equal(ecrit.ouvertures, 0, nom('Ouverture comptee sans geste'))
    assert(
      fixture.journal().every((l) => l.action !== 'accord_bailleur_ouvert'),
      nom('Historique ecrit sans geste'),
    )

    // 5. La porte : l'agence, le logement, la reference. Rien du candidat.
    await visiter(pageDuLien, 'bailleur-porte')
    await page
      .getByRole('heading', { name: 'Agence fictive vous présente une candidature', exact: true })
      .waitFor()
    await page.getByText('pour le logement « T2 fictif, 3e étage ».', { exact: false }).waitFor()
    await page.getByText(/Ce lien vaut jusqu’au /).waitFor()
    const porte = await page.locator('main').innerText()
    assert(porte.includes('OCRFICTIF'), nom('Reference absente de la porte'))
    for (const tu of ['Camille', 'Dominique', '1 000', '3,42', 'Synthèse du dossier'])
      assert(!porte.includes(tu), nom(`La porte montre « ${tu} »`))
    assert.equal(
      await page.locator('meta[name="robots"]').getAttribute('content'),
      'noindex, nofollow',
      nom('Page du lien indexable'),
    )
    assert.equal(
      await page
        .getByRole('link', { name: 'Lire la politique de confidentialité', exact: true })
        .getAttribute('href'),
      '/confidentialite',
    )
    assert.equal(ecrit.ouvertures, 0, nom('La porte compte une ouverture'))

    // 6. Le geste, au clavier : la synthese s'affiche, et lui seul s'inscrit.
    const afficher = page.getByRole('button', { name: 'Afficher la synthèse', exact: true })
    await afficher.focus()
    await page.keyboard.press('Enter')
    const titre = page.getByRole('heading', { name: 'Synthèse du dossier de caution', exact: true })
    await titre.waitFor()
    assert.equal(ecrit.ouvertures, 1)
    await visiter(pageDuLien, 'bailleur-synthese')
    await titre.waitFor()
    // Recharger n'est pas un nouveau geste : une seule ligne a l'historique.
    assert.equal(ecrit.ouvertures, 1, nom('Rechargement compte comme un affichage'))
    assert.equal(fixture.journal().filter((l) => l.action === 'accord_bailleur_ouvert').length, 1)
    await page.getByText(/^Présentée par Agence fictive\. Dossier tel qu’il est le /).waitFor()
    for (const rubriqueLue of [
      'Le dossier',
      'Solvabilité du garant',
      'Engagement du garant',
      'Pièces examinées par l’agence',
      'Acte de cautionnement',
      'Votre réponse',
    ])
      await page.getByRole('heading', { name: rubriqueLue, exact: true }).waitFor()
    const lue = await page.locator('main').innerText()
    for (const attendu of [
      'Camille Fictif',
      'Dominique Fictif',
      '3,42 fois le loyer',
      'Seuil atteint',
      'Cautionnement solidaire',
      'Loyer et charges',
      'Pas encore préparé dans Cloison.',
    ])
      assert(lue.includes(attendu), nom(`La synthese ne dit pas « ${attendu} »`))
    assert.match(lue, /1\s000\s€/, nom('Loyer absent de la synthese'))
    // Ni telechargement, ni refus, ni texte libre : deux reponses, pas plus.
    assert.equal(await page.locator('main a[download], main textarea').count(), 0)
    assert(await sansDebordement(), nom('Debordement synthese'))

    // 7. Les trente minutes passees, une reponse renvoie a la porte, qui le dit.
    const lu = page.getByRole('checkbox', { name: 'J’ai lu la synthèse ci-dessus.', exact: true })
    const accepter = page.getByRole('button', { name: 'J’accepte ce candidat', exact: true })
    const discuter = page.getByRole('button', {
      name: 'Je souhaite en parler avec l’agence',
      exact: true,
    })
    fixture.fermerAffichage()
    await discuter.click()
    await page.waitForURL(
      (u) => u.pathname === pageDuLien && u.searchParams.get('etat') === 'relire',
    )
    await page
      .getByRole('status')
      .filter({
        hasText: 'L’affichage a expiré. Affichez de nouveau la synthèse avant de répondre.',
      })
      .waitFor()
    assert.equal(ecrit.discussion_le, null, nom('Reponse prise hors de l affichage'))
    assert.equal(await titre.count(), 0, nom('Synthese visible hors de l affichage'))
    await afficher.click()
    await titre.waitFor()
    assert.equal(ecrit.ouvertures, 2)

    // 8. L'accord demande la case : sans elle, rien ne part vers la base.
    assert.equal(await lu.isChecked(), false, nom('Lecture cochee d avance'))
    await accepter.click()
    const sansLecture = page
      .getByRole('alert')
      .filter({ hasText: 'Cochez la case pour confirmer que vous avez lu la synthèse.' })
    await sansLecture.waitFor()
    assert.equal(await lu.getAttribute('aria-invalid'), 'true')
    assert.equal(ecrit.accepte_le, null, nom('Accord pris sans la case'))
    // « En parler » d'abord : l'agence est prevenue, l'accord reste possible.
    await discuter.focus()
    await page.keyboard.press('Enter')
    await page
      .getByRole('status')
      .filter({ hasText: /^Vous avez demandé à en parler le .+ Votre agence est prévenue/ })
      .waitFor()
    assert(ecrit.discussion_le, nom('Demande d echange non inscrite'))
    assert.equal(await discuter.count(), 0, nom('Demande d echange proposee deux fois'))
    assert.equal(ecrit.accepte_le, null)

    // 9. Le loyer est corrige entre l'affichage et le clic : l'accord n'est pas
    //    pris, la page affiche le dossier a jour et redemande la lecture.
    fixture.corrigerLoyer(105000)
    await lu.focus()
    await page.keyboard.press('Space')
    assert(await lu.isChecked(), nom('Case hors clavier'))
    await accepter.click()
    await page
      .getByRole('alert')
      .filter({ hasText: 'Le dossier a changé depuis l’affichage de cette page.' })
      .waitFor()
    assert.equal(ecrit.accepte_le, null, nom('Accord pris sur un dossier change'))
    await page
      .getByText(/1\s050\s€/)
      .first()
      .waitFor()
    assert.equal(await lu.isChecked(), false, nom('Lecture gardee pour un dossier change'))
    await lu.check()
    await accepter.focus()
    await page.keyboard.press('Enter')
    await page
      .getByRole('status')
      .filter({ hasText: /^Vous avez accepté ce candidat le .+ Votre agence en est informée\.$/ })
      .waitFor()
    assert(ecrit.accepte_le, nom('Accord non inscrit'))
    assert.equal(ecrit.vu.loyer_cents, 105000, nom('Accord inscrit sur un autre loyer'))

    // 10. L'accord donne : plus de reponse a donner, et la synthese reste
    //     celle qui a ete acceptee, meme si l'agence corrige encore le dossier.
    fixture.corrigerLoyer(110000)
    await visiter(pageDuLien, 'bailleur-accepte')
    await page
      .getByText('Présentée par Agence fictive. Dossier tel que vous l’avez accepté.', {
        exact: true,
      })
      .waitFor()
    await page
      .getByText(/1\s050\s€/)
      .first()
      .waitFor()
    assert.equal(await page.getByText(/1\s100\s€/).count(), 0, nom('Synthese acceptee reecrite'))
    assert.equal(await accepter.count(), 0, nom('Accord propose deux fois'))
    assert.equal(await page.getByRole('checkbox').count(), 0)
    assert(await sansDebordement(), nom('Debordement accord donne'))

    // 11. Le garant lit a son historique l'envoi et chaque affichage.
    const jwt = await new SignJWT({ role: 'porteur_lien', dossier_id: id, role_partie: 'garant' })
      .setProtectedHeader({ alg: 'HS256' })
      .setJti(id)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('fixture'))
    await contexte.addCookies([{ name: 'cloison_capacite', value: jwt, url: site, httpOnly: true }])
    await visiter('/garant', 'garant-historique-bailleur')
    const historique = page.locator('#journal')
    await historique
      .getByText(/Lien vers la synthèse envoyé au bailleur par l’agence/)
      .first()
      .waitFor()
    assert.equal(await historique.getByText(/Synthèse affichée par le bailleur\.$/).count(), 2)

    // 12. Le second lien parle anglais au bailleur, des la porte.
    const lienAnglais = anglais.text.match(LIEN)[0]
    const second = fixture.liens()[1]
    assert.equal((await suivre(lienAnglais)).destination, `/bailleur/${second.id}`)
    // Chaque lien a son cookie : celui du premier ne s'ouvre pas sous le second.
    assert(await cookieSous(`/bailleur/${second.id}`))
    await visiter(`/bailleur/${second.id}`, 'en-bailleur-porte')
    assert.equal(await page.locator('.espace-shell').first().getAttribute('lang'), 'en')
    await page
      .getByRole('heading', {
        name: 'Agence fictive is presenting an application to you',
        exact: true,
      })
      .waitFor()
    await page.getByRole('button', { name: 'Display the summary', exact: true }).click()
    await page.getByRole('heading', { name: 'Your answer', exact: true }).waitFor()
    await visiter(`/bailleur/${second.id}`, 'en-bailleur-synthese')
    await page.getByRole('button', { name: 'I accept this applicant', exact: true }).waitFor()
    // Ce bailleur lit le dossier tel qu'il est : le loyer corrige depuis.
    await page
      .getByText(/€1,100/)
      .first()
      .waitFor()
    assert(await sansDebordement(), nom('Debordement synthese anglaise'))
    await contexte.clearCookies({ name: 'cloison_langue' })

    // 13. L'agence relit : l'accord et sa date, le dossier qui a change depuis,
    //     et l'historique du dossier.
    await visiter(fiche, 'dossier-bailleur-reponse')
    await premier.getByText(/^Le bailleur a accepté ce candidat le /).waitFor()
    await premier.getByText(/^Synthèse affichée 2 fois par le bailleur, la première le /).waitFor()
    await premier.getByText('Le dossier a changé depuis cet accord', { exact: false }).waitFor()
    const journalAgence = page.locator('#journal')
    await journalAgence.getByText('a affiché la synthèse', { exact: false }).first().waitFor()
    await journalAgence
      .getByText('a envoyé au bailleur un lien vers la synthèse', { exact: false })
      .first()
      .waitFor()
    assert(
      (await journalAgence.innerText()).includes('Le bailleur'),
      nom('Le bailleur n est pas nomme a l historique'),
    )

    // 14. Elle retire le second lien, au clavier : il ne s'ouvre plus, par
    //     aucune des deux portes.
    const autre = rubrique.getByRole('listitem').filter({ hasText: 'a***@bailleur.test' })
    await autre.getByText(/^Synthèse affichée par le bailleur le /).waitFor()
    await autre.getByRole('button', { name: 'Retirer le lien', exact: true }).focus()
    await page.keyboard.press('Enter')
    await autre.getByText(/^Lien retiré le /).waitFor()
    assert.equal(second.etat, 'retire')
    assert.equal(
      await autre.getByRole('button', { name: 'Retirer le lien', exact: true }).count(),
      0,
      nom('Retrait propose deux fois'),
    )
    assert.deepEqual(await suivre(lienAnglais), { destination: '/bailleur', cookie: undefined })
    await page.goto(`${site}/bailleur/${second.id}`)
    await page.waitForURL((u) => u.pathname === '/bailleur')
    await visiter('/bailleur', 'bailleur-invalide')
    await page.getByRole('heading', { name: 'Ce lien ne s’ouvre plus', exact: true }).waitFor()
    // La page ne dit pas pourquoi : la meme pour un lien expire, retire ou invente.
    await page
      .getByText('Il a expiré, il a été retiré, ou le dossier n’attend plus', {
        exact: false,
      })
      .waitFor()
    assert.equal(await page.getByRole('button', { name: 'Afficher la synthèse' }).count(), 0)
    // Une panne de lecture se dit autrement : le lien vaut peut-etre encore.
    await page.goto(`${site}/bailleur?etat=indisponible`)
    await page
      .getByRole('heading', { name: 'Cette page est momentanément indisponible', exact: true })
      .waitFor()
    // Le premier lien, lui, s'ouvre toujours.
    await page.goto(site + pageDuLien)
    await titre.waitFor()

    // 15. Le plafond atteint : la fiche le dit, et le formulaire s'efface.
    fixture.plafonner(true)
    await visiter(fiche, 'dossier-bailleur-plafond')
    await rubrique.getByText('La limite d’envois est atteinte.', { exact: false }).waitFor()
    assert.equal(await envoyer.count(), 0, nom('Envoi propose au plafond'))
    fixture.plafonner(false)
    console.log(
      `OK : accord du bailleur ${moteur.name()} ${largeur}, lien ecrit par Cloison sans passer par l agence, adresse et jeton jamais en clair vers la base, porte sans candidat, affichage au clavier, reponse refusee sur un dossier change, accord relu par l agence, lien retire`,
    )
  } finally {
    fixture.arreter()
    // Les parcours suivants retrouvent l'acces et la langue qu'ils avaient.
    await contexte.clearCookies({ name: 'cloison_bailleur' })
    await contexte.clearCookies({ name: 'cloison_langue' })
    if (langueAvant) await contexte.addCookies([langueAvant])
    if (acces) await contexte.addCookies([acces])
  }
}
