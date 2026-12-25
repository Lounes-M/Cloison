import assert from 'node:assert/strict'
import { SignJWT, decodeJwt } from 'jose'

/** Le jeton d'un lien de partage fictif : DossierFacile n'est jamais joint. */
const JETON = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
const HOTE = 'https://locataire.dossierfacile.logement.gouv.fr'
const SORTES = ['complet', 'synthese']

/**
 * La candidature complete (migration 0112), cote faux fournisseur : ce que la
 * base retient du lien scelle et de la garantie declaree, pour le locataire
 * comme pour l'agence. Inactive, la fixture laisse passer chaque requete.
 *
 * Active, elle sert aussi le dossier lui-meme : ouvert, suivi par une agence,
 * sans garant. C'est le seul dossier ou une garantie peut se declarer.
 */
export function fixtureCandidature(id) {
  let active = false,
    lien = null,
    garantie = null,
    filtres = []
  const instant = () => new Date().toISOString()
  const dossier = () => ({
    id,
    reference: 'OCRFICTIF',
    statut: 'ouvert',
    email_locataire: 'locataire@example.invalid',
    email_garant: null,
    loyer_cents: 100000,
    paye_le: null,
    agence_id: id,
    demonstration: false,
    rattache_par_locataire: false,
    loyer_verrouille: false,
    garant_verrouille: false,
    cree_le: instant(),
    expire_le: new Date(Date.now() + 20 * 86400000).toISOString(),
  })
  const partage = () =>
    lien && {
      sorte: lien.sorte,
      partage_le: lien.partage_le,
      ouvertures: lien.ouvertures,
      ouvert_le: lien.ouvert_le,
    }
  return {
    activer() {
      active = true
      lien = null
      garantie = null
      filtres = []
    },
    arreter() {
      active = false
    },
    lien: () => lien,
    garantie: () => garantie,
    /** Les filtres des listes de dossiers que l'agence a demandees, dans l'ordre. */
    filtres: () => filtres,
    traiter(req, res, brut) {
      if (!active) return false
      const url = new URL(req.url, 'http://127.0.0.1'),
        path = url.pathname
      if (!path.startsWith('/rest/v1/')) return false
      let droits
      try {
        droits = decodeJwt(String(req.headers.authorization).replace('Bearer ', ''))
      } catch {
        return false
      }
      const locataire = droits.role === 'porteur_lien' && droits.role_partie === 'locataire'
      const agence = droits.role === 'authenticated'
      const entree = brut.length ? JSON.parse(brut.toString('utf8')) : {}
      let valeur
      if (path.endsWith('/dossiers') && req.method === 'GET' && (locataire || agence)) {
        if (agence) filtres.push(url.searchParams)
        valeur = [dossier()]
      } else if (path.endsWith('/rpc/ma_candidature') && locataire)
        valeur = { partageable: true, declarable: true, dossierfacile: partage(), garantie }
      else if (path.endsWith('/rpc/ma_colocation') && locataire) valeur = []
      else if (path.endsWith('/rpc/partager_mon_dossierfacile') && locataire) {
        assert.equal(droits.dossier_id, id)
        assert.match(entree.le_scelle, /^[A-Za-z0-9+/]{60,600}={0,2}$/)
        assert(SORTES.includes(entree.la_sorte), 'Sorte de lien inconnue')
        // La base ne recoit jamais le lien en clair : ni son jeton, ni son hote.
        const octets = Buffer.from(entree.le_scelle, 'base64')
        assert(!octets.includes(Buffer.from(JETON)), 'Jeton du lien en clair')
        assert(!octets.includes(Buffer.from('dossierfacile')), 'Hote du lien en clair')
        lien = {
          scelle: entree.le_scelle,
          sorte: entree.la_sorte,
          partage_le: instant(),
          ouvertures: 0,
          ouvert_le: null,
        }
        valeur = true
      } else if (path.endsWith('/rpc/retirer_mon_dossierfacile') && locataire) {
        valeur = lien !== null
        lien = null
      } else if (path.endsWith('/rpc/declarer_ma_garantie') && locataire) {
        assert.equal(droits.dossier_id, id)
        assert(['visale', 'autre'].includes(entree.l_organisme), 'Organisme inconnu')
        if (entree.l_organisme === 'visale') assert.equal(entree.le_nom, null)
        else assert.match(entree.le_nom, /^.{2,60}$/u)
        garantie = { organisme: entree.l_organisme, nom: entree.le_nom, declaree_le: instant() }
        valeur = true
      } else if (path.endsWith('/rpc/retirer_ma_garantie') && locataire) {
        valeur = garantie !== null
        garantie = null
      } else if (path.endsWith('/rpc/candidatures_des_dossiers') && agence) {
        assert(Array.isArray(entree.les_dossiers) && entree.les_dossiers.includes(id))
        valeur =
          lien || garantie
            ? [
                {
                  dossier_id: id,
                  organisme: garantie?.organisme ?? null,
                  nom: garantie?.nom ?? null,
                  declaree_le: garantie?.declaree_le ?? null,
                  sorte: lien?.sorte ?? null,
                  partage_le: lien?.partage_le ?? null,
                  ouvertures: lien?.ouvertures ?? null,
                  ouvert_le: lien?.ouvert_le ?? null,
                },
              ]
            : []
      } else if (path.endsWith('/rpc/dossiers_a_garantie_declaree') && agence)
        valeur = garantie ? [id] : []
      else if (path.endsWith('/rpc/ouvrir_dossierfacile') && agence) {
        assert.equal(entree.le_dossier, id)
        // Comme la base : le scelle sort et l'ouverture se compte d'un meme geste.
        if (lien) {
          lien.ouvertures++
          lien.ouvert_le = instant()
        }
        valeur = lien?.scelle ?? null
      } else return false
      res.setHeader('Content-Type', 'application/json')
      if (req.headers.accept?.includes('vnd.pgrst.object') && Array.isArray(valeur))
        valeur = valeur[0] ?? null
      res.end(JSON.stringify(valeur))
      return true
    },
  }
}

