import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { SignJWT } from 'jose'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?[+-]\d\d:\d\d$/
const JOUR = /^\d{4}-\d\d-\d\d$/
const NUMERO = /^F20\d\d-\d{6}$/

/** Les cles que l'application valide, schema strict par schema strict. */
const CLES = {
  // `etatFacturation` (lib/paiement/facturation-agence.ts)
  etat: ['admin', 'attente', 'coordonnees', 'mandat', 'mandat_en_cours', 'mois', 'siren'],
  coordonnees: ['adresse', 'code_postal', 'raison_sociale', 'tva', 'ville'],
  mandat: ['actif_le', 'iban_fin', 'pays', 'reference'],
  // `releveAgence`
  releve: [
    'actes',
    'anomalie',
    'deja_regle_cents',
    'dernier_echec',
    'document',
    'echeance_le',
    'emis_le',
    'id',
    'mois',
    'moyen',
    'net_cents',
    'numero',
    'paye_le',
    'prelevement_prevu_le',
    'prelevements',
    'rang',
    'reglement',
    'total_ttc_cents',
  ],
  // `demandeMandat` et `reservationReleve` (lib/paiement/stripe-releves.ts)
  demande: ['agence', 'client', 'cree_le', 'id', 'raison_sociale', 'session'],
  reservation: [
    'client',
    'cree_le',
    'id',
    'mandat_ref',
    'montant',
    'moyen',
    'moyen_ref',
    'numero',
    'paiement',
    'releve',
    'session',
  ],
  // `releveEmis` (lib/paiement/modele-facture.ts)
  emis: [
    'acheteur',
    'actes',
    'deja_regle_cents',
    'echeance_le',
    'emis_le',
    'id',
    'lignes',
    'mandat',
    'mois',
    'net_cents',
    'numero',
    'prelevement_prevu_le',
    'rang',
    'total_ht_cents',
    'total_ttc_cents',
    'total_tva_cents',
    'tva_taux',
    'vendeur',
  ],
  ligne: [
    'facture',
    'ht_cents',
    'reference',
    'regle',
    'signe_le',
    'tarif',
    'ttc_cents',
    'tva_cents',
  ],
  acheteur: ['adresse', 'code_postal', 'pays', 'raison_sociale', 'siren', 'tva', 'ville'],
  // Les annonces (lib/courriels/releves.ts)
  annonce: [
    'actes',
    'contacts',
    'echeance_le',
    'iban_fin',
    'id',
    'mois',
    'net_cents',
    'numero',
    'prelevement_prevu_le',
    'reference',
    'total_cents',
  ],
  refus: ['contacts', 'echeance_le', 'id', 'mois', 'motif', 'net_cents', 'numero', 'releve'],
  // La liste des actes de la page (app/(agence)/espace/facturation/page.tsx)
  acte: [
    'anomalie',
    'cree_le',
    'etat',
    'id',
    'montant_cents',
    'paye_le',
    'releve',
    'rembourse_cents',
    'tarif_version',
  ],
  bilan: ['ecartes', 'emis', 'incomplets', 'reportes'],
}
const TABLES = [
  'facturation_agences',
  'mandats_prelevement',
  'series_factures',
  'releves_actes',
  'reglements_releves',
]
/** Ce qu'une session sans agence courante recoit de chaque fonction de l'agence. */
const RIEN = {
  enregistrer_facturation: 'refuse',
  ma_facturation: null,
  preparer_mandat: null,
  retirer_mandat: false,
  reserver_reglement_releve: null,
  releves_de_mon_agence: [],
  document_de_mon_releve: null,
  factures_de_mon_agence: [],
  reserver_reglement_acte: null,
}
const VENDEUR = {
  denomination: 'Editeur de recette',
  forme: 'SAS',
  capital: '1 000 EUR',
  siren: '994493435',
  rcs: '994 493 435 R.C.S. Paris',
  adresse: '1 rue de la Recette, 75001 Paris',
  courriel: 'recette@example.invalid',
  tva: null,
}
// Assez long pour que `encode(..., 'base64')` y glisse des retours a la ligne.
const PDF = Buffer.concat([
  Buffer.from('%PDF-1.7\n', 'latin1'),
  Buffer.alloc(600, 0x41),
  Buffer.from('\n%%EOF\n', 'latin1'),
])
const empreinteDe = (octets) => createHash('sha256').update(octets).digest('hex')

/**
 * La facturation mensuelle (0116), sur PostgreSQL et PostgREST reels : ce que
 * PGlite ne peut pas montrer.
 *
 *   - les droits tels que HTTP les voit : neuf fonctions pour la seule session
 *     d'agence, dix-neuf pour le seul serveur, les fonctions internes et les
 *     cinq tables pour personne, sous chaque role qui se presente avec un
 *     vrai jeton. Une session sans second facteur, ou sans agence, appelle
 *     les neuf fonctions et n'en recoit rien ;
 *   - le JSON que l'application recoit, cle pour cle : ses schemas sont
 *     stricts, et une cle de trop laisserait une facture sans document ou un
 *     prelevement sans depart. Le document sort en base64 sur une seule ligne ;
 *   - un mois entier par les appels de l'application : coordonnees, mandat,
 *     cloture, document, annonce, prelevement refuse, carte, facture reglee ;
 *   - quatre courses sur deux connexions : deux clotures simultanees passent
 *     l'une apres l'autre et la suite des numeros reste continue ; une carte
 *     reservee sur un acte pendant la cloture, dans les deux ordres, ne
 *     laisse jamais un acte regle deux fois, avec sa contre-preuve ; carte et
 *     prelevement demandes au meme instant ne laissent qu'un essai, avec sa
 *     contre-preuve ; deux passages simultanes ne presentent pas deux fois le
 *     meme prelevement et ne s'attendent pas.
 */
