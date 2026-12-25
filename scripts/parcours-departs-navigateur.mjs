import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { decodeJwt } from 'jose'

/** Un jour (AAAA-MM-JJ) en toutes lettres, comme l'espace l'ecrit. */
const enLettres = (jour) =>
  new Date(`${jour}T00:00:00Z`).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
const jourPlus = (jour, n) =>
  new Date(Date.parse(`${jour}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const jourDeParis = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date())
/** Six mois plus tard, de quantieme a quantieme, comme `interval '6 months'` en base. */
function sixMoisApres(jour) {
  const [a, m, j] = jour.split('-').map(Number)
  const dernier = new Date(Date.UTC(a, m - 1 + 7, 0)).getUTCDate()
  return new Date(Date.UTC(a, m - 1 + 6, Math.min(j, dernier))).toISOString().slice(0, 10)
}
const plusTot = (a, b) => (a < b ? a : b)
const plusTard = (a, b) => (a > b ? a : b)

/**
 * Le remplacement d'un colocataire (migration 0113), cote faux fournisseur :
 * une colocation signee de trois colocataires, ce que l'agence y note, et le
 * dossier qu'elle ouvre a la suite d'un depart. Inactive, la fixture laisse
 * passer chaque requete.
 *
 * Les regles de la base y sont rejouees : les dates possibles, un seul conge
 * en vigueur, une place par colocataire couvert, un depart qui ne s'annule
 * plus une fois suivi d'un dossier.
 */
export function fixtureDeparts(id) {
  let active = false
  let membres = []
  let entrants = []
  let ouvertures = []
  let livraisons = 0
  const signeLe = () => jourPlus(jourDeParis(), -200)
  const reinitialiser = () => {
    membres = [
      ['SIGNEA', 'alice@example.invalid'],
      ['SIGNEB', 'bruno@example.invalid'],
      ['SIGNEK', 'karim@example.invalid'],
    ].map(([reference, email]) => ({
      id: randomUUID(),
      reference,
      email,
      conge: null,
      remplacement: null,
    }))
    entrants = []
    ouvertures = []
    livraisons = 0
  }
  const ligne = (d, statut, loyer) => ({
    id: d.id,
    reference: d.reference,
    statut,
    email_locataire: d.email,
    email_garant: statut === 'signe' ? `garant.${d.email}` : null,
    loyer_cents: loyer,
    cree_le: new Date(Date.now() - 250 * 86400000).toISOString(),
    expire_le: new Date(Date.now() + 30 * 86400000).toISOString(),
    colocataires_garantis: 1,
    engagements:
      statut === 'signe' ? { ratio: '3.40', mention_saisie_le: '2026-05-20T10:00:00+00:00' } : null,
  })
  const suite = (m) => entrants.filter((e) => e.sortant === m.id)
  const lus = () => ({
    colocataires:
      membres.filter((m) => !m.conge).length + entrants.filter((e) => e.rattache).length,
    membres: [...membres]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((m) => ({
        dossier: m.id,
        garantis: 1,
        actes: 1,
        signe_le: signeLe(),
        conge_le: m.conge,
        remplace_le: m.remplacement,
        fin_le: m.conge
          ? m.remplacement
            ? plusTot(plusTard(m.conge, m.remplacement), sixMoisApres(m.conge))
            : sixMoisApres(m.conge)
          : null,
        au_plus_tard: m.conge ? sixMoisApres(m.conge) : null,
        places: m.conge ? Math.max(1 - suite(m).filter((e) => e.rattache).length, 0) : 0,
        remplacants: suite(m)
          .filter((e) => e.rattache)
          .map((e) => e.id),
      })),
  })
  return {
    activer() {
      active = true
      reinitialiser()
    },
    arreter() {
      active = false
    },
    membres: () => membres,
    entrants: () => entrants,
    ouvertures: () => ouvertures,
    livraisons: () => livraisons,
    signeLe,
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
      const agence = droits.role === 'authenticated'
      const entree = brut.length ? JSON.parse(brut.toString('utf8')) : {}
      const membre = (dossier) => membres.find((m) => m.id === dossier)
      const aujourdHui = jourDeParis()
      let valeur
      if (path.endsWith('/colocations') && req.method === 'GET' && agence)
        valeur = [
          {
            id,
            loyer_total_cents: 120000,
            etendue: 'part',
            solvabilite: 'individuelle',
            logement_id: id,
            logements: { id, libelle: 'T2 fictif, 3e étage' },
          },
        ]
      else if (
        path.endsWith('/dossiers') &&
        req.method === 'GET' &&
        agence &&
        url.searchParams.get('colocation_id') === `eq.${id}`
      )
        valeur = [
          ...membres.map((m) => ligne(m, 'signe', 40000)),
          ...entrants.filter((e) => e.rattache).map((e) => ligne(e, 'ouvert', e.loyer)),
        ]
      else if (path.endsWith('/rpc/departs_de_la_colocation')) {
        // Avec les droits de l'agence : le serveur ne lit pas les departs a sa place.
        assert(agence, 'Departs lus hors de la session de l agence')
        assert.equal(entree.la_colocation, id)
        valeur = lus()
      } else if (path.endsWith('/rpc/noter_evenement_colocataire')) {
        assert(agence, 'Depart note hors de la session de l agence')
        assert.match(entree.le_jour, /^\d{4}-\d{2}-\d{2}$/)
        const m = membre(entree.le_dossier)
        assert(m, 'Depart note sur un dossier inconnu')
        valeur = 0
        if (entree.la_nature === 'conge') {
          if (
            !m.conge &&
            entree.le_jour >= signeLe() &&
            entree.le_jour <= jourPlus(aujourdHui, 731)
          ) {
            m.conge = entree.le_jour
            valeur = 1
          }
        } else {
          assert.equal(entree.la_nature, 'remplacement')
          if (
            m.conge &&
            !m.remplacement &&
            entree.le_jour >= signeLe() &&
            entree.le_jour <= aujourdHui
          ) {
            m.remplacement = entree.le_jour
            valeur = 1
          }
        }
      } else if (path.endsWith('/rpc/annuler_evenement_colocataire')) {
        assert(agence, 'Depart annule hors de la session de l agence')
        const m = membre(entree.le_dossier)
        assert(m, 'Annulation sur un dossier inconnu')
        valeur = 0
        if (entree.la_nature === 'conge') {
          if (m.conge && suite(m).filter((e) => e.rattache).length === 0) {
            valeur = m.remplacement ? 2 : 1
            m.conge = null
            m.remplacement = null
          }
        } else {
          assert.equal(entree.la_nature, 'remplacement')
          if (m.remplacement) {
            m.remplacement = null
            valeur = 1
          }
        }
      } else if (path.endsWith('/rpc/ouvrir_dossier_avec_lien')) {
        // Avec le client de l'agence : c'est ce qui rattache le dossier a l'agence.
        assert(agence, 'Dossier du remplacant ouvert hors de la session de l agence')
        const ouvert = {
          id: randomUUID(),
          reference: 'ENTRANT',
          email: entree.email_du_locataire,
          sortant: null,
          rattache: false,
          loyer: null,
        }
        entrants.push(ouvert)
        ouvertures.push(entree.email_du_locataire)
        valeur = [
          {
            dossier_id: ouvert.id,
            reference: ouvert.reference,
            jti: randomUUID(),
            expire_le: new Date(Date.now() + 30 * 86400000).toISOString(),
          },
        ]
      } else if (path.endsWith('/rpc/rattacher_remplacant')) {
        assert(agence, 'Remplacant rattache hors de la session de l agence')
        const e = entrants.find((x) => x.id === entree.le_dossier)
        const m = membre(entree.le_sortant)
        assert(e && m, 'Rattachement d un dossier inconnu')
        valeur = Boolean(m.conge) && suite(m).filter((x) => x.rattache).length === 0
        if (valeur) Object.assign(e, { sortant: m.id, rattache: true, loyer: entree.le_loyer })
      } else if (path.endsWith('/rpc/liens_a_livrer')) {
        // Le lien du remplacant est demande, une fois le dossier dans sa colocation ;
        // aucun courriel ne part d'ici.
        assert.equal(droits.role, 'serveur')
        assert(
          entrants.some((e) => e.id === entree.le_dossier && e.rattache),
          'Lien demande avant le rattachement',
        )
        livraisons += 1
        valeur = []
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
 * Le remplacement d'un colocataire, sur la fiche d'une colocation signee :
 * l'agence note la date d'effet du conge, ouvre le dossier du remplacant,
 * note son arrivee au bail, puis annule cette arrivee. A chaque etat, la
 * fiche dit la fin de la solidarite telle que la loi la fixe, et les comptes
 * suivent.
 *
 * `visiter` applique a chaque etat les controles de surface, de debordement
 * et d'accessibilite du parcours d'interface.
 */
export async function parcourirDeparts(page, site, id, moteur, largeur, fixture, visiter) {
  const nom = (etape) => `${etape} ${moteur.name()} ${largeur}`
  const sansDebordement = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  const chemin = `/espace/colocations/${id}`
  fixture.activer()
  try {
    const [alice, bruno] = fixture.membres()
    const libelle = (m) => `${m.reference} · ${m.email}`
    const aujourdHui = jourDeParis()
    const conge = jourPlus(aujourdHui, -10)
    const arrivee = jourPlus(aujourdHui, -1)
    const auPlusTard = sixMoisApres(conge)

    await visiter(chemin, 'colocation-signee')
    const section = page
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Départs et remplacements', exact: true }) })
    await section.waitFor()
    const lu = async (zone = section) => (await zone.innerText()).replace(/\s+/g, ' ')
    const bloc = (m) =>
      section
        .locator('li')
        .filter({ has: page.getByRole('heading', { level: 3, name: libelle(m), exact: true }) })
    const entete = page.locator('.entete-espace')

    // Trois colocataires signes, aucun depart : la fiche cite la regle, et dit
    // ce que Cloison ignore d'un bail dont les garants s'engagent sur une part.
    assert.match(await lu(entete), /3 colocataires/i, nom('Compte de la colocation signee'))
    const texte = await lu()
    for (const attendu of [
      'VI de l’article 8-1 de la loi du 6 juillet 1989',
      'au plus tard six mois après cette date',
      'seuls le bail, le congé et la loi font foi',
      'Cloison ne sait pas si ce bail contient une clause de solidarité',
    ])
      assert(texte.includes(attendu), nom(`Departs sans « ${attendu} »`))
    assert.equal(await section.getByText('Aucun départ noté.', { exact: true }).count(), 3)
    // Une colocation signee reste fermee a tout autre ajout.
    assert.equal(
      await page.getByRole('heading', { name: 'Ajouter un colocataire', exact: true }).count(),
      0,
      nom('Ajout propose dans une colocation signee'),
    )

    // Une date anterieure a la signature de l'acte ne part pas : le navigateur
    // la refuse comme la base la refuserait.
    const dateConge = bloc(alice).getByLabel('Date d’effet du congé', { exact: true })
    assert.equal(await dateConge.getAttribute('min'), fixture.signeLe())
    assert.equal(await dateConge.getAttribute('max'), jourPlus(aujourdHui, 731))
    await dateConge.fill(jourPlus(fixture.signeLe(), -1))
    assert.equal(
      await dateConge.evaluate((e) => e.validity.rangeUnderflow),
      true,
      nom('Conge anterieur a la signature accepte'),
    )
    // Le conge, note au clavier.
    await dateConge.fill(conge)
    await bloc(alice).getByRole('button', { name: 'Noter le départ', exact: true }).focus()
    await page.keyboard.press('Enter')
    await bloc(alice)
      .getByRole('status')
      .filter({ hasText: 'Le départ est noté sur les actes de ce colocataire' })
      .waitFor()
    await bloc(alice)
      .getByText(`Congé à effet du ${enLettres(conge)}.`, { exact: true })
      .waitFor()
    assert.equal(alice.conge, conge, nom('Conge non enregistre'))
    assert(
      (await lu(bloc(alice))).includes(`s’éteint au plus tard le ${enLettres(auPlusTard)}`),
      nom('Maximum de la loi absent'),
    )
    // Celui qui sort ne compte plus au bail, et le tableau le dit.
    await entete.getByText(/2 colocataires/i).waitFor()
    await page
      .getByText(`Départ noté : congé à effet du ${enLettres(conge)}`, { exact: true })
      .waitFor()
    // Sa place libre n'est pas un ecart de parts a corriger.
    assert.equal(await page.getByText('Les parts font', { exact: false }).count(), 0)
    assert.equal(await dateConge.count(), 0, nom('Un depart note se note deux fois'))
    assert.equal(await section.getByText('Aucun départ noté.', { exact: true }).count(), 2)
    assert(await sansDebordement(), nom('Debordement depart note'))

    await visiter(chemin, 'colocation-depart-note')
    await bloc(alice)
      .getByText(`Congé à effet du ${enLettres(conge)}.`, { exact: true })
      .waitFor()

    // Le dossier du remplacant. L'adresse d'un colocataire en place est refusee
    // avant d'ouvrir quoi que ce soit, et la saisie est rendue.
    const courriel = bloc(alice).getByLabel('Adresse e-mail du remplaçant', { exact: true })
    await courriel.fill(bruno.email)
    await bloc(alice).getByRole('button', { name: 'Envoyer le lien', exact: true }).click()
    await bloc(alice)
      .getByRole('status')
      .filter({ hasText: 'Une de ces adresses figure déjà dans la colocation.' })
      .waitFor()
    assert.equal(await courriel.inputValue(), bruno.email, nom('Adresse refusee non rendue'))
    assert.deepEqual(fixture.ouvertures(), [], nom('Dossier ouvert pour une adresse refusee'))
    // Une adresse neuve, envoyee au clavier : le dossier s'ouvre, entre dans la
    // colocation avec la part du sortant, puis son lien est demande.
    await courriel.fill('  Entrant@Example.invalid ')
    await courriel.press('Enter')
    const ouvert = bloc(alice)
      .getByRole('status')
      .filter({ hasText: 'Le dossier du remplaçant est ouvert dans cette colocation.' })
    await ouvert.waitFor()
    assert.deepEqual(fixture.ouvertures(), ['entrant@example.invalid'])
    const [entrant] = fixture.entrants()
    assert.deepEqual(
      { sortant: entrant.sortant, rattache: entrant.rattache, loyer: entrant.loyer },
      { sortant: alice.id, rattache: true, loyer: 40000 },
      nom('Rattachement du remplacant'),
    )
    assert.equal(fixture.livraisons(), 1, nom('Lien du remplacant non demande'))
    assert.equal(
      await ouvert
        .getByRole('link', { name: 'Ouvrir son dossier', exact: true })
        .getAttribute('href'),
      `/espace/dossiers/${entrant.id}`,
    )
    // La place est prise : plus de second dossier, et le depart ne s'annule plus.
    const suivi = bloc(alice).getByRole('link', {
      name: 'ENTRANT · entrant@example.invalid',
      exact: true,
    })
    await suivi.waitFor()
    assert.equal(await suivi.getAttribute('href'), `/espace/dossiers/${entrant.id}`)
    assert.equal(await courriel.count(), 0, nom('Seconde place proposee'))
    assert.equal(
      await bloc(alice).getByRole('button', { name: 'Annuler ce départ', exact: true }).count(),
      0,
      nom('Depart annulable malgre un dossier a sa suite'),
    )
    await entete.getByText(/3 colocataires/i).waitFor()
    await page.getByText('Remplace le colocataire du dossier SIGNEA', { exact: true }).waitFor()
    assert.equal(await page.getByText('Les parts font', { exact: false }).count(), 0)

    // L'arrivee du remplacant au bail : un fait, jamais une date a venir.
    const dateArrivee = bloc(alice).getByLabel('Date à laquelle il figure au bail', {
      exact: true,
    })
    assert.equal(await dateArrivee.getAttribute('max'), aujourdHui)
    await dateArrivee.fill(jourPlus(aujourdHui, 1))
    assert.equal(
      await dateArrivee.evaluate((e) => e.validity.rangeOverflow),
      true,
      nom('Arrivee a venir acceptee'),
    )
    await dateArrivee.fill(arrivee)
    await bloc(alice).getByRole('button', { name: 'Noter l’arrivée', exact: true }).click()
    await bloc(alice)
      .getByRole('status')
      .filter({ hasText: 'L’arrivée du remplaçant au bail est notée.' })
      .waitFor()
    assert.equal(alice.remplacement, arrivee, nom('Arrivee non enregistree'))
    // Le conge a pris effet et le remplacant figure au bail : la solidarite
    // prend fin a la plus tardive des deux dates, et non plus « au plus tard ».
    await bloc(alice)
      .getByText(`La solidarité du sortant et de sa caution prend fin le ${enLettres(arrivee)}.`, {
        exact: true,
      })
      .waitFor()
    assert(!(await lu(bloc(alice))).includes('au plus tard'), nom('Maximum encore affiche'))
    assert.equal(await dateArrivee.count(), 0, nom('Une arrivee notee se note deux fois'))
    assert(await sansDebordement(), nom('Debordement remplacant au bail'))

    await visiter(chemin, 'colocation-remplace')
    await suivi.waitFor()

    // L'agence annule l'arrivee, au clavier : la fiche revient au maximum de la loi.
    await bloc(alice).getByRole('button', { name: 'Annuler cette arrivée', exact: true }).focus()
    await page.keyboard.press('Enter')
    await bloc(alice).getByRole('status').filter({ hasText: 'L’arrivée est annulée.' }).waitFor()
    assert.equal(alice.remplacement, null, nom('Arrivee non annulee'))
    assert.equal(alice.conge, conge, nom('Conge emporte avec l arrivee'))
    await dateArrivee.waitFor()
    assert(
      (await lu(bloc(alice))).includes(`s’éteint au plus tard le ${enLettres(auPlusTard)}`),
      nom('Retour au maximum de la loi'),
    )
    // Les autres colocataires n'ont pas bouge.
    assert.equal(await section.getByText('Aucun départ noté.', { exact: true }).count(), 2)
    assert.equal(bruno.conge, null)
    console.log(`OK : remplacement d un colocataire ${moteur.name()} ${largeur}px`)
  } finally {
    fixture.arreter()
  }
}
