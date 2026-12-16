import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { SignJWT } from 'jose'

/** Les cles d'une ligne du registre, celles que l'application valide (`ligneRegistre`). */
const CLES_LIGNE = [
  'archive_le',
  'cle_scellee',
  'colocation_id',
  'conserver_jusqu_au',
  'contexte_chiffre',
  'dossier_renouvellement',
  'duree',
  'environnement',
  'etat',
  'evenements',
  'fin_le',
  'id',
  'jusqu_au',
  'logement',
  'logement_id',
  'modele',
  'motif',
  'renouvele_par',
  'renouvelle',
]
const TABLES = ['cautionnements', 'evenements_cautionnement', 'renouvellements']
/** Ce qu'une session sans agence courante recoit de chaque fonction du registre. */
const RIEN = {
  cautionnements_de_mon_agence: [],
  cautionnement_de_l_acte: null,
  cautionnements_a_surveiller: 0,
  exporter_cautionnements: [],
  journal_de_l_acte: null,
  journaliser_mise_en_jeu: false,
  noter_evenement_cautionnement: null,
  annuler_evenement_cautionnement: false,
  designer_renouvellement: false,
  renouvellement_du_dossier: null,
}
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/
const UUID = /^[0-9a-f-]{36}$/

/**
 * Le registre des cautionnements (0111), sur PostgreSQL et PostgREST reels :
 * ce que PGlite ne peut pas montrer.
 *
 *   - les droits tels que HTTP les voit : dix fonctions pour la seule session
 *     d'agence, deux pour le seul serveur, les fonctions internes et les
 *     trois tables pour personne, sous chaque role qui se presente avec un
 *     vrai jeton. Une session sans second facteur, ou sans agence, appelle
 *     les dix fonctions et n'en recoit rien ;
 *   - le JSON que l'application recoit : ses cles, ses instants, et la cle
 *     scellee en hexadecimal ;
 *   - quatre saisies simultanees du meme evenement n'en laissent qu'une ;
 *   - deux ouvertures simultanees d'un renouvellement passent l'une apres
 *     l'autre : un seul dossier renouvelle l'acte. Une contre-preuve retire
 *     le verrou, constate les deux renouvellements, puis le remet ;
 *   - l'alerte d'echeance, lue et acquittee sous le role du serveur, ne part
 *     qu'une fois ;
 *   - la ligne, ses evenements et ses renouvellements partent avec la cle de
 *     l'acte.
 */