export async function verifierFacturationMensuelle(db, connexion, adresse, secret) {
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
      signal: AbortSignal.timeout(8000),
    })
    return { status: r.status, corps: await r.json().catch(() => null) }
  }
  const appeler = (jwt, fonction, args = {}) => demander(jwt, `/rpc/${fonction}`, 'POST', args)
  /** Un appel qui doit aboutir : rend ce que la fonction rend. */
  const obtenir = async (jwt, fonction, args = {}) => {
    const r = await appeler(jwt, fonction, args)
    assert.equal(r.status, 200, `${fonction} : HTTP ${r.status} ${JSON.stringify(r.corps)}`)
    return r.corps
  }
  const refuseParLesDroits = (reponse, quoi) => {
    assert([401, 403].includes(reponse.status), `${quoi} accessible : HTTP ${reponse.status}`)
    assert.equal(reponse.corps?.code, '42501', `${quoi} doit etre refuse par les droits SQL`)
  }
  const cles = (objet) => Object.keys(objet).sort()
  const lire = async (sql, parametres = []) => (await db.query(sql, parametres)).rows
  const un = async (sql, parametres = []) => Object.values((await lire(sql, parametres))[0])[0]
  /** Le premier jour, a Paris, du mois d'il y a `n` mois. */
  const debutDuMois = (n) =>
    un(
      `select to_char(date_trunc('month', now() at time zone 'Europe/Paris')
                      - make_interval(months => $1), 'YYYY-MM-DD')`,
      [n],
    )

  const agences = []
  const comptes = []
  const dossiers = []
  const definitions = new Map()
  const serveur = await signer({ role: 'serveur' })
  const depuis = await debutDuMois(8)

  /** Une agence verifiee, son administrateur et un simple membre, en session a deux facteurs. */
  async function agence(nom, siren) {
    const id = randomUUID()
    const admin = randomUUID()
    const membre = randomUUID()
    const domaine = `${nom}-${id.replaceAll('-', '')}.invalid`
    await db.query('begin')
    try {
      await db.query(
        `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le)
         values($1,$2,$3,$4,'CPI recette','verifiee',now())`,
        [id, `Agence ${nom}`, domaine, siren],
      )
      for (const [compte, boite, role] of [
        [admin, 'admin', 'admin'],
        [membre, 'membre', 'membre'],
      ]) {
        await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
          compte,
          `${boite}@${domaine}`,
        ])
        await db.query(
          'insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,$3)',
          [id, compte, role],
        )
      }
      await db.query('commit')
    } catch (erreur) {
      await db.query('rollback')
      throw erreur
    }
    agences.push(id)
    comptes.push(admin, membre)
    return {
      id,
      siren,
      admin,
      courriel: `admin@${domaine}`,
      claims: { role: 'authenticated', sub: admin, aal: 'aal2' },
      jeton: await signer({ role: 'authenticated', sub: admin, aal: 'aal2' }),
      jetonMembre: await signer({ role: 'authenticated', sub: membre, aal: 'aal2' }),
    }
  }
  /** L'agence enregistre ses coordonnees par l'appel de l'application. */
  async function coordonnees(a) {
    assert.equal(
      await obtenir(a.jeton, 'enregistrer_facturation', {
        la_raison: 'Agence de recette SAS',
        l_adresse: '12 rue de la Charité',
        le_code: '69002',
        la_ville: 'Lyon',
        la_tva: '',
      }),
      'enregistre',
    )
  }
  /** Un mandat signe, par les appels de l'application et du serveur. */
  async function mandatSigne(a) {
    const n = randomUUID().replaceAll('-', '')
    const demande = await obtenir(a.jeton, 'preparer_mandat')
    assert(demande, 'Demande de mandat refusee')
    const client = demande.client ?? `cus_${n}`
    if (!demande.client)
      assert.equal(
        await obtenir(serveur, 'rattacher_client_facturation', {
          l_agence: a.id,
          le_client: client,
        }),
        true,
      )
    assert.equal(
      await obtenir(serveur, 'rattacher_session_mandat', {
        le_mandat: demande.id,
        la_session: `cs_${n}`,
      }),
      true,
    )
    assert.equal(
      await obtenir(serveur, 'rapprocher_mandat', {
        le_mandat: demande.id,
        la_session: `cs_${n}`,
        le_client: client,
        le_statut: 'actif',
        le_moyen: `pm_${n}`,
        la_ref_mandat: `mandate_${n}`,
        la_reference: `CLOISON-${n.slice(0, 12).toUpperCase()}`,
        l_iban_fin: '2606',
        le_pays: 'FR',
      }),
      true,
    )
    return { id: demande.id, client, moyen: `pm_${n}`, mandat: `mandate_${n}`, session: `cs_${n}` }
  }
  /** Un acte signe par l'agence il y a `n` mois, et facture 29 euros. */
  async function acte(a, n, jours = 3) {
    const dossier = randomUUID()
    await db.query(
      "insert into dossiers(id,agence_id,email_locataire) values($1,$2,'locataire@example.invalid')",
      [dossier, a.id],
    )
    dossiers.push(dossier)
    return un(
      `insert into factures_actes(agence_id,dossier_id,montant_cents,cree_le)
       values($1,$2,2900,
         ((date_trunc('month', now() at time zone 'Europe/Paris') - make_interval(months => $3)
           + make_interval(days => $4, hours => 10)) at time zone 'Europe/Paris'))
       returning id`,
      [a.id, dossier, n, jours],
    )
  }
  const cloturer = (maximum = 3) =>
    obtenir(serveur, 'cloturer_releves', {
      le_vendeur: VENDEUR,
      le_taux: null,
      le_depuis: depuis,
      le_maximum: maximum,
    })
  const relevesDe = (a) =>
    lire(
      `select id, numero, mois::text, rang, net_cents, prelevement_prevu_le::text prevu,
              echeance_le::text echeance, paye_le, annonce_le
         from releves_actes where agence_id=$1 order by mois, rang`,
      [a.id],
    )
  /** Rend son document a chaque releve qui l'attend, comme le passage du serveur. */
  async function documenter() {
    for (;;) {
      const attente = await obtenir(serveur, 'releves_sans_document')
      if (attente.length === 0) return
      for (const r of attente)
        assert.equal(
          await obtenir(serveur, 'consigner_document_releve', {
            le_releve: r.id,
            le_document: PDF.toString('base64'),
            l_empreinte: empreinteDe(PDF),
          }),
          true,
        )
    }
  }
  /** Retouche des releves emis, gardes leves : seul un essai a besoin de le faire. */
  async function retoucher(sql, parametres) {
    await db.query('alter table releves_actes disable trigger releve_fige')
    try {
      await db.query(sql, parametres)
    } finally {
      await db.query('alter table releves_actes enable trigger releve_fige')
    }
  }
  /** Recule la date du prelevement annonce et celle de son annonce. */
  const vieillir = (releves, jours = 6) =>
    retoucher(
      `update releves_actes
          set prelevement_prevu_le = prelevement_prevu_le - $2::integer,
              annonce_le = clock_timestamp() - make_interval(days => $2)
        where id = any($1::uuid[])`,
      [releves, jours],
    )
  /** Ce que la base retient de nos agences : un refus n'y change rien. */
  const traces = async () =>
    (
      await lire(
        `select (select count(*)::int from facturation_agences where agence_id=any($1::uuid[])) coordonnees,
                (select count(*)::int from mandats_prelevement where agence_id=any($1::uuid[])) mandats,
                (select count(*)::int from releves_actes where agence_id=any($1::uuid[])) releves,
                (select count(*)::int from reglements_releves q join releves_actes v on v.id=q.releve_id
                  where v.agence_id=any($1::uuid[])) essais,
                (select count(*)::int from reglements_actes r join factures_actes f on f.id=r.facture_id
                  where f.agence_id=any($1::uuid[])) cartes,
                (select count(*)::int from releves_actes where agence_id=any($1::uuid[])
                  and (document is not null or annonce_le is not null or paye_le is not null)) avances`,
        [agences],
      )
    )[0]
  /** Deux connexions directes, chacune dans sa transaction et sous son role. */
  async function surDeuxConnexions(roles, course) {
    const clients = roles.map(
      () => new Client({ connectionString: connexion, connectionTimeoutMillis: 2000 }),
    )
    const connectes = new Set()
    try {
      for (const [i, c] of clients.entries()) {
        await c.connect()
        connectes.add(c)
        const claims = roles[i]
        await c.query(`begin; set local role ${claims.role}; set local statement_timeout='8s'`)
        await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)])
      }
      return await course(...clients)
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
  /** La premiere transaction reste ouverte : la seconde attend-elle, et que rend-elle ensuite ? */
  async function seconder(premier, lancer) {
    const seconde = lancer().then(
      (rendu) => ({ rendu }),
      (erreur) => ({ erreur: erreur.code }),
    )
    const etat = await Promise.race([
      seconde.then(() => 'rendue'),
      new Promise((r) => setTimeout(() => r('attend'), 500)),
    ])
    await premier.query('commit')
    return { etat, ...(await seconde) }
  }
  const CLOTURE = [
    'select cloturer_releves($1::jsonb, null, $2::date, 3) r',
    [JSON.stringify(VENDEUR), depuis],
  ]
  /** Remplace une fonction par une version sabotee ; l'originale est gardee pour etre remise. */
  async function saboter(signature, motif, remplacement) {
    if (!definitions.has(signature))
      definitions.set(
        signature,
        await un('select pg_get_functiondef($1::regprocedure)', [signature]),
      )
    const origine = definitions.get(signature)
    assert.match(origine, motif, `Garde introuvable dans ${signature}`)
    await db.query(origine.replace(motif, remplacement))
  }
  const restaurer = async (signature) => db.query(definitions.get(signature))

  try {
    const A = await agence('mensuelle', '552100554')
    const B = await agence('voisine', '732829320')

    // 1. Les droits, vus par HTTP. Chaque appel porte des arguments valides :
    //    ouvert par erreur, il ecrirait, et le decompte final le dirait.
    const facture = await acte(A, 0)
    const POUR_L_AGENCE = {
      enregistrer_facturation: {
        la_raison: 'Agence de recette SAS',
        l_adresse: '12 rue de la Charité',
        le_code: '69002',
        la_ville: 'Lyon',
        la_tva: '',
      },
      ma_facturation: { depuis },
      preparer_mandat: {},
      retirer_mandat: {},
      reserver_reglement_releve: { le_releve: randomUUID(), le_moyen: 'carte' },
      releves_de_mon_agence: { avant: null },
      document_de_mon_releve: { le_releve: randomUUID() },
      factures_de_mon_agence: { avant: null },
      reserver_reglement_acte: { la_facture: facture },
    }
    assert.deepEqual(Object.keys(POUR_L_AGENCE), Object.keys(RIEN))
    const POUR_LE_SERVEUR = {
      rattacher_client_facturation: { l_agence: A.id, le_client: 'cus_refuse' },
      rattacher_session_mandat: { le_mandat: randomUUID(), la_session: 'cs_refuse' },
      rapprocher_mandat: {
        le_mandat: randomUUID(),
        la_session: 'cs_refuse',
        le_client: 'cus_refuse',
        le_statut: 'actif',
        le_moyen: 'pm_refuse',
        la_ref_mandat: 'mandate_refuse',
        la_reference: 'CLOISON-REFUSE',
        l_iban_fin: '2606',
        le_pays: 'FR',
      },
      desactiver_mandat: { la_ref_mandat: 'mandate_refuse' },
      mandats_a_rapprocher: {},
      mandats_a_detacher: {},
      mandat_detache: { le_mandat: randomUUID() },
      cloturer_releves: { le_vendeur: VENDEUR, le_taux: null, le_depuis: depuis, le_maximum: 3 },
      releves_sans_document: {},
      consigner_document_releve: {
        le_releve: randomUUID(),
        le_document: PDF.toString('base64'),
        l_empreinte: empreinteDe(PDF),
      },
      prelevements_a_presenter: {},
      rattacher_reglement_releve: {
        le_id: randomUUID(),
        la_session: null,
        le_paiement: 'pi_refuse',
      },
      rapprocher_reglement_releve: {
        le_id: randomUUID(),
        le_releve: randomUUID(),
        la_session: null,
        le_paiement: 'pi_refuse',
        montant: 2900,
        devise: 'eur',
        statut: 'paye',
        le_motif: null,
        rembourse: 0,
        conteste: false,
      },
      reglements_releves_a_rapprocher: {},
      releves_a_examiner: {},
      releves_a_annoncer: {},
      annoncer_releve: { le_releve: randomUUID() },
      echecs_prelevement_a_annoncer: {},
      annoncer_echec_prelevement: { le_id: randomUUID() },
    }
    const INTERNES = {
      administre_agence_courante: {},
      vendeur_de_facture_valide: { v: VENDEUR },
      contacts_facturation: { l_agence: A.id },
    }
    const SUR_LES_TABLES = {
      facturation_agences: {
        ligne: {
          agence_id: A.id,
          raison_sociale: 'Intrus',
          adresse: '1 rue Intruse',
          code_postal: '75001',
          ville: 'Paris',
        },
        filtre: `agence_id=eq.${A.id}`,
        retouche: { ville: 'Ailleurs' },
      },
      mandats_prelevement: {
        ligne: { agence_id: A.id },
        filtre: `agence_id=eq.${A.id}`,
        retouche: { etat: 'inactif' },
      },
      series_factures: {
        ligne: { serie: 'F2099', dernier: 41 },
        filtre: 'serie=like.F*',
        retouche: { dernier: 0 },
      },
      releves_actes: {
        ligne: { agence_id: A.id, mois: depuis, rang: 1, numero: 'F2099-000001' },
        filtre: `agence_id=eq.${A.id}`,
        retouche: { net_cents: 0 },
      },
      reglements_releves: {
        ligne: { releve_id: randomUUID(), moyen: 'carte', montant_cents: 1 },
        filtre: 'montant_cents=gt.0',
        retouche: { etat: 'paye' },
      },
    }
    const identites = {
      anonyme: null,
      anon: await signer({ role: 'anon' }),
      porteur_lien: await signer({
        role: 'porteur_lien',
        role_partie: 'locataire',
        dossier_id: dossiers[0],
        jti: randomUUID(),
      }),
      depot_piece: await signer({
        role: 'depot_piece',
        role_partie: 'garant',
        dossier_id: dossiers[0],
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
      coordonnees: 0,
      mandats: 0,
      releves: 0,
      essais: 0,
      cartes: 0,
      avances: 0,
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
      for (const f of ['releve_fige', 'creance_relevee_figee']) {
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
    // appelle les neuf fonctions : elle n'a pas d'agence courante, et ne recoit rien.
    const sansAgence = {
      'sans second facteur': await signer({ role: 'authenticated', sub: A.admin, aal: 'aal1' }),
      'sans agence': await signer({ role: 'authenticated', sub: randomUUID(), aal: 'aal2' }),
    }
    for (const [qui, jwt] of Object.entries(sansAgence))
      for (const [f, args] of Object.entries(POUR_L_AGENCE))
        assert.deepEqual(
          await appeler(jwt, f, args),
          { status: 200, corps: RIEN[f] },
          `${f} ${qui}`,
        )
    assert.deepEqual(await traces(), avant, 'Un appel refuse a ecrit dans la facturation')
    console.log(
      `OK : facturation mensuelle fermee via HTTP, ${refus} refus sous neuf identites, et rien sans agence courante`,
    )

    // 2. Les coordonnees et le mandat, par les appels de l'application.
    const saisie = POUR_L_AGENCE.enregistrer_facturation
    assert.equal(await obtenir(A.jetonMembre, 'enregistrer_facturation', saisie), 'refuse')
    assert.equal(
      await obtenir(A.jeton, 'enregistrer_facturation', { ...saisie, le_code: '6900' }),
      'invalide',
    )
    assert.equal(
      await obtenir(A.jeton, 'enregistrer_facturation', { ...saisie, la_tva: 'FR40123456789' }),
      'tva',
    )
    assert.equal(await obtenir(A.jeton, 'preparer_mandat'), null, 'Mandat ouvert sans coordonnees')
    assert.equal(
      await obtenir(A.jeton, 'enregistrer_facturation', {
        ...saisie,
        la_raison: '  Agence   de recette SAS ',
        la_tva: `fr 12 ${A.siren}`,
      }),
      'enregistre',
    )
    assert.equal(
      await obtenir(A.jetonMembre, 'preparer_mandat'),
      null,
      'Mandat ouvert par un membre',
    )
    const demande = await obtenir(A.jeton, 'preparer_mandat')
    assert.deepEqual(cles(demande), CLES.demande)
    assert.match(demande.id, UUID)
    assert.match(demande.cree_le, INSTANT)
    assert.deepEqual(
      [demande.agence, demande.client, demande.session, demande.raison_sociale],
      [A.id, null, null, 'Agence de recette SAS'],
    )
    // La meme demande reprend : une page ouverte deux fois n'ouvre pas deux mandats.
    assert.equal((await obtenir(A.jeton, 'preparer_mandat')).id, demande.id)
    const mandat = await mandatSigne(A)
    assert.equal(mandat.id, demande.id)
    // Relue une seconde fois par le serveur, la meme signature ne change rien.
    assert.deepEqual(await obtenir(serveur, 'mandats_a_rapprocher'), [])
    for (const jwt of [A.jeton, A.jetonMembre]) {
      const etat = await obtenir(jwt, 'ma_facturation', { depuis })
      assert.deepEqual(cles(etat), CLES.etat)
      assert.deepEqual(cles(etat.coordonnees), CLES.coordonnees)
      assert.deepEqual(cles(etat.mandat), CLES.mandat)
      assert.deepEqual(cles(etat.mois), ['actes', 'mois', 'regle_cents', 'total_cents'])
      assert.deepEqual(cles(etat.attente), ['actes', 'total_cents'])
      assert.match(etat.mandat.actif_le, INSTANT)
      assert.match(etat.mois.mois, JOUR)
      assert.deepEqual(
        [etat.admin, etat.siren, etat.coordonnees.tva, etat.mandat.iban_fin, etat.mandat.pays],
        [jwt === A.jeton, A.siren, `FR12${A.siren}`, '2606', 'FR'],
      )
      assert.deepEqual(
        [etat.mandat_en_cours, etat.mois.actes, etat.mois.total_cents, etat.attente.actes],
        [false, 1, 2900, 0],
      )
    }
    console.log('OK : coordonnees et mandat par HTTP, refuses a un membre, lus par toute l agence')

    // 3. Un mois entier. Trois actes il y a deux mois ; la voisine en a un, sans coordonnees.
    const actes = [await acte(A, 2, 2), await acte(A, 2, 9), await acte(A, 2, 20)]
    await acte(B, 2)
    const bilan = await cloturer()
    assert.deepEqual(cles(bilan), CLES.bilan)
    assert.equal(bilan.emis, 1)
    assert(bilan.incomplets >= 1, 'La voisine sans coordonnees devait etre comptee')
    assert.deepEqual(await relevesDe(B), [])
    // Rejouee, la cloture n'emet rien de plus.
    assert.equal((await cloturer()).emis, 0)
    const [emis] = await relevesDe(A)
    assert.match(emis.numero, NUMERO)
    const attente = (await obtenir(serveur, 'releves_sans_document')).filter(
      (r) => r.id === emis.id,
    )
    assert.equal(attente.length, 1)
    const r = attente[0]
    assert.deepEqual(cles(r), CLES.emis)
    assert.deepEqual(r.vendeur, VENDEUR)
    assert.deepEqual(cles(r.acheteur), CLES.acheteur)
    assert.deepEqual(cles(r.mandat), ['iban_fin', 'reference'])
    assert.equal(r.lignes.length, 3)
    for (const l of r.lignes) {
      assert.deepEqual(cles(l), CLES.ligne)
      assert.match(l.signe_le, INSTANT)
      assert.deepEqual([l.ttc_cents, l.ht_cents, l.tva_cents, l.regle], [2900, 2900, 0, false])
    }
    assert.deepEqual(
      r.lignes.map((l) => l.facture),
      actes,
    )
    assert.match(r.emis_le, INSTANT)
    for (const jour of [r.mois, r.echeance_le, r.prelevement_prevu_le]) assert.match(jour, JOUR)
    assert.deepEqual(
      [r.actes, r.total_ttc_cents, r.total_ht_cents, r.total_tva_cents, r.tva_taux, r.net_cents],
      [3, 8700, 8700, 0, null, 8700],
    )
    assert.deepEqual(
      [r.acheteur.siren, r.acheteur.tva, r.acheteur.pays, r.acheteur.raison_sociale],
      [A.siren, `FR12${A.siren}`, 'FR', 'Agence de recette SAS'],
    )
    // Cinq jours avant le prelevement, trente avant l'echeance, au calendrier de Paris.
    assert.deepEqual(
      [r.prelevement_prevu_le, r.echeance_le],
      Object.values(
        (
          await lire(
            `select (($1::timestamptz at time zone 'Europe/Paris')::date + 5)::text a,
                    (($1::timestamptz at time zone 'Europe/Paris')::date + 30)::text b`,
            [r.emis_le],
          )
        )[0],
      ),
    )

    // Le document : scelle une fois, verifie a l'entree, lu par son agence seule.
    const consigner = (document, empreinte) =>
      obtenir(serveur, 'consigner_document_releve', {
        le_releve: emis.id,
        le_document: document.toString('base64'),
        l_empreinte: empreinte,
      })
    assert.equal(await obtenir(A.jeton, 'document_de_mon_releve', { le_releve: emis.id }), null)
    assert.equal(await consigner(PDF, 'a'.repeat(64)), false, 'Empreinte fausse acceptee')
    assert.equal(await consigner(PDF, empreinteDe(PDF)), true)
    assert.equal(await consigner(PDF, empreinteDe(PDF)), true, 'Le meme document doit etre accepte')
    const autre = Buffer.concat([PDF, Buffer.from('ajout')])
    assert.equal(await consigner(autre, empreinteDe(autre)), false, 'Document remplace')
    for (const jwt of [A.jeton, A.jetonMembre]) {
      const rendu = await obtenir(jwt, 'document_de_mon_releve', { le_releve: emis.id })
      assert.deepEqual(cles(rendu), ['document', 'empreinte', 'numero'])
      // Sur une seule ligne : PostgreSQL coupe son base64 tous les 76 caracteres.
      assert.match(rendu.document, /^[A-Za-z0-9+/]+={0,2}$/)
      assert(rendu.document.length > 76)
      assert(Buffer.from(rendu.document, 'base64').equals(PDF))
      assert.deepEqual([rendu.numero, rendu.empreinte], [emis.numero, empreinteDe(PDF)])
    }
    assert.equal(await obtenir(B.jeton, 'document_de_mon_releve', { le_releve: emis.id }), null)
    assert.deepEqual(await obtenir(B.jeton, 'releves_de_mon_agence', { avant: null }), [])

    // L'annonce : aux administrateurs seulement, une fois.
    const annonces = (await obtenir(serveur, 'releves_a_annoncer')).filter((x) => x.id === emis.id)
    assert.equal(annonces.length, 1)
    assert.deepEqual(cles(annonces[0]), CLES.annonce)
    assert.deepEqual(annonces[0].contacts, [A.courriel])
    assert.deepEqual(
      [annonces[0].total_cents, annonces[0].net_cents, annonces[0].iban_fin, annonces[0].actes],
      [8700, 8700, '2606', 3],
    )
    // La date du prelevement venue, rien ne part a la banque avant l'annonce,
    // ni avant qu'elle ait deux jours.
    await retoucher(
      'update releves_actes set prelevement_prevu_le = prelevement_prevu_le - 6 where id=$1',
      [emis.id],
    )
    assert.deepEqual(await obtenir(serveur, 'prelevements_a_presenter'), [])
    assert.equal(await obtenir(serveur, 'annoncer_releve', { le_releve: emis.id }), true)
    assert.equal(await obtenir(serveur, 'annoncer_releve', { le_releve: emis.id }), false)
    assert.deepEqual(await obtenir(serveur, 'prelevements_a_presenter'), [])
    await retoucher(
      "update releves_actes set annonce_le = clock_timestamp() - interval '47 hours' where id=$1",
      [emis.id],
    )
    assert.deepEqual(await obtenir(serveur, 'prelevements_a_presenter'), [])
    await retoucher(
      "update releves_actes set annonce_le = clock_timestamp() - interval '49 hours' where id=$1",
      [emis.id],
    )

    // Ce que l'agence lit de sa facture avant le prelevement.
    const [lu] = await obtenir(A.jetonMembre, 'releves_de_mon_agence', { avant: null })
    assert.deepEqual(cles(lu), CLES.releve)
    assert.match(lu.emis_le, INSTANT)
    assert.deepEqual(
      [lu.id, lu.numero, lu.actes, lu.net_cents, lu.document, lu.reglement, lu.prelevements],
      [emis.id, emis.numero, 3, 8700, true, null, 0],
    )
    assert.deepEqual(
      [lu.anomalie, lu.dernier_echec, lu.moyen, lu.paye_le],
      [false, null, null, null],
    )

    // Le prelevement part, une fois ; la banque le refuse ; l'agence en est prevenue.
    const [presente] = await obtenir(serveur, 'prelevements_a_presenter')
    assert.deepEqual(cles(presente), CLES.reservation)
    assert.match(presente.cree_le, INSTANT)
    assert.deepEqual(
      [presente.releve, presente.numero, presente.montant, presente.moyen, presente.client],
      [emis.id, emis.numero, 8700, 'prelevement', mandat.client],
    )
    assert.deepEqual(
      [presente.moyen_ref, presente.mandat_ref, presente.session, presente.paiement],
      [mandat.moyen, mandat.mandat, null, null],
    )
    assert.deepEqual(await obtenir(serveur, 'prelevements_a_presenter'), [])
    const paiement = `pi_${randomUUID().replaceAll('-', '')}`
    assert.equal(
      await obtenir(serveur, 'rattacher_reglement_releve', {
        le_id: presente.id,
        la_session: null,
        le_paiement: paiement,
      }),
      true,
    )
    // Un prelevement en cours ferme la carte : un seul essai vivant par facture.
    assert.equal(
      await obtenir(A.jeton, 'reserver_reglement_releve', {
        le_releve: emis.id,
        le_moyen: 'carte',
      }),
      null,
    )
    await db.query(
      "update reglements_releves set prochain_rapprochement=clock_timestamp()-interval '1 minute' where id=$1",
      [presente.id],
    )
    const aRelire = (await obtenir(serveur, 'reglements_releves_a_rapprocher')).filter(
      (x) => x.id === presente.id,
    )
    assert.deepEqual(aRelire, [
      { id: presente.id, moyen: 'prelevement', session_ref: null, paiement_ref: paiement },
    ])
    const rapprocher = (essai, statut, extra = {}) =>
      obtenir(serveur, 'rapprocher_reglement_releve', {
        le_id: essai,
        le_releve: emis.id,
        la_session: null,
        le_paiement: paiement,
        montant: 8700,
        devise: 'eur',
        statut,
        le_motif: null,
        rembourse: 0,
        conteste: false,
        ...extra,
      })
    assert.equal(await rapprocher(presente.id, 'echec', { le_motif: 'provision' }), true)
    const refuses = (await obtenir(serveur, 'echecs_prelevement_a_annoncer')).filter(
      (x) => x.releve === emis.id,
    )
    assert.equal(refuses.length, 1)
    assert.deepEqual(cles(refuses[0]), CLES.refus)
    assert.deepEqual(
      [refuses[0].id, refuses[0].motif, refuses[0].net_cents, refuses[0].contacts],
      [presente.id, 'provision', 8700, [A.courriel]],
    )
    assert.equal(await obtenir(serveur, 'annoncer_echec_prelevement', { le_id: presente.id }), true)
    assert.equal(
      await obtenir(serveur, 'annoncer_echec_prelevement', { le_id: presente.id }),
      false,
    )
    const [apresRefus] = await obtenir(A.jeton, 'releves_de_mon_agence', { avant: null })
    assert.deepEqual(
      [apresRefus.reglement, apresRefus.dernier_echec, apresRefus.prelevements],
      [null, 'provision', 1],
    )

    // L'administrateur regle par carte ; un membre ne le peut pas, ni l'agence voisine.
    const reserver = (jwt, moyen) =>
      obtenir(jwt, 'reserver_reglement_releve', { le_releve: emis.id, le_moyen: moyen })
    assert.equal(await reserver(A.jetonMembre, 'carte'), null)
    assert.equal(await reserver(B.jeton, 'carte'), null)
    const carte = await reserver(A.jeton, 'carte')
    assert.deepEqual(cles(carte), CLES.reservation)
    assert.deepEqual(
      [carte.releve, carte.montant, carte.moyen, carte.moyen_ref, carte.mandat_ref],
      [emis.id, 8700, 'carte', null, null],
    )
    // La meme reservation reprend ; l'autre moyen attend la fin de celui-ci.
    assert.equal((await reserver(A.jeton, 'carte')).id, carte.id)
    assert.equal(await reserver(A.jeton, 'prelevement'), null)
    const session = `cs_${randomUUID().replaceAll('-', '')}`
    assert.equal(
      await obtenir(serveur, 'rattacher_reglement_releve', {
        le_id: carte.id,
        la_session: session,
        le_paiement: null,
      }),
      true,
    )
    const paye = { la_session: session, le_paiement: `pi_${session.slice(3)}` }
    assert.equal(await rapprocher(carte.id, 'paye', paye), true)
    const [regle] = await obtenir(A.jetonMembre, 'releves_de_mon_agence', { avant: null })
    assert.match(regle.paye_le, INSTANT)
    assert.deepEqual([regle.reglement, regle.moyen, regle.anomalie], ['paye', 'carte', false])
    const liste = await obtenir(A.jeton, 'factures_de_mon_agence', { avant: null })
    for (const l of liste) assert.deepEqual(cles(l), CLES.acte)
    assert.deepEqual(
      liste.map((l) => [l.id, l.etat, l.releve, l.paye_le !== null]).sort(),
      [
        ...actes.map((id) => [id, 'paye', emis.numero, true]),
        [facture, 'a_regler', null, false],
      ].sort(),
    )
    // Un acte porte sur une facture ne se regle plus seul.
    assert.equal(await obtenir(A.jeton, 'reserver_reglement_acte', { la_facture: actes[0] }), null)
    assert.equal(await reserver(A.jeton, 'carte'), null, 'Une facture reglee se reglait encore')
    assert.equal(await obtenir(serveur, 'releves_a_examiner'), 0)
    console.log(
      'OK : un mois entier par HTTP, de la cloture a la facture reglee, cle pour cle avec l application',
    )

    // 4. Deux clotures simultanees passent l'une apres l'autre.
    const C = await agence('cloture', '401111112')
    await coordonnees(C)
    await acte(C, 4)
    await acte(C, 3)
    const course1 = await surDeuxConnexions(
      [{ role: 'serveur' }, { role: 'serveur' }],
      async (a, b) => {
        const premiere = (await a.query(...CLOTURE)).rows[0].r
        const enAttente = seconder(a, () => b.query(...CLOTURE).then((x) => x.rows[0].r))
        // La seconde attend le verrou de la cloture, et rien d'autre.
        await new Promise((r) => setTimeout(r, 250))
        const verrous = await lire(
          "select locktype, mode from pg_locks where not granted and locktype='advisory'",
        )
        const seconde = await enAttente
        await b.query('commit')
        return { premiere, seconde, verrous }
      },
    )
    assert.equal(course1.premiere.emis, 2)
    assert.equal(course1.verrous.length, 1, 'La seconde cloture devait attendre la premiere')
    assert.equal(course1.seconde.etat, 'attend')
    assert.equal(course1.seconde.rendu.emis, 0, 'Un mois a ete releve deux fois')
    assert.deepEqual(
      (await relevesDe(C)).map((v) => [v.rang, v.net_cents]),
      [
        [1, 2900],
        [1, 2900],
      ],
    )
    // La suite des numeros est continue, sans doublon, et suit l'ordre d'emission.
    const serie = await lire(
      `select numero, substring(numero from 7)::int n,
              rank() over (order by emis_le, numero)::int ordre
         from releves_actes order by numero`,
    )
    assert.deepEqual(
      serie.map((s) => [s.n, s.ordre]),
      serie.map((_, i) => [i + 1, i + 1]),
    )
    assert.equal(
      await un('select dernier from series_factures where serie=$1', [serie[0].numero.slice(0, 5)]),
      serie.length,
    )
    console.log(
      'OK : deux clotures simultanees, une seule emet, la suite des numeros reste continue',
    )

    //    Des factures emises au meme instant se rangent par leur numero, et le
    //    repere d'une page reprend juste apres lui. Une horloge a la milliseconde
    //    suffit a les confondre : l'essai force ici cet instant commun.
    const H = await agence('instant', '408888889')
    await coordonnees(H)
    for (const mois of [7, 6, 5, 4, 3]) await acte(H, mois)
    assert.equal((await cloturer(10)).emis, 5)
    await retoucher(
      `update releves_actes
          set emis_le = (select min(x.emis_le) from releves_actes x where x.agence_id = $1)
        where agence_id = $1`,
      [H.id],
    )
    const numerosH = (await relevesDe(H))
      .map((v) => v.numero)
      .sort()
      .reverse()
    const pageH = await obtenir(H.jetonMembre, 'releves_de_mon_agence', { avant: null })
    assert.equal(new Set(pageH.map((v) => v.emis_le)).size, 1, 'Les instants devaient se confondre')
    assert.deepEqual(
      pageH.map((v) => v.numero),
      numerosH,
      'Au meme instant, le numero doit departager',
    )
    assert.deepEqual(
      (await obtenir(H.jetonMembre, 'releves_de_mon_agence', { avant: pageH[1].id })).map(
        (v) => v.numero,
      ),
      numerosH.slice(2),
      'Le repere doit reprendre juste apres lui',
    )
    console.log(
      'OK : cinq factures ramenees au meme instant se lisent par leur numero, page apres page',
    )

    // 5. Une carte sur un acte et la cloture de son mois, dans les deux ordres.
    //    La carte d'abord : la cloture attend, puis reporte le mois.
    const D = await agence('carte', '402222223')
    await coordonnees(D)
    const acteD = await acte(D, 2)
    const course2 = await surDeuxConnexions([D.claims, { role: 'serveur' }], async (a, b) => {
      const reservation = (await a.query('select reserver_reglement_acte($1) r', [acteD])).rows[0].r
      const seconde = await seconder(a, () => b.query(...CLOTURE).then((x) => x.rows[0].r))
      await b.query('commit')
      return { reservation, seconde }
    })
    assert.equal(course2.reservation?.facture, acteD)
    assert.equal(course2.seconde.etat, 'attend')
    assert.equal(course2.seconde.rendu.emis, 0)
    assert(course2.seconde.rendu.reportes >= 1, 'Le mois devait etre reporte')
    assert.deepEqual(await relevesDe(D), [], 'Un acte en cours de reglement a ete releve')
    // La carte expiree, le mois se releve au passage suivant.
    await db.query("update reglements_actes set etat='expire' where facture_id=$1", [acteD])
    assert.equal((await cloturer()).emis, 1)
    assert.equal((await relevesDe(D)).length, 1)

    //    La cloture d'abord : la carte attend, puis se voit refusee.
    const signature = 'public.reserver_reglement_acte(uuid)'
    async function carteApresCloture(nom, siren) {
      const E = await agence(nom, siren)
      await coordonnees(E)
      const f = await acte(E, 2)
      const course = await surDeuxConnexions([{ role: 'serveur' }, E.claims], async (a, b) => {
        const cloture = (await a.query(...CLOTURE)).rows[0].r
        const seconde = await seconder(a, () =>
          b.query('select reserver_reglement_acte($1) r', [f]).then((x) => x.rows[0].r),
        )
        await b.query('commit')
        return { emis: cloture.emis, ...seconde }
      })
      return {
        emis: course.emis,
        etat: course.etat,
        reservee: course.rendu !== null,
        cartes: await un('select count(*)::int from reglements_actes where facture_id=$1', [f]),
        relevee: await un('select releve_id is not null from factures_actes where id=$1', [f]),
      }
    }
    const refusee = { emis: 1, etat: 'attend', reservee: false, cartes: 0, relevee: true }
    assert.deepEqual(await carteApresCloture('apres', '403333334'), refusee)
    try {
      await saboter(signature, / or f\.releve_id is not null/, '')
      // Sans la garde, l'acte deja facture se reserve encore : il se reglerait deux fois.
      assert.deepEqual(await carteApresCloture('sabotee', '404444445'), {
        ...refusee,
        reservee: true,
        cartes: 1,
      })
    } finally {
      await restaurer(signature)
    }
    assert.deepEqual(await carteApresCloture('remise', '405555556'), refusee, 'Garde non restauree')
    console.log(
      'OK : carte sur un acte et cloture de son mois, dans les deux ordres, avec contre-preuve restauree',
    )

    // 6. Carte et prelevement demandes au meme instant : un seul essai.
    const F = await agence('exclusive', '406666667')
    await coordonnees(F)
    await mandatSigne(F)
    for (const mois of [4, 3, 2]) await acte(F, mois)
    assert.equal((await cloturer()).emis, 3)
    const relevesF = await relevesDe(F)
    assert.equal(relevesF.length, 3)
    const reservation = 'public.reserver_reglement_releve(uuid,text)'
    async function deuxMoyens(releve) {
      const course = await surDeuxConnexions([F.claims, F.claims], async (a, b) => {
        const premiere = (await a.query("select reserver_reglement_releve($1,'carte') r", [releve]))
          .rows[0].r
        const seconde = await seconder(a, () =>
          b
            .query("select reserver_reglement_releve($1,'prelevement') r", [releve])
            .then((x) => x.rows[0].r),
        )
        await b.query(seconde.erreur ? 'rollback' : 'commit')
        return { premiere: premiere?.moyen, ...seconde }
      })
      return {
        ...course,
        vivants: await un(
          "select count(*)::int from reglements_releves where releve_id=$1 and etat not in ('expire','echec')",
          [releve],
        ),
      }
    }
    const unSeul = { premiere: 'carte', etat: 'attend', rendu: null, vivants: 1 }
    assert.deepEqual(await deuxMoyens(relevesF[0].id), unSeul)
    try {
      await saboter(
        reservation,
        /(where x\.id = le_releve and x\.agence_id = agence) for update;/,
        '$1;',
      )
      // Sans le verrou du releve, la seconde demande ne voit pas la premiere :
      // seul l'index d'unicite l'arrete, par une erreur au lieu d'un refus propre.
      assert.deepEqual(await deuxMoyens(relevesF[1].id), {
        premiere: 'carte',
        etat: 'attend',
        erreur: '23505',
        vivants: 1,
      })
    } finally {
      await restaurer(reservation)
    }
    assert.deepEqual(await deuxMoyens(relevesF[2].id), unSeul, 'Verrou du releve non restaure')
    console.log(
      'OK : carte et prelevement simultanes, un seul essai par facture, avec contre-preuve restauree',
    )

    // 7. Deux passages simultanes ne presentent pas deux fois le meme prelevement.
    const G = await agence('passages', '407777778')
    await coordonnees(G)
    await mandatSigne(G)
    for (const mois of [4, 3, 2]) await acte(G, mois)
    assert.equal((await cloturer()).emis, 3)
    const relevesG = (await relevesDe(G)).map((v) => v.id)
    await documenter()
    for (const id of relevesG)
      assert.equal(await obtenir(serveur, 'annoncer_releve', { le_releve: id }), true)
    await vieillir(relevesG)
    const course4 = await surDeuxConnexions(
      [{ role: 'serveur' }, { role: 'serveur' }],
      async (a, b) => {
        const premier = (await a.query('select prelevements_a_presenter() r')).rows[0].r
        // Le premier passage n'a pas rendu la main : le second avance sans l'attendre.
        const second = await Promise.race([
          b.query('select prelevements_a_presenter() r').then((x) => x.rows[0].r),
          new Promise((r) => setTimeout(() => r('attend'), 2000)),
        ])
        await a.query('commit')
        await b.query('commit')
        return { premier, second }
      },
    )
    assert.notEqual(course4.second, 'attend', 'Le second passage a attendu le premier')
    assert.equal(course4.premier.length, 2)
    assert.equal(course4.second.length, 1)
    assert.deepEqual(
      [...course4.premier, ...course4.second].map((x) => x.releve).sort(),
      [...relevesG].sort(),
    )
    assert.deepEqual(await obtenir(serveur, 'prelevements_a_presenter'), [])
    assert.equal(
      await un(
        `select count(*)::int from reglements_releves
          where releve_id=any($1::uuid[]) and moyen='prelevement' and automatique`,
        [relevesG],
      ),
      3,
    )
    console.log('OK : deux passages simultanes, chaque prelevement presente une fois, sans attente')
  } finally {
    await db.query('reset role')
    for (const origine of definitions.values()) await db.query(origine)
    // Ce qui est emis ne se supprime pas : seul un essai retire ses gardes, le temps de ranger.
    await db.query('alter table releves_actes disable trigger releve_fige')
    await db.query('alter table factures_actes disable trigger creance_relevee_figee')
    try {
      await db.query(
        `delete from reglements_releves where releve_id in
           (select id from releves_actes where agence_id=any($1::uuid[]))`,
        [agences],
      )
      await db.query(
        `delete from reglements_actes where facture_id in
           (select id from factures_actes where agence_id=any($1::uuid[]))`,
        [agences],
      )
      await db.query('delete from factures_actes where agence_id=any($1::uuid[])', [agences])
      await db.query('delete from releves_actes where agence_id=any($1::uuid[])', [agences])
      await db.query('delete from mandats_prelevement where agence_id=any($1::uuid[])', [agences])
      await db.query('delete from series_factures where not exists(select 1 from releves_actes)')
    } finally {
      await db.query('alter table factures_actes enable trigger creance_relevee_figee')
      await db.query('alter table releves_actes enable trigger releve_fige')
    }
    const parcours = (
      await db.query('select parcours from parcours_dossiers where dossier_id=any($1::uuid[])', [
        dossiers,
      ])
    ).rows.map((l) => l.parcours)
    await db.query('delete from dossiers where id=any($1::uuid[])', [dossiers])
    await db.query('delete from journal_parcours where parcours=any($1::uuid[])', [parcours])
    await db.query('delete from agences where id=any($1::uuid[])', [agences])
    await db.query('delete from auth.users where id=any($1::uuid[])', [comptes])
  }
}
