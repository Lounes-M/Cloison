import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { SignJWT } from 'jose'

const COMPTEURS = [
  'crees',
  'origine_agence',
  'origine_candidature',
  'origine_fiche',
  'origine_domaine',
  'garants_designes',
  'payes',
  'premiers_depots',
  'complets',
  'garants_insuffisants',
  'complements',
  'pris',
  'refuses',
  'clos',
  'actes_prepares',
  'actes_refuses',
  'actes_valides',
  'actes_signes',
  'actes_regles',
  'purges_sans_issue',
  'en_cours',
  // La candidature complete (0112).
  'garanties_declarees',
  'dossiers_locataire_partages',
  // L'invitation de l'agence (0114).
  'origine_invitation',
  'agences_invitees',
  'bailleurs_particuliers',
  // Candidater ailleurs (0115).
  'candidatures_ailleurs',
  'dossiers_presentes',
  'presentations_refusees',
]

/**
 * La mesure du parcours (0109), sur PostgreSQL et PostgREST reels : ce que
 * PGlite ne peut pas montrer.
 *
 *   - le journal, sa correspondance et les fonctions internes se refusent par
 *     HTTP a chaque role qui se presente avec un vrai jeton, exploitant
 *     compris ;
 *   - la lecture ne s'ouvre qu'a l'exploitant en session aal2. PostgREST
 *     l'execute dans une transaction en lecture seule : elle n'ecrit donc
 *     rien, et l'export, lui, laisse sa ligne au journal d'exploitation ;
 *   - une decision prise par l'agence a travers PostgREST inscrit son etape ;
 *   - deux depots simultanes sur deux connexions n'inscrivent qu'un premier
 *     depot, sans erreur ni interblocage. Une contre-preuve retire l'index
 *     d'unicite, constate le doublon, puis le remet ;
 *   - une candidature venue d'un QR code (0110) se compte a part, par les deux
 *     portes, a travers PostgREST. L'appel d'avant la migration trouve
 *     toujours sa fonction, et un argument que la base ne connait pas recoit
 *     la reponse sur laquelle l'application se replie. Une contre-preuve
 *     neutralise la marque dans la fonction, constate l'ecart, puis la remet.
 */
