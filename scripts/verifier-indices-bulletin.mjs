import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { SignJWT } from 'jose'

const INDICES = { employeur: 'employeur_controle', proprietes: 'proprietes_pdf_lues' }
/** Les plafonds de la reservation (0119), par fenetre de dix minutes. */
const PAR_ACTEUR = 10
const DEMANDES_SIMULTANEES = 12

/**
 * Les deux indices sur un bulletin de paie (0119), sur PostgreSQL et PostgREST
 * reels : ce que PGlite ne peut pas montrer.
 *
 *   - la reservation appelee comme l'application l'appelle, par HTTP et avec
 *     ses deux arguments nommes : `true` pour la session de l'agence du
 *     dossier, pour chacun des deux indices, puis la ligne que le garant relit
 *     par le chemin de sa page, avec l'identite de l'agent et la piece ;
 *   - les droits tels que HTTP les voit : la fonction n'est ouverte qu'a une
 *     session d'agence. Tout autre role, presente avec un vrai jeton, recoit
 *     un refus des droits SQL. Une autre agence, une session sans second
 *     facteur, une piece d'une autre nature et une image pour la lecture des
 *     proprietes recoivent `false`. Aucun de ces appels n'ecrit au journal ;
 *   - douze demandes simultanees du meme agent, sur douze connexions : dix
 *     passent, pas une de plus, et le journal en compte dix.
 *
 * Cette course n'a pas de contre-preuve : l'increment du compteur est
 * atomique par ligne, et le verrou consultatif de la fonction n'est qu'une
 * ceinture. Le retirer ne ferait pas echouer l'essai, et un sabotage qui ne
 * prouve rien n'a pas sa place ici.
 */
