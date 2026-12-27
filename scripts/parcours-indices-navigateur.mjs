import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { auditerAccessibilite } from './audit-accessibilite.mjs'

// Numeros d'essai, bien formes : leur cle est juste. Rien ne dit qu'aucune
// entreprise ne les porte, et peu importe : l'annuaire est une doublure.
const SIRET = '12345678200010'
const SIRET_SAISI = '123 456 782 00010'
const CLE_FAUSSE = '12345678200011'

const TROUVE = {
  etat: 'trouve',
  denomination: 'ATELIER FICTIF DU PARC <img src=x onerror="window.indiceInjecte=true">',
  enActivite: true,
  creeeLe: '2011-04-01',
  cesseeLe: null,
  activite: '25.62B',
  etablissement: {
    enActivite: false,
    creeLe: '2015-09-14',
    fermeLe: '2024-06-30',
    commune: 'VILLEURBANNE',
    codePostal: '69100',
    siege: false,
    activite: '25.62B',
  },
}

const ORIGINE = {
  etat: 'origine',
  reconnu: 'Paie fictive',
  logiciel: 'Paie fictive 12 · Moteur PDF fictif',
  creeLe: '2026-11-28T09:30:00Z',
}

const NON_VERIFIABLE = {
  etat: 'non_verifiable',
  constats: ['logiciel_non_reconnu', 'modifie', 'plusieurs_enregistrements'],
  logiciel: 'Outil de retouche <script>window.indiceInjecte=true</script>',
  creeLe: '2026-11-28T09:30:00Z',
  modifieLe: '2026-12-02T17:05:00Z',
  enregistrements: 3,
}

/**
 * Les deux indices sur un bulletin de paie (ADR 0039), cote agence : le
 * controle de l'employeur a l'annuaire et la lecture des proprietes du
 * fichier.
 *
 * Les reponses du serveur sont interceptees dans le navigateur, sauf pour une
 * passe par indice qui laisse la demande atteindre la vraie route : elle la
 * refuse, et l'agent lit l'erreur commune.
 *
 * Les vraies routes sont ensuite appelees sans le navigateur, avec sa session,
 * jusqu'a la reservation que le faux fournisseur refuse : aucun appel ne part
 * vers l'annuaire public, et rien n'est dechiffre.
 *
 * `fixture.regler` change la nature du fichier depose (PDF ou image) ;
 * `fixture.reservations` rend les reservations recues par le faux fournisseur ;
 * `fixture.amont` est l'adresse du serveur, sans le relais HTTPS de l'essai.
 */
