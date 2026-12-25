import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Client } from 'pg'
import { SignJWT } from 'jose'

/** Ce que le role `porteur_acte` execute, et rien d'autre (migration 0108). */
const FONCTIONS_DU_PORTEUR = [
  'actes_de_mon_acces()',
  'baux_de_l_acte(le_id uuid)',
  'fermer_mon_acces_acte()',
  'journaliser_lecture_acte(le_id uuid)',
  'journaliser_ouverture_bail(le_bail uuid)',
  'lire_acte_signature(le_id uuid)',
  'lire_bail_remis(le_bail uuid)',
]

/**
 * L'acces durable du garant a son acte (0108), sur PostgreSQL et PostgREST
 * reels : ce que PGlite ne peut pas montrer.
 *
 *   - le role `porteur_acte` se prend par un vrai jeton, ouvre ses actes et
 *     eux seuls, et se voit refuser par HTTP toute autre fonction et toute
 *     table du schema ;
 *   - deux demandes simultanees pour la meme adresse passent l'une apres
 *     l'autre : le plafond quotidien ne se contourne pas par la course. Une
 *     contre-preuve retire le verrou, constate le depassement, puis le remet.
 */
export async function verifierAccesActe(db, connexion, adresse, secret) {
  assert.equal((await db.query('select current_database() nom')).rows[0].nom, 'cloison_audit_test')
  assert(['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(db.connection.stream.remoteAddress))
  assert(['127.0.0.1', 'localhost'].includes(new URL(adresse).hostname))
  await db.query("reset role; select set_config('request.jwt.claims','{}',false)")

  const signer = (claims) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(secret))
  const appeler = async (jwt, fonction, args = {}) => {
    const r = await fetch(new URL(`/rpc/${fonction}`, adresse), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(5000),
    })
    return { status: r.status, corps: await r.json().catch(() => null) }
  }
  const refuseParLesDroits = (reponse, quoi) => {
    assert([401, 403].includes(reponse.status), `${quoi} accessible : HTTP ${reponse.status}`)
    assert.equal(reponse.corps?.code, '42501', `${quoi} doit etre refuse par les droits SQL`)
  }
  const empreinte = () =>
    `${'a'.repeat(16)}:${createHash('sha256').update(randomUUID()).digest('hex')}`

  // Deux actes archives, de deux garants : l'acces de l'un n'ouvre pas l'autre.
  const [acte, autre] = [randomUUID(), randomUUID()]
  const [garant, voisin] = [empreinte(), empreinte()]
  let definition = null
  await db.query('begin')
  let dossier
  try {
    await db.query(
      readFileSync('supabase/essais/lecture-ocr.sql', 'utf8').split(
        'set local role authenticated;',
      )[0],
    )
    dossier = (await db.query("select current_setting('cloison.ocr_dossier') id")).rows[0].id
    await db.query("update dossiers set statut='signe' where id=$1", [dossier])
    for (const [rang, id] of [acte, autre].entries()) {
      await db.query(
        `insert into demandes_signature(id,dossier_id,source_dossier,environnement,empreinte_acte,reference_fournisseur,etat)
        values($1,$2,$2,'sandbox',$3,gen_random_uuid(),'done')`,
        [id, dossier, String(rang).repeat(64)],
      )
      await db.query(
        `insert into actes_signature(id,agence_id,modele,version_conditions,cle_scellee,contexte_chiffre,etape,expire_signature,conserver_jusqu_au,valide_le,archive_le)
        select $1,agence_id,'recette',1,decode(repeat('00',60),'hex'),decode(repeat('00',29),'hex'),'archive',now()+interval '2 days',now()+interval '1 year',now(),now() from dossiers where id=$2`,
        [id, dossier],
      )
    }
    await db.query('commit')
  } catch (erreur) {
    await db.query('rollback')
    throw erreur
  }

  try {
    const serveur = await signer({ role: 'serveur' })
    // Le serveur indexe les deux actes et ouvre un acces, par HTTP.
    for (const [id, marque] of [
      [acte, garant],
      [autre, voisin],
    ])
      assert.deepEqual(
        await appeler(serveur, 'indexer_garant_acte', { le_id: id, l_empreinte: marque }),
        { status: 200, corps: true },
      )
    const ouverture = await appeler(serveur, 'ouvrir_acces_acte', {
      les_empreintes: [garant],
      la_langue: 'fr',
    })
    assert.equal(ouverture.status, 200)
    const acces = ouverture.corps
    assert.match(acces, /^[0-9a-f-]{36}$/)
    const aLivrer = await appeler(serveur, 'acces_actes_a_livrer', { le_id: acces })
    assert.deepEqual(
      aLivrer.corps.map((l) => [l.id, l.acte_id, l.langue]),
      [[acces, acte, 'fr']],
    )
    // Une adresse inconnue n'ouvre rien, et la reponse a la meme forme.
    assert.deepEqual(
      await appeler(serveur, 'ouvrir_acces_acte', {
        les_empreintes: [empreinte()],
        la_langue: 'fr',
      }),
      { status: 200, corps: null },
    )

    // Le porteur de l'acces lit son acte, et seulement lui.
    const porteur = await signer({ role: 'porteur_acte', acces_acte: acces })
    const mesActes = await appeler(porteur, 'actes_de_mon_acces')
    assert.equal(mesActes.status, 200)
    assert.deepEqual(
      mesActes.corps.map((a) => a.id),
      [acte],
    )
    assert.equal(
      (await appeler(porteur, 'lire_acte_signature', { le_id: acte })).corps.acte.id,
      acte,
    )
    assert.deepEqual(await appeler(porteur, 'lire_acte_signature', { le_id: autre }), {
      status: 200,
      corps: null,
    })
    assert.deepEqual(await appeler(porteur, 'journaliser_lecture_acte', { le_id: acte }), {
      status: 200,
      corps: true,
    })
    assert.deepEqual(await appeler(porteur, 'journaliser_lecture_acte', { le_id: autre }), {
      status: 200,
      corps: false,
    })
    assert.deepEqual(
      (
        await db.query(
          'select action,acces_id from journal_signatures where acte_id=any($1::uuid[]) order by id',
          [[acte, autre]],
        )
      ).rows,
      [
        { action: 'acces_emis', acces_id: acces },
        { action: 'ouvert', acces_id: acces },
      ],
    )
    console.log('OK : acces durable ouvert par le serveur et lu sous le role porteur_acte via HTTP')

    // Un jeton qui designe un acces inconnu, ou qui n'en designe pas, ne lit rien.
    for (const claims of [
      { acces_acte: randomUUID() },
      { acces_acte: 'pas-un-identifiant' },
      {},
      { acces_acte: null },
    ]) {
      const inconnu = await signer({ role: 'porteur_acte', ...claims })
      assert.deepEqual(await appeler(inconnu, 'actes_de_mon_acces'), { status: 200, corps: [] })
      assert.deepEqual(await appeler(inconnu, 'lire_acte_signature', { le_id: acte }), {
        status: 200,
        corps: null,
      })
      assert.deepEqual(await appeler(inconnu, 'fermer_mon_acces_acte'), {
        status: 200,
        corps: false,
      })
    }
    // Le claim d'un acces ne vaut rien sous un autre role : ni pour appeler les
    // fonctions du porteur d'acte, ni pour lire l'acte par celles du lien de dossier.
    const jti = randomUUID()
    await db.query(
      "insert into jetons_actifs(dossier_id,partie,jti,expire_le) values ($1,'locataire',$2,now()+interval '1 day')",
      [dossier, jti],
    )
    const usurpateurs = [
      await signer({
        role: 'porteur_lien',
        role_partie: 'locataire',
        dossier_id: dossier,
        jti,
        acces_acte: acces,
      }),
      await signer({ role: 'authenticated', sub: randomUUID(), aal: 'aal2', acces_acte: acces }),
      await signer({ role: 'anon', acces_acte: acces }),
    ]
    for (const usurpateur of usurpateurs) {
      for (const fonction of ['actes_de_mon_acces', 'fermer_mon_acces_acte'])
        refuseParLesDroits(await appeler(usurpateur, fonction), `${fonction} sous un autre role`)
      const lecture = await appeler(usurpateur, 'lire_acte_signature', { le_id: acte })
      assert(
        (lecture.status === 200 && lecture.corps === null) || lecture.corps?.code === '42501',
        'Un claim d acces ne doit rien ouvrir sous un autre role',
      )
    }
    console.log('OK : acces inconnu sans lecture, claim d acces sans valeur sous un autre role')

    // Le catalogue : sept fonctions, aucune table, aucune sequence.
    const fonctions = (
      await db.query(
        `select p.oid::regprocedure::text as signature, p.proname as nom,
                pg_get_function_identity_arguments(p.oid) as arguments,
                has_function_privilege('porteur_acte', p.oid, 'execute') as permise,
                p.prorettype = 'trigger'::regtype as declencheur,
                p.pronargs as nombre, p.proargnames as noms, p.proargmodes::text[] as modes
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.prokind = 'f'
            and not exists (select 1 from pg_depend d where d.objid = p.oid
                             and d.classid = 'pg_proc'::regclass and d.deptype = 'e')
          order by 1`,
      )
    ).rows
    assert.deepEqual(
      fonctions.filter((f) => f.permise).map((f) => `${f.nom}(${f.arguments})`),
      FONCTIONS_DU_PORTEUR,
      'Le role porteur_acte ne doit executer que ses sept fonctions',
    )
    const relations = (
      await db.query(
        `select c.relname as nom, c.relkind::text as genre,
                has_table_privilege('porteur_acte', c.oid, 'select,insert,update,delete,truncate,references,trigger') as permise
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r','p','v','m')
          order by 1`,
      )
    ).rows
    assert.deepEqual(
      relations.filter((r) => r.permise).map((r) => r.nom),
      [],
      'Le role porteur_acte ne doit avoir aucun droit de table',
    )
    assert(relations.length > 50 && fonctions.length > 150, 'Catalogue incomplet')

    // Les memes refus, constates par HTTP avec un vrai jeton : toute fonction
    // que PostgREST sait appeler, et toute table du schema.
    let fonctionsRefusees = 0
    for (const f of fonctions.filter((f) => !f.permise && !f.declencheur)) {
      const entrees = (f.noms ?? []).filter(
        (_, i) => !f.modes || ['i', 'b', 'v'].includes(f.modes[i]),
      )
      // Sans nom d'argument, PostgREST ne sait pas designer la fonction : le catalogue suffit.
      if (entrees.length !== f.nombre || entrees.some((nom) => !nom)) continue
      refuseParLesDroits(
        await appeler(porteur, f.nom, Object.fromEntries(entrees.map((nom) => [nom, null]))),
        f.signature,
      )
      fonctionsRefusees++
    }
    assert(fonctionsRefusees > 150, `Trop peu de fonctions eprouvees : ${fonctionsRefusees}`)
    for (const relation of relations) {
      const r = await fetch(new URL(`/${relation.nom}?select=*&limit=1`, adresse), {
        headers: { Authorization: `Bearer ${porteur}` },
        signal: AbortSignal.timeout(5000),
      })
      refuseParLesDroits(
        { status: r.status, corps: await r.json().catch(() => null) },
        relation.nom,
      )
    }
    console.log(
      `OK : sous porteur_acte, ${fonctionsRefusees} fonctions et ${relations.length} tables refusees par les droits via HTTP`,
    )

    // Le garant ferme son acces : le meme jeton ne lit plus rien.
    assert.deepEqual(await appeler(porteur, 'fermer_mon_acces_acte'), { status: 200, corps: true })
    assert.deepEqual(await appeler(porteur, 'actes_de_mon_acces'), { status: 200, corps: [] })
    assert.deepEqual(await appeler(porteur, 'lire_acte_signature', { le_id: acte }), {
      status: 200,
      corps: null,
    })
    assert.deepEqual(await appeler(porteur, 'fermer_mon_acces_acte'), { status: 200, corps: false })
    console.log('OK : acces ferme par son porteur, jeton sans effet ensuite')

    // Le plafond quotidien sous concurrence reelle. Deux acces existent deja ;
    // deux demandes arrivent ensemble : une seule doit passer, la seconde
    // attend la premiere puis constate que le plafond est atteint.
    definition = (
      await db.query(
        "select pg_get_functiondef('public.ouvrir_acces_acte(text[],text)'::regprocedure) texte",
      )
    ).rows[0].texte
    const verrou =
      /perform 1 from public\.empreintes_garants i\s+where i\.empreinte = any\(les_empreintes\) order by i\.acte_id for update;/
    assert.match(definition, verrou)
    async function course() {
      await db.query(
        'delete from livraisons_acces_actes where id in (select id from acces_actes where acte_id=$1)',
        [acte],
      )
      await db.query('delete from acces_actes where acte_id=$1', [acte])
      for (let i = 0; i < 2; i++)
        assert.equal(
          (
            await appeler(serveur, 'ouvrir_acces_acte', {
              les_empreintes: [garant],
              la_langue: 'fr',
            })
          ).status,
          200,
        )
      const clients = [0, 1].map(
        () => new Client({ connectionString: connexion, connectionTimeoutMillis: 2000 }),
      )
      const connectes = new Set()
      try {
        for (const c of clients) {
          await c.connect()
          connectes.add(c)
          await c.query("begin; set local role serveur; set local statement_timeout='5s'")
        }
        const demander = (c) =>
          c
            .query("select ouvrir_acces_acte($1::text[],'fr') r", [[garant]])
            .then((r) => r.rows[0].r)
        const premiere = await demander(clients[0])
        assert.match(premiere, /^[0-9a-f-]{36}$/)
        // La premiere transaction reste ouverte : la seconde demande doit attendre.
        const seconde = demander(clients[1])
        const etat = await Promise.race([
          seconde.then(() => 'rendue'),
          new Promise((r) => setTimeout(() => r('attend'), 400)),
        ])
        await clients[0].query('commit')
        const resultat = await seconde
        await clients[1].query('commit')
        const nombre = (
          await db.query('select count(distinct id)::int n from acces_actes where acte_id=$1', [
            acte,
          ])
        ).rows[0].n
        return { etat, seconde: resultat, nombre }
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
    const attendu = { etat: 'attend', seconde: null, nombre: 3 }
    assert.deepEqual(await course(), attendu, 'Plafond quotidien contourne par la course')
    try {
      await db.query(definition.replace(verrou, ''))
      const sabotee = await course()
      // Sans le verrou, la seconde demande n'attend pas et un quatrieme acces s'ouvre.
      assert.equal(sabotee.etat, 'rendue')
      assert.equal(sabotee.nombre, 4)
      assert.throws(() => assert.deepEqual(sabotee, attendu), { code: 'ERR_ASSERTION' })
    } finally {
      await db.query(definition)
    }
    assert.deepEqual(await course(), attendu, 'Verrou du plafond quotidien non restaure')
    console.log(
      'OK : plafond quotidien des acces tenu sous concurrence reelle, avec contre-preuve restauree',
    )
  } finally {
    await db.query('reset role')
    if (definition) await db.query(definition)
    const ids = [acte, autre]
    await db.query(
      'delete from livraisons_acces_actes where id in (select id from acces_actes where acte_id=any($1::uuid[]))',
      [ids],
    )
    await db.query('delete from acces_actes where acte_id=any($1::uuid[])', [ids])
    await db.query('delete from empreintes_garants where acte_id=any($1::uuid[])', [ids])
    await db.query('delete from journal_signatures where acte_id=any($1::uuid[])', [ids])
    await db.query('delete from actes_signature where id=any($1::uuid[])', [ids])
    await db.query('delete from demandes_signature where id=any($1::uuid[])', [ids])
  }
}
