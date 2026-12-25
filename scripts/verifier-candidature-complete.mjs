import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { SignJWT } from 'jose'

/** Les cles d'une ligne de candidature, celles que l'application valide (`lireCandidatures`). */
const CLES_LIGNE = [
  'declaree_le',
  'dossier_id',
  'nom',
  'organisme',
  'ouvert_le',
  'ouvertures',
  'partage_le',
  'sorte',
]
const TABLES = ['liens_dossierfacile', 'garanties_declarees']
/** Ce que recoit un porteur de lien qui n'est pas le locataire du dossier. */
const RIEN_AU_PORTEUR = {
  ma_candidature: null,
  partager_mon_dossierfacile: false,
  retirer_mon_dossierfacile: false,
  declarer_ma_garantie: false,
  retirer_ma_garantie: false,
}
/** Ce que recoit une session qui n'est pas celle de l'agence du dossier. */
const RIEN_A_LA_SESSION = {
  candidatures_des_dossiers: [],
  dossiers_a_garantie_declaree: [],
  ouvrir_dossierfacile: null,
}
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/
/**
 * Un scelle a la forme de ceux de l'application : du base64, que la base ne
 * sait pas lire. Chaque numero donne le sien, avec ou sans remplissage, et
 * les signes `+` et `/` que l'URL d'un appel ne laisserait pas passer.
 */
const scelle = (n) =>
  Buffer.from(Array.from({ length: 150 + (n % 3) }, (_, i) => (i * 37 + n * 101) % 256)).toString(
    'base64',
  )

/**
 * La candidature complete (0112), sur PostgreSQL et PostgREST reels : ce que
 * PGlite ne peut pas montrer.
 *
 *   - les droits tels que HTTP les voit : cinq fonctions pour le seul porteur
 *     de lien, trois pour la seule session d'agence, les fonctions internes
 *     et les deux tables pour personne, sous chaque role qui se presente avec
 *     un vrai jeton. Un porteur qui n'est pas le locataire, une session sans
 *     second facteur ou d'une autre agence appellent leurs fonctions et n'en
 *     recoivent rien ;
 *   - le JSON que l'application recoit : ses cles, ses instants, la liste
 *     d'identifiants du tableau de bord, et le scelle rendu tel qu'il a ete
 *     confie, par la seule ouverture ;
 *   - huit ouvertures simultanees du meme lien en comptent huit ;
 *   - un garant ou une garantie declaree, jamais les deux : la declaration
 *     et la designation arrivent ensemble par HTTP, puis l'une derriere
 *     l'autre sur deux connexions, dans les deux ordres. Une contre-preuve
 *     retire le verrou, constate les deux a la fois, puis le remet ;
 *   - ce qui efface le lien et la declaration : la cloture par l'agence, un
 *     changement d'agence, un refus, la sortie de `ouvert`, la suppression.
 *     Un dossier echu garde sa ligne jusqu'a la purge, et ne s'ouvre plus ;
 *   - chaque etape du parcours ne s'ecrit qu'une fois, sans detail.
 */
