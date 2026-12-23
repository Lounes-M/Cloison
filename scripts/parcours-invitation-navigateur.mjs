import assert from 'node:assert/strict'
import { createDecipheriv, randomUUID } from 'node:crypto'
import { SignJWT, decodeJwt } from 'jose'

/** L'agence que le locataire designe : elle n'a pas de compte sur Cloison. */
const DOMAINE = 'agence-absente.test'
const ADRESSE = `contact@${DOMAINE}`
const LOCATAIRE = 'locataire@example.invalid'
const GRAND_PUBLIC = ['gmail.com', 'orange.fr']
const EMPREINTE = /^[0-9a-f]{64}$/

/**
 * Inviter mon agence (migration 0114), cote faux fournisseur : ce que la base
 * retient d'une invitation, du courriel unique et du refus de son
 * destinataire. Inactive, la fixture laisse passer chaque requete.
 *
 * Active, elle sert aussi le dossier lui-meme : ouvert par son locataire,
 * sans agence. C'est le seul dossier qui peut inviter.
 */
export function fixtureInvitation(id, cleMaitresse) {
  let active = false,
    invitation = null,
    courriels = [],
    refus = [],
    signalements = 0,
    debits = [],
    complet = false
  const instant = () => new Date().toISOString()
  const dossier = () => ({
    id,
    reference: 'OCRFICTIF',
    statut: complet ? 'complet' : 'ouvert',
    email_locataire: LOCATAIRE,
    email_garant: complet ? 'garant@example.invalid' : null,
    loyer_cents: 100000,
    paye_le: complet ? instant() : null,
    agence_id: null,
    demonstration: false,
    rattache_par_locataire: false,
    loyer_verrouille: false,
    garant_verrouille: false,
    cree_le: instant(),
    expire_le: new Date(Date.now() + 20 * 86400000).toISOString(),
  })
  /** Comme la base : une adresse grand public designe l'agence, sinon son domaine. */
  const cleDe = (designation) => {
    const saisie = designation.trim().toLowerCase()
    if (!saisie.includes('@')) return saisie
    const domaine = saisie.split('@')[1]
    return GRAND_PUBLIC.includes(domaine) ? saisie : domaine
  }
  // Un courriel mis en file, ouvert avec la cle maitresse.
  const ouvrirCourriel = (chiffre) => {
    const octets = Buffer.from(chiffre, 'base64')
    const dechiffre = createDecipheriv('aes-256-gcm', cleMaitresse, octets.subarray(0, 12))
    dechiffre.setAuthTag(octets.subarray(12, 28))
    return JSON.parse(
      Buffer.concat([dechiffre.update(octets.subarray(28)), dechiffre.final()]).toString(),
    )
  }
  return {
    activer() {
      active = true
      invitation = null
      courriels = []
      refus = []
      signalements = 0
      debits = []
      complet = false
    },
    arreter() {
      active = false
    },
    /** Le dossier regle, garant designe, pieces deposees : il n'attend plus que son agence. */
    completer(oui) {
      complet = oui
    },
    invitation: () => invitation,
    /** Les courriels mis en file, ouverts, avec les empreintes qui les accompagnaient. */
    courriels: () => courriels,
    refus: () => refus,
    signalements: () => signalements,
    debits: () => debits,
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
      const serveur = droits.role === 'serveur'
      const entree = brut.length ? JSON.parse(brut.toString('utf8')) : {}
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
      if (path.endsWith('/dossiers') && req.method === 'GET' && locataire)
        return rendre([dossier()])
      if (path.endsWith('/rpc/mon_invitation') && locataire) return rendre(invitation)
      // Aucune agence verifiee ne tient ce domaine : le refus de la 0106, tel quel.
      if (path.endsWith('/rpc/rattacher_mon_dossier') && locataire)
        return rendre({ code: '42501', message: 'Agence verifiee introuvable.' }, 403)
      if (path.endsWith('/rpc/inviter_mon_agence') && locataire) {
        assert.equal(droits.dossier_id, id)
        const cle = cleDe(entree.la_designation)
        if (invitation?.cle !== cle)
          invitation = { cle, code: randomUUID(), creee_le: instant(), courriel_le: null }
        return rendre({ etat: 'invitee', ...invitation })
      }
      if (path.endsWith('/rpc/retirer_mon_invitation') && locataire) {
        const retiree = invitation !== null
        invitation = null
        return rendre(retiree)
      }
      if (path.endsWith('/rpc/consommer_debit') && serveur) {
        assert.match(entree.l_empreinte, EMPREINTE)
        debits.push(entree.le_sujet)
        return rendre(true)
      }
      if (path.endsWith('/rpc/mettre_invitation_en_file') && serveur) {
        assert.equal(entree.le_dossier, id)
        for (const empreinte of [entree.l_adresse, entree.l_opposition])
          assert.match(empreinte, EMPREINTE)
        // Une agence a domaine propre porte l'empreinte de son domaine, une
        // independante n'en porte pas : le sien est celui de milliers d'autres.
        if (entree.la_cle.includes('@')) assert.equal(entree.le_domaine, null)
        else assert.match(entree.le_domaine, EMPREINTE)
        const courriel = ouvrirCourriel(entree.chiffre)
        // La base ne recoit jamais l'adresse du destinataire en clair, ni
        // celle du locataire : elles ne voyagent que scellees.
        for (const adresse of [...courriel.to, LOCATAIRE])
          assert(!brut.includes(Buffer.from(adresse)), 'Adresse en clair vers la base')
        if (!invitation || invitation.cle !== entree.la_cle) return rendre('absente')
        if (invitation.courriel_le) return rendre('deja')
        if (refus.includes(entree.l_opposition)) return rendre('opposition')
        courriels.push({ ...courriel, identifiant: entree.identifiant, empreintes: entree })
        invitation = { ...invitation, courriel_le: instant() }
        return rendre('envoye')
      }
      // Le courriel est en file : rien ne part chez le fournisseur d'e-mails.
      if (path.endsWith('/rpc/etat_file_courriels') && serveur) return rendre(0)
      if (path.endsWith('/rpc/prendre_courriels') && serveur) return rendre([])
      if (path.endsWith('/rpc/invitation_par_code') && serveur) {
        if (!invitation || invitation.code !== entree.le_code) return rendre(null)
        const independante = invitation.cle.includes('@')
        return rendre({
          cle: independante
            ? `${invitation.cle[0]}***@${invitation.cle.split('@')[1]}`
            : invitation.cle,
          independante,
        })
      }
      if (path.endsWith('/rpc/signaler_bailleur_particulier') && serveur) {
        const connue = invitation !== null && invitation.code === entree.le_code
        if (connue) signalements++
        return rendre(connue)
      }
      if (path.endsWith('/rpc/opposer_invitation') && serveur) {
        assert.match(entree.l_empreinte, EMPREINTE)
        if (!refus.includes(entree.l_empreinte)) refus.push(entree.l_empreinte)
        return rendre(true)
      }
      return false
    },
  }
}