export async function parcourirIndices(page, site, id, moteur, largeur, fixture) {
  const contexte = page.context()
  const nom = (quoi) => `${quoi} ${moteur.name()} ${largeur}`
  // `null` laisse la demande atteindre la vraie route.
  const reponses = { employeur: null, proprietes: null }
  const demandes = []
  const attentes = []
  const intercepter = (indice) => async (route) => {
    const requete = route.request()
    demandes.push({
      indice,
      methode: requete.method(),
      entete: requete.headers()['x-cloison-indice'],
      corps: requete.postData(),
    })
    const reponse = reponses[indice]
    if (reponse === null) return route.continue()
    if (reponse.attente) await new Promise((liberer) => attentes.push(liberer))
    await route
      .fulfill({
        status: reponse.statut ?? 200,
        contentType: 'application/json',
        body: JSON.stringify(reponse.corps),
      })
      .catch(() => {}) // Une requete interrompue peut ne plus avoir de destinataire.
  }
  const adresses = {
    employeur: `**/espace/pieces/${id}/employeur`,
    proprietes: `**/espace/pieces/${id}/proprietes`,
  }
  const gestionnaires = {
    employeur: intercepter('employeur'),
    proprietes: intercepter('proprietes'),
  }
  await contexte.route(adresses.employeur, gestionnaires.employeur)
  await contexte.route(adresses.proprietes, gestionnaires.proprietes)

  const panneau = page.locator('#pieces details').filter({ hasText: 'Indices sur ce bulletin' })
  const capturer = async (quoi) => {
    const dossier = process.env.CLOISON_CAPTURE_INTERFACE_DIR
    if (!dossier) return
    await mkdir(dossier, { recursive: true })
    // Le haut du panneau en haut de la fenetre : la capture d'un element plus
    // haut qu'elle prendrait sinon le lien d'evitement, range juste au-dessus.
    await panneau.evaluate((element) => element.scrollIntoView({ block: 'start' }))
    await panneau.screenshot({
      path: join(dossier, `indices-${quoi}-${moteur.name()}-${largeur}.png`),
    })
  }
  const sansDebordement = async (quoi) => {
    assert(
      (await panneau.evaluate((element) => element.scrollWidth - element.clientWidth)) <= 1,
      nom(`${quoi} deborde de sa piece`),
    )
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      nom(`Debordement ${quoi}`),
    )
  }
  const ouvrir = async () => {
    await page.goto(`${site}/espace/dossiers/${id}`)
    assert.equal(await panneau.count(), 1, nom('Panneau des indices absent'))
    assert.equal(await panneau.evaluate((element) => element.open), false)
    await panneau.locator('summary').click()
  }

  try {
    fixture.regler({ image: false })
    await ouvrir()
    const champ = panneau.getByRole('textbox', { name: 'Numéro SIRET de l’employeur' })
    const controler = panneau.getByRole('button', { name: 'Contrôler l’employeur', exact: true })
    const lire = panneau.getByRole('button', {
      name: 'Lire les propriétés du fichier',
      exact: true,
    })
    const effacer = panneau.getByRole('button', { name: 'Effacer le résultat', exact: true })
    await panneau.getByText('Ce sont des indices, jamais une preuve', { exact: false }).waitFor()
    await panneau.getByText('que le garant peut lire', { exact: false }).waitFor()
    assert.equal(await champ.getAttribute('inputmode'), 'numeric')
    assert.equal(await champ.getAttribute('autocomplete'), 'off')
    for (const commande of [champ, controler, lire])
      assert((await commande.boundingBox()).height >= 44, nom('Commande trop petite'))
    await sansDebordement('panneau des indices')
    await capturer('vide')
    await auditerAccessibilite(page, nom('indices panneau ouvert'))

    // Une saisie qui n'est pas un SIRET ne part pas : ni demande, ni ligne au journal.
    await champ.fill('1234')
    await controler.click()
    const alerte = panneau.getByRole('alert')
    await alerte.filter({ hasText: 'Un numéro SIRET compte 14 chiffres.' }).waitFor()
    assert.equal(await champ.getAttribute('aria-invalid'), 'true')
    assert.match(await champ.getAttribute('aria-describedby'), /\S+ \S+/)
    await champ.fill(CLE_FAUSSE)
    await champ.press('Enter')
    await alerte.filter({ hasText: 'ne passe pas le contrôle de sa clé' }).waitFor()
    await capturer('cle')
    await auditerAccessibilite(page, nom('indices cle fausse'))
    assert.deepEqual(demandes, [], nom('Demande partie pour une saisie invalide'))

    // Une demande a la fois : le bouton attend, et un second geste n'en ouvre pas une autre.
    reponses.employeur = { attente: true, corps: TROUVE }
    await champ.fill(SIRET_SAISI)
    assert.equal(await alerte.count(), 0, nom('Alerte gardee apres correction'))
    await champ.press('Enter')
    const attente = panneau.getByRole('button', { name: 'Contrôle en cours…', exact: true })
    await attente.waitFor()
    assert(await attente.isDisabled())
    assert(await champ.isDisabled())
    assert.equal(demandes.length, 1)
    // La demande est explicite, et seul le numero part, sans ses espaces.
    assert.deepEqual(demandes[0], {
      indice: 'employeur',
      methode: 'POST',
      entete: 'demande-explicite',
      corps: JSON.stringify({ siret: SIRET }),
    })
    attentes.shift()()
    await panneau.getByText('Entreprise trouvée à l’annuaire', { exact: true }).waitFor()
    // Le nom vient de l'annuaire : il s'affiche comme du texte, jamais comme du code.
    await panneau.getByText('ATELIER FICTIF DU PARC <img', { exact: false }).waitFor()
    assert.equal(await page.evaluate(() => window.indiceInjecte), undefined)
    const valeur = (terme) =>
      panneau.locator('dt', { hasText: terme }).locator('xpath=following-sibling::dd[1]')
    assert.equal(await valeur('État de l’entreprise').innerText(), 'En activité')
    assert.equal(await valeur('Entreprise créée le').innerText(), '1 avril 2011')
    assert.equal(await valeur('Établissement de ce numéro').innerText(), 'Fermé le 30 juin 2024')
    assert.equal(await valeur('Commune').innerText(), '69100 VILLEURBANNE')
    assert.equal(await valeur('Siège de l’entreprise').innerText(), 'Non')
    await panneau.getByText('Il ne dit pas que le garant y travaille', { exact: false }).waitFor()
    await panneau.getByText('Résultat temporaire, non enregistré', { exact: false }).waitFor()
    assert((await effacer.boundingBox()).height >= 44, nom('Effacement trop petit'))
    await sansDebordement('employeur trouve')
    await capturer('employeur')
    await auditerAccessibilite(page, nom('indices employeur trouve'))
    await effacer.click()
    assert.equal(await panneau.getByText('Entreprise trouvée à l’annuaire').count(), 0)
    // Le numero reste saisi : l'agent peut le corriger sans tout retaper.
    assert.equal(await champ.inputValue(), SIRET_SAISI)

    // Une denomination sans espace, a la borne de sa longueur, se replie dans sa piece.
    reponses.employeur = { corps: { ...TROUVE, denomination: 'W'.repeat(200) } }
    await controler.click()
    await panneau.getByText('W'.repeat(200), { exact: true }).waitFor()
    await sansDebordement('denomination sans espace')
    await capturer('denomination-longue')

    // L'annuaire ne connait pas le numero, ou ne repond pas : ni l'un ni l'autre ne conclut.
    reponses.employeur = { corps: { etat: 'introuvable' } }
    await controler.click()
    await panneau.getByText('Aucune entreprise trouvée à ce numéro', { exact: true }).waitFor()
    await panneau.getByText('cela ne suffit pas à conclure', { exact: false }).waitFor()
    await capturer('introuvable')
    reponses.employeur = { corps: { etat: 'indisponible' } }
    await controler.click()
    await panneau.getByText('Annuaire indisponible', { exact: true }).waitFor()
    await panneau.getByText('Cela ne dit rien de l’employeur', { exact: false }).waitFor()
    // Une reponse d'une autre forme n'est jamais affichee : le navigateur la relit.
    reponses.employeur = { corps: { etat: 'faux', denomination: 'Verdict invente' } }
    await controler.click()
    const erreur = panneau.getByText('Contrôle indisponible : accès, quota ou traitement', {
      exact: false,
    })
    await erreur.waitFor()
    assert.equal(await panneau.getByText('Verdict invente').count(), 0)

    // La demande atteint la vraie route, qui la refuse : l'agent lit l'erreur commune.
    reponses.employeur = null
    await champ.fill(SIRET)
    await controler.click()
    await erreur.waitFor()
    assert.equal(await panneau.getByText('Entreprise trouvée à l’annuaire').count(), 0)

    // Les proprietes du fichier : deux reponses, et jamais « faux ».
    reponses.proprietes = { corps: ORIGINE }
    const total = demandes.length
    await lire.click()
    await panneau.getByText('PDF d’origine', { exact: true }).waitFor()
    assert.deepEqual(demandes[total], {
      indice: 'proprietes',
      methode: 'POST',
      entete: 'demande-explicite',
      corps: null,
    })
    await panneau.getByText('C’est un indice, pas une preuve', { exact: false }).waitFor()
    assert.equal(await valeur('Logiciel de paie reconnu').innerText(), 'Paie fictive')
    assert.equal(
      await valeur('Date de création déclarée').innerText(),
      '28 novembre 2026 à 09:30 (temps universel)',
    )
    await sansDebordement('PDF d origine')
    await capturer('origine')
    await auditerAccessibilite(page, nom('indices PDF d origine'))

    reponses.proprietes = { corps: NON_VERIFIABLE }
    await lire.click()
    await panneau.getByText('Non vérifiable', { exact: true }).waitFor()
    await panneau.getByText('cela ne dit rien de la pièce', { exact: false }).waitFor()
    assert.equal(await panneau.locator('ul > li').count(), 3)
    await panneau.getByText('Il a été enregistré plus d’une fois.', { exact: true }).waitFor()
    assert.equal(await valeur('Nombre d’enregistrements').innerText(), '3')
    assert.equal(
      await valeur('Date de modification déclarée').innerText(),
      '2 décembre 2026 à 17:05 (temps universel)',
    )
    await panneau.getByText('Outil de retouche <script>', { exact: false }).waitFor()
    assert.equal(await page.evaluate(() => window.indiceInjecte), undefined)
    assert.doesNotMatch(await panneau.innerText(), /\bfaux\b/i, nom('Le mot « faux » est affiche'))
    await sansDebordement('non verifiable')
    await capturer('non-verifiable')
    await auditerAccessibilite(page, nom('indices non verifiable'))

    // Ce que le fichier declare, sans espace et a la borne de sa longueur, se replie aussi.
    reponses.proprietes = {
      corps: { ...NON_VERIFIABLE, logiciel: `${'M'.repeat(80)} · ${'W'.repeat(80)}` },
    }
    await lire.click()
    await panneau.getByText('M'.repeat(80), { exact: false }).waitFor()
    await sansDebordement('logiciel sans espace')
    await capturer('logiciel-long')

    // Quitter la page des yeux efface ce qui etait affiche. React ne rend pas
    // pendant un evenement qu'il n'a pas distribue lui-meme, mais juste apres :
    // on attend la disparition, comme le parcours de la lecture OCR, au lieu de
    // compter aussitot ce qui est encore a l'ecran.
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
    await panneau.getByText('Non vérifiable', { exact: true }).waitFor({ state: 'detached' })

    // La vraie route des proprietes refuse de meme, et rien n'est affiche.
    reponses.proprietes = null
    await lire.click()
    await erreur.waitFor()
    assert.equal(await panneau.getByText('PDF d’origine', { exact: true }).count(), 0)

    // Refermer le panneau repart de zero : ni saisie, ni resultat, ni erreur.
    reponses.proprietes = { corps: ORIGINE }
    await lire.click()
    await panneau.getByText('PDF d’origine', { exact: true }).waitFor()
    await panneau.locator('summary').click()
    assert.equal(await panneau.evaluate((element) => element.open), false)
    await panneau.locator('summary').click()
    assert.equal(await champ.inputValue(), '')
    assert.equal(await panneau.getByText('PDF d’origine', { exact: true }).count(), 0)
    assert.equal(await erreur.count(), 0)

    // Les vraies routes, appelees sans le navigateur, avec sa session. Elles
    // comparent l'origine de la demande a l'adresse que le serveur se connait.
    // Chez l'hebergeur, c'est l'adresse publique. Lance par `next start`, le
    // serveur se nomme `localhost` et se croit en HTTP : derriere le relais
    // HTTPS de l'essai, une demande du navigateur lui parait venir d'ailleurs,
    // et il la refuse d'emblee. Appele sous ce nom, il deroule ses controles
    // dans l'ordre.
    const origine = `http://localhost:${new URL(fixture.amont).port}`
    const temoins = (await contexte.cookies(site))
      .map((temoin) => `${temoin.name}=${temoin.value}`)
      .join('; ')
    const appeler = async (indice, { corps, entetes = {}, piece = id } = {}) => {
      const envoyes = {
        origin: origine,
        cookie: temoins,
        'x-cloison-indice': 'demande-explicite',
        ...(corps === undefined ? {} : { 'content-type': 'application/json' }),
        ...entetes,
      }
      for (const [entete, valeur] of Object.entries(envoyes))
        if (valeur === undefined) delete envoyes[entete]
      const reponse = await fetch(`${fixture.amont}/espace/pieces/${piece}/${indice}`, {
        method: 'POST',
        headers: envoyes,
        body: corps === undefined ? undefined : JSON.stringify(corps),
        signal: AbortSignal.timeout(10000),
      })
      // Un refus ne dit jamais pourquoi, et ne se garde nulle part.
      assert.equal(reponse.headers.get('cache-control'), 'no-store', nom(`Cache ${indice}`))
      assert.equal(await reponse.text(), 'null', nom(`Detail rendu par ${indice}`))
      return reponse.status
    }
    const demande = { corps: { siret: SIRET } }
    let avant = fixture.reservations().length
    for (const indice of ['employeur', 'proprietes']) {
      const corps = indice === 'employeur' ? demande.corps : undefined
      // Sans l'intention explicite, ou depuis une autre origine : refus.
      assert.equal(
        await appeler(indice, { corps, entetes: { 'x-cloison-indice': undefined } }),
        403,
      )
      assert.equal(
        await appeler(indice, { corps, entetes: { origin: 'https://ailleurs.invalid' } }),
        403,
      )
      assert.equal(await appeler(indice, { corps, entetes: { origin: undefined } }), 403)
      // Sans session d'agence : refus.
      assert.equal(await appeler(indice, { corps, entetes: { cookie: undefined } }), 401)
      // Une piece dont l'identifiant n'en est pas un : rien a chercher.
      assert.equal(await appeler(indice, { corps, piece: 'pas-un-identifiant' }), 404)
    }
    // Une saisie qui n'est pas un SIRET est refusee avant toute reservation.
    assert.equal(await appeler('employeur', { corps: { siret: CLE_FAUSSE } }), 400)
    assert.equal(await appeler('employeur', { corps: { siret: SIRET, nom: 'Dupont' } }), 400)
    assert.equal(await appeler('employeur'), 400)
    assert.equal(fixture.reservations().length, avant, nom('Reservation pour une demande refusee'))
    // Une demande en regle va jusqu'a la reservation, que la base refuse ici :
    // rien ne part vers l'annuaire, et rien n'est dechiffre.
    assert.equal(await appeler('employeur', demande), 404)
    assert.deepEqual(fixture.reservations().slice(avant), [{ la_piece: id, l_indice: 'employeur' }])
    avant = fixture.reservations().length
    assert.equal(await appeler('proprietes'), 404)
    assert.deepEqual(fixture.reservations().slice(avant), [
      { la_piece: id, l_indice: 'proprietes' },
    ])
    // Ces routes ne se lisent pas : elles ne repondent qu'a une demande.
    for (const indice of ['employeur', 'proprietes'])
      assert.equal(
        (
          await fetch(`${fixture.amont}/espace/pieces/${id}/${indice}`, {
            headers: { cookie: temoins },
            signal: AbortSignal.timeout(10000),
          })
        ).status,
        405,
        nom(`Lecture de la route ${indice}`),
      )

    // Un bulletin depose en image n'a pas de proprietes : la reponse est ecrite, sans bouton.
    fixture.regler({ image: true })
    await ouvrir()
    await panneau
      .getByText('Non vérifiable : ce bulletin a été déposé en image.', {
        exact: false,
      })
      .waitFor()
    assert.equal(await lire.count(), 0, nom('Lecture proposee pour une image'))
    assert.equal(await controler.count(), 1, nom('Controle de l employeur retire pour une image'))
    await sansDebordement('bulletin en image')
    await capturer('image')
    await auditerAccessibilite(page, nom('indices bulletin en image'))
    console.log(
      `OK : indices ${moteur.name()} ${largeur}, saisie refusee, employeur, proprietes, vraies routes et bulletin en image`,
    )
  } finally {
    for (const liberer of attentes) liberer()
    await contexte.unroute(adresses.employeur, gestionnaires.employeur)
    await contexte.unroute(adresses.proprietes, gestionnaires.proprietes)
    fixture.regler({ image: false })
  }
}