export async function verifierCandidatureComplete(db, connexion, adresse, secret) {
  assert.equal((await db.query('select current_database() nom')).rows[0].nom, 'cloison_audit_test')
  assert(['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(db.connection.stream.remoteAddress))
  assert(['127.0.0.1', 'localhost'].includes(new URL(adresse).hostname))
  await db.query("reset role; select set_config('request.jwt.claims','{}',false)")

  const signer = (claims) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(secret))
  const demander = async (jwt, chemin, methode = 'GET', corps) => {
    const r = await fetch(new URL(chemin, adresse), {
      method: methode,
      headers: {
        ...(corps === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
      },
      body: corps === undefined ? undefined : JSON.stringify(corps),
      signal: AbortSignal.timeout(5000),
    })
    return { status: r.status, corps: await r.json().catch(() => null) }
  }
  const appeler = (jwt, fonction, args = {}) => demander(jwt, `/rpc/${fonction}`, 'POST', args)
  const refuseParLesDroits = (reponse, quoi) => {
    assert([401, 403].includes(reponse.status), `${quoi} accessible : HTTP ${reponse.status}`)
    assert.equal(reponse.corps?.code, '42501', `${quoi} doit etre refuse par les droits SQL`)
  }
  const oui = { status: 200, corps: true }
  const non = { status: 200, corps: false }
  const rien = { status: 200, corps: null }

  const agences = []
  const comptes = []
  const dossiers = []
  const parcours = []
  let definition = null

  /** Une agence verifiee, et son administrateur en session a deux facteurs. */
  async function agence(nom, siren) {
    const id = randomUUID()
    const membre = randomUUID()
    const domaine = `${nom}-${id.replaceAll('-', '')}.invalid`
    await db.query('begin')
    try {
      await db.query(
        `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le)
         values($1,$2,$3,$4,'CPI recette','verifiee',now())`,
        [id, `Agence ${nom}`, domaine, siren],
      )
      await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
        membre,
        `admin@${domaine}`,
      ])
      await db.query(
        "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
        [id, membre],
      )
      await db.query('commit')
    } catch (erreur) {
      await db.query('rollback')
      throw erreur
    }
    agences.push(id)
    comptes.push(membre)
    return { id, membre, jeton: await signer({ role: 'authenticated', sub: membre, aal: 'aal2' }) }
  }
  /** Un dossier que l'agence vient d'ouvrir : ni garant, ni depot. */
  async function dossierNeuf(a) {
    const id = randomUUID()
    await db.query(
      "insert into dossiers(id,agence_id,email_locataire,loyer_cents) values($1,$2,'locataire@example.invalid',90000)",
      [id, a.id],
    )
    dossiers.push(id)
    // Le journal du parcours ne tient plus au dossier : son identifiant se
    // lit tant que le dossier existe, pour retirer ses lignes a la fin.
    parcours.push(
      (await db.query('select parcours from parcours_dossiers where dossier_id=$1', [id])).rows[0]
        .parcours,
    )
    return id
  }
  /** Le lien actif d'une partie du dossier, et le jeton qui le porte. */
  async function porteur(dossier, partie = 'locataire') {
    const claims = {
      role: 'porteur_lien',
      role_partie: partie,
      dossier_id: dossier,
      jti: randomUUID(),
    }
    await db.query(
      "insert into jetons_actifs(dossier_id,partie,jti,expire_le) values ($1,$2,$3,now()+interval '1 hour')",
      [dossier, partie, claims.jti],
    )
    return { claims, jeton: await signer(claims) }
  }
  const partager = (l, n, la_sorte = 'complet') =>
    appeler(l.jeton, 'partager_mon_dossierfacile', { le_scelle: scelle(n), la_sorte })
  const declarer = (l, l_organisme = 'visale', le_nom = null) =>
    appeler(l.jeton, 'declarer_ma_garantie', { l_organisme, le_nom })
  const ouvrir = (a, le_dossier) => appeler(a.jeton, 'ouvrir_dossierfacile', { le_dossier })
  const candidatures = (a, les_dossiers) =>
    appeler(a.jeton, 'candidatures_des_dossiers', { les_dossiers })
  /** Ce que le locataire lit de sa candidature. */
  const lire = async (l) => {
    const r = await appeler(l.jeton, 'ma_candidature')
    assert.equal(r.status, 200)
    return r.corps
  }
  /** Ce que la base retient de nos dossiers : un refus n'y change rien. */
  const traces = async () => ({
    liens: (
      await db.query(
        'select dossier_id,scelle,sorte,partage_le,ouvertures,ouvert_le from liens_dossierfacile where dossier_id=any($1::uuid[]) order by dossier_id',
        [dossiers],
      )
    ).rows,
    garanties: (
      await db.query(
        'select dossier_id,organisme,nom,declaree_le from garanties_declarees where dossier_id=any($1::uuid[]) order by dossier_id',
        [dossiers],
      )
    ).rows,
    dossiers: (
      await db.query(
        'select id,statut,email_garant,activite_rappel_le,revision_rappel from dossiers where id=any($1::uuid[]) order by id',
        [dossiers],
      )
    ).rows,
  })
  /** Ce qu'un dossier a pour garantie : un garant, une declaration, ou rien. */
  const situation = async (d) =>
    (
      await db.query(
        `select (select email_garant is not null from dossiers where id=$1) garant,
                (select count(*)::int from garanties_declarees where dossier_id=$1) declarations`,
        [d],
      )
    ).rows[0]
  const reste = async (d) =>
    (
      await db.query(
        `select (select count(*)::int from liens_dossierfacile where dossier_id=$1) liens,
                (select count(*)::int from garanties_declarees where dossier_id=$1) garanties`,
        [d],
      )
    ).rows[0]

  try {
    const A = await agence('candidature', '455555555')
    const B = await agence('riveraine', '566666666')

    // 1. Les droits, vus par HTTP. Le dossier temoin porte un lien et une
    //    declaration : chaque appel a des arguments valides, et, ouvert par
    //    erreur, il les changerait. Le releve final le dirait.
    const temoin = await dossierNeuf(A)
    const vide = await dossierNeuf(A)
    const T = await porteur(temoin)
    assert.deepEqual(await partager(T, 0), oui)
    assert.deepEqual(await declarer(T), oui)
    const POUR_LE_LOCATAIRE = {
      ma_candidature: {},
      partager_mon_dossierfacile: { le_scelle: scelle(9), la_sorte: 'synthese' },
      retirer_mon_dossierfacile: {},
      declarer_ma_garantie: { l_organisme: 'autre', le_nom: 'Organisme de recette' },
      retirer_ma_garantie: {},
    }
    assert.deepEqual(Object.keys(POUR_LE_LOCATAIRE), Object.keys(RIEN_AU_PORTEUR))
    const POUR_L_AGENCE = {
      candidatures_des_dossiers: { les_dossiers: [temoin] },
      dossiers_a_garantie_declaree: {},
      ouvrir_dossierfacile: { le_dossier: temoin },
    }
    assert.deepEqual(Object.keys(POUR_L_AGENCE), Object.keys(RIEN_A_LA_SESSION))
    const INTERNES = {
      dossierfacile_partageable: { le_dossier: temoin },
      garantie_declarable: { le_dossier: temoin },
      candidature_modifiee: { le_dossier: temoin },
    }
    const SUR_LES_TABLES = {
      liens_dossierfacile: {
        ligne: { dossier_id: vide, scelle: scelle(9), sorte: 'synthese' },
        filtre: `dossier_id=eq.${temoin}`,
        retouche: { sorte: 'synthese' },
      },
      garanties_declarees: {
        ligne: { dossier_id: vide, organisme: 'visale' },
        filtre: `dossier_id=eq.${temoin}`,
        retouche: { organisme: 'autre', nom: 'Organisme de recette' },
      },
    }
    const identites = {
      anonyme: null,
      anon: await signer({ role: 'anon' }),
      porteur_lien: T.jeton,
      // Le jeton actif du locataire, sous le role du depot : seul le role change.
      depot_piece: await signer({ ...T.claims, role: 'depot_piece' }),
      service_role: await signer({ role: 'service_role' }),
      archive_signature: await signer({ role: 'archive_signature' }),
      porteur_acte: await signer({ role: 'porteur_acte', acces_acte: randomUUID() }),
      agence: A.jeton,
      serveur: await signer({ role: 'serveur' }),
    }
    const avant = await traces()
    assert.deepEqual([avant.liens.length, avant.garanties.length, avant.dossiers.length], [1, 1, 2])
    let refus = 0
    for (const [role, jwt] of Object.entries(identites)) {
      const essais = Object.entries(INTERNES).map(([f, args]) => [f, `/rpc/${f}`, 'POST', args])
      if (role !== 'porteur_lien')
        for (const [f, args] of Object.entries(POUR_LE_LOCATAIRE))
          essais.push([f, `/rpc/${f}`, 'POST', args])
      if (role !== 'agence')
        for (const [f, args] of Object.entries(POUR_L_AGENCE))
          essais.push([f, `/rpc/${f}`, 'POST', args])
      for (const table of TABLES) {
        const t = SUR_LES_TABLES[table]
        essais.push(
          [`lire ${table}`, `/${table}?select=*&limit=1`],
          [`ecrire ${table}`, `/${table}`, 'POST', t.ligne],
          [`modifier ${table}`, `/${table}?${t.filtre}`, 'PATCH', t.retouche],
          [`effacer ${table}`, `/${table}?${t.filtre}`, 'DELETE'],
        )
      }
      for (const [quoi, chemin, methode, corps] of essais) {
        refuseParLesDroits(await demander(jwt, chemin, methode, corps), `${quoi} sous ${role}`)
        refus++
      }
      // Une fonction de declencheur ne s'appelle pas : PostgREST ne la sert pas.
      for (const f of ['nettoyer_candidature', 'suivre_parcours_candidature']) {
        const r = await appeler(jwt, f)
        assert(
          (r.status === 404 && r.corps?.code === 'PGRST202') ||
            ([401, 403].includes(r.status) && r.corps?.code === '42501'),
          `${f} sous ${role} : HTTP ${r.status} ${r.corps?.code}`,
        )
        refus++
      }
    }
    // Une session d'agence sans second facteur, d'un compte sans agence ou
    // d'une autre agence appelle les trois fonctions : elle ne recoit rien du
    // dossier, et son ouverture ne compte pas.
    const sansLeDossier = {
      'sans second facteur': await signer({ role: 'authenticated', sub: A.membre, aal: 'aal1' }),
      'sans agence': await signer({ role: 'authenticated', sub: randomUUID(), aal: 'aal2' }),
      'd une autre agence': B.jeton,
    }
    for (const [qui, jwt] of Object.entries(sansLeDossier))
      for (const [f, args] of Object.entries(POUR_L_AGENCE))
        assert.deepEqual(
          await appeler(jwt, f, args),
          { status: 200, corps: RIEN_A_LA_SESSION[f] },
          `${f} ${qui}`,
        )
    // Un porteur de lien qui n'est pas le locataire du dossier appelle les
    // cinq fonctions : le garant du meme dossier, un lien revoque, un dossier
    // qui n'existe pas. Il ne lit rien, et n'ecrit rien.
    const sansLaPartie = {
      'du garant': (await porteur(temoin, 'garant')).jeton,
      'd un lien revoque': await signer({ ...T.claims, jti: randomUUID() }),
      'd un dossier inconnu': await signer({ ...T.claims, dossier_id: randomUUID() }),
    }
    for (const [qui, jwt] of Object.entries(sansLaPartie))
      for (const [f, args] of Object.entries(POUR_LE_LOCATAIRE))
        assert.deepEqual(
          await appeler(jwt, f, args),
          { status: 200, corps: RIEN_AU_PORTEUR[f] },
          `${f} ${qui}`,
        )
    assert.deepEqual(await traces(), avant, 'Un appel refuse a ecrit dans la candidature')
    console.log(
      `OK : candidature fermee via HTTP, ${refus} refus sous neuf identites, rien sans l agence du dossier ni sans son locataire`,
    )

    // 2. Ce que le locataire ecrit et relit, par les appels de l'application.
    const d1 = await dossierNeuf(A)
    const L1 = await porteur(d1)
    assert.deepEqual(await lire(L1), {
      partageable: true,
      declarable: true,
      dossierfacile: null,
      garantie: null,
    })
    // La base ne recoit qu'un scelle : un lien en clair n'en a pas la forme.
    for (const [quoi, args] of [
      [
        'un lien en clair',
        {
          le_scelle: `https://locataire.dossierfacile.logement.gouv.fr/file/${randomUUID()}`,
          la_sorte: 'complet',
        },
      ],
      ['un scelle trop court', { le_scelle: 'QUJD'.repeat(14), la_sorte: 'complet' }],
      ['un scelle trop long', { le_scelle: 'QUJD'.repeat(151), la_sorte: 'complet' }],
      ['une sorte inconnue', { le_scelle: scelle(1), la_sorte: 'partiel' }],
      ['une sorte absente', { le_scelle: scelle(1), la_sorte: null }],
      ['un scelle absent', { le_scelle: null, la_sorte: 'complet' }],
    ])
      assert.deepEqual(await appeler(L1.jeton, 'partager_mon_dossierfacile', args), non, quoi)
    assert.equal((await lire(L1)).dossierfacile, null)
    const activite = async (d) =>
      (
        await db.query(
          'select activite_rappel_le::text quand,revision_rappel::text revision from dossiers where id=$1',
          [d],
        )
      ).rows[0]
    const avantPartage = await activite(d1)
    assert.deepEqual(await partager(L1, 1), oui)
    // Partager est une activite du dossier : les relances repartent de la.
    const apresPartage = await activite(d1)
    assert.notEqual(apresPartage.revision, avantPartage.revision)
    assert.notEqual(apresPartage.quand, avantPartage.quand)
    const partage = await lire(L1)
    assert.deepEqual(Object.keys(partage).sort(), [
      'declarable',
      'dossierfacile',
      'garantie',
      'partageable',
    ])
    assert.deepEqual(Object.keys(partage.dossierfacile).sort(), [
      'ouvert_le',
      'ouvertures',
      'partage_le',
      'sorte',
    ])
    assert.match(partage.dossierfacile.partage_le, INSTANT)
    assert(Number.isFinite(Date.parse(partage.dossierfacile.partage_le)))
    assert.deepEqual(
      { ...partage, dossierfacile: { ...partage.dossierfacile, partage_le: null } },
      {
        partageable: true,
        declarable: true,
        dossierfacile: { sorte: 'complet', partage_le: null, ouvertures: 0, ouvert_le: null },
        garantie: null,
      },
    )
    // Le locataire ne relit jamais son lien, meme scelle.
    assert(!JSON.stringify(partage).includes(scelle(1)))

    for (const [quoi, organisme, nom] of [
      ['un autre organisme sans nom', 'autre', null],
      ['un nom d une seule lettre', 'autre', ' x '],
      ['un nom de plus de soixante caracteres', 'autre', 'x'.repeat(61)],
      ['un nom sur deux lignes', 'autre', 'Deux\nlignes'],
      ['un organisme inconnu', 'caution', null],
      ['un organisme absent', null, null],
    ])
      assert.deepEqual(await declarer(L1, organisme, nom), non, quoi)
    assert.equal((await lire(L1)).garantie, null)
    // Le nom arrive debarrasse de ses espaces de bord.
    assert.deepEqual(await declarer(L1, 'autre', '  Organisme de recette  '), oui)
    const nommee = (await lire(L1)).garantie
    assert.deepEqual(Object.keys(nommee).sort(), ['declaree_le', 'nom', 'organisme'])
    assert.match(nommee.declaree_le, INSTANT)
    assert.deepEqual([nommee.organisme, nommee.nom], ['autre', 'Organisme de recette'])
    // Visale se nomme toute seule : un nom joint ne se garde pas.
    assert.deepEqual(await declarer(L1, 'visale', 'Ignore'), oui)
    const corrigee = (await lire(L1)).garantie
    assert.deepEqual([corrigee.organisme, corrigee.nom], ['visale', null])
    assert(Date.parse(corrigee.declaree_le) >= Date.parse(nommee.declaree_le))
    // Sans le second argument : sa valeur par defaut, la meme declaration.
    assert.deepEqual(
      await appeler(L1.jeton, 'declarer_ma_garantie', { l_organisme: 'visale' }),
      oui,
    )
    const candidat = await lire(L1)
    assert.deepEqual(
      [candidat.partageable, candidat.declarable, candidat.garantie.organisme],
      [true, true, 'visale'],
    )
    console.log(
      'OK : lien et declaration ecrits et relus par HTTP, formes refusees sans ecriture, jamais le lien',
    )

    // 3. Ce que l'agence lit, par les appels de l'application.
    const d2 = await dossierNeuf(A)
    const L2 = await porteur(d2)
    assert.deepEqual(await partager(L2, 2, 'synthese'), oui)
    const dB = await dossierNeuf(B)
    const LB = await porteur(dB)
    assert.deepEqual(await partager(LB, 3), oui)
    assert.deepEqual(await declarer(LB, 'autre', 'Organisme voisin'), oui)
    // Demandes dans le desordre, avec un dossier sans candidature, celui de
    // la voisine et un identifiant inconnu : une ligne par dossier de
    // l'agence qui a un lien ou une declaration, dans l'ordre des dossiers.
    const lues = await candidatures(A, [d2, d1, vide, dB, randomUUID()])
    assert.equal(lues.status, 200)
    assert.deepEqual(
      lues.corps.map((l) => l.dossier_id),
      [d1, d2].sort(),
    )
    for (const l of lues.corps) assert.deepEqual(Object.keys(l).sort(), CLES_LIGNE)
    const ligne = (corps, d) => corps.find((l) => l.dossier_id === d)
    const l1 = ligne(lues.corps, d1)
    for (const instant of [l1.declaree_le, l1.partage_le]) {
      assert.match(instant, INSTANT)
      assert(Number.isFinite(Date.parse(instant)))
    }
    assert.deepEqual(
      { ...l1, declaree_le: null, partage_le: null },
      {
        dossier_id: d1,
        organisme: 'visale',
        nom: null,
        declaree_le: null,
        sorte: 'complet',
        partage_le: null,
        ouvertures: 0,
        ouvert_le: null,
      },
    )
    const l2 = ligne(lues.corps, d2)
    assert.match(l2.partage_le, INSTANT)
    assert.deepEqual(
      { ...l2, partage_le: null },
      {
        dossier_id: d2,
        organisme: null,
        nom: null,
        declaree_le: null,
        sorte: 'synthese',
        partage_le: null,
        ouvertures: 0,
        ouvert_le: null,
      },
    )
    // Jamais le lien dans cette lecture, meme scelle.
    for (const n of [0, 1, 2, 3]) assert(!JSON.stringify(lues.corps).includes(scelle(n)))
    // De une a deux cents demandes : rien pour aucune, rien pour une de trop.
    assert.deepEqual(await candidatures(A, []), { status: 200, corps: [] })
    const deuxCents = [...Array.from({ length: 199 }, () => randomUUID()), d1]
    assert.deepEqual(
      (await candidatures(A, deuxCents)).corps.map((l) => l.dossier_id),
      [d1],
    )
    assert.deepEqual(await candidatures(A, [...deuxCents, d2]), { status: 200, corps: [] })
    // Chacune ses dossiers : la voisine ne lit que le sien.
    const voisine = await candidatures(B, [d1, d2, dB])
    assert.deepEqual(
      voisine.corps.map((l) => [l.dossier_id, l.organisme, l.nom, l.sorte]),
      [[dB, 'autre', 'Organisme voisin', 'complet']],
    )
    // Les dossiers a garantie declaree : une liste d'identifiants, de la
    // declaration la plus recente a la plus ancienne.
    assert.deepEqual(await appeler(A.jeton, 'dossiers_a_garantie_declaree'), {
      status: 200,
      corps: [d1, temoin],
    })
    assert.deepEqual(await appeler(B.jeton, 'dossiers_a_garantie_declaree'), {
      status: 200,
      corps: [dB],
    })

    // L'ouverture rend le scelle tel qu'il a ete confie, et se compte.
    const avantOuverture = await activite(d1)
    assert.deepEqual(await ouvrir(A, d1), { status: 200, corps: scelle(1) })
    for (const [quoi, a, d] of [
      ['le dossier d une autre agence', B, d1],
      ['le dossier de la voisine', A, dB],
      ['un dossier sans lien', A, vide],
      ['un dossier inconnu', A, randomUUID()],
    ])
      assert.deepEqual(await ouvrir(a, d), rien, quoi)
    const ouvert = (await lire(L1)).dossierfacile
    assert.equal(ouvert.ouvertures, 1)
    assert.match(ouvert.ouvert_le, INSTANT)
    const relu = ligne((await candidatures(A, [d1])).corps, d1)
    assert.equal(relu.ouvertures, 1)
    // Le locataire et l'agence lisent le meme instant.
    assert.equal(Date.parse(relu.ouvert_le), Date.parse(ouvert.ouvert_le))
    assert(Date.parse(ouvert.ouvert_le) >= Date.parse(ouvert.partage_le))
    // Une ouverture n'est pas une activite du dossier, comme toute consultation.
    assert.deepEqual(await activite(d1), avantOuverture)
    assert.equal((await lire(LB)).dossierfacile.ouvertures, 0)
    console.log(
      'OK : candidatures lues par HTTP, cles et instants attendus par l application, ouverture comptee pour la seule agence du dossier',
    )

    // 4. Huit ouvertures arrivent ensemble par HTTP : chacune rend le lien,
    //    et aucune ne se perd dans le compte.
    const ensemble = await Promise.all(Array.from({ length: 8 }, () => ouvrir(A, d2)))
    for (const r of ensemble) assert.deepEqual(r, { status: 200, corps: scelle(2) })
    assert.equal((await lire(L2)).dossierfacile.ouvertures, 8)
    // Un lien remplace n'a encore ete ouvert par personne.
    assert.deepEqual(await partager(L2, 4), oui)
    assert.deepEqual(
      { ...(await lire(L2)).dossierfacile, partage_le: null },
      { sorte: 'complet', partage_le: null, ouvertures: 0, ouvert_le: null },
    )
    assert.deepEqual(await ouvrir(A, d2), { status: 200, corps: scelle(4) })
    assert.equal((await lire(L2)).dossierfacile.ouvertures, 1)
    // Ce que le locataire a donne, il le reprend : une fois.
    assert.deepEqual(await appeler(L2.jeton, 'retirer_mon_dossierfacile'), oui)
    assert.deepEqual(await appeler(L2.jeton, 'retirer_mon_dossierfacile'), non)
    assert.deepEqual(await ouvrir(A, d2), rien)
    assert.deepEqual(await candidatures(A, [d2]), { status: 200, corps: [] })
    assert.equal((await lire(L2)).dossierfacile, null)
    assert.deepEqual(await appeler(L1.jeton, 'retirer_ma_garantie'), oui)
    assert.deepEqual(await appeler(L1.jeton, 'retirer_ma_garantie'), non)
    assert.deepEqual((await appeler(A.jeton, 'dossiers_a_garantie_declaree')).corps, [temoin])
    // Un second partage, une seconde declaration : le parcours n'en compte qu'un.
    assert.deepEqual(await partager(L2, 5, 'synthese'), oui)
    assert.deepEqual(await declarer(L1), oui)
    console.log(
      'OK : huit ouvertures simultanees comptees huit, lien remplace remis a zero, retraits effectifs une fois',
    )

    // 5. Un garant, ou une garantie declaree : jamais les deux. Le locataire
    //    declare et designe au meme instant, par HTTP, depuis deux onglets.
    let declareesDAbord = 0
    for (let tour = 0; tour < 6; tour++) {
      const d = await dossierNeuf(A)
      const l = await porteur(d)
      const [declaration, designation] = await Promise.all([
        declarer(l),
        appeler(l.jeton, 'designer_garant_avec_lien', { courriel: 'garant@example.invalid' }),
      ])
      assert.equal(designation.status, 200, `Designation refusee : ${designation.corps?.message}`)
      assert.equal(designation.corps.length, 1)
      assert.equal(declaration.status, 200)
      assert.equal(typeof declaration.corps, 'boolean')
      if (declaration.corps) declareesDAbord++
      // Quel que soit l'ordre : le garant est designe, et la declaration n'est plus.
      assert.deepEqual(
        await situation(d),
        { garant: true, declarations: 0 },
        `Un garant et une garantie declaree, tour ${tour}`,
      )
      assert.deepEqual(await declarer(l), non, 'Une garantie se declare a cote d un garant')
    }

    // Sous concurrence reelle, sur deux connexions, chaque geste dans sa
    // transaction : le premier tient le dossier, le second l'attend.
    definition = (
      await db.query(
        "select pg_get_functiondef('public.declarer_ma_garantie(text,text)'::regprocedure) texte",
      )
    ).rows[0].texte
    const verrou = /\n\s*perform 1 from public\.dossiers d where d\.id = le_dossier for update;/
    assert.match(definition, verrou)
    async function course(ordre) {
      const d = await dossierNeuf(A)
      const l = await porteur(d)
      const clients = [0, 1].map(
        () => new Client({ connectionString: connexion, connectionTimeoutMillis: 2000 }),
      )
      const connectes = new Set()
      try {
        for (const c of clients) {
          await c.connect()
          connectes.add(c)
          await c.query("begin; set local role porteur_lien; set local statement_timeout='5s'")
          await c.query("select set_config('request.jwt.claims',$1,true)", [
            JSON.stringify(l.claims),
          ])
        }
        const gestes = {
          garant: (c) =>
            c
              .query(
                "select count(*)::int n from designer_garant_avec_lien('garant@example.invalid')",
              )
              .then((r) => r.rows[0].n === 1),
          garantie: (c) =>
            c.query("select declarer_ma_garantie('visale', null) r").then((r) => r.rows[0].r),
        }
        const [premier, second] =
          ordre === 'garant' ? ['garant', 'garantie'] : ['garantie', 'garant']
        const un = await gestes[premier](clients[0])
        // La premiere transaction reste ouverte : la seconde doit attendre.
        const suite = gestes[second](clients[1])
        const etat = await Promise.race([
          suite.then(() => 'rendue'),
          new Promise((r) => setTimeout(() => r('attend'), 400)),
        ])
        await clients[0].query('commit')
        const deux = await suite
        await clients[1].query('commit')
        return { etat, premier: un, second: deux, ...(await situation(d)) }
      } finally {
        await Promise.all(
          clients.map(async (c) => {
            try {
              if (connectes.has(c)) await c.query('rollback')
            } catch {
              /* Connexion non ouverte ou deja fermee. */
            } finally {
              await c.end()
            }
          }),
        )
      }
    }
    // Le garant d'abord : la declaration attend, puis constate le garant.
    const garantDAbord = {
      etat: 'attend',
      premier: true,
      second: false,
      garant: true,
      declarations: 0,
    }
    assert.deepEqual(await course('garant'), garantDAbord, 'Declaree a cote d un garant')
    // La declaration d'abord : la designation attend, puis l'efface.
    assert.deepEqual(
      await course('garantie'),
      { etat: 'attend', premier: true, second: true, garant: true, declarations: 0 },
      'Une declaration survit a la designation du garant',
    )
    try {
      await db.query(definition.replace(verrou, ''))
      // Sans le verrou, la declaration juge le dossier avant que la
      // designation soit validee, puis s'inscrit a cote du garant. Qu'elle
      // attende ou non en chemin n'y change rien.
      const { etat: _etat, ...sabotee } = await course('garant')
      assert.deepEqual(sabotee, { premier: true, second: true, garant: true, declarations: 1 })
    } finally {
      await db.query(definition)
    }
    assert.deepEqual(await course('garant'), garantDAbord, 'Verrou de la declaration non restaure')
    console.log(
      `OK : un garant ou une garantie declaree, jamais les deux, par HTTP (${declareesDAbord} declarations sur 6 arrivees les premieres) et sur deux connexions dans les deux ordres, avec contre-preuve restauree`,
    )

    // 6. Chaque etape du parcours ne s'ecrit qu'une fois, et sans detail :
    //    ni l'organisme, ni la sorte du lien.
    const etapes = async (d) =>
      (
        await db.query(
          `select j.etape,j.detail from journal_parcours j
             join parcours_dossiers p on p.parcours=j.parcours
            where p.dossier_id=$1 order by j.id`,
          [d],
        )
      ).rows.map((l) => [l.etape, l.detail])
    // d1 : un partage, quatre declarations dont une apres un retrait.
    assert.deepEqual((await etapes(d1)).slice(1), [
      ['dossier_locataire_partage', null],
      ['garantie_declaree', null],
    ])
    // d2 : un partage, un remplacement, un retrait, un second partage.
    assert.deepEqual((await etapes(d2)).slice(1), [['dossier_locataire_partage', null]])
    assert.deepEqual(
      (await etapes(vide)).map(([etape]) => etape),
      ['cree'],
    )
    console.log(
      'OK : garantie declaree et dossier partage inscrits une fois au parcours, sans detail',
    )

    // 7. Ce qui efface le lien et la declaration, dans la transaction qui
    //    change le dossier.
    assert.deepEqual(await reste(temoin), { liens: 1, garanties: 1 })
    // L'agence clot le dossier, par son appel : tout part, et le lien du
    // locataire ne vaut plus.
    const { reference } = (await db.query('select reference from dossiers where id=$1', [temoin]))
      .rows[0]
    const cloture = await appeler(A.jeton, 'clore_dossier', {
      le_dossier: temoin,
      la_reference: reference,
    })
    assert.equal(cloture.status, 200)
    assert.equal(cloture.corps?.reference, reference)
    assert.deepEqual(await reste(temoin), { liens: 0, garanties: 0 })
    assert.equal(await lire(T), null)
    assert.deepEqual(await partager(T, 6), non)
    assert.deepEqual(await ouvrir(A, temoin), rien)
    // Le dossier change d'agence : la nouvelle n'herite ni du lien, ni de la
    // declaration. Le locataire les redonne s'il le veut.
    assert.deepEqual(await reste(d1), { liens: 1, garanties: 1 })
    await db.query('update dossiers set agence_id=$2 where id=$1', [d1, B.id])
    assert.deepEqual(await reste(d1), { liens: 0, garanties: 0 })
    for (const a of [A, B]) {
      assert.deepEqual(await ouvrir(a, d1), rien)
      assert.deepEqual(await candidatures(a, [d1]), { status: 200, corps: [] })
    }
    assert.deepEqual(await lire(L1), {
      partageable: true,
      declarable: true,
      dossierfacile: null,
      garantie: null,
    })
    // Le dossier quitte `ouvert` : la declaration part, le lien reste, avec
    // son compte d'ouvertures.
    assert.deepEqual(await declarer(L2), oui)
    assert.deepEqual(await ouvrir(A, d2), { status: 200, corps: scelle(5) })
    await db.query("update dossiers set statut='depot_en_cours' where id=$1", [d2])
    assert.deepEqual(await reste(d2), { liens: 1, garanties: 0 })
    const enDepot = await lire(L2)
    assert.deepEqual(
      [enDepot.partageable, enDepot.declarable, enDepot.garantie, enDepot.dossierfacile.ouvertures],
      [true, false, null, 1],
    )
    assert.deepEqual(await declarer(L2), non)
    // Un refus : le lien part, et ne se partage plus.
    const refuse = await dossierNeuf(A)
    const LR = await porteur(refuse)
    await db.query(
      "update dossiers set statut='transmis',email_garant='garant@example.invalid' where id=$1",
      [refuse],
    )
    assert.deepEqual(await partager(LR, 7), oui)
    assert.deepEqual(await ouvrir(A, refuse), { status: 200, corps: scelle(7) })
    await db.query("update dossiers set statut='refuse' where id=$1", [refuse])
    assert.deepEqual(await reste(refuse), { liens: 0, garanties: 0 })
    assert.deepEqual(await lire(LR), {
      partageable: false,
      declarable: false,
      dossierfacile: null,
      garantie: null,
    })
    assert.deepEqual(await partager(LR, 7), non)
    assert.deepEqual(await ouvrir(A, refuse), rien)
    // Un dossier echu garde sa ligne jusqu'a la purge, mais ne s'ouvre plus
    // et ne se lit plus : ni par l'agence, ni par le locataire.
    const echu = await dossierNeuf(A)
    const LE = await porteur(echu)
    assert.deepEqual(await partager(LE, 8), oui)
    assert.deepEqual(await declarer(LE), oui)
    await db.query(
      "update dossiers set cree_le=now()-interval '2 months',expire_le=now()-interval '1 second' where id=$1",
      [echu],
    )
    assert.deepEqual(await reste(echu), { liens: 1, garanties: 1 })
    assert.deepEqual(await ouvrir(A, echu), rien)
    assert.deepEqual(await candidatures(A, [echu]), { status: 200, corps: [] })
    assert(!(await appeler(A.jeton, 'dossiers_a_garantie_declaree')).corps.includes(echu))
    assert.equal(await lire(LE), null)
    for (const f of ['retirer_mon_dossierfacile', 'retirer_ma_garantie'])
      assert.deepEqual(await appeler(LE.jeton, f), non, f)
    assert.equal(
      (await db.query('select ouvertures from liens_dossierfacile where dossier_id=$1', [echu]))
        .rows[0].ouvertures,
      0,
    )
    // La suppression du dossier emporte le reste.
    await db.query('delete from dossiers where id=$1', [echu])
    assert.deepEqual(await reste(echu), { liens: 0, garanties: 0 })
    console.log(
      'OK : lien et declaration effaces par la cloture, le changement d agence, le refus et la suppression, dossier echu ferme',
    )
  } finally {
    await db.query('reset role')
    if (definition) await db.query(definition)
    await db.query('delete from dossiers where id=any($1::uuid[])', [dossiers])
    await db.query('delete from journal_parcours where parcours=any($1::uuid[])', [parcours])
    await db.query('delete from agences where id=any($1::uuid[])', [agences])
    await db.query('delete from auth.users where id=any($1::uuid[])', [comptes])
  }
}