export async function verifierMesureParcours(db, connexion, adresse, secret) {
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
  // Deux refus portent le meme code : celui des droits SQL, et celui que la
  // console prononce elle-meme. Le message dit lequel a parle.
  const RESERVEE = 'Console reservee a l exploitant.'
  const refuse = (reponse, quoi, parLaConsole = false) => {
    assert([401, 403].includes(reponse.status), `${quoi} accessible : HTTP ${reponse.status}`)
    assert.equal(reponse.corps?.code, '42501', `${quoi} doit etre refuse`)
    assert.equal(
      reponse.corps.message === RESERVEE,
      parLaConsole,
      `${quoi} : refus attendu ${parLaConsole ? 'de la console' : 'des droits SQL'}, recu « ${reponse.corps.message} »`,
    )
  }

  const agence = randomUUID()
  const admin = randomUUID()
  const exploitant = randomUUID()
  const domaine = `mesure-${agence.replaceAll('-', '')}.invalid`
  const dossiers = []
  const parcours = []
  let definitionIndex = null
  let definitionCandidature = null

  /** Un dossier, le lien de son garant et deux objets reserves, prets a etre inscrits. */
  async function fixture(avecAgence) {
    const f = {
      id: randomUUID(),
      jti: randomUUID(),
      chemins: [randomUUID(), randomUUID()],
    }
    f.chemins = f.chemins.map((nom) => `${f.id}/${nom}`)
    dossiers.push(f.id)
    await db.query(
      "insert into dossiers(id,email_locataire,agence_id) values ($1,'mesure@example.invalid',$2)",
      [f.id, avecAgence ? agence : null],
    )
    f.parcours = (
      await db.query('select parcours from parcours_dossiers where dossier_id=$1', [f.id])
    ).rows[0].parcours
    parcours.push(f.parcours)
    await db.query(
      "insert into jetons_actifs(dossier_id,partie,jti,expire_le) values ($1,'garant',$2,now()+interval '1 hour')",
      [f.id, f.jti],
    )
    for (const chemin of f.chemins) {
      await db.query('insert into reservations_depot(chemin,dossier_id) values ($1,$2)', [
        chemin,
        f.id,
      ])
      await db.query("insert into storage.objects(bucket_id,name) values ('pieces',$1)", [chemin])
    }
    return f
  }
  const etapes = async (f) =>
    (
      await db.query('select etape from journal_parcours where parcours=$1 order by id', [
        f.parcours,
      ])
    ).rows.map((l) => l.etape)

  /**
   * Deux pieces du meme dossier, inscrites ensemble sur deux connexions, sous le
   * role qui les ecrit. La premiere transaction reste ouverte pendant que la
   * seconde arrive.
   */
  async function course(f) {
    const clients = [0, 1].map(
      () => new Client({ connectionString: connexion, connectionTimeoutMillis: 2000 }),
    )
    const connectes = new Set()
    try {
      for (const c of clients) {
        await c.connect()
        connectes.add(c)
        await c.query('begin')
        await c.query("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({
            role: 'depot_piece',
            role_partie: 'garant',
            dossier_id: f.id,
            jti: f.jti,
          }),
        ])
        await c.query("set local role depot_piece; set local statement_timeout='5s'")
      }
      const inscrire = (c, rang) =>
        c.query(
          "insert into pieces(dossier_id,type,chemin,taille_octets,type_reel) values ($1,$2,$3,100,'application/pdf')",
          [f.id, ['bulletin_paie', 'avis_imposition'][rang], f.chemins[rang]],
        )
      await inscrire(clients[0], 0)
      const seconde = inscrire(clients[1], 1).then(
        () => null,
        (erreur) => erreur,
      )
      const etat = await Promise.race([
        seconde.then(() => 'rendue'),
        new Promise((r) => setTimeout(() => r('attend'), 400)),
      ])
      await clients[0].query('commit')
      const erreur = await seconde
      assert.equal(erreur, null, `Le second depot echoue : ${erreur?.code} ${erreur?.message}`)
      await clients[1].query('commit')
      return {
        etat,
        pieces: (await db.query('select count(*)::int n from pieces where dossier_id=$1', [f.id]))
          .rows[0].n,
        premiersDepots: (await etapes(f)).filter((e) => e === 'premier_depot').length,
      }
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

  try {
    await db.query('begin')
    try {
      await db.query(
        `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le)
         values($1,'Agence de mesure',$2,'123456789','CPI recette','verifiee',now())`,
        [agence, domaine],
      )
      await db.query(
        'insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now()),($3,$4,now())',
        [admin, `admin@${domaine}`, exploitant, `exploitant-${exploitant}@cloison.invalid`],
      )
      await db.query(
        "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
        [agence, admin],
      )
      await db.query('insert into exploitants(utilisateur_id) values($1)', [exploitant])
      await db.query('commit')
    } catch (erreur) {
      await db.query('rollback')
      throw erreur
    }
    const premier = await fixture(true)
    assert.deepEqual(await etapes(premier), ['cree'])
    const lienLocataire = randomUUID()
    await db.query(
      "insert into jetons_actifs(dossier_id,partie,jti,expire_le) values ($1,'locataire',$2,now()+interval '1 hour')",
      [premier.id, lienLocataire],
    )

    // 1. Les refus, par HTTP, role par role. L'exploitant lui-meme ne lit pas
    //    les tables : il n'a que ses deux fonctions de console.
    const jetonAgence = await signer({ role: 'authenticated', sub: admin, aal: 'aal2' })
    const jetonExploitant = await signer({ role: 'authenticated', sub: exploitant, aal: 'aal2' })
    const sansConsole = {
      anonyme: null,
      anon: await signer({ role: 'anon' }),
      porteur_lien: await signer({
        role: 'porteur_lien',
        role_partie: 'locataire',
        dossier_id: premier.id,
        jti: lienLocataire,
      }),
      depot_piece: await signer({
        role: 'depot_piece',
        role_partie: 'garant',
        dossier_id: premier.id,
        jti: premier.jti,
      }),
      serveur: await signer({ role: 'serveur' }),
      service_role: await signer({ role: 'service_role' }),
      archive_signature: await signer({ role: 'archive_signature' }),
      porteur_acte: await signer({ role: 'porteur_acte', acces_acte: randomUUID() }),
    }
    const heure = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000).toISOString()
    const ligneForgee = { parcours: premier.parcours, etape: 'pris', agence_id: agence, heure }
    let refus = 0
    for (const [role, jwt] of Object.entries({
      ...sansConsole,
      agence: jetonAgence,
      exploitant: jetonExploitant,
    })) {
      const essais = [
        ['lire journal_parcours', '/journal_parcours?select=*&limit=1'],
        ['lire parcours_dossiers', '/parcours_dossiers?select=*&limit=1'],
        ['ecrire journal_parcours', '/journal_parcours', 'POST', ligneForgee],
        [
          'modifier journal_parcours',
          `/journal_parcours?parcours=eq.${premier.parcours}`,
          'PATCH',
          { etape: 'pris' },
        ],
        ['effacer journal_parcours', `/journal_parcours?parcours=eq.${premier.parcours}`, 'DELETE'],
        [
          'ecrire parcours_dossiers',
          '/parcours_dossiers',
          'POST',
          { dossier_id: premier.id, parcours: randomUUID() },
        ],
        ['effacer parcours_dossiers', `/parcours_dossiers?dossier_id=eq.${premier.id}`, 'DELETE'],
        [
          'inscrire_etape_parcours',
          '/rpc/inscrire_etape_parcours',
          'POST',
          { le_dossier: premier.id, l_etape: 'pris' },
        ],
        ['pilote_regroupements', '/rpc/pilote_regroupements', 'POST', { les_semaines: 12 }],
        ['heures_entre', '/rpc/heures_entre', 'POST', { debut: heure, fin: heure }],
      ]
      // La console : fermee a tout autre role par les droits SQL, et a un
      // compte qui n'est pas exploitant par la fonction elle-meme.
      if (role !== 'exploitant')
        essais.push(
          ['exploitation_pilote', '/rpc/exploitation_pilote', 'POST', { les_semaines: 12 }],
          [
            'exploitation_pilote_export',
            '/rpc/exploitation_pilote_export',
            'POST',
            { les_semaines: 12 },
          ],
        )
      for (const [quoi, chemin, methode, corps] of essais) {
        refuse(
          await demander(jwt, chemin, methode, corps),
          `${quoi} sous ${role}`,
          role === 'agence' && quoi.startsWith('exploitation_'),
        )
        refus++
      }
    }
    // Un exploitant sans second facteur n'est pas l'exploitant.
    const sansSecondFacteur = await signer({ role: 'authenticated', sub: exploitant, aal: 'aal1' })
    for (const fonction of ['exploitation_pilote', 'exploitation_pilote_export'])
      refuse(
        await appeler(sansSecondFacteur, fonction, { les_semaines: 12 }),
        `${fonction} en aal1`,
        true,
      )
    assert.deepEqual(await etapes(premier), ['cree'], 'Un refus a ecrit dans le journal')
    assert.equal(
      (await db.query('select parcours from parcours_dossiers where dossier_id=$1', [premier.id]))
        .rows[0].parcours,
      premier.parcours,
    )
    assert.equal(
      (
        await db.query(
          'select count(*)::int n from journal_exploitation where exploitant_id=any($1::uuid[])',
          [[admin, exploitant]],
        )
      ).rows[0].n,
      0,
      'Un export refuse ne laisse aucune ligne',
    )
    console.log(
      `OK : journal des parcours, correspondance et fonctions internes refuses via HTTP, ${refus} refus sous dix identites`,
    )

    // 2. Deux depots ensemble : un seul premier depot, et le second attend.
    const attendu = { etat: 'attend', pieces: 2, premiersDepots: 1 }
    assert.deepEqual(await course(premier), attendu, 'Premier depot inscrit deux fois')
    assert.deepEqual(await etapes(premier), ['cree', 'premier_depot'])

    // 3. L'agence decide a travers PostgREST, comme l'application : l'etape suit.
    await db.query("update dossiers set statut='complet' where id=$1", [premier.id])
    const decision = await demander(jetonAgence, `/dossiers?id=eq.${premier.id}`, 'PATCH', {
      statut: 'transmis',
    })
    assert([200, 204].includes(decision.status), `Decision refusee : HTTP ${decision.status}`)
    assert.equal(
      (await db.query('select statut from dossiers where id=$1', [premier.id])).rows[0].statut,
      'transmis',
    )
    assert.deepEqual(await etapes(premier), ['cree', 'premier_depot', 'complet', 'pris'])
    assert.deepEqual(
      (
        await db.query(
          `select distinct agence_id, heure = date_trunc('hour', heure, 'UTC') as a_l_heure
             from journal_parcours where parcours=$1`,
          [premier.parcours],
        )
      ).rows,
      [{ agence_id: agence, a_l_heure: true }],
    )
    console.log(
      'OK : premier depot unique sous concurrence reelle, decision de l agence inscrite via HTTP',
    )

    // 4. L'exploitant lit ses nombres. PostgREST ouvre une transaction en
    //    lecture seule pour une fonction stable : une ecriture y echouerait.
    const lecture = await appeler(jetonExploitant, 'exploitation_pilote', {
      les_semaines: 12,
      l_agence: agence,
    })
    assert.equal(lecture.status, 200, `Lecture refusee : ${JSON.stringify(lecture.corps)}`)
    assert.equal(lecture.corps.semaines, 12)
    assert.equal(lecture.corps.agence, agence)
    assert.deepEqual(Object.fromEntries(COMPTEURS.map((c) => [c, lecture.corps.total[c]])), {
      ...Object.fromEntries(COMPTEURS.map((c) => [c, 0])),
      crees: 1,
      origine_agence: 1,
      premiers_depots: 1,
      complets: 1,
      pris: 1,
      en_cours: 1,
    })
    assert.equal(lecture.corps.total.agence, 'Agence de mesure')
    // Tout s'est passe dans l'heure, ou a cheval sur deux.
    for (const delai of ['h_complet', 'h_creation_complet', 'h_decision'])
      assert([0, 1].includes(lecture.corps.total[delai]), `${delai} inattendu`)
    for (const delai of ['h_garant', 'h_depot', 'h_acte', 'h_signature', 'h_total'])
      assert.equal(lecture.corps.total[delai], null, `${delai} sans mesure`)
    assert.equal(lecture.corps.par_semaine.length, 1)
    assert.equal(lecture.corps.par_semaine[0].crees, 1)
    assert(lecture.corps.par_agence.some((a) => a.agence_id === agence && a.crees === 1))
    const texte = JSON.stringify(lecture.corps)
    assert(!texte.includes(premier.parcours) && !texte.includes(premier.id))
    assert(!texte.includes('example.invalid'))
    // Sans agence : les memes cles, sur toute la base, par les valeurs par defaut.
    const tout = await appeler(jetonExploitant, 'exploitation_pilote')
    assert.equal(tout.status, 200)
    assert.equal(tout.corps.agence, null)
    assert(tout.corps.total.crees >= 1 && tout.corps.total.pris >= 1)
    const fenetre = await appeler(jetonExploitant, 'exploitation_pilote', { les_semaines: 0 })
    assert.equal(fenetre.status, 400)
    assert.equal(fenetre.corps.code, '22023')
    // L'export ecrit, lui : une ligne au journal d'exploitation, sans cible.
    const exportation = await appeler(jetonExploitant, 'exploitation_pilote_export', {
      les_semaines: 12,
    })
    assert.equal(exportation.status, 200)
    const miennes = exportation.corps.lignes.filter((l) => l.agence_id === agence)
    assert.equal(miennes.length, 1)
    assert.equal(miennes[0].crees, 1)
    assert.equal(miennes[0].pris, 1)
    assert.deepEqual(
      (
        await db.query(
          'select action, cible, details from journal_exploitation where exploitant_id=$1',
          [exploitant],
        )
      ).rows,
      [
        {
          action: 'pilote_exporte',
          cible: null,
          details: { semaines: 12, lignes: exportation.corps.lignes.length },
        },
      ],
    )
    console.log(
      'OK : mesure lue et exportee par l exploitant via HTTP, en lecture seule pour la lecture',
    )

    // 5. Contre-preuve : sans l'index d'unicite, la meme course inscrit deux fois.
    definitionIndex = (
      await db.query("select pg_get_indexdef('public.journal_parcours_une_fois'::regclass) texte")
    ).rows[0].texte
    assert.match(definitionIndex, /^CREATE UNIQUE INDEX journal_parcours_une_fois ON /)
    const sabote = await fixture(false)
    await db.query('drop index public.journal_parcours_une_fois')
    try {
      const course2 = await course(sabote)
      assert.equal(course2.pieces, 2)
      assert.equal(course2.premiersDepots, 2, 'Le sabotage de l unicite passe inapercu')
      assert.throws(() => assert.deepEqual(course2, attendu), { code: 'ERR_ASSERTION' })
    } finally {
      await db.query('delete from journal_parcours where parcours=$1', [sabote.parcours])
      await db.query(definitionIndex)
    }
    assert.equal(
      (await db.query("select pg_get_indexdef('public.journal_parcours_une_fois'::regclass) texte"))
        .rows[0].texte,
      definitionIndex,
    )
    assert.deepEqual(await course(await fixture(false)), attendu, 'Unicite non restauree')
    console.log('OK : contre-preuve du premier depot unique, index retire puis restaure')

    // 6. Le QR code d'un logement (0110) : son lien porte une marque, que les
    //    deux fonctions de candidature font connaitre au journal.
    const code = randomUUID().replaceAll('-', '')
    await db.query(
      "insert into logements(agence_id,libelle,code_candidature) values ($1,'Logement de mesure',$2)",
      [agence, code],
    )
    const origine = async (f) =>
      (
        await db.query(
          "select detail from journal_parcours where parcours=$1 and etape='rattache'",
          [f.parcours],
        )
      ).rows.map((l) => l.detail)
    const rattachement = async (f) =>
      (await db.query('select agence_id from dossiers where id=$1', [f.id])).rows[0].agence_id
    const jetonServeur = sansConsole.serveur
    const neuf = { fonction: 'candidater_dossier_neuf', signature: '(uuid,text,text)' }
    const candidater = async (f, supplement = {}) =>
      appeler(jetonServeur, neuf.fonction, { le_dossier: f.id, le_code: code, ...supplement })

    // Personne d'autre que la porte de chaque fonction, avec ou sans marque.
    const libre = await fixture(false)
    let refusCandidature = 0
    for (const [role, jwt] of Object.entries({
      ...sansConsole,
      agence: jetonAgence,
      exploitant: jetonExploitant,
    })) {
      for (const supplement of [{}, { l_origine: 'fiche' }]) {
        if (role !== 'serveur') {
          const r = await appeler(jwt, neuf.fonction, {
            le_dossier: libre.id,
            le_code: code,
            ...supplement,
          })
          refuse(r, `candidater_dossier_neuf sous ${role}`)
          assert.match(r.corps.message, /permission denied/, `candidater_dossier_neuf sous ${role}`)
          refusCandidature++
        }
        const r = await appeler(jwt, 'candidater_au_logement', { le_code: code, ...supplement })
        refuse(r, `candidater_au_logement sous ${role}`)
        // Le porteur du lien de `premier` passe les droits : c'est la fonction
        // qui le refuse, son dossier etant deja decide. Les autres ne
        // l'atteignent pas.
        assert.match(
          r.corps.message,
          role === 'porteur_lien' ? /^Candidature indisponible\.$/ : /permission denied/,
          `candidater_au_logement sous ${role}`,
        )
        refusCandidature++
      }
    }
    assert.equal(await rattachement(libre), null, 'Un refus a rattache le dossier')
    assert.deepEqual(await origine(libre), [])

    // Par le serveur, comme a l'ouverture d'un dossier depuis la page du lien.
    const parCode = await fixture(false)
    const marque = await candidater(parCode, { l_origine: 'fiche' })
    assert.equal(
      marque.status,
      200,
      `Candidature marquee refusee : ${JSON.stringify(marque.corps)}`,
    )
    assert.equal(marque.corps, 'Agence de mesure')
    assert.deepEqual(await origine(parCode), ['fiche'])
    // L'appel d'avant la migration, a deux arguments : la base d'abord, l'application ensuite.
    const parLien = await fixture(false)
    const nu = await candidater(parLien)
    assert.equal(nu.status, 200, `Candidature sans marque refusee : ${JSON.stringify(nu.corps)}`)
    assert.deepEqual(await origine(parLien), ['candidature'])
    // Une marque inconnue n'empeche rien, et ne compte pas.
    const parAilleurs = await fixture(false)
    assert.equal((await candidater(parAilleurs, { l_origine: 'vitrine' })).status, 200)
    assert.deepEqual(await origine(parAilleurs), ['candidature'])
    // Un argument que la base ne connait pas : PostgREST ne trouve pas la
    // fonction et n'execute rien. C'est la reponse qu'une base d'avant la 0110
    // fait a l'application nouvelle, qui rappelle alors sans la marque.
    const inconnu = await candidater(libre, { l_inconnu: 'fiche' })
    assert.equal(inconnu.status, 404, `Argument inconnu accepte : HTTP ${inconnu.status}`)
    assert.equal(inconnu.corps?.code, 'PGRST202')
    assert.equal(await rattachement(libre), null, 'Un appel introuvable a rattache le dossier')

    // La marque n'ouvre rien : un dossier qui n'est plus tout juste ouvert
    // reste refuse au serveur, par la fonction, avec ou sans elle.
    const ancien = await fixture(false)
    await db.query("update dossiers set cree_le=now()-interval '1 hour' where id=$1", [ancien.id])
    for (const supplement of [{}, { l_origine: 'fiche' }]) {
      const r = await candidater(ancien, supplement)
      refuse(r, 'candidater_dossier_neuf sur un dossier ancien')
      assert.equal(r.corps.message, 'Candidature indisponible.')
      refusCandidature++
    }
    assert.equal(await rattachement(ancien), null, 'Un dossier ancien a ete rattache')
    assert.deepEqual(await origine(ancien), [])

    // Par le locataire, depuis son espace, avec le lien du QR code colle tel quel.
    const lienLibre = randomUUID()
    await db.query(
      "insert into jetons_actifs(dossier_id,partie,jti,expire_le) values ($1,'locataire',$2,now()+interval '1 hour')",
      [libre.id, lienLibre],
    )
    const jetonLocataire = await signer({
      role: 'porteur_lien',
      role_partie: 'locataire',
      dossier_id: libre.id,
      jti: lienLibre,
    })
    const depuisEspace = await appeler(jetonLocataire, 'candidater_au_logement', {
      le_code: code,
      l_origine: 'fiche',
    })
    assert.equal(depuisEspace.status, 200, `Refus : ${JSON.stringify(depuisEspace.corps)}`)
    assert.equal(depuisEspace.corps, 'Agence de mesure')
    assert.deepEqual(await origine(libre), ['fiche'])
    for (const f of [parCode, parLien, parAilleurs, libre])
      assert.equal(await rattachement(f), agence, 'Dossier non rattache')

    // L'exploitant voit les deux canaux, chacun a sa place.
    const canaux = await appeler(jetonExploitant, 'exploitation_pilote', {
      les_semaines: 12,
      l_agence: agence,
    })
    assert.equal(canaux.status, 200)
    assert.equal(canaux.corps.total.origine_fiche, 2)
    assert.equal(canaux.corps.total.origine_candidature, 2)
    assert.equal(canaux.corps.total.origine_domaine, 0)

    // Contre-preuve : la meme fonction, marque neutralisee. Le meme appel
    // n'ecrit plus que le lien, et l'ecart se voit.
    definitionCandidature = (
      await db.query('select pg_get_functiondef($1::regprocedure) texte', [
        `public.${neuf.fonction}${neuf.signature}`,
      ])
    ).rows[0].texte
    const posee = "case when l_origine = 'fiche' then 'fiche' else '' end"
    assert.equal(definitionCandidature.split(posee).length, 2, 'Fonction de candidature inattendue')
    await db.query(definitionCandidature.replace(posee, "''"))
    try {
      const sabotee = await fixture(false)
      assert.equal((await candidater(sabotee, { l_origine: 'fiche' })).status, 200)
      assert.deepEqual(await origine(sabotee), ['candidature'], 'Le sabotage de la marque passe')
      assert.throws(() => assert.deepEqual(['candidature'], ['fiche']), { code: 'ERR_ASSERTION' })
    } finally {
      await db.query(definitionCandidature)
    }
    assert.equal(
      (
        await db.query('select pg_get_functiondef($1::regprocedure) texte', [
          `public.${neuf.fonction}${neuf.signature}`,
        ])
      ).rows[0].texte,
      definitionCandidature,
    )
    const retablie = await fixture(false)
    assert.equal((await candidater(retablie, { l_origine: 'fiche' })).status, 200)
    assert.deepEqual(await origine(retablie), ['fiche'], 'Marque non retablie')
    console.log(
      `OK : candidature par QR code comptee a part via HTTP par ses deux portes, ${refusCandidature} refus, appel d avant la 0110 servi, argument inconnu introuvable, contre-preuve retablie`,
    )
  } finally {
    await db.query('reset role')
    await db.query('delete from journal_parcours where parcours=any($1::uuid[])', [parcours])
    if (definitionIndex)
      await db.query(
        definitionIndex.replace('CREATE UNIQUE INDEX', 'CREATE UNIQUE INDEX IF NOT EXISTS'),
      )
    if (definitionCandidature) await db.query(definitionCandidature)
    await db.query('delete from dossiers where id=any($1::uuid[])', [dossiers])
    for (const id of dossiers) {
      await db.query("delete from storage.objects where bucket_id='pieces' and name like $1", [
        `${id}/%`,
      ])
      await db.query('delete from objets_a_supprimer where chemin like $1', [`${id}/%`])
    }
    // Le journal d'exploitation est immuable : sa garde s'ecarte le temps de
    // retirer la ligne de cet essai, dans une transaction.
    await db.query('begin')
    try {
      await db.query(
        'alter table public.journal_exploitation disable trigger journal_exploitation_immuable',
      )
      await db.query('delete from journal_exploitation where exploitant_id=$1', [exploitant])
      await db.query(
        'alter table public.journal_exploitation enable trigger journal_exploitation_immuable',
      )
      await db.query('commit')
    } catch (erreur) {
      await db.query('rollback')
      throw erreur
    }
    await db.query('delete from exploitants where utilisateur_id=$1', [exploitant])
    await db.query('delete from agences where id=$1', [agence])
    await db.query('delete from auth.users where id=any($1::uuid[])', [[admin, exploitant]])
  }
}