/**
 * La candidature complete, du locataire a l'agence : le locataire colle le
 * lien de son DossierFacile et declare une garantie d'organisme ; l'agence
 * les lit sur le dossier, le logement et le tableau de bord, et ouvre le lien
 * par la route qui le descelle et compte l'ouverture.
 *
 * `visiter` applique a chaque etat les controles de surface, de debordement
 * et d'accessibilite du parcours d'interface.
 */
export async function parcourirCandidature(page, site, id, moteur, largeur, fixture, visiter) {
  const contexte = page.context()
  const nom = (etape) => `${etape} ${moteur.name()} ${largeur}`
  const sansDebordement = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  const acces = (await contexte.cookies(site)).find((c) => c.name === 'cloison_capacite')
  const jwt = await new SignJWT({ role: 'porteur_lien', dossier_id: id, role_partie: 'locataire' })
    .setProtectedHeader({ alg: 'HS256' })
    .setJti(id)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode('fixture'))
  await contexte.addCookies([{ name: 'cloison_capacite', value: jwt, url: site, httpOnly: true }])
  // DossierFacile n'est jamais joint. Un navigateur pilote ne laisse pas
  // intercepter le renvoi d'une requete : c'est donc la reponse de la route
  // qui est lue, sans que le navigateur la recoive. WebKit refuse en outre
  // qu'une reponse rendue par le pilote porte un renvoi : pour suivre un
  // renvoi qui reste sur le site, la page rendue y mene d'elle-meme.
  const chemin = `/espace/dossiers/${id}/dossierfacile`
  const pageRendue = (titre, entete = '') =>
    `<!doctype html><html lang="fr"><head>${entete}<title>${titre}</title></head><body><h1>${titre}</h1></body></html>`
  const cliquer = async (lien, suivre) => {
    let renvoi = null
    await page.route(`**${chemin}`, async (route) => {
      const reponse = await route.fetch({ maxRedirects: 0 })
      renvoi = { statut: reponse.status(), entetes: reponse.headers() }
      const destination = renvoi.entetes.location
      const cible = destination ? new URL(destination, site + chemin) : null
      // Ni une reponse sans renvoi, ni un renvoi hors du site ne se suivent.
      const suivi =
        suivre &&
        [301, 302, 303, 307, 308].includes(renvoi.statut) &&
        cible?.origin === new URL(site).origin
      return route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: suivi
          ? pageRendue(
              'Renvoi suivi',
              `<meta http-equiv="refresh" content="0;url=${cible.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">`,
            )
          : pageRendue('DossierFacile fictif'),
      })
    })
    try {
      // Le lien ouvre un nouvel onglet, dont la premiere requete echappe au
      // pilote : le clic se suit ici dans l'onglet courant.
      await lien.evaluate((a) => a.removeAttribute('target'))
      await lien.click()
      await page.waitForLoadState('load')
    } finally {
      await page.unroute(`**${chemin}`)
    }
    assert(renvoi, nom('La route d ouverture n a pas ete jointe'))
    return renvoi
  }
  fixture.activer()
  try {
    // Le locataire : la section n'existe que dans un dossier suivi par une agence.
    await visiter('/locataire', 'candidature-locataire')
    const section = page.locator('#dossierfacile')
    await section.getByRole('heading', { name: 'Ton dossier de locataire', exact: true }).waitFor()
    const champ = section.getByLabel('Ton lien de partage DossierFacile', { exact: true })
    // Le site public de DossierFacile n'est pas un lien de partage : le refus
    // rend la saisie, et rien n'atteint la base.
    const mauvais = `https://www.dossierfacile.logement.gouv.fr/file/${JETON}`
    await champ.fill(mauvais)
    await section.getByRole('button', { name: 'Partager ce lien', exact: true }).click()
    await section
      .getByRole('alert')
      .filter({ hasText: 'Ce n’est pas un lien de partage DossierFacile.' })
      .waitFor()
    assert.equal(await champ.inputValue(), mauvais, nom('Saisie refusee non rendue'))
    assert.equal(await champ.getAttribute('aria-invalid'), 'true')
    assert.equal(fixture.lien(), null, nom('Lien refuse enregistre'))
    // Le bon lien, colle avec ce qu'un presse-papiers ajoute, et envoye au clavier.
    await champ.fill(`  ${HOTE}/file/${JETON}?utm_source=essai  `)
    await champ.press('Enter')
    await section
      .getByRole('status')
      .filter({ hasText: 'Ton lien est partagé avec ton agence.' })
      .waitFor()
    await section.getByText(/^Tu as partagé ton dossier complet le /).waitFor()
    await section.getByText('Ton agence ne l’a pas encore ouvert.', { exact: true }).waitFor()
    assert.equal(fixture.lien()?.sorte, 'complet')
    // Le lien n'est jamais reaffiche : ni dans la page, ni dans le champ du remplacement.
    assert(!(await page.content()).includes(JETON), nom('Lien reaffiche au locataire'))
    assert.equal(await section.locator('input[name="lien"]').inputValue(), '')
    assert(await sansDebordement(), nom('Debordement lien partage'))

    // La garantie d'organisme se declare a la place du garant, repliee sous son formulaire.
    const garant = page.locator('#garant')
    const declarer = garant
      .locator('details')
      .filter({ hasText: 'Ta garantie vient d’un organisme' })
    await declarer.locator('summary').focus()
    await page.keyboard.press('Enter')
    assert.notEqual(await declarer.getAttribute('open'), null, nom('Declaration hors clavier'))
    const autre = declarer.getByRole('radio', { name: 'Un autre organisme', exact: true })
    await autre.check()
    await declarer.getByLabel('Le nom de l’organisme', { exact: true }).waitFor()
    await declarer.getByRole('button', { name: 'Déclarer cette garantie', exact: true }).click()
    await declarer.getByRole('alert').filter({ hasText: 'Indique le nom de l’organisme' }).waitFor()
    // Le refus ne defait pas le choix : le formulaire reste sur « un autre organisme ».
    assert(await autre.isChecked(), nom('Choix d organisme perdu au refus'))
    assert.equal(fixture.garantie(), null, nom('Declaration refusee enregistree'))
    await declarer.getByRole('radio', { name: 'Visale (Action Logement)', exact: true }).check()
    assert.equal(await declarer.getByLabel('Le nom de l’organisme', { exact: true }).count(), 0)
    await declarer.getByRole('button', { name: 'Déclarer cette garantie', exact: true }).click()
    await garant.getByRole('status').filter({ hasText: 'Ta garantie est déclarée.' }).waitFor()
    assert.deepEqual(
      { organisme: fixture.garantie()?.organisme, nom: fixture.garantie()?.nom },
      { organisme: 'visale', nom: null },
    )

    // L'etat declare, relu : un garant ou une garantie, jamais les deux a l'ecran.
    await visiter('/locataire', 'candidature-declaree')
    await garant.getByText(/^Tu as déclaré une garantie Visale le /).waitFor()
    assert.equal(await garant.getByLabel('Son adresse e-mail', { exact: true }).count(), 0)
    await page
      .getByText('Tu as déclaré une garantie d’organisme.', { exact: false })
      .first()
      .waitFor()
    const demarche = garant.getByRole('link', {
      name: /La démarche Visale sur service-public\.gouv\.fr/,
    })
    assert.equal(
      await demarche.getAttribute('href'),
      'https://www.service-public.gouv.fr/particuliers/vosdroits/F33453',
    )
    assert.equal(await demarche.getAttribute('target'), '_blank')
    assert.match((await demarche.getAttribute('rel')) ?? '', /noopener/)

    // L'agence : la candidature du locataire, a cote de son dossier.
    await visiter(`/espace/dossiers/${id}`, 'candidature-agence')
    const bloc = page.locator('#candidature')
    await bloc.getByRole('heading', { name: 'Candidature du locataire', exact: true }).waitFor()
    const lu = async (zone) => (await zone.innerText()).replace(/\s+/g, ' ')
    const texte = await lu(bloc)
    for (const attendu of [
      'Le locataire a déclaré une garantie Visale le ',
      'Cloison ne la vérifie pas',
      'Le locataire a partagé son DossierFacile complet le ',
      'Pas encore ouvert par votre agence.',
      'Cloison ne reçoit aucune pièce du locataire.',
    ])
      assert(texte.includes(attendu), nom(`Candidature sans « ${attendu} »`))
    await page.getByText('Garantie déclarée : Visale', { exact: true }).first().waitFor()
    // Ni revenu ni ratio pour une garantie declaree : la carte n'attend rien.
    await page
      .getByText('Aucun ratio : Cloison ne calcule rien pour une garantie déclarée.', {
        exact: true,
      })
      .waitFor()
    const ouvrir = bloc.getByRole('link', { name: /Ouvrir le DossierFacile/ })
    assert.equal(await ouvrir.getAttribute('href'), chemin)
    assert.equal(await ouvrir.getAttribute('target'), '_blank')
    assert.match((await ouvrir.getAttribute('rel')) ?? '', /noopener/)
    assert.match((await ouvrir.getAttribute('rel')) ?? '', /noreferrer/)
    assert(!(await page.content()).includes(JETON), nom('Lien en clair dans la page de l agence'))
    // Ni une requete venue d'un autre site, ni un prechargement, n'ouvrent le lien.
    for (const [entetes, statut] of [
      [{ 'sec-fetch-site': 'cross-site' }, 403],
      [{ 'sec-purpose': 'prefetch' }, 204],
    ]) {
      const reponse = await page.request.get(site + chemin, { headers: entetes, maxRedirects: 0 })
      assert.equal(reponse.status(), statut, nom(`Ouverture ${JSON.stringify(entetes)}`))
    }
    assert.equal(fixture.lien().ouvertures, 0, nom('Ouverture comptee sans clic'))
    // Le clic mene chez DossierFacile : l'adresse exacte du locataire, sans ce
    // que le presse-papiers ajoutait, et sans dire d'ou l'on vient.
    const aller = await cliquer(ouvrir, false)
    await page.getByRole('heading', { name: 'DossierFacile fictif', exact: true }).waitFor()
    assert.equal(aller.statut, 303)
    assert.equal(aller.entetes.location, `${HOTE}/file/${JETON}`)
    assert.equal(aller.entetes['referrer-policy'], 'no-referrer')
    assert.match(aller.entetes['cache-control'] ?? '', /no-store/)
    assert.equal(fixture.lien().ouvertures, 1, nom('Ouverture non comptee'))
    await page.goto(`${site}/espace/dossiers/${id}`)
    await bloc.getByText(/^Ouvert une fois par votre agence, le /).waitFor()

    // Le logement compare ses candidats : la garantie declaree y a sa colonne.
    await visiter(`/espace/logements/${id}`, 'candidature-logement')
    await page.getByRole('columnheader', { name: 'Garantie', exact: true }).waitFor()
    await page.getByRole('columnheader', { name: 'Dossier du locataire', exact: true }).waitFor()
    await page.getByRole('cell', { name: 'Visale, déclarée', exact: true }).waitFor()
    await page.getByRole('cell', { name: 'Sans ratio', exact: true }).waitFor()
    assert.equal(
      await page
        .getByRole('link', { name: 'DossierFacile partagé', exact: true })
        .getAttribute('href'),
      `/espace/dossiers/${id}#candidature`,
      nom('Le tableau du logement ne mene pas a la candidature'),
    )
    await page.getByText('Une garantie déclarée par le locataire n’est pas vérifiée').waitFor()

    // Le tableau de bord le signale, et sait n'afficher que ces dossiers.
    await visiter('/espace', 'candidature-tableau')
    const signal = page
      .getByRole('status')
      .filter({ hasText: 'Un locataire a déclaré une garantie d’organisme plutôt qu’un garant.' })
    await signal.waitFor()
    // La pastille du dossier, dans la liste du telephone ou le tableau de l'ordinateur.
    await page
      .getByText('Garantie déclarée', { exact: true })
      .filter({ visible: true })
      .first()
      .waitFor()
    await page.getByText('sans ratio', { exact: true }).filter({ visible: true }).first().waitFor()
    const voir = signal.getByRole('link', { name: 'Voir ce dossier', exact: true })
    assert.equal(await voir.getAttribute('href'), '/espace?garantie_declaree=1')
    await voir.click()
    await page.waitForURL(/[?&]garantie_declaree=1/)
    await page.locator('h1').first().waitFor()
    const filtre = page.getByRole('checkbox', {
      name: 'Seulement les dossiers ouverts dont le locataire a déclaré une garantie d’organisme',
      exact: true,
    })
    await filtre.waitFor()
    assert(await filtre.isChecked(), nom('Filtre des garanties declarees non coche'))
    assert(
      fixture.filtres().some((f) => f.get('id') === `in.(${id})`),
      nom('Le filtre ne restreint pas la liste aux dossiers declares'),
    )
    assert(await sansDebordement(), nom('Debordement tableau filtre'))

    // Le locataire lit l'ouverture, puis retire son lien : l'agence, restee sur
    // sa page, n'ouvre plus rien, et rien ne part chez DossierFacile.
    await page.goto(`${site}/espace/dossiers/${id}`)
    await ouvrir.waitFor()
    const chezLui = await contexte.newPage()
    try {
      await chezLui.goto(`${site}/locataire`)
      const sienne = chezLui.locator('#dossierfacile')
      await sienne.getByText(/^Ton agence l’a ouvert une fois, le /).waitFor()
      await sienne.getByRole('button', { name: 'Retirer ce lien', exact: true }).click()
      await sienne.getByRole('status').filter({ hasText: 'Ton lien est retiré.' }).waitFor()
      await sienne.getByLabel('Ton lien de partage DossierFacile', { exact: true }).waitFor()
      assert.equal(fixture.lien(), null, nom('Lien retire encore en base'))
    } finally {
      await chezLui.close()
    }
    const refus = await cliquer(ouvrir, true)
    assert.equal(refus.statut, 303)
    assert.equal(
      refus.entetes.location,
      `/espace/dossiers/${id}?dossierfacile=indisponible#candidature`,
    )
    await page.waitForURL(`${site}/espace/dossiers/${id}?dossierfacile=indisponible#candidature`)
    await bloc.getByRole('alert').filter({ hasText: 'Ce lien n’a pas pu être ouvert.' }).waitFor()
    assert.equal(await ouvrir.count(), 0, nom('Un lien retire reste propose'))
    assert(await sansDebordement(), nom('Debordement lien indisponible'))

    // Une personne se porte finalement garante : la declaration se retire, le
    // formulaire du garant revient.
    await page.goto(`${site}/locataire`)
    await garant.getByRole('button', { name: 'Retirer cette déclaration', exact: true }).click()
    await garant.getByRole('status').filter({ hasText: 'Ta déclaration est retirée.' }).waitFor()
    await garant.getByLabel('Son adresse e-mail', { exact: true }).waitFor()
    assert.equal(fixture.garantie(), null, nom('Declaration retiree encore en base'))
    assert(await sansDebordement(), nom('Debordement declaration retiree'))
    console.log(
      `OK : candidature ${moteur.name()} ${largeur}, lien refuse puis scelle, garantie declaree au clavier, ouverture comptee sans referent, lien retire, declaration retiree`,
    )
  } finally {
    fixture.arreter()
    // Les parcours suivants retrouvent l'acces qu'ils avaient.
    if (acces) await contexte.addCookies([acces])
  }
}
