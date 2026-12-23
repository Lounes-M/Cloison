import { surveillerAudience, verifierDetectionAudience } from './verifier-absence-audience.mjs'
import { parcourirProduit } from './parcours-produit-navigateur.mjs'
import { parcourirActes } from './parcours-actes-navigateur.mjs'
import { parcourirCandidature } from './parcours-candidature-navigateur.mjs'
import { parcourirDeparts } from './parcours-departs-navigateur.mjs'
import { parcourirInvitation } from './parcours-invitation-navigateur.mjs'
import { parcourirAilleurs } from './parcours-ailleurs-navigateur.mjs'
import { parcourirBailleur } from './parcours-bailleur-navigateur.mjs'
import assert from 'node:assert/strict'
import { mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { SignJWT } from 'jose'
import { createHmac } from 'node:crypto'
import { parcourirSupport } from './parcours-support-navigateur.mjs'
import { parcourirConsoleExploitation } from './fixture-console-exploitation.mjs'
import { auditerAccessibilite, verifierDetectionAccessibilite } from './audit-accessibilite.mjs'
import {
  parcourirPauseMouvement,
  verifierDetectionComplements,
} from './parcours-accessibilite-navigateur.mjs'

async function verifierCommandes(page, nom) {
  const commandes = await page
    .locator(
      'button, a.press, .btn, .nav-agence-lien, .lien-espace, .carte-priorite, .navigation-reprise a, summary',
    )
    .evaluateAll((elements) =>
      elements
        .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
        .map((e) => ({
          libelle: e.textContent.trim(),
          hauteur: e.getBoundingClientRect().height,
          largeur: e.clientWidth,
          contenu: e.scrollWidth,
        }))
        // Une translation animee peut rendre 43.999969 px pour une boite de 44 px.
        // Comparer au centieme de pixel CSS, sans accepter une commande de 43.5 px.
        .filter((e) => Math.round(e.hauteur * 100) / 100 < 44 || e.contenu > e.largeur + 1),
    )
  assert.deepEqual(commandes, [], `Commande tronquee ou trop petite ${nom}`)
}

async function verifierPrecisionTactile(contexte) {
  const preuve = await contexte.newPage()
  try {
    await preuve.setContent(
      '<div style="margin-top:300px"><button style="display:inline-flex;box-sizing:border-box;height:44px;min-height:0;width:200px;border:0;padding:0">Tactile</button></div>',
    )
    for (const translation of [0.17, 0.42, 0.67, 0.92]) {
      await preuve.locator('div').evaluate((e, y) => {
        e.style.transform = `translateY(${y}px)`
      }, translation)
      await verifierCommandes(preuve, 'translation fractionnaire')
    }
    await preuve.locator('button').evaluate((e) => {
      e.style.height = '43.5px'
    })
    await assert.rejects(
      verifierCommandes(preuve, 'hauteur insuffisante'),
      /Commande tronquee ou trop petite/,
    )
    await preuve.locator('button').evaluate((e) => {
      e.style.height = '44px'
      e.style.width = '20px'
    })
    await assert.rejects(
      verifierCommandes(preuve, 'texte tronque'),
      /Commande tronquee ou trop petite/,
    )
  } finally {
    await preuve.close()
  }
  console.log(
    'OK : precision tactile, translations fractionnaires, hauteur insuffisante et texte tronque',
  )
}

async function verifierSurface(page) {
  const couleurs = await page
    .locator('.espace-shell')
    .first()
    .evaluate((el) => {
      const token = getComputedStyle(document.documentElement)
        .getPropertyValue('--color-cream')
        .trim()
      const n = Number.parseInt(token.slice(1), 16)
      return {
        fond: getComputedStyle(el).backgroundColor,
        attendu: `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`,
        defilement: getComputedStyle(document.documentElement).scrollBehavior,
      }
    })
  assert.equal(couleurs.fond, couleurs.attendu, 'Le fond de marque est absent')
  assert.equal(couleurs.defilement, 'auto', 'Le defilement applicatif doit rester immediat')
}

/**
 * A partir de 1 440 px, l'en-tete de l'espace agence montre aussi le nom de
 * l'espace : la navigation, la langue et la deconnexion doivent encore y tenir
 * sur une ligne. Un libelle de navigation trop long les fait passer a la ligne.
 */
async function verifierEnteteSurUneLigne(page, nom) {
  const fenetre = page.viewportSize()
  await page.setViewportSize({ width: 1440, height: fenetre.height })
  try {
    const milieux = await page.locator('.entete-agence').evaluate((entete) =>
      ['.nav-agence-large', '.nav-agence-outils'].map((selecteur) => {
        const boite = entete.querySelector(selecteur).getBoundingClientRect()
        return boite.height ? Math.round(boite.top + boite.height / 2) : null
      }),
    )
    assert(milieux[0] !== null && milieux[1] !== null, `En-tete incomplet ${nom}`)
    assert(Math.abs(milieux[0] - milieux[1]) <= 2, `En-tete sur deux lignes a 1440 px ${nom}`)
  } finally {
    await page.setViewportSize(fenetre)
  }
}

/** Rendus et acces clavier sur les pages reelles, donnees du faux fournisseur local. */
export async function parcourirInterface(
  page,
  site,
  id,
  moteur,
  largeur,
  session,
  simulerPanne,
  actes,
  candidature,
  departs,
  invitation,
  ailleurs,
  bailleur,
) {
  const audience = surveillerAudience(page)
  const routesVues = new Set()
  const contexte = page.context()
  if (moteur.name() === 'chromium' && largeur === 320) {
    await verifierPrecisionTactile(contexte)
    await verifierDetectionAudience(contexte, site)
  }
  const repertoire = process.env.CLOISON_CAPTURE_INTERFACE_DIR
  if (repertoire) await mkdir(repertoire, { recursive: true })
  const visiter = async (chemin, nom, shell = true) => {
    routesVues.add(
      chemin
        .replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/g, '[id]')
        .replace(/^(\/en)?\/candidater\/[a-f0-9]{32}$/, '$1/candidater/[code]')
        // Le code d'une invitation est un identifiant, son refus un jeton (0114).
        .replace(/^(\/en)?\/invitation\/\[id\]$/, '$1/invitation/[code]')
        .replace(
          /^(\/en)?\/invitation\/opposition\/[A-Za-z0-9_-]{64}$/,
          '$1/invitation/opposition/[jeton]',
        )
        .replace(
          /^\/exploitation\/paiements\/cs_[A-Za-z0-9_]+$/,
          '/exploitation/paiements/[reference]',
        ),
    )
    await page.goto(site + chemin)
    await page.locator('h1').first().waitFor()
    assert.equal(new URL(page.url()).pathname, chemin, `Route non rendue ${nom}`)
    await page.evaluate(() => document.fonts.ready)
    audience.verifier()
    assert.equal(await page.locator('h1').count(), 1, 'Titre de page unique')
    const ancresAbsentes = await page
      .locator('.navigation-sections a[href^="#"]')
      .evaluateAll((liens) =>
        liens
          .filter((lien) => !document.getElementById(lien.hash.slice(1)))
          .map((lien) => lien.hash),
      )
    assert.deepEqual(ancresAbsentes, [], `Section de dossier inaccessible ${nom}`)
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `Debordement interface ${nom}`,
    )
    if (largeur < 768) {
      const champs = await page
        .locator(
          'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select, textarea',
        )
        .evaluateAll((elements) =>
          elements
            .filter((e) => e.getClientRects().length)
            .filter((e) => Number.parseFloat(getComputedStyle(e).fontSize) < 16)
            .map((e) => e.name || e.id),
        )
      assert.deepEqual(champs, [], `Champs trop petits sur mobile ${nom}`)
      await verifierCommandes(page, nom)
      const motsCoupes = await page.locator('.entete-espace h1').evaluateAll((elements) => {
        const resultat = []
        for (const e of elements) {
          const texte = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
          while (texte.nextNode())
            for (const mot of texte.currentNode.textContent.matchAll(/\p{L}+/gu)) {
              const plage = document.createRange()
              plage.setStart(texte.currentNode, mot.index)
              plage.setEnd(texte.currentNode, mot.index + mot[0].length)
              if (plage.getClientRects().length > 1) resultat.push(mot[0])
            }
        }
        return resultat
      })
      assert.deepEqual(motsCoupes, [], `Mot coupe dans le titre ${nom}`)
    }
    if (shell) await verifierSurface(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const entete = page.locator('.entete-espace')
    if (await entete.count())
      assert.equal(await entete.evaluate((e) => getComputedStyle(e).animationName), 'none')
    if (repertoire && moteur.name() === 'chromium')
      await page.screenshot({
        path: join(repertoire, `${nom}-${largeur}.png`),
        fullPage: true,
        animations: 'disabled',
      })
    // Sans animation, les contrastes sont mesures sur l'etat final des elements.
    await auditerAccessibilite(page, `${nom} ${moteur.name()} ${largeur}`)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
  }
  // Le tableau de bord, avec le rappel des cautionnements qui prennent fin (0111).
  actes.annoncerEcheances(2)
  try {
    await visiter('/espace', 'tableau')
  } finally {
    actes.annoncerEcheances(null)
  }
  const rappel = page
    .getByRole('status')
    .filter({ hasText: '2 cautionnements prennent fin dans les 90 jours.' })
  await rappel.waitFor()
  assert.equal(
    await rappel
      .getByRole('link', { name: 'Ouvrir le registre', exact: true })
      .getAttribute('href'),
    '/espace/cautionnements?filtre=fin_proche',
  )
  if (largeur === 1280) await verifierEnteteSurUneLigne(page, 'tableau')
  if (moteur.name() === 'chromium' && largeur === 390) await verifierDetectionAccessibilite(page)
  const filtresAvances = page.locator('form[method="get"] details')
  assert.equal(
    await filtresAvances.getAttribute('open'),
    null,
    'Filtres avances ouverts sans critere actif',
  )
  await filtresAvances.locator('summary').focus()
  await page.keyboard.press('Enter')
  assert.notEqual(
    await filtresAvances.getAttribute('open'),
    null,
    'Filtres inaccessibles au clavier',
  )
  await page.getByLabel('Trier les dossiers').waitFor({ state: 'visible' })
  await verifierCommandes(page, 'filtres avances ouverts')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  if (repertoire && moteur.name() === 'chromium') {
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({
      path: join(repertoire, `tableau-filtres-${largeur}.png`),
      fullPage: true,
      animations: 'disabled',
    })
  }
  await filtresAvances.locator('summary').focus()
  await page.keyboard.press('Enter')
  const dossiers = page.getByRole('list', { name: 'Vos dossiers', exact: true })
  const recherche = page.locator('form[method="get"] input:not([type="checkbox"])')
  assert.deepEqual(
    await recherche.evaluateAll((elements) =>
      elements.filter((e) => e.getBoundingClientRect().width < 200).map((e) => e.name),
    ),
    [],
    'Champ de recherche comprime',
  )
  if (largeur < 1024) {
    await dossiers.getByText('Complet', { exact: true }).waitFor()
    await dossiers.getByText('Non attribué', { exact: true }).waitFor()
    const fiche = dossiers.getByRole('listitem').first()
    assert(await fiche.evaluate((e) => e.scrollWidth <= e.clientWidth), 'Fiche dossier tronquee')
    await dossiers.getByRole('link', { name: 'OCRFICTIF', exact: true }).focus()
    await page.keyboard.press('Enter')
    await page.waitForURL((u) => u.pathname === `/espace/dossiers/${id}`)
    await visiter('/espace', 'tableau')
    // Sans reponse de la base sur les echeances, le rappel ne s'affiche pas.
    assert.equal(await page.getByText('dans les 90 jours', { exact: false }).count(), 0)
  } else {
    await page.getByRole('table').getByText('OCRFICTIF', { exact: true }).waitFor()
  }
  if (moteur.name() === 'chromium' && largeur === 390) {
    await page.locator('.espace-shell').evaluate((e) => {
      e.classList.remove('bg-cream')
      e.classList.add('bg-paper')
    })
    await assert.rejects(verifierSurface(page), /Le fond de marque est absent/)
    await page.locator('.espace-shell').evaluate((e) => {
      e.classList.remove('bg-paper')
      e.classList.add('bg-cream')
    })
    await verifierSurface(page)
    console.log('OK : disparition de la palette detectee par contre-preuve navigateur')
    await page.evaluate(() => {
      document.documentElement.style.scrollBehavior = 'smooth'
    })
    await assert.rejects(verifierSurface(page), /Le defilement applicatif doit rester immediat/)
    await page.evaluate(() => {
      document.documentElement.style.removeProperty('scroll-behavior')
    })
    await verifierSurface(page)
    console.log('OK : retour du defilement anime detecte par contre-preuve navigateur')
  }
  await visiter('/espace/pilotage', 'pilotage')
  await page.getByText('Délai moyen jusqu’au dossier complet', { exact: true }).waitFor()
  await page.getByText('4,5 j', { exact: true }).first().waitFor()
  await page.locator('#pilotage-blocages').waitFor()
  await page.getByRole('link', { name: 'OCRFICTIF', exact: true }).waitFor()
  // La page doit rester en vie apres son rendu complet, dans les trois moteurs.
  assert.equal(await page.evaluate(() => document.querySelectorAll('h2').length), 5)
  await visiter('/espace/activite', 'activite')
  await page.getByText('Taux d’acceptation', { exact: true }).waitFor()
  await visiter('/espace/logements', 'logements')
  await page.getByRole('link', { name: 'T2 fictif, 3e étage', exact: true }).waitFor()
  // Une page refusee dans l'espace garde son cadre et sa langue : c'est le
  // `not-found.tsx` du groupe, pas la page 404 globale du site.
  await visiter('/espace/logements/pas-un-identifiant', 'introuvable-espace')
  await page.getByRole('heading', { name: 'Cette page est introuvable.', exact: true }).waitFor()
  await visiter(`/espace/logements/${id}`, 'logement')
  await page.getByRole('link', { name: 'OCRFICTIF', exact: true }).waitFor()
  await visiter(`/espace/colocations/${id}`, 'colocation')
  await page.getByRole('link', { name: 'OCRFICTIF', exact: true }).waitFor()
  await page.getByText('Les parts font', { exact: false }).waitFor()
  // Le remplacement d'un colocataire (0113), sur une colocation signee.
  await parcourirDeparts(page, site, id, moteur, largeur, departs, visiter)
  await parcourirConsoleExploitation(page, visiter, id)
  await visiter('/espace/collaborateurs', 'collaborateurs')
  await visiter('/espace/connecteurs', 'connecteurs')
  await page.getByRole('heading', { name: 'Apimo', exact: true }).waitFor()
  await visiter('/espace/apimo', 'apimo')
  await visiter('/espace/notifications', 'notifications')
  if (largeur < 768) {
    const navigation = page.getByRole('navigation', { name: 'Réglages', exact: true })
    assert(
      await navigation.evaluate((e) => e.getBoundingClientRect().height < 90),
      'Navigation des reglages trop haute sur mobile',
    )
    const dernierLien = navigation.getByRole('link').last()
    await dernierLien.focus()
    assert(
      await dernierLien.evaluate((e) => {
        const lien = e.getBoundingClientRect()
        const nav = e.closest('nav').getBoundingClientRect()
        return lien.left >= nav.left && lien.right <= nav.right + 1
      }),
      'Reglage hors champ au clavier',
    )
  }
  await visiter('/espace/rappels', 'rappels')
  await visiter('/espace/securite', 'applications-secours')
  simulerPanne(true)
  try {
    await visiter('/espace/notifications', 'erreur', false)
    await page.getByRole('button', { name: 'Réessayer', exact: true }).waitFor()
  } finally {
    simulerPanne(false)
  }
  await page.getByRole('button', { name: 'Réessayer', exact: true }).click()
  await page.getByRole('heading', { name: 'Mes notifications', exact: true }).waitFor()
  await visiter(`/espace/dossiers/${id}`, 'dossier')
  await parcourirSupport(page, moteur, largeur, 'agence')
  await visiter('/connexion', 'connexion')
  await visiter('/demarrer', 'demarrer')
  const ouverture = page.getByRole('button', { name: 'Ouvrir mon dossier', exact: true })
  assert(
    await ouverture.evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight),
    'Ouverture repoussee sous le premier ecran',
  )
  const retrouver = page.locator('details').filter({ hasText: 'Tu as déjà un dossier ?' })
  await retrouver.locator('summary').focus()
  await page.keyboard.press('Enter')
  assert(await page.locator('#email-retour').isVisible(), 'Recuperation inaccessible au clavier')
  await retrouver.locator('summary').press('Enter')
  await visiter('/candidater/' + 'c'.repeat(32), 'candidater')
  await page.getByText('Agence fictive', { exact: true }).waitFor()
  await page.getByText('42 m²', { exact: true }).waitFor()
  await visiter('/remise-donnees', 'remise-donnees')
  await visiter('/lien-invalide', 'lien-invalide')
  // Le lien de saut doit rendre le contenu atteignable au clavier.
  await page.keyboard.press(
    process.platform === 'darwin' && moteur.name() === 'webkit' ? 'Alt+Tab' : 'Tab',
  )
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute('href')),
    '#contenu-espace',
  )
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'contenu-espace')
  for (const partie of ['locataire', 'garant']) {
    const jwt = await new SignJWT({ role: 'porteur_lien', dossier_id: id, role_partie: partie })
      .setProtectedHeader({ alg: 'HS256' })
      .setJti(id)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('fixture'))
    await contexte.addCookies([{ name: 'cloison_capacite', value: jwt, url: site, httpOnly: true }])
    await visiter('/' + partie, partie)
    await parcourirSupport(page, moteur, largeur, partie)
    assert.equal(new URL(page.url()).pathname, '/' + partie, 'Le parcours porteur doit etre rendu')
  }
  // La candidature complete (0112) : le lien DossierFacile et la garantie declaree.
  await parcourirCandidature(page, site, id, moteur, largeur, candidature, visiter)
  // Inviter mon agence (0114) : le dossier sans agence, le lien, le courriel et son refus.
  await parcourirInvitation(page, site, id, moteur, largeur, invitation, visiter)
  // Candidater ailleurs (0115) : la nouvelle candidature, la demande au garant, la copie.
  await parcourirAilleurs(page, site, id, moteur, largeur, ailleurs, visiter)
  // L'accord du bailleur par lien (0117) : l'envoi, la porte, la synthese et la reponse.
  await parcourirBailleur(page, site, id, moteur, largeur, bailleur, visiter)
  await parcourirActes(page, site, id, moteur, largeur, actes, visiter)
  // La bascule de langue des espaces : un formulaire, donc sans JavaScript
  // requis. Elle change l'affichage tout de suite, et les memes controles de
  // surface, de debordement et d'accessibilite valent pour l'anglais.
  await page.goto(site + '/espace/notifications')
  const bascule = (code) => page.locator(`.bascule-langue button[value="${code}"]`).first()
  assert.equal(await bascule('fr').getAttribute('aria-pressed'), 'true', 'Francais par defaut')
  await bascule('en').click()
  await page.locator('.bascule-langue button[value="en"][aria-pressed="true"]').first().waitFor()
  assert.equal(
    (await page.locator('h1').first().innerText()).trim(),
    'My notifications',
    'La page doit passer en anglais',
  )
  assert(
    (await contexte.cookies(site)).some((c) => c.name === 'cloison_langue' && c.value === 'en'),
    'La langue choisie doit etre retenue',
  )
  for (const [chemin, nom] of [
    ['/espace', 'en-tableau'],
    [`/espace/dossiers/${id}`, 'en-dossier'],
    ['/espace/logements', 'en-logements'],
    ['/espace/collaborateurs', 'en-collaborateurs'],
    ['/espace/notifications', 'en-notifications'],
    ['/espace/activite', 'en-activite'],
    ['/espace/pilotage', 'en-pilotage'],
    ['/garant', 'en-garant'],
    ['/mon-acte', 'en-mon-acte'],
    ['/bailleur', 'en-bailleur-invalide'],
    ['/lien-invalide', 'en-lien-invalide'],
  ]) {
    await visiter(chemin, nom)
    assert.equal(
      await page.locator('.espace-shell').first().getAttribute('lang'),
      'en',
      `Langue annoncee ${nom}`,
    )
    if (chemin === '/espace' && largeur === 1280) await verifierEnteteSurUneLigne(page, nom)
  }
  const francaisRestant = await page
    .locator('body')
    .evaluate((corps) =>
      [...corps.innerText.matchAll(/[^.\n]*\b(Retrouver|Connexion|Votre|dossier)\b[^.\n]*/g)].map(
        (m) => m[0].trim(),
      ),
    )
  assert.deepEqual(francaisRestant, [], 'Du francais reste dans une page anglaise')
  await page.goto(site + '/espace/notifications')
  await bascule('fr').click()
  await page.locator('.bascule-langue button[value="fr"][aria-pressed="true"]').first().waitFor()
  console.log('OK : bascule de langue des espaces, pages anglaises controlees')
  const encoder = (v) => Buffer.from(JSON.stringify(v)).toString('base64url')
  const segments = session.access_token.split('.')
  const contenu = JSON.parse(Buffer.from(segments[1], 'base64url').toString())
  const corps = segments[0] + '.' + encoder({ ...contenu, aal: 'aal1' })
  const token =
    corps + '.' + createHmac('sha256', 'fixture-sans-valeur').update(corps).digest('base64url')
  await contexte.addCookies([
    {
      name: 'sb-127-auth-token',
      value: 'base64-' + encoder({ ...session, access_token: token }),
      url: site,
      httpOnly: true,
    },
  ])
  await visiter('/connexion/securite', 'securite')
  assert.equal(new URL(page.url()).pathname, '/connexion/securite')
  await visiter('/', 'home-reference', false)
  // L'action principale du hero, et non le bouton de l'en-tete qui porte le meme nom.
  const creation = page
    .locator('main')
    .getByRole('link', { name: 'Créer mon dossier', exact: true })
    .first()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert(
    await creation.evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight),
    'Action principale repoussee sous le premier ecran',
  )
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await parcourirProduit(page, site, moteur, largeur, repertoire)
  if (largeur < 768) {
    const menu = page.getByRole('navigation', { name: 'Navigation principale' }).locator('details')
    await menu.locator('summary').focus()
    await page.keyboard.press('Enter')
    assert.equal(await menu.evaluate((e) => e.open), true)
    await menu.getByRole('link', { name: 'Agences', exact: true }).focus()
    await page.keyboard.press('Escape')
    assert.equal(await menu.evaluate((e) => e.open), false)
    assert.equal(await menu.locator('summary').evaluate((e) => document.activeElement === e), true)
    await page.keyboard.press('Enter')
    await menu.getByRole('link', { name: 'Tarifs', exact: true }).click()
    await page.waitForURL((u) => u.hash === '#tarifs')
    await page.waitForFunction(() => {
      const section = document.querySelector('#tarifs').getBoundingClientRect()
      const entete = document.querySelector('header').getBoundingClientRect()
      return section.top >= entete.bottom && section.top < innerHeight
    })
    assert.equal(await menu.evaluate((e) => e.open), false)
    await menu.locator('summary').click()
    await menu.getByRole('link', { name: 'Agences', exact: true }).click()
    await page.waitForURL((u) => u.pathname === '/agences')
  }
  await visiter('/agences', 'agences', false)
  // Le site public a aussi son lien de saut, avant l'en-tete collant.
  await page.keyboard.press(
    process.platform === 'darwin' && moteur.name() === 'webkit' ? 'Alt+Tab' : 'Tab',
  )
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('href')), '#contenu')
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'contenu')
  await visiter('/questions', 'questions', false)
  await visiter('/intelligence-artificielle', 'intelligence-artificielle', false)
  for (const juridique of ['mentions-legales', 'confidentialite', 'conditions', 'accessibilite'])
    await visiter('/' + juridique, juridique, false)
  // La version anglaise passe la meme revue que la francaise, page par page.
  for (const chemin of [
    '',
    '/agences',
    '/questions',
    '/intelligence-artificielle',
    '/demarrer',
    '/connexion',
    '/mentions-legales',
    '/confidentialite',
    '/conditions',
    '/accessibilite',
  ])
    await visiter(
      '/en' + chemin,
      'en' + chemin.replaceAll('/', '-'),
      chemin === '/demarrer' || chemin === '/connexion',
    )
  await visiter('/en/candidater/' + 'c'.repeat(32), 'en-candidater')
  // La page 404 globale annonce la langue de l'adresse demandee.
  await visiter('/en/page-inexistante', 'en-introuvable', false)
  assert.equal(await page.locator('html').getAttribute('lang'), 'en', 'Langue de la 404 anglaise')
  await page.getByRole('heading', { name: 'This page cannot be found.', exact: true }).waitFor()
  await parcourirPauseMouvement(page, site, moteur, largeur)
  if (moteur.name() === 'chromium' && largeur === 390)
    await verifierDetectionComplements(page, site)
  await visiter('/page-inexistante-mobile', 'introuvable', false)
  assert.equal(await page.locator('html').getAttribute('lang'), 'fr', 'Langue de la 404')
  const reprise = page.getByRole('navigation', { name: 'Reprendre la navigation', exact: true })
  const retourDossier = reprise.getByRole('link', { name: 'Retrouver mon dossier', exact: true })
  await retourDossier.focus()
  await page.keyboard.press('Enter')
  await page.waitForURL((u) => u.pathname === '/lien-invalide')
  await page.goto(site + '/page-inexistante-mobile')
  await page
    .getByRole('navigation', { name: 'Reprendre la navigation', exact: true })
    .getByRole('link', { name: 'Connexion agence', exact: true })
    .click()
  await page.waitForURL((u) => u.pathname === '/connexion')
  audience.verifier()
  audience.terminer()
  const pages = (await readdir('app', { recursive: true }))
    .filter((p) => p.endsWith('/page.tsx'))
    .map(
      (p) =>
        '/' +
        p
          .split('/')
          .filter((segment) => !segment.startsWith('(') && segment !== 'page.tsx')
          .join('/'),
    )
  assert.deepEqual(
    pages.filter((p) => !routesVues.has(p)),
    [],
    'Page absente de la revue responsive',
  )
  console.log(
    `OK : interface ${moteur.name()} ${largeur}, pages applicatives et page introuvable, palette, clavier et mouvement reduit`,
  )
}