export async function verifierRegistreCautionnements(db, connexion, adresse, secret) {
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
  /** Un jour du calendrier de Paris, celui que la base compare. */
  const jour = async (n = 0) =>
    (
      await db.query("select ((now() at time zone 'Europe/Paris')::date + $1::integer)::text j", [
        n,
      ])
    ).rows[0].j

  const agences = []
  const comptes = []
  const dossiers = []
  const actes = []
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
    return {
      id,
      membre,
      courriel: `admin@${domaine}`,
      jeton: await signer({ role: 'authenticated', sub: membre, aal: 'aal2' }),
    }
  }
  /** Un dossier que l'agence vient d'ouvrir. */
  async function dossierNeuf(a) {
    const id = randomUUID()
    await db.query(
      "insert into dossiers(id,agence_id,email_locataire,loyer_cents) values($1,$2,'locataire@example.invalid',90000)",
      [id, a.id],
    )
    dossiers.push(id)
    return id
  }
  /**
   * Un acte archive, par le chemin de la signature : l'engagement du dossier,
   * la demande, l'acte, puis son archivage. C'est lui qui inscrit la ligne.
   */
  async function acte(a, jusquAu, environnement = 'production') {
    const dossier = await dossierNeuf(a)
    const id = randomUUID()
    await db.query('begin')
    try {
      await db.query(
        `insert into engagements(dossier_id,couvre,montant_max_cents,jusqu_au,solidaire,nom,prenom,mention,mention_saisie_le)
         values($1,'loyer',100000,$2,true,'Fictif','Essai','Mention personnelle de recette uniquement, sans engagement reel.',now())`,
        [dossier, jusquAu],
      )
      await db.query(
        "update dossiers set statut='transmis',email_garant='garant@example.invalid' where id=$1",
        [dossier],
      )
      await db.query(
        `insert into demandes_signature(id,dossier_id,source_dossier,environnement,empreinte_acte)
         values($1,$2,$2,$3,$4)`,
        [id, dossier, environnement, 'a'.repeat(64)],
      )
      await db.query(
        `insert into actes_signature(id,agence_id,modele,version_conditions,cle_scellee,contexte_chiffre,expire_signature,conserver_jusqu_au)
         values($1,$2,'recette-v1',1,$3,$4,now()+interval '2 days',now()+interval '10 years')`,
        [id, a.id, Buffer.alloc(64, 1), Buffer.alloc(40, 2)],
      )
      await db.query('commit')
    } catch (erreur) {
      await db.query('rollback')
      throw erreur
    }
    actes.push(id)
    await db.query(
      "update actes_signature set etape='archive',valide_le=now(),archive_le=now() where id=$1",
      [id],
    )
    await db.query("update dossiers set statut='signe' where id=$1", [dossier])
    return { id, dossier }
  }
  /** Ce que la base retient de nos actes : un refus n'y change rien. */
  const traces = async () =>
    (
      await db.query(
        `select (select count(*)::int from cautionnements where acte_id=any($1::uuid[])) lignes,
                (select count(*)::int from cautionnements where acte_id=any($1::uuid[]) and alerte_le is not null) alertees,
                (select count(*)::int from evenements_cautionnement where acte_id=any($1::uuid[])) evenements,
                (select count(*)::int from renouvellements where acte_id=any($1::uuid[])) renouvellements,
                (select count(*)::int from journal_signatures where acte_id=any($1::uuid[])) journal`,
        [actes],
      )
    ).rows[0]

  try {
    const A = await agence('registre', '211111111')
    const B = await agence('voisine', '322222222')
    const echeance = await jour(60)
    const determine = await acte(A, echeance)
    const indetermine = await acte(A, null)
    const voisin = await acte(B, await jour(30))

    // 1. La ligne est nee avec l'archivage, dans sa transaction.
    assert.deepEqual(
      (
        await db.query(
          'select acte_id,duree,jusqu_au::text,renouvelle,alerte_le from cautionnements where acte_id=any($1::uuid[]) order by inscrit_le',
          [[determine.id, indetermine.id]],
        )
      ).rows,
      [
        {
          acte_id: determine.id,
          duree: 'determinee',
          jusqu_au: echeance,
          renouvelle: null,
          alerte_le: null,
        },
        {
          acte_id: indetermine.id,
          duree: 'indeterminee',
          jusqu_au: null,
          renouvelle: null,
          alerte_le: null,
        },
      ],
    )

    // 2. Les droits, vus par HTTP. Chaque appel porte des arguments valides :
    //    ouvert par erreur, il ecrirait, et le decompte final le dirait.
    const ouvert = await dossierNeuf(A)
    const POUR_L_AGENCE = {
      cautionnements_de_mon_agence: {},
      cautionnement_de_l_acte: { le_id: determine.id },
      cautionnements_a_surveiller: {},
      exporter_cautionnements: {},
      journal_de_l_acte: { le_id: determine.id },
      journaliser_mise_en_jeu: { le_id: determine.id },
      noter_evenement_cautionnement: {
        le_id: determine.id,
        la_nature: 'fin_bail',
        l_effet: echeance,
      },
      annuler_evenement_cautionnement: { l_evenement: randomUUID() },
      designer_renouvellement: { le_dossier: ouvert, l_acte: determine.id },
      renouvellement_du_dossier: { le_dossier: ouvert },
    }
    assert.deepEqual(Object.keys(POUR_L_AGENCE), Object.keys(RIEN))
    const POUR_LE_SERVEUR = {
      echeances_cautionnement_a_alerter: {},
      acquitter_alertes_cautionnement: { les_actes: [determine.id] },
    }
    const INTERNES = {
      situation_cautionnement: { l_acte: determine.id },
      lire_cautionnements: {
        l_agence: A.id,
        le_filtre: 'tous',
        avant: null,
        la_limite: 20,
        l_acte: null,
        avec_contexte: true,
      },
      compter_cautionnements: { l_agence: A.id, le_filtre: 'tous' },
    }
    const SUR_LES_TABLES = {
      cautionnements: {
        ligne: { acte_id: voisin.id, agence_id: A.id, duree: 'indeterminee' },
        filtre: `acte_id=eq.${determine.id}`,
        retouche: { alerte_le: '2026-01-01T00:00:00Z' },
      },
      evenements_cautionnement: {
        ligne: { acte_id: determine.id, nature: 'fin_bail', effet_le: echeance },
        filtre: `acte_id=eq.${determine.id}`,
        retouche: { effet_le: echeance },
      },
      renouvellements: {
        ligne: { dossier_id: ouvert, acte_id: determine.id },
        filtre: `acte_id=eq.${determine.id}`,
        retouche: { dossier_id: ouvert },
      },
    }
    const serveur = await signer({ role: 'serveur' })
    const identites = {
      anonyme: null,
      anon: await signer({ role: 'anon' }),
      porteur_lien: await signer({
        role: 'porteur_lien',
        role_partie: 'garant',
        dossier_id: determine.dossier,
        jti: randomUUID(),
      }),
      depot_piece: await signer({
        role: 'depot_piece',
        role_partie: 'garant',
        dossier_id: determine.dossier,
        jti: randomUUID(),
      }),
      service_role: await signer({ role: 'service_role' }),
      archive_signature: await signer({ role: 'archive_signature' }),
      porteur_acte: await signer({ role: 'porteur_acte', acces_acte: randomUUID() }),
      agence: A.jeton,
      serveur,
    }
    const avant = await traces()
    assert.deepEqual(avant, {
      lignes: 3,
      alertees: 0,
      evenements: 0,
      renouvellements: 0,
      journal: 0,
    })
    let refus = 0
    for (const [role, jwt] of Object.entries(identites)) {
      const essais = Object.entries(INTERNES).map(([f, args]) => [f, `/rpc/${f}`, 'POST', args])
      if (role !== 'agence')
        for (const [f, args] of Object.entries(POUR_L_AGENCE))
          essais.push([f, `/rpc/${f}`, 'POST', args])
      if (role !== 'serveur')
        for (const [f, args] of Object.entries(POUR_LE_SERVEUR))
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
      for (const f of ['inscrire_cautionnement', 'oublier_cautionnement']) {
        const r = await appeler(jwt, f)
        assert(
          (r.status === 404 && r.corps?.code === 'PGRST202') ||
            ([401, 403].includes(r.status) && r.corps?.code === '42501'),
          `${f} sous ${role} : HTTP ${r.status} ${r.corps?.code}`,
        )
        refus++
      }
    }
    // Une session d'agence sans second facteur, ou d'un compte sans agence,
    // appelle les dix fonctions : elle n'a pas d'agence courante, et ne recoit rien.
    const sansAgence = {
      'sans second facteur': await signer({ role: 'authenticated', sub: A.membre, aal: 'aal1' }),
      'sans agence': await signer({ role: 'authenticated', sub: randomUUID(), aal: 'aal2' }),
    }
    for (const [qui, jwt] of Object.entries(sansAgence))
      for (const [f, args] of Object.entries(POUR_L_AGENCE))
        assert.deepEqual(
          await appeler(jwt, f, args),
          { status: 200, corps: RIEN[f] },
          `${f} ${qui}`,
        )
    assert.deepEqual(await traces(), avant, 'Un appel refuse a ecrit dans le registre')
    console.log(
      `OK : registre des cautionnements ferme via HTTP, ${refus} refus sous neuf identites, et rien sans agence courante`,
    )

    // 3. Ce que l'agence lit, par les appels de l'application.
    const page = await appeler(A.jeton, 'cautionnements_de_mon_agence', {
      le_filtre: 'en_cours',
      avant: null,
      la_limite: 20,
    })
    assert.equal(page.status, 200)
    // De l'acte le plus recemment archive au plus ancien.
    assert.deepEqual(
      page.corps.map((l) => l.id),
      [indetermine.id, determine.id],
    )
    for (const l of page.corps) {
      assert.deepEqual(Object.keys(l).sort(), CLES_LIGNE)
      // Les octets sortent en hexadecimal et les instants en ISO 8601 : ce
      // que l'application valide avant d'ouvrir le contexte de l'acte.
      assert.equal(l.cle_scellee, `\\x${'01'.repeat(64)}`)
      assert.equal(l.contexte_chiffre, `\\x${'02'.repeat(40)}`)
      for (const instant of [l.archive_le, l.conserver_jusqu_au]) {
        assert.match(instant, INSTANT)
        assert(Number.isFinite(Date.parse(instant)))
      }
      assert.deepEqual(
        [l.modele, l.environnement, l.logement, l.logement_id, l.colocation_id, l.evenements],
        ['recette-v1', 'production', null, null, null, []],
      )
      assert.deepEqual(
        [l.renouvelle, l.renouvele_par, l.dossier_renouvellement],
        [null, null, null],
      )
    }
    const situation = (l) => [l.duree, l.jusqu_au, l.fin_le, l.motif, l.etat]
    assert.deepEqual(situation(page.corps[0]), ['indeterminee', null, null, null, 'en_cours'])
    assert.deepEqual(situation(page.corps[1]), [
      'determinee',
      echeance,
      echeance,
      'echeance',
      'fin_proche',
    ])
    // Sans argument : les valeurs par defaut de la fonction, les memes lignes.
    assert.deepEqual(await appeler(A.jeton, 'cautionnements_de_mon_agence'), page)
    // La page suivante part du dernier acte lu.
    assert.deepEqual(
      (
        await appeler(A.jeton, 'cautionnements_de_mon_agence', {
          le_filtre: 'tous',
          avant: indetermine.id,
          la_limite: 20,
        })
      ).corps.map((l) => l.id),
      [determine.id],
    )
    const filtre = async (le_filtre) =>
      (
        await appeler(A.jeton, 'cautionnements_de_mon_agence', { le_filtre, la_limite: 100 })
      ).corps.map((l) => l.id)
    assert.deepEqual(await filtre('fin_proche'), [determine.id])
    assert.deepEqual(await filtre('termines'), [])
    assert.deepEqual(await filtre('inconnu'), [])
    assert.deepEqual(await appeler(A.jeton, 'cautionnements_a_surveiller'), {
      status: 200,
      corps: 1,
    })
    // La ligne d'un acte, pour sa page : sans la cle ni le contexte.
    const une = await appeler(A.jeton, 'cautionnement_de_l_acte', { le_id: determine.id })
    assert.equal(une.status, 200)
    assert.deepEqual(une.corps, { ...page.corps[1], cle_scellee: null, contexte_chiffre: null })
    // L'acte de la voisine n'existe pas pour nous, ni le notre pour elle.
    assert.deepEqual(await appeler(A.jeton, 'cautionnement_de_l_acte', { le_id: voisin.id }), {
      status: 200,
      corps: null,
    })
    assert.deepEqual(
      (await appeler(B.jeton, 'cautionnements_de_mon_agence', { le_filtre: 'tous' })).corps.map(
        (l) => l.id,
      ),
      [voisin.id],
    )
    console.log('OK : registre lu par HTTP, cles, instants et octets attendus par l application')

    // 4. Ce que l'agence note.
    assert.deepEqual(
      await appeler(A.jeton, 'noter_evenement_cautionnement', {
        le_id: determine.id,
        la_nature: 'resiliation',
        l_effet: echeance,
        la_reception: await jour(0),
      }),
      { status: 200, corps: null },
      'Un engagement a duree determinee ne se resilie pas avant son terme',
    )
    const finBail = await appeler(A.jeton, 'noter_evenement_cautionnement', {
      le_id: determine.id,
      la_nature: 'fin_bail',
      l_effet: await jour(10),
      la_reception: null,
    })
    assert.equal(finBail.status, 200)
    assert.match(finBail.corps, UUID)
    const effetResiliation = await jour(400)
    const resiliation = await appeler(A.jeton, 'noter_evenement_cautionnement', {
      le_id: indetermine.id,
      la_nature: 'resiliation',
      l_effet: effetResiliation,
      la_reception: await jour(0),
    })
    assert.match(resiliation.corps, UUID)
    const apres = (
      await appeler(A.jeton, 'cautionnements_de_mon_agence', { le_filtre: 'tous', la_limite: 20 })
    ).corps
    assert.deepEqual(
      apres.map((l) => [l.id, l.motif, l.etat, l.evenements.length]),
      [
        [indetermine.id, 'resiliation', 'en_cours', 1],
        [determine.id, 'fin_bail', 'fin_proche', 1],
      ],
    )
    const [note] = apres[0].evenements
    assert.deepEqual(Object.keys(note).sort(), ['effet_le', 'id', 'nature', 'recu_le', 'saisi_le'])
    assert.deepEqual(
      [note.id, note.nature, note.effet_le, note.recu_le],
      [resiliation.corps, 'resiliation', effetResiliation, await jour(0)],
    )
    assert.match(note.saisi_le, INSTANT)
    // La voisine ne note ni n'annule rien sur nos actes.
    assert.deepEqual(
      await appeler(B.jeton, 'noter_evenement_cautionnement', {
        le_id: indetermine.id,
        la_nature: 'fin_bail',
        l_effet: await jour(10),
      }),
      { status: 200, corps: null },
    )
    assert.deepEqual(
      await appeler(B.jeton, 'annuler_evenement_cautionnement', { l_evenement: finBail.corps }),
      { status: 200, corps: false },
    )
    // L'agence annule sa saisie, une fois, puis quatre saisies de la meme
    // nature arrivent ensemble : une seule passe.
    for (const attendu of [true, false])
      assert.deepEqual(
        await appeler(A.jeton, 'annuler_evenement_cautionnement', { l_evenement: finBail.corps }),
        { status: 200, corps: attendu },
      )
    const effets = []
    for (const n of [11, 12, 13, 14]) effets.push(await jour(n))
    const ensemble = await Promise.all(
      effets.map((l_effet) =>
        appeler(A.jeton, 'noter_evenement_cautionnement', {
          le_id: determine.id,
          la_nature: 'fin_bail',
          l_effet,
          la_reception: null,
        }),
      ),
    )
    assert.deepEqual(
      ensemble.map((r) => r.status),
      [200, 200, 200, 200],
    )
    assert.equal(ensemble.filter((r) => r.corps !== null).length, 1, 'Une seule saisie simultanee')
    assert.deepEqual(
      (
        await db.query(
          `select count(*)::int total, count(*) filter (where annule_le is null)::int en_vigueur,
                  count(*) filter (where saisi_par=$2 and (annule_le is null or annule_par=$2))::int signees
             from evenements_cautionnement where acte_id=$1`,
          [determine.id, A.membre],
        )
      ).rows[0],
      { total: 2, en_vigueur: 1, signees: 2 },
    )
    console.log(
      'OK : evenements notes et annules par HTTP, une seule saisie sur quatre simultanees',
    )

    // 5. L'export et le journal : rien ne sort sans que ce soit note.
    const exporte = await appeler(A.jeton, 'exporter_cautionnements', {
      le_filtre: 'tous',
      avant: null,
    })
    assert.equal(exporte.status, 200)
    assert.deepEqual(
      exporte.corps.map((l) => [l.id, l.cle_scellee]),
      [
        [indetermine.id, `\\x${'01'.repeat(64)}`],
        [determine.id, `\\x${'01'.repeat(64)}`],
      ],
    )
    assert.deepEqual(await appeler(A.jeton, 'journaliser_mise_en_jeu', { le_id: determine.id }), {
      status: 200,
      corps: true,
    })
    assert.deepEqual(await appeler(A.jeton, 'journaliser_mise_en_jeu', { le_id: voisin.id }), {
      status: 200,
      corps: false,
    })
    const journal = await appeler(A.jeton, 'journal_de_l_acte', { le_id: determine.id })
    assert.equal(journal.status, 200)
    assert.deepEqual(
      journal.corps.map((f) => [f.action, f.agence, f.acces]),
      [
        ['registre_exporte', true, false],
        ['mise_en_jeu', true, false],
      ],
    )
    for (const fait of journal.corps) {
      assert.deepEqual(Object.keys(fait).sort(), ['acces', 'action', 'agence', 'quand'])
      assert.match(fait.quand, INSTANT)
    }
    assert.deepEqual(
      (
        await db.query(
          'select action,acteur from journal_signatures where acte_id=any($1::uuid[]) order by id',
          [[determine.id, indetermine.id, voisin.id]],
        )
      ).rows.map((l) => [l.action, l.acteur]),
      [
        ['registre_exporte', A.membre],
        ['registre_exporte', A.membre],
        ['mise_en_jeu', A.membre],
      ],
    )
    assert.deepEqual(await appeler(B.jeton, 'journal_de_l_acte', { le_id: determine.id }), {
      status: 200,
      corps: null,
    })
    console.log('OK : export et mise en jeu notes au journal par HTTP, agence voisine sans lecture')

    // 6. L'alerte, sous le role du serveur. Trois engagements de l'agence
    //    prennent fin dans les quatre-vingt-dix jours : celui qu'une fin de
    //    bail a deja clos n'alerte plus, un acte de test n'alerte jamais.
    const premiere = await jour(45)
    const renouvelable = await acte(A, premiere)
    const second = await acte(A, await jour(80))
    await acte(A, await jour(20), 'sandbox')
    const lointain = await acte(A, await jour(91))
    const alertes = await appeler(serveur, 'echeances_cautionnement_a_alerter')
    assert.equal(alertes.status, 200)
    const pour = (a) => alertes.corps.filter((x) => x.agence === a.id)
    assert.deepEqual(pour(A), [
      {
        agence: A.id,
        actes: [renouvelable.id, second.id],
        premiere,
        nombre: 2,
        contacts: [A.courriel],
      },
    ])
    assert.deepEqual(
      pour(B).map((x) => [x.actes, x.nombre, x.contacts]),
      [[[voisin.id], 1, [B.courriel]]],
    )
    // L'acquittement ne vaut qu'une fois, et un acte acquitte n'alerte plus.
    for (const attendu of [2, 0])
      assert.deepEqual(
        await appeler(serveur, 'acquitter_alertes_cautionnement', { les_actes: pour(A)[0].actes }),
        { status: 200, corps: attendu },
      )
    const ensuite = (await appeler(serveur, 'echeances_cautionnement_a_alerter')).corps
    assert.deepEqual(
      ensuite.filter((x) => [A.id, B.id].includes(x.agence)).map((x) => x.agence),
      [B.id],
    )
    assert.equal((await traces()).alertees, 2)
    console.log(
      'OK : alertes d echeance lues et acquittees par HTTP sous le role serveur, une fois',
    )

    // 7. Le renouvellement. Deux ouvertures arrivent ensemble par HTTP : un
    //    seul dossier renouvelle l'acte.
    const [d1, d2] = [await dossierNeuf(A), await dossierNeuf(A)]
    const deux = await Promise.all(
      [d1, d2].map((d) =>
        appeler(A.jeton, 'designer_renouvellement', { le_dossier: d, l_acte: renouvelable.id }),
      ),
    )
    assert.deepEqual(
      deux.map((r) => r.status),
      [200, 200],
    )
    assert.deepEqual(deux.map((r) => r.corps).sort(), [false, true], 'Un renouvellement a la fois')
    const [gagnant, perdant] = deux[0].corps ? [d1, d2] : [d2, d1]
    for (const [jwt, dossier, attendu] of [
      [A.jeton, gagnant, renouvelable.id],
      [A.jeton, perdant, null],
      [B.jeton, gagnant, null],
    ])
      assert.deepEqual(await appeler(jwt, 'renouvellement_du_dossier', { le_dossier: dossier }), {
        status: 200,
        corps: attendu,
      })
    assert.equal(
      (await appeler(A.jeton, 'cautionnement_de_l_acte', { le_id: renouvelable.id })).corps
        .dossier_renouvellement,
      gagnant,
    )
    // Ni un acte de la voisine, ni un acte de test, ni un dossier de la voisine.
    assert.deepEqual(
      await appeler(A.jeton, 'designer_renouvellement', { le_dossier: perdant, l_acte: voisin.id }),
      { status: 200, corps: false },
    )
    assert.deepEqual(
      await appeler(B.jeton, 'designer_renouvellement', {
        le_dossier: await dossierNeuf(B),
        l_acte: second.id,
      }),
      { status: 200, corps: false },
    )

    // Sous concurrence reelle, sur deux connexions : la premiere ouverture
    // tient la ligne du registre, la seconde l'attend, puis constate que
    // l'acte se renouvelle deja.
    definition = (
      await db.query(
        "select pg_get_functiondef('public.designer_renouvellement(uuid,uuid)'::regprocedure) texte",
      )
    ).rows[0].texte
    const verrou = /(where c\.acte_id = l_acte and c\.agence_id = l_agence) for update;/
    assert.match(definition, verrou)
    async function course(cible) {
      const ouverts = [await dossierNeuf(A), await dossierNeuf(A)]
      const clients = [0, 1].map(
        () => new Client({ connectionString: connexion, connectionTimeoutMillis: 2000 }),
      )
      const connectes = new Set()
      try {
        for (const c of clients) {
          await c.connect()
          connectes.add(c)
          await c.query("begin; set local role authenticated; set local statement_timeout='5s'")
          await c.query("select set_config('request.jwt.claims',$1,true)", [
            JSON.stringify({ role: 'authenticated', sub: A.membre, aal: 'aal2' }),
          ])
        }
        const designer = (c, d) =>
          c.query('select designer_renouvellement($1,$2) r', [d, cible.id]).then((r) => r.rows[0].r)
        assert.equal(await designer(clients[0], ouverts[0]), true)
        // La premiere transaction reste ouverte : la seconde doit attendre.
        const seconde = designer(clients[1], ouverts[1])
        const etat = await Promise.race([
          seconde.then(() => 'rendue'),
          new Promise((r) => setTimeout(() => r('attend'), 400)),
        ])
        await clients[0].query('commit')
        const resultat = await seconde
        await clients[1].query('commit')
        const nombre = (
          await db.query('select count(*)::int n from renouvellements where acte_id=$1', [cible.id])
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
    const attendu = { etat: 'attend', seconde: false, nombre: 1 }
    assert.deepEqual(await course(second), attendu, 'Deux dossiers renouvellent le meme acte')
    try {
      await db.query(definition.replace(verrou, '$1;'))
      const sabotee = await course(lointain)
      // Sans le verrou, la seconde ouverture n'attend pas et pose un second lien.
      assert.deepEqual(sabotee, { etat: 'rendue', seconde: true, nombre: 2 })
    } finally {
      await db.query(definition)
    }
    assert.deepEqual(
      await course(await acte(A, await jour(70))),
      attendu,
      'Verrou du renouvellement non restaure',
    )
    console.log(
      'OK : un seul renouvellement par acte, par HTTP et sur deux connexions, avec contre-preuve restauree',
    )

    // 8. La ligne, ses evenements et ses renouvellements partent avec la cle
    //    de l'acte, quel que soit le chemin qui l'efface.
    const reste = async (id) =>
      (
        await db.query(
          `select (select count(*)::int from cautionnements where acte_id=$1) lignes,
                  (select count(*)::int from evenements_cautionnement where acte_id=$1) evenements,
                  (select count(*)::int from renouvellements where acte_id=$1) renouvellements`,
          [id],
        )
      ).rows[0]
    assert.deepEqual(await reste(determine.id), { lignes: 1, evenements: 2, renouvellements: 0 })
    assert.deepEqual(await reste(renouvelable.id), { lignes: 1, evenements: 0, renouvellements: 1 })
    await db.query(
      'update actes_signature set cle_scellee=null,contexte_chiffre=null where id=any($1::uuid[])',
      [[determine.id, renouvelable.id]],
    )
    for (const id of [determine.id, renouvelable.id]) {
      assert.deepEqual(await reste(id), { lignes: 0, evenements: 0, renouvellements: 0 })
      assert.deepEqual(await appeler(A.jeton, 'cautionnement_de_l_acte', { le_id: id }), {
        status: 200,
        corps: null,
      })
    }
    assert.deepEqual(await appeler(A.jeton, 'renouvellement_du_dossier', { le_dossier: gagnant }), {
      status: 200,
      corps: null,
    })
    console.log('OK : ligne, evenements et renouvellements effaces avec la cle de l acte')
  } finally {
    await db.query('reset role')
    if (definition) await db.query(definition)
    await db.query('delete from renouvellements where acte_id=any($1::uuid[])', [actes])
    await db.query('delete from cautionnements where acte_id=any($1::uuid[])', [actes])
    await db.query('delete from journal_signatures where acte_id=any($1::uuid[])', [actes])
    await db.query('delete from actes_signature where id=any($1::uuid[])', [actes])
    await db.query('delete from demandes_signature where id=any($1::uuid[])', [actes])
    // Le journal du parcours ne tient plus au dossier : ses lignes se
    // retirent par leur identifiant de parcours, lu avant le dossier.
    const parcours = (
      await db.query('select parcours from parcours_dossiers where dossier_id=any($1::uuid[])', [
        dossiers,
      ])
    ).rows.map((l) => l.parcours)
    await db.query('delete from dossiers where id=any($1::uuid[])', [dossiers])
    await db.query('delete from journal_parcours where parcours=any($1::uuid[])', [parcours])
    // Un dossier signe a facture son acte a l'agence : la facture lui survit.
    await db.query('delete from factures_actes where agence_id=any($1::uuid[])', [agences])
    await db.query('delete from agences where id=any($1::uuid[])', [agences])
    await db.query('delete from auth.users where id=any($1::uuid[])', [comptes])
  }
}
