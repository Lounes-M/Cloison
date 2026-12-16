import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { auditerAccessibilite } from './audit-accessibilite.mjs'

/**
 * L'acces durable du garant a son acte (migration 0108), de la demande par
 * adresse a la fermeture de l'acces.
 *
 * L'acte vient d'etre archive par le parcours qui precede. Le garant n'y
 * presente ici que le cookie de son acces : rien ne passe par le lien de son
 * dossier, que la purge aura emporte le jour ou cette page servira.
 */
export async function parcourirAccesActe(
  page,
  site,
  id,
  moteur,
  largeur,
  fixture,
  visiter,
  outils,
) {
  const { originaux, bail, depose, telecharger, sectionTitree } = outils
  const contexte = page.context()
  const captures = process.env.CLOISON_CAPTURE_INTERFACE_DIR
  const porte = page.getByRole('heading', { name: 'Retrouver mon acte', exact: true })
  /** Le cookie de l'acces voyage-t-il vers cette adresse ? */
  const cookieSous = async (chemin) =>
    (await contexte.cookies(site + chemin)).some((c) => c.name === 'cloison_acte')
  /** Suit un lien d'acces sans quitter la page : ou il renvoie, et le cookie qu'il pose. */
  const suivre = async (chemin) => {
    const reponse = await page.request.get(site + chemin, { maxRedirects: 0 })
    assert.equal(reponse.status(), 307)
    const destination = new URL(reponse.headers().location)
    return {
      destination: destination.pathname + destination.search,
      cookie: reponse
        .headersArray()
        .filter((entete) => entete.name.toLowerCase() === 'set-cookie')
        .map((entete) => entete.value)
        .find((valeur) => valeur.startsWith('cloison_acte=')),
    }
  }

  // Une fois l'acte archive, le suivi du garant annonce la porte qui lui restera.
  await page.goto(`${site}/garant/actes/${id}`)
  await page.getByText('Votre lien de garant s’éteint avec le dossier.', { exact: false }).waitFor()
  const rappel = page.getByRole('link', { name: 'Retrouver mon acte', exact: true })
  assert.equal(await rappel.getAttribute('href'), '/mon-acte')
  await rappel.focus()
  await page.keyboard.press('Enter')
  await page.waitForURL((u) => u.pathname === '/mon-acte')
  await porte.waitFor()

  await visiter('/mon-acte', 'mon-acte-porte')
  await porte.waitFor()
  const adresse = page.getByLabel('Votre adresse e-mail', { exact: true })
  const reponse = page.getByRole('status').filter({ hasText: 'Si un acte signé est rattaché' })
  const avant = {
    courriels: fixture.courriels().length,
    debits: fixture.debits().length,
    lectures: fixture.lectures().length,
  }
  // Une adresse que rien ne rattache a un acte : la reponse promise, et rien d'autre.
  await adresse.fill('inconnue@example.invalid')
  await adresse.press('Enter')
  await reponse.waitFor()
  const reponseInconnue = (await reponse.innerText()).trim()
  // L'adresse du garant, avec les majuscules d'une saisie ordinaire.
  await page.reload()
  await porte.waitFor()
  await adresse.fill('Garant@Example.INVALID')
  await page.getByRole('button', { name: 'Recevoir mon lien', exact: true }).click()
  await reponse.waitFor()
  assert.equal(
    (await reponse.innerText()).trim(),
    reponseInconnue,
    'La page repond la meme chose, que l adresse soit connue ou non',
  )
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await auditerAccessibilite(page, `mon-acte-reponse ${moteur.name()} ${largeur}`)
  if (captures)
    await page.screenshot({
      path: join(captures, `mon-acte-reponse-${largeur}.png`),
      fullPage: true,
    })
  // Le lien part apres la reponse : la page ne l'a pas attendu.
  const limite = Date.now() + 10000
  while (fixture.courriels().length === avant.courriels && Date.now() < limite)
    await new Promise((r) => setTimeout(r, 100))

  // Les deux demandes ont consulte les deux plafonds, et la base n'a recu que
  // des empreintes : jamais l'adresse saisie.
  const debits = fixture.debits().slice(avant.debits)
  assert.deepEqual(
    debits.map((d) => d.sujet),
    ['acces_acte_ip', 'acces_acte', 'acces_acte_ip', 'acces_acte'],
  )
  assert(debits.every((d) => /^[0-9a-f]{64}$/.test(d.empreinte)))
  const demandes = fixture.demandesAcces()
  assert.equal(demandes.length, 2)
  for (const demande of demandes) {
    assert.deepEqual(Object.keys(demande).sort(), ['la_langue', 'les_empreintes'])
    assert.equal(demande.la_langue, 'fr')
    assert(demande.les_empreintes.length >= 1)
    assert(demande.les_empreintes.every((e) => /^[0-9a-f]{16}:[0-9a-f]{64}$/.test(e)))
  }
  assert.notDeepEqual(demandes[0].les_empreintes, demandes[1].les_empreintes)
  assert.equal(fixture.acces().length, 1, 'Un seul acces : rien ne s ouvre pour l adresse inconnue')
  const [ouvert] = fixture.acces()
  assert.equal(ouvert.acte_id, id)

  // Un seul courriel, a l'adresse scellee avec l'acte et non a celle saisie.
  assert.equal(fixture.courriels().length, avant.courriels + 1, 'Un seul lien envoye')
  const courriel = fixture.courriels().at(-1)
  assert.deepEqual(courriel.to, ['garant@example.invalid'])
  assert.equal(courriel.subject, 'Votre lien pour retrouver votre acte de cautionnement')
  assert.equal(courriel.identifiant, ouvert.id, 'L envoi porte l identifiant de son acces')
  assert.equal(ouvert.a_livrer, false, 'L intention d envoi s efface avec la mise en file')
  const liens = [courriel.text, courriel.html].map(
    (version) => version.match(/\/mon-acte\/lien\/[\w.-]+/)?.[0],
  )
  assert(liens[0] && liens[0] === liens[1], 'Le meme lien dans les deux versions du courriel')
  const lien = liens[0]
  for (const version of [courriel.text, courriel.html]) {
    assert(version.includes('heure de Paris'), 'Le courriel dit jusqu a quand le lien vaut')
    // Ni l'acte, ni l'agence, ni la personne : le courriel ne dit rien de l'engagement.
    for (const tu of [id, 'Agence fictive', 'Fictif', 'recette-v1'])
      assert(!version.includes(tu), 'Le courriel ne dit rien de l acte')
  }

  // Un lien altere d'un caractere de sa signature : refuse, sans cookie, et
  // sans que la base soit interrogee. La page ne dit pas pourquoi.
  const point = lien.lastIndexOf('.')
  const altere =
    lien.slice(0, point + 1) + (lien[point + 1] === 'A' ? 'B' : 'A') + lien.slice(point + 2)
  assert.deepEqual(await suivre(altere), {
    destination: '/mon-acte?etat=invalide',
    cookie: undefined,
  })
  assert(!(await cookieSous('/mon-acte')))
  await page.goto(`${site}/mon-acte?etat=invalide`)
  await page.getByRole('status').filter({ hasText: 'Ce lien ne s’ouvre plus' }).waitFor()
  await porte.waitFor()

  // Le lien recu : le jeton quitte l'adresse des la premiere requete, et le
  // cookie qui le porte ne voyage que sous /mon-acte.
  const ouverture = await suivre(lien)
  assert.equal(ouverture.destination, '/mon-acte')
  assert(ouverture.cookie, 'Le lien pose le cookie de l acces')
  for (const attribut of [/; Path=\/mon-acte(;|$)/i, /; HttpOnly(;|$)/i, /; SameSite=lax(;|$)/i])
    assert.match(ouverture.cookie, attribut)
  assert(await cookieSous('/mon-acte'))
  assert(await cookieSous(`/mon-acte/${id}/acte`))
  for (const ailleurs of ['/', '/garant', `/garant/actes/${id}`, '/mon-acte-voisin'])
    assert(
      !(await cookieSous(ailleurs)),
      `Le cookie de l acces ne doit pas voyager vers ${ailleurs}`,
    )

  await visiter('/mon-acte', 'mon-acte-espace')
  await page.getByRole('heading', { name: 'Votre acte de cautionnement', exact: true }).waitFor()
  await page.getByText('Agence fictive', { exact: true }).waitFor()
  await page.getByText('Cet accès se ferme le', { exact: false }).waitFor()
  // L'acte signe et sa preuve, rendus sans transformation.
  const documents = page.getByRole('list', { name: 'Documents de l’acte', exact: true })
  for (const [nature, libelle] of [
    ['acte', 'Télécharger l’acte signé'],
    ['preuve', 'Télécharger la preuve de signature'],
  ])
    assert(
      (
        await telecharger(
          page,
          documents.getByRole('link', { name: libelle, exact: true }),
          `cloison-${nature}.pdf`,
        )
      ).equals(originaux[nature]),
      `Original ${nature} modifie sous l acces durable`,
    )
  // Le bail remis se retrouve avec l'acte.
  const sonBail = sectionTitree(page, 'Le bail')
  const ouverturesAvant = depose.ouvertures
  assert(
    (await telecharger(page, sonBail.getByRole('link', { name: 'Télécharger le bail' }))).equals(
      bail,
    ),
    'Le garant retrouve le bail remis',
  )
  assert.equal(
    depose.ouvertures,
    ouverturesAvant + 1,
    'L ouverture sous l acces est celle du garant',
  )
  // Chaque lecture est journalisee sous le role de l'acces, et lui est attribuee.
  assert.deepEqual(fixture.lectures().slice(avant.lectures), [
    { quoi: 'acte', role: 'porteur_acte', acces: ouvert.id },
    { quoi: 'acte', role: 'porteur_acte', acces: ouvert.id },
    { quoi: 'bail', role: 'porteur_acte', acces: ouvert.id },
  ])
  // Pour un PDF apporte par l'agence, la page renvoie a l'acte : elle n'invente pas de duree.
  await sectionTitree(page, 'Durée de votre engagement')
    .getByText(
      'La durée de votre engagement et la façon d’y mettre fin sont écrites dans l’acte.',
      {
        exact: false,
      },
    )
    .waitFor()
  // Ni le projet, ni un autre acte, ni l'attestation de l'agence ne se lisent ici.
  for (const chemin of [
    `/mon-acte/${id}/projet`,
    `/mon-acte/${id}/attestation-bail`,
    `/mon-acte/${randomUUID()}/acte`,
    `/mon-acte/${id}/bail/${randomUUID()}`,
  ]) {
    const refus = await page.request.get(site + chemin)
    assert.equal(refus.status(), 404, `Lecture a refuser sous l acces : ${chemin}`)
    assert.equal((await refus.body()).length, 0)
  }

  // Le garant ferme son acces, au clavier : la base l'efface, ce navigateur
  // oublie le jeton, et le lien recu ne s'ouvre plus.
  const fermer = page.getByRole('button', { name: 'Fermer cet accès', exact: true })
  await fermer.focus()
  await page.keyboard.press('Enter')
  await page.waitForURL((u) => u.pathname === '/mon-acte' && u.searchParams.get('etat') === 'ferme')
  await page.getByRole('status').filter({ hasText: 'Cet accès est fermé.' }).waitFor()
  await porte.waitFor()
  assert.equal(ouvert.ferme, true, 'La base ferme l acces')
  assert(!(await cookieSous('/mon-acte')), 'Ce navigateur oublie le jeton')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await auditerAccessibilite(page, `mon-acte-ferme ${moteur.name()} ${largeur}`)
  assert.deepEqual(await suivre(lien), {
    destination: '/mon-acte?etat=invalide',
    cookie: undefined,
  })
  assert.equal((await page.request.get(`${site}/mon-acte/${id}/acte`)).status(), 404)
  assert.equal(fixture.jetonsRefuses(), 0, 'Aucun jeton refuse par sa signature n atteint la base')

  // La porte se trouve aussi depuis la page d'un lien de dossier expire, et y renvoie.
  await page.goto(`${site}/lien-invalide`)
  const depuisLienExpire = page.getByRole('link', { name: 'Retrouver mon acte', exact: true })
  await depuisLienExpire.focus()
  await page.keyboard.press('Enter')
  await page.waitForURL((u) => u.pathname === '/mon-acte')
  await porte.waitFor()
  assert.equal(
    await page
      .getByRole('link', { name: 'Demander un nouveau lien de garant', exact: true })
      .getAttribute('href'),
    '/lien-invalide',
  )
  console.log(
    `OK : acces durable ${moteur.name()} ${largeur}, meme reponse pour une adresse inconnue, lien envoye a l adresse scellee, cookie borne a /mon-acte, acte, preuve et bail intacts, lectures journalisees, fermeture`,
  )
}