/**
 * Inviter mon agence, du locataire au destinataire : le rattachement ne trouve
 * aucune agence verifiee, le locataire l'invite, copie le lien, demande a
 * Cloison de lui ecrire ; celui qui recoit le lien lit la page, se dit
 * bailleur particulier, ou refuse toute nouvelle invitation ; le locataire
 * retire enfin son invitation, et le lien ne mene plus nulle part.
 *
 * `visiter` applique a chaque etat les controles de surface, de debordement
 * et d'accessibilite du parcours d'interface.
 */
export async function parcourirInvitation(page, site, id, moteur, largeur, fixture, visiter) {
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
  fixture.activer()
  try {
    // 1. Le dossier ouvert par son locataire, sans agence : il tente de le
    //    rattacher a une agence qui n'est pas sur Cloison.
    await visiter('/locataire', 'invitation-sans-agence')
    const rattachement = page.locator('#rattachement')
    await rattachement
      .getByRole('heading', { name: 'Transmettre à mon agence', exact: true })
      .waitFor()
    await rattachement.getByText('si elle n’y est pas encore, tu pourras l’inviter').waitFor()
    const domaine = rattachement.getByLabel('Domaine e-mail de ton agence, ou son adresse', {
      exact: true,
    })
    await domaine.fill(`  ${DOMAINE.toUpperCase()} `)
    await rattachement
      .getByRole('checkbox', {
        name: /^J’autorise cette agence à consulter .+ Ce rattachement est définitif/,
      })
      .check()
    await rattachement.getByRole('button', { name: 'Rattacher mon dossier', exact: true }).click()
    const proposition = rattachement.getByRole('region', {
      name: 'Cette agence n’est pas encore sur Cloison',
      exact: true,
    })
    await proposition.waitFor()
    await proposition.getByText(`Aucune agence vérifiée ne correspond à ${DOMAINE}.`).waitFor()
    await proposition
      .getByText('D’ici là, rien de ton dossier ne lui est visible.', { exact: false })
      .waitFor()
    // Rien n'est encore ecrit : proposer n'est pas inviter.
    assert.equal(fixture.invitation(), null, nom('Invitation ecrite sans accord'))
    assert.equal(await page.locator('#invitation').count(), 0)
    assert(await sansDebordement(), nom('Debordement proposition'))

    // 2. L'accord est un geste a part : sans lui, le navigateur retient l'envoi.
    const accord = proposition.getByRole('checkbox', {
      name: /J’autorise cette agence à consulter les informations et les pièces du dossier dès que Cloison l’aura vérifiée/,
    })
    const inviter = proposition.getByRole('button', { name: 'Inviter mon agence', exact: true })
    assert.equal(await accord.isChecked(), false, nom('Accord coche d avance'))
    await inviter.click()
    assert.equal(
      await accord.evaluate((e) => e.validity.valueMissing),
      true,
      nom('Invitation sans accord'),
    )
    assert.equal(fixture.invitation(), null, nom('Invitation ecrite sans accord'))
    // Au clavier : l'accord se coche, le bouton s'active.
    await accord.focus()
    await page.keyboard.press('Space')
    assert(await accord.isChecked(), nom('Accord hors clavier'))
    await inviter.focus()
    await page.keyboard.press('Enter')
    await rattachement
      .getByRole('status')
      .filter({ hasText: 'Ton agence est invitée. Le lien à lui transmettre est plus haut' })
      .waitFor()
    const ecrite = fixture.invitation()
    assert.equal(ecrite?.cle, DOMAINE, nom('Designation non normalisee'))
    // L'adresse publique du site est fixee a la construction : seuls les
    // chemins se comparent ici.
    const chemin = `/invitation/${ecrite.code}`

    // 3. L'invitation en cours : qui, le lien a transmettre, le courriel, le retrait.
    await visiter('/locataire', 'invitation-en-cours')
    const panneau = page.locator('#invitation')
    await panneau.getByRole('heading', { name: 'Ton agence est invitée', exact: true }).waitFor()
    await panneau
      .getByText(new RegExp(`^Tu as invité ${DOMAINE.replace('.', '\\.')} le `))
      .waitFor()
    await page
      .locator('.navigation-sections')
      .getByRole('link', { name: 'Ton agence est invitée', exact: true })
      .first()
      .waitFor({ state: 'attached' })
    const champLien = panneau.getByLabel('Lien d’invitation', { exact: true })
    const lien = await champLien.inputValue()
    assert.equal(new URL(lien).pathname, chemin, nom('Lien d invitation'))
    assert.equal(new URL(lien).search + new URL(lien).hash, '', nom('Lien d invitation charge'))
    assert.notEqual(await champLien.getAttribute('readonly'), null)
    // La copie echoue sans presse-papiers : le locataire lit quoi faire.
    const copier = panneau.getByRole('button', { name: 'Copier le lien', exact: true })
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async () => {
            throw new Error('refus-fictif')
          },
        },
      }),
    )
    await copier.click()
    await panneau
      .getByText('La copie a échoué. Sélectionne le lien et copie-le à la main.', { exact: true })
      .waitFor()
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (v) => {
            window.__invitationCopiee = v
          },
        },
      }),
    )
    await copier.click()
    await panneau.getByText('Lien copié.', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.__invitationCopiee), lien)

    // 4. Cloison n'ecrit qu'a une adresse du domaine designe. Le refus rend la saisie.
    const adresse = panneau.getByLabel(`Adresse e-mail de l’agence, en @${DOMAINE}`, {
      exact: true,
    })
    const ecrire = panneau.getByRole('button', {
      name: 'Demander à Cloison de lui écrire',
      exact: true,
    })
    await adresse.fill('contact@autre-agence.test')
    await ecrire.click()
    await panneau
      .getByRole('alert')
      .filter({ hasText: `L’adresse doit être celle de l’agence, en @${DOMAINE}.` })
      .waitFor()
    assert.equal(await adresse.inputValue(), 'contact@autre-agence.test', nom('Saisie non rendue'))
    assert.equal(await adresse.getAttribute('aria-invalid'), 'true')
    assert.equal(fixture.courriels().length, 0, nom('Courriel parti hors du domaine'))
    await adresse.fill(`  ${ADRESSE.toUpperCase()} `)
    await adresse.press('Enter')
    await panneau
      .getByRole('status')
      .filter({ hasText: 'L’e-mail est parti. Cloison ne lui écrira pas une seconde fois.' })
      .waitFor()
    await panneau.getByText(/^Cloison lui a écrit le .+ Il n’y aura pas de relance/).waitFor()
    // Le formulaire a disparu avec l'envoi : il n'y a pas de second courriel a demander.
    assert.equal(await ecrire.count(), 0, nom('Second courriel propose'))
    assert.deepEqual(fixture.debits(), ['invitation_ip', 'invitation_ip'])
    assert.equal(fixture.courriels().length, 1, nom('Un seul courriel'))
    const courriel = fixture.courriels()[0]
    assert.deepEqual(courriel.to, [ADRESSE])
    assert.equal(courriel.subject, 'Un candidat à la location vous invite sur Cloison')
    assert.equal(courriel.replyTo, 'support@example.invalid')
    // Les deux liens du courriel : la page de l'invitation, et le refus.
    const refuser = [courriel.text, courriel.html].map(
      (version) => version.match(/\/invitation\/opposition\/([A-Za-z0-9_-]{64})/)?.[1],
    )
    assert(refuser[0] && refuser[0] === refuser[1], nom('Lien de refus absent du courriel'))
    const jeton = refuser[0]
    for (const version of [courriel.text, courriel.html]) {
      assert(version.includes(lien), nom('Lien d invitation absent du courriel'))
      // Il dit qui invite, et rien du dossier : ni sa reference, ni son loyer.
      assert(version.includes(LOCATAIRE), nom('Le courriel ne dit pas qui invite'))
      for (const tu of ['OCRFICTIF', '1 000', id])
        assert(!version.includes(tu), nom(`Le courriel porte « ${tu} »`))
    }
    // Les en-tetes que les messageries lisent pour offrir leur propre bouton (RFC 8058).
    assert.deepEqual(Object.keys(courriel.headers), ['List-Unsubscribe', 'List-Unsubscribe-Post'])
    assert.equal(
      courriel.headers['List-Unsubscribe'],
      `<${new URL(lien).origin}/api/invitations/opposition/${jeton}>`,
    )
    assert.equal(courriel.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
    assert(await sansDebordement(), nom('Debordement invitation ecrite'))

    // 5. Celui qui recoit le lien : la page ne montre rien du dossier.
    await visiter(`/invitation/${ecrite.code}`, 'invitation-page')
    await page
      .getByRole('heading', { name: 'Un candidat vous attend sur Cloison', exact: true })
      .waitFor()
    await page.getByText(`Il souhaite le transmettre à l’agence ${DOMAINE}.`).waitFor()
    await page.getByText(`Avec une adresse e-mail en @${DOMAINE}`, { exact: false }).waitFor()
    const texte = await page.locator('main').innerText()
    for (const tu of [LOCATAIRE, 'OCRFICTIF', ADRESSE])
      assert(!texte.includes(tu), nom(`La page du lien montre « ${tu} »`))
    assert.equal(
      await page.locator('meta[name="robots"]').getAttribute('content'),
      'noindex, nofollow',
      nom('Page du lien indexable'),
    )
    assert.equal(
      await page
        .getByRole('link', { name: 'Créer le compte de mon agence', exact: true })
        .getAttribute('href'),
      '/connexion',
    )
    // Un bailleur qui loue sans agence le dit d'un geste, au clavier.
    const bailleur = page.getByRole('region', { name: 'Vous louez sans agence ?', exact: true })
    await bailleur
      .getByRole('button', { name: 'Je suis bailleur particulier', exact: true })
      .focus()
    await page.keyboard.press('Enter')
    await bailleur.getByRole('status').filter({ hasText: 'C’est noté, merci.' }).waitFor()
    assert.equal(fixture.signalements(), 1, nom('Signalement non compte'))
    assert(await sansDebordement(), nom('Debordement page du lien'))
    await visiter(`/en/invitation/${ecrite.code}`, 'en-invitation-page')
    assert.equal(await page.locator('html').getAttribute('lang'), 'en')
    await page.getByText(DOMAINE, { exact: false }).first().waitFor()

    // 6. Le destinataire refuse. Ouvrir le lien ne refuse rien : il confirme.
    await visiter(`/invitation/opposition/${jeton}`, 'invitation-refus')
    await page
      .getByRole('heading', { name: 'Ne plus recevoir d’invitation', exact: true })
      .waitFor()
    assert.deepEqual(fixture.refus(), [], nom('Refus inscrit a l ouverture du lien'))
    // Un antivirus qui suit l'adresse des en-tetes est renvoye a la page.
    const suivi = await page.request.get(`${site}/api/invitations/opposition/${jeton}`, {
      maxRedirects: 0,
    })
    assert.equal(suivi.status(), 303)
    assert.equal(
      new URL(suivi.headers().location, site).pathname,
      `/invitation/opposition/${jeton}`,
    )
    assert.deepEqual(fixture.refus(), [], nom('Refus inscrit par un GET'))
    await page.getByRole('button', { name: 'Ne plus recevoir d’invitation', exact: true }).click()
    await page
      .getByRole('status')
      .filter({ hasText: 'C’est enregistré. Cloison n’enverra plus d’invitation à cette adresse.' })
      .waitFor()
    // Le refus inscrit est celui que le courriel portait, et lui seul.
    assert.deepEqual(fixture.refus(), [courriel.empreintes.l_opposition])
    // Le bouton d'une messagerie poste sans session ni cookie : meme effet, une fois.
    const unClic = await page.request.post(`${site}/api/invitations/opposition/${jeton}`, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      data: 'List-Unsubscribe=One-Click',
    })
    assert.equal(unClic.status(), 200)
    assert.deepEqual(fixture.refus(), [courriel.empreintes.l_opposition])
    // Un jeton que Cloison n'a pas scelle ne refuse rien, par aucune des portes.
    const forge = jeton.slice(0, -4) + (jeton.endsWith('AAAA') ? 'BBBB' : 'AAAA')
    assert.equal(
      (await page.request.post(`${site}/api/invitations/opposition/${forge}`)).status(),
      404,
    )
    await visiter(`/invitation/opposition/${forge}`, 'invitation-refus-invalide')
    await page.getByRole('heading', { name: 'Ce lien n’est pas valide', exact: true }).waitFor()
    assert.equal(await page.getByRole('button').filter({ hasText: 'Ne plus recevoir' }).count(), 0)
    assert.deepEqual(fixture.refus(), [courriel.empreintes.l_opposition])
    await visiter(`/en/invitation/opposition/${jeton}`, 'en-invitation-refus')
    assert.equal(await page.locator('html').getAttribute('lang'), 'en')

    // 7. Le dossier complet et regle n'attend plus que son agence : le
    //    bandeau le dit, et designer une autre agence remplacerait l'invitation.
    fixture.completer(true)
    await visiter('/locataire', 'invitation-dossier-complet')
    await page
      .getByText('Rien à faire de ton côté. Ton agence est invitée', { exact: false })
      .first()
      .waitFor()
    await page
      .getByText('Toutes les pièces sont là et ton garant est éligible. Ton agence est invitée', {
        exact: false,
      })
      .first()
      .waitFor()
    const plusTard = page.locator('details#rattachement')
    await plusTard.locator('summary').focus()
    await page.keyboard.press('Enter')
    await plusTard
      .getByLabel('Domaine e-mail de ton agence, ou son adresse', { exact: true })
      .fill('agent.immobilier@gmail.com')
    await plusTard
      .getByRole('checkbox', {
        name: /^J’autorise cette agence à consulter .+ Ce rattachement est définitif/,
      })
      .check()
    await plusTard.getByRole('button', { name: 'Rattacher mon dossier', exact: true }).click()
    const autre = plusTard.getByRole('region', {
      name: 'Cette agence n’est pas encore sur Cloison',
      exact: true,
    })
    await autre
      .getByText('Aucune agence vérifiée ne correspond à agent.immobilier@gmail.com.')
      .waitFor()
    await autre
      .getByText('Cette invitation remplacera celle qui est en cours.', { exact: true })
      .waitFor()
    assert.equal(fixture.invitation()?.cle, DOMAINE, nom('Invitation remplacee sans accord'))
    assert(await sansDebordement(), nom('Debordement remplacement propose'))
    fixture.completer(false)

    // 8. Le locataire retire son invitation : le lien ne mene plus nulle part.
    await page.goto(`${site}/locataire`)
    await panneau.getByRole('button', { name: 'Retirer l’invitation', exact: true }).click()
    await page.locator('#invitation').waitFor({ state: 'detached' })
    assert.equal(fixture.invitation(), null, nom('Invitation retiree encore en base'))
    await rattachement
      .getByRole('heading', { name: 'Transmettre à mon agence', exact: true })
      .waitFor()
    await visiter(`/invitation/${ecrite.code}`, 'invitation-terminee')
    await page
      .getByRole('heading', { name: 'Cette invitation n’est plus en cours', exact: true })
      .waitFor()
    assert.equal(
      await page.getByRole('button', { name: 'Je suis bailleur particulier' }).count(),
      0,
      nom('Geste propose sur une invitation terminee'),
    )
    assert.equal(fixture.signalements(), 1)
    assert(await sansDebordement(), nom('Debordement invitation terminee'))
    console.log(
      `OK : invitation ${moteur.name()} ${largeur}, agence absente invitee au clavier, lien copie, un courriel au seul domaine designe, refus confirme sans GET, invitation retiree`,
    )
  } finally {
    fixture.arreter()
    // Les parcours suivants retrouvent l'acces qu'ils avaient.
    if (acces) await contexte.addCookies([acces])
  }
}