export async function verifierIndicesBulletin(db, connexion, adresse, secret) {
  assert.equal((await db.query('select current_database() nom')).rows[0].nom, 'cloison_audit_test')
  assert(['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(db.connection.stream.remoteAddress))
  assert(['127.0.0.1', 'localhost'].includes(new URL(adresse).hostname))
  await db.query("reset role; select set_config('request.jwt.claims','{}',false)")

  const signer = (claims) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(secret))
  const appeler = async (jwt, fonction, args) => {
    const r = await fetch(new URL(`/rpc/${fonction}`, adresse), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(5000),
    })
    return { status: r.status, corps: await r.json().catch(() => null) }
  }
  const reserver = (jwt, piece, indice) =>
    appeler(jwt, 'reserver_indice_bulletin', { la_piece: piece, l_indice: indice })
  const oui = { status: 200, corps: true }
  const non = { status: 200, corps: false }

  // Tout ce que cet essai ecrit porte ce suffixe, ou l'un de ces identifiants.
  const suffixe = randomUUID().replaceAll('-', '')
  const dossiers = []
  const agences = []
  const comptes = []

  /** Une agence verifiee, avec le compte de son administrateur. */
  async function agence(nom) {
    const id = randomUUID()
    const domaine = `${nom}-${suffixe}.invalid`
    await db.query(
      `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le,activation_demandee_le,seuil_ratio)
       values($1,$2,$3,'123456789','CPI recette','verifiee',now(),now(),3)`,
      [id, `Agence ${nom}`, domaine],
    )
    agences.push(id)
    return { id, domaine, admin: await membre({ id, domaine }, 'admin') }
  }
  /** Un compte confirme de cette agence, avec la session qu'il presente. */
  async function membre(a, nom) {
    const id = randomUUID()
    const courriel = `${nom}@${a.domaine}`
    await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', [
      id,
      courriel,
    ])
    comptes.push(id)
    await db.query(
      "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
      [a.id, id],
    )
    const claims = { role: 'authenticated', sub: id, aal: 'aal2' }
    return { id, courriel, claims, jeton: await signer(claims) }
  }
  /** Une piece deposee dans ce dossier, de cette nature et de ce format. */
  async function piece(dossier, type, reel) {
    const id = randomUUID()
    const chemin = `${dossier}/${id}`
    await db.query('insert into reservations_depot(dossier_id,chemin) values($1,$2)', [
      dossier,
      chemin,
    ])
    await db.query("insert into storage.objects(bucket_id,name) values('pieces',$1)", [chemin])
    await db.query(
      'insert into pieces(id,dossier_id,type,chemin,taille_octets,type_reel) values($1,$2,$3,$4,100,$5)',
      [id, dossier, type, chemin, reel],
    )
    return id
  }
  /** Ce que nos demandes ont inscrit au journal : un appel refuse n'y change rien. */
  const lignes = async () =>
    (
      await db.query(
        `select action, acteur, acteur_id, piece_id from journal_acces
          where dossier_id=any($1::uuid[]) and action=any($2::text[])
          order by quand, id`,
        [dossiers, Object.values(INDICES)],
      )
    ).rows

  try {
    // Les compteurs tiennent par fenetre de dix minutes : l'essai entier doit
    // tenir dans une seule, sans quoi la course compterait sur deux fenetres.
    const {
      rows: [{ reste }],
    } = await db.query('select 600 - (extract(epoch from clock_timestamp())::int % 600) as reste')
    if (reste < 20) await new Promise((r) => setTimeout(r, (reste + 1) * 1000))

    const lilas = await agence('lilas')
    const voisine = await agence('voisine')
    const dossier = randomUUID()
    await db.query(
      `insert into dossiers(id,agence_id,email_locataire,email_garant,loyer_cents,statut)
       values($1,$2,$3,$4,100000,'complet')`,
      [
        dossier,
        lilas.id,
        `locataire-${suffixe}@example.invalid`,
        `garant-${suffixe}@example.invalid`,
      ],
    )
    dossiers.push(dossier)
    const bulletin = await piece(dossier, 'bulletin_paie', 'application/pdf')
    const image = await piece(dossier, 'bulletin_paie', 'image/jpeg')
    const avis = await piece(dossier, 'avis_imposition', 'application/pdf')
    // Les ecritures recalculent le statut : il se fixe en dernier.
    await db.query("update dossiers set statut='complet',complet_le=now() where id=$1", [dossier])

    // 1. L'appel de l'application, puis ce que le garant en relit.
    assert.deepEqual(await reserver(lilas.admin.jeton, bulletin, 'employeur'), oui)
    assert.deepEqual(await reserver(lilas.admin.jeton, bulletin, 'proprietes'), oui)
    // Le controle de l'employeur ne lit pas le fichier : une image le recoit aussi.
    assert.deepEqual(await reserver(lilas.admin.jeton, image, 'employeur'), oui)
    const inscrites = [
      {
        action: INDICES.employeur,
        acteur: 'agence',
        acteur_id: lilas.admin.id,
        piece_id: bulletin,
      },
      {
        action: INDICES.proprietes,
        acteur: 'agence',
        acteur_id: lilas.admin.id,
        piece_id: bulletin,
      },
      { action: INDICES.employeur, acteur: 'agence', acteur_id: lilas.admin.id, piece_id: image },
    ]
    assert.deepEqual(await lignes(), inscrites)
    const jti = randomUUID()
    await db.query(
      "insert into jetons_actifs(dossier_id,partie,jti,expire_le) values($1,'garant',$2,now()+interval '7 days')",
      [dossier, jti],
    )
    const garant = { role: 'porteur_lien', role_partie: 'garant', dossier_id: dossier, jti }
    const journal = await appeler(await signer(garant), 'journal_du_dossier', {
      le_dossier: dossier,
    })
    assert.equal(journal.status, 200)
    assert.deepEqual(
      journal.corps
        .filter((l) => Object.values(INDICES).includes(l.action))
        .map((l) => [l.action, l.acteur, l.identite, l.piece_id])
        .sort(),
      inscrites.map((l) => [l.action, 'agence', lilas.admin.courriel, l.piece_id]).sort(),
    )
    // Ni numero, ni denomination, ni propriete de fichier : la base n'en recoit aucun.
    assert.deepEqual(Object.keys(journal.corps[0]).sort(), [
      'acteur',
      'action',
      'id',
      'identite',
      'piece_id',
      'quand',
    ])

    // 2. Les droits tels que HTTP les voit.
    const identites = {
      anonyme: null,
      anon: await signer({ role: 'anon' }),
      porteur_lien: await signer(garant),
      depot_piece: await signer({ ...garant, role: 'depot_piece' }),
      serveur: await signer({ role: 'serveur' }),
      service_role: await signer({ role: 'service_role' }),
      archive_signature: await signer({ role: 'archive_signature' }),
      porteur_acte: await signer({ role: 'porteur_acte', acces_acte: randomUUID() }),
    }
    let refus = 0
    for (const [role, jwt] of Object.entries(identites))
      for (const indice of Object.keys(INDICES)) {
        const r = await reserver(jwt, bulletin, indice)
        assert([401, 403].includes(r.status), `Reservation ouverte a ${role} : HTTP ${r.status}`)
        assert.equal(r.corps?.code, '42501', `${role} doit etre refuse par les droits SQL`)
        refus++
      }
    // Sous une session d'agence, la fonction repond, et dit non sans dire pourquoi.
    const sansSecondFacteur = await signer({ ...lilas.admin.claims, aal: 'aal1' })
    const refusees = [
      ['une autre agence', voisine.admin.jeton, bulletin, 'employeur'],
      ['une autre agence', voisine.admin.jeton, bulletin, 'proprietes'],
      ['une session sans second facteur', sansSecondFacteur, bulletin, 'employeur'],
      ['une session sans second facteur', sansSecondFacteur, bulletin, 'proprietes'],
      ['une autre nature de piece', lilas.admin.jeton, avis, 'employeur'],
      ['une autre nature de piece', lilas.admin.jeton, avis, 'proprietes'],
      ['une image pour les proprietes', lilas.admin.jeton, image, 'proprietes'],
      ['une piece inconnue', lilas.admin.jeton, randomUUID(), 'employeur'],
      ['un indice inconnu', lilas.admin.jeton, bulletin, 'identite'],
      ['un indice absent', lilas.admin.jeton, bulletin, null],
    ]
    for (const [quoi, jwt, id, indice] of refusees)
      assert.deepEqual(await reserver(jwt, id, indice), non, `Reservation accordee a ${quoi}`)
    // Un argument mal nomme n'atteint aucune fonction : PostgREST ne la trouve pas.
    const malNommee = await appeler(lilas.admin.jeton, 'reserver_indice_bulletin', {
      piece: bulletin,
      indice: 'employeur',
    })
    assert.deepEqual([malNommee.status, malNommee.corps?.code], [404, 'PGRST202'])
    assert.deepEqual(await lignes(), inscrites, 'Un appel refuse a ecrit au journal')
    console.log(
      `OK : indices du bulletin reserves par HTTP et relus par le garant, ${refus} refus des droits SQL et ${refusees.length} refus muets sans ecriture`,
    )

    // 3. Douze demandes simultanees d'un meme agent : le plafond tient.
    const agent = await membre(lilas, 'agent')
    const clients = Array.from(
      { length: DEMANDES_SIMULTANEES },
      () => new Client({ connectionString: connexion }),
    )
    try {
      await Promise.all(clients.map((c) => c.connect()))
      const resultats = await Promise.all(
        clients.map(async (c) => {
          await c.query('begin; set local role authenticated')
          await c.query("select set_config('request.jwt.claims',$1,true)", [
            JSON.stringify(agent.claims),
          ])
          const {
            rows: [r],
          } = await c.query("select reserver_indice_bulletin($1,'proprietes') ok", [bulletin])
          await c.query('commit')
          return r.ok
        }),
      )
      assert.equal(resultats.filter(Boolean).length, PAR_ACTEUR, 'Plafond par agent depasse')
    } finally {
      await Promise.allSettled(clients.map((c) => c.end()))
    }
    assert.equal(
      (await lignes()).filter((l) => l.acteur_id === agent.id && l.action === INDICES.proprietes)
        .length,
      PAR_ACTEUR,
    )
    // Chaque tentative compte pour l'agent, et seules les demandes servies
    // comptent pour son agence : un agent au plafond n'epuise pas ses collegues.
    const { rows: compteurs } = await db.query(
      'select cle, compte from debits where cle=any($1::text[]) order by cle',
      [[`indice:proprietes:acteur:${agent.id}`, `indice:proprietes:agence:${lilas.id}`]],
    )
    assert.deepEqual(compteurs, [
      { cle: `indice:proprietes:acteur:${agent.id}`, compte: DEMANDES_SIMULTANEES },
      { cle: `indice:proprietes:agence:${lilas.id}`, compte: 1 + PAR_ACTEUR },
    ])
    // L'autre indice a ses propres compteurs : le meme agent y est encore servi.
    assert.deepEqual(await reserver(agent.jeton, bulletin, 'employeur'), oui)
    assert.deepEqual(await reserver(agent.jeton, bulletin, 'proprietes'), non)
    console.log(
      `OK : ${DEMANDES_SIMULTANEES} demandes simultanees d un agent, ${PAR_ACTEUR} servies, et l autre indice reste ouvert`,
    )
  } finally {
    await db.query('reset role')
    // Les compteurs de ces indices ne servent qu'a cet essai dans la base jetable.
    await db.query("delete from debits where cle like 'indice:%'")
    // Le dossier emporte ses pieces, son journal et son lien.
    await db.query('delete from dossiers where id=any($1::uuid[])', [dossiers])
    await db.query('delete from agences where id=any($1::uuid[])', [agences])
    await db.query('delete from auth.users where id=any($1::uuid[])', [comptes])
  }
}
