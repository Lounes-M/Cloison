import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { SignJWT } from 'jose'

/** Les cles d'un colocataire signe, celles que l'application valide (`lib/agences/departs.ts`). */
const CLES_MEMBRE = [
  'actes',
  'au_plus_tard',
  'conge_le',
  'dossier',
  'fin_le',
  'garantis',
  'places',
  'remplacants',
  'remplace_le',
  'signe_le',
]
/** Ce qu'une session sans agence courante recoit de chaque fonction des departs. */
const RIEN = {
  noter_evenement_colocataire: 0,
  annuler_evenement_colocataire: 0,
  rattacher_remplacant: false,
  departs_de_la_colocation: null,
}
const JOUR = /^\d{4}-\d\d-\d\d$/

/**
 * Le remplacement d'un colocataire (0113), sur PostgreSQL et PostgREST reels :
 * ce que PGlite ne peut pas montrer.
 *
 *   - les droits tels que HTTP les voit : quatre fonctions pour la seule
 *     session d'agence, les fonctions internes et la table d'appariement pour
 *     personne, sous chaque role qui se presente avec un vrai jeton. Une
 *     session sans second facteur, sans agence, ou d'une agence voisine
 *     appelle les quatre fonctions et n'en recoit rien ;
 *   - le JSON que l'application recoit : ses cles, ses jours, ses entiers ;
 *   - un depart suivi de bout en bout par les appels de l'application : le
 *     conge, le dossier du remplacant, son arrivee au bail, avec ce que le
 *     registre et les locataires en lisent sous leurs propres jetons ;
 *   - quatre saisies simultanees du meme conge n'en laissent qu'une ;
 *   - deux remplacants simultanes ne prennent pas la meme place ;
 *   - un conge qui s'annule pendant qu'un remplacant entre attend la
 *     colocation, puis se refuse. Une contre-preuve retire le verrou,
 *     constate un remplacant sans personne a remplacer, puis le remet.
 */
export async function verifierRemplacementColocataire(db, connexion, adresse, secret) {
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
  /** Six mois plus tard, de quantieme a quantieme, comme la base les compte. */
  const sixMoisApres = async (j) =>
    (await db.query("select (($1::date + interval '6 months')::date)::text j", [j])).rows[0].j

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
      jeton: await signer({ role: 'authenticated', sub: membre, aal: 'aal2' }),
    }
  }
  /** Un dossier que l'agence vient d'ouvrir, seul ou dans une colocation. */
  async function dossierNeuf(a, colocation = null) {
    const id = randomUUID()
    const nom = id.slice(0, 8)
    await db.query(
      `insert into dossiers(id,agence_id,email_locataire,email_garant,loyer_cents,colocation_id)
       values($1,$2,$3,$4,40000,$5)`,
      [id, a.id, `locataire-${nom}@example.invalid`, `garant-${nom}@example.invalid`, colocation],
    )
    dossiers.push(id)
    return id
  }
  /**
   * Le dossier est pris, son acte signe et archive deux cents jours plus tot,
   * a midi de Paris : c'est l'archivage qui inscrit la ligne du registre.
   */
  async function signe(a, dossier, depuis) {
    const id = randomUUID()
    await db.query('begin')
    try {
      await db.query(
        `insert into engagements(dossier_id,couvre,montant_max_cents,jusqu_au,solidaire,nom,prenom,mention,mention_saisie_le)
         values($1,'loyer',100000,null,true,'Fictif','Essai','Mention personnelle de recette uniquement, sans engagement reel.',now())`,
        [dossier],
      )
      await db.query("update dossiers set statut='transmis' where id=$1", [dossier])
      await db.query(
        `insert into demandes_signature(id,dossier_id,source_dossier,environnement,empreinte_acte)
         values($1,$2,$2,'production',$3)`,
        [id, dossier, 'a'.repeat(64)],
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
      `update actes_signature set etape='archive',valide_le=now(),
         archive_le=(($2::date + time '12:00') at time zone 'Europe/Paris') where id=$1`,
      [id, depuis],
    )
    await db.query("update dossiers set statut='signe' where id=$1", [dossier])
    return { dossier, acte: id }
  }
  /** Une colocation signee de `n` colocataires, chaque garant engage sur sa part. */
  async function colocationSignee(a, n, depuis) {
    const c = (
      await db.query(
        `insert into colocations(agence_id,loyer_total_cents,etendue,solvabilite)
         values($1,120000,'part','individuelle') returning id`,
        [a.id],
      )
    ).rows[0].id
    const membres = []
    for (let i = 0; i < n; i++) membres.push(await dossierNeuf(a, c))
    const signes = []
    for (const d of membres) signes.push(await signe(a, d, depuis))
    return { c, membres: signes }
  }
  /** Le lien actif d'un locataire, et le jeton qui le porte. */
  async function porteur(dossier) {
    const claims = {
      role: 'porteur_lien',
      role_partie: 'locataire',
      dossier_id: dossier,
      jti: randomUUID(),
    }
    await db.query(
      "insert into jetons_actifs(dossier_id,partie,jti,expire_le) values ($1,'locataire',$2,now()+interval '1 hour')",
      [dossier, claims.jti],
    )
    return signer(claims)
  }
  /** Ce que la base retient de nos dossiers et de nos actes : un refus n'y change rien. */
  const traces = async () =>
    (
      await db.query(
        `select (select count(*)::int from evenements_cautionnement where acte_id=any($1::uuid[])) evenements,
                (select count(*)::int from remplacements_colocataire
                  where dossier_id=any($2::uuid[]) or sortant=any($2::uuid[])) remplacements,
                (select count(*)::int from dossiers
                  where id=any($2::uuid[]) and colocation_id is not null) en_colocation`,
        [actes, dossiers],
      )
    ).rows[0]
  /** L'etat d'un depart, lu sous la table : le conge en vigueur, et qui suit. */
  const etatDe = async (sortant, entrant) =>
    (
      await db.query(
        `select public.conge_du_colocataire($1) is not null as conge,
                (select d.colocation_id is not null from dossiers d where d.id=$2) as rattache`,
        [sortant, entrant],
      )
    ).rows[0]

  try {
    const A = await agence('departs', '677777777')
    const B = await agence('riveraine', '788888888')
    const signeLe = await jour(-200)
    const conge = await jour(-10)
    const hier = await jour(-1)
    const auPlusTard = await sixMoisApres(conge)
    const T = await colocationSignee(A, 3, signeLe)
    const [a, b, k] = T.membres
    const voisine = await colocationSignee(B, 2, signeLe)
    const seul = await dossierNeuf(A)

    const noter = (le_dossier, la_nature, le_jour, qui = A) =>
      appeler(qui.jeton, 'noter_evenement_colocataire', { le_dossier, la_nature, le_jour })
    const annuler = (le_dossier, la_nature, qui = A) =>
      appeler(qui.jeton, 'annuler_evenement_colocataire', { le_dossier, la_nature })
    const rattacher = (le_dossier, le_sortant, le_loyer = 40000, qui = A) =>
      appeler(qui.jeton, 'rattacher_remplacant', { le_dossier, le_sortant, le_loyer })
    const lus = async (c = T.c, qui = A) => {
      const r = await appeler(qui.jeton, 'departs_de_la_colocation', { la_colocation: c })
      assert.equal(r.status, 200)
      return r.corps
    }
    const membre = async (d, c = T.c) => (await lus(c)).membres.find((m) => m.dossier === d.dossier)
    const oui = (corps) => ({ status: 200, corps })

    // 1. Les droits, vus par HTTP. Chaque appel porte des arguments valides :
    //    ouvert par erreur, il ecrirait, et le decompte final le dirait.
    const POUR_L_AGENCE = {
      noter_evenement_colocataire: { le_dossier: a.dossier, la_nature: 'conge', le_jour: conge },
      annuler_evenement_colocataire: { le_dossier: a.dossier, la_nature: 'conge' },
      rattacher_remplacant: { le_dossier: seul, le_sortant: a.dossier, le_loyer: 40000 },
      departs_de_la_colocation: { la_colocation: T.c },
    }
    assert.deepEqual(Object.keys(POUR_L_AGENCE), Object.keys(RIEN))
    const INTERNES = {
      fin_de_solidarite: { le_conge: conge, le_remplacement: null },
      actes_du_colocataire: { le_dossier: a.dossier },
      conge_du_colocataire: { le_dossier: a.dossier },
      remplacants_du_sortant: { le_sortant: a.dossier },
      colocataires_au_bail: { la_colocation: T.c },
    }
    const identites = {
      anonyme: null,
      anon: await signer({ role: 'anon' }),
      porteur_lien: await signer({
        role: 'porteur_lien',
        role_partie: 'locataire',
        dossier_id: a.dossier,
        jti: randomUUID(),
      }),
      depot_piece: await signer({
        role: 'depot_piece',
        role_partie: 'garant',
        dossier_id: a.dossier,
        jti: randomUUID(),
      }),
      service_role: await signer({ role: 'service_role' }),
      archive_signature: await signer({ role: 'archive_signature' }),
      porteur_acte: await signer({ role: 'porteur_acte', acces_acte: randomUUID() }),
      agence: A.jeton,
      serveur: await signer({ role: 'serveur' }),
    }
    const avant = await traces()
    // Cinq dossiers en colocation : les trois de l'agence et les deux de sa
    // voisine. Le dossier seul n'y est pas.
    assert.deepEqual(avant, { evenements: 0, remplacements: 0, en_colocation: 5 })
    let refus = 0
    for (const [role, jwt] of Object.entries(identites)) {
      const essais = Object.entries(INTERNES).map(([f, args]) => [f, `/rpc/${f}`, 'POST', args])
      if (role !== 'agence')
        for (const [f, args] of Object.entries(POUR_L_AGENCE))
          essais.push([f, `/rpc/${f}`, 'POST', args])
      const table = 'remplacements_colocataire'
      essais.push(
        [`lire ${table}`, `/${table}?select=*&limit=1`],
        [`ecrire ${table}`, `/${table}`, 'POST', { dossier_id: seul, sortant: a.dossier }],
        [`modifier ${table}`, `/${table}?dossier_id=eq.${seul}`, 'PATCH', { sortant: b.dossier }],
        [`effacer ${table}`, `/${table}?dossier_id=eq.${seul}`, 'DELETE'],
      )
      for (const [quoi, chemin, methode, corps] of essais) {
        refuseParLesDroits(await demander(jwt, chemin, methode, corps), `${quoi} sous ${role}`)
        refus++
      }
      // Une fonction de declencheur ne s'appelle pas : PostgREST ne la sert pas.
      const r = await appeler(jwt, 'verifier_colocation_du_dossier')
      assert(
        (r.status === 404 && r.corps?.code === 'PGRST202') ||
          ([401, 403].includes(r.status) && r.corps?.code === '42501'),
        `verifier_colocation_du_dossier sous ${role} : HTTP ${r.status} ${r.corps?.code}`,
      )
      refus++
    }
    // Une session d'agence sans second facteur, d'un compte sans agence, ou
    // d'une agence voisine appelle les quatre fonctions : rien ne lui revient.
    const sansDroit = {
      'sans second facteur': await signer({ role: 'authenticated', sub: A.membre, aal: 'aal1' }),
      'sans agence': await signer({ role: 'authenticated', sub: randomUUID(), aal: 'aal2' }),
      'par l agence voisine': B.jeton,
    }
    for (const [qui, jwt] of Object.entries(sansDroit))
      for (const [f, args] of Object.entries(POUR_L_AGENCE))
        assert.deepEqual(await appeler(jwt, f, args), oui(RIEN[f]), `${f} ${qui}`)
    assert.deepEqual(await traces(), avant, 'Un appel refuse a ecrit un depart')
    console.log(
      `OK : departs de colocation fermes via HTTP, ${refus} refus sous neuf identites, et rien sans l agence du bail`,
    )

    // 2. Ce que l'agence lit d'une colocation signee, par l'appel de l'application.
    const neuve = await lus()
    assert.deepEqual(Object.keys(neuve).sort(), ['colocataires', 'membres'])
    assert.equal(neuve.colocataires, 3)
    // Dans l'ordre des identifiants : la fiche les remet dans celui de son tableau.
    assert.deepEqual(
      neuve.membres.map((m) => m.dossier),
      T.membres.map((m) => m.dossier).sort(),
    )
    for (const m of neuve.membres) {
      assert.deepEqual(Object.keys(m).sort(), CLES_MEMBRE)
      // Des jours sans heure et des entiers : ce que l'application valide.
      assert.match(m.signe_le, JOUR)
      assert.deepEqual(
        { ...m, dossier: null },
        {
          dossier: null,
          garantis: 1,
          actes: 1,
          signe_le: signeLe,
          conge_le: null,
          remplace_le: null,
          fin_le: null,
          au_plus_tard: null,
          places: 0,
          remplacants: [],
        },
      )
    }
    // La colocation de la voisine se lit par elle, et par elle seule.
    assert.equal((await lus(voisine.c, B)).colocataires, 2)
    assert.equal(await lus(voisine.c), null)
    console.log('OK : departs lus par HTTP, cles, jours et entiers attendus par l application')

    // 3. Le conge. Les dates que la base refuse ne laissent rien.
    for (const [nature, le_jour, pourquoi] of [
      ['conge', await jour(-201), 'avant la signature de l acte'],
      ['conge', await jour(732), 'a plus de deux ans'],
      ['remplacement', hier, 'sans conge note'],
      ['depart', conge, 'd une nature inconnue'],
    ])
      assert.deepEqual(await noter(a.dossier, nature, le_jour), oui(0), `Evenement ${pourquoi}`)
    // Le dossier d'un autre que le colocataire signe ne porte pas de depart.
    assert.deepEqual(await noter(seul, 'conge', conge), oui(0))
    assert.deepEqual(await noter(voisine.membres[0].dossier, 'conge', conge), oui(0))
    assert.deepEqual(await traces(), avant)
    // Quatre saisies simultanees du meme conge : une seule est retenue.
    const saisies = await Promise.all([0, 1, 2, 3].map(() => noter(a.dossier, 'conge', conge)))
    assert.deepEqual(
      saisies.map((r) => r.status),
      [200, 200, 200, 200],
    )
    assert.deepEqual(saisies.map((r) => r.corps).sort(), [0, 0, 0, 1])
    assert.deepEqual(
      (
        await db.query(
          `select nature, effet_le::text, saisi_par, annule_le from evenements_cautionnement
            where acte_id=$1`,
          [a.acte],
        )
      ).rows,
      [{ nature: 'conge', effet_le: conge, saisi_par: A.membre, annule_le: null }],
    )
    const sorti = {
      dossier: a.dossier,
      garantis: 1,
      actes: 1,
      signe_le: signeLe,
      conge_le: conge,
      remplace_le: null,
      fin_le: auPlusTard,
      au_plus_tard: auPlusTard,
      places: 1,
      remplacants: [],
    }
    assert.equal((await lus()).colocataires, 2)
    assert.deepEqual(await membre(a), sorti)
    // Le registre (0111) le dit sur l'acte : une fin de plus, celle de la solidarite.
    const ligne = async (acte) => {
      const r = await appeler(A.jeton, 'cautionnement_de_l_acte', { le_id: acte })
      assert.equal(r.status, 200)
      return r.corps
    }
    const enregistre = await ligne(a.acte)
    assert.deepEqual(
      [enregistre.fin_le, enregistre.motif, enregistre.colocation_id],
      [auPlusTard, 'fin_solidarite', T.c],
    )
    assert.deepEqual(
      enregistre.evenements.map((e) => [e.nature, e.effet_le]),
      [['conge', conge]],
    )
    assert.equal((await ligne(b.acte)).motif, null)
    // Un conge ne s'annule pas acte par acte : il tient au colocataire.
    assert.deepEqual(
      await appeler(A.jeton, 'annuler_evenement_cautionnement', {
        l_evenement: enregistre.evenements[0].id,
      }),
      oui(false),
    )
    // Les locataires lisent leur bail sous leur propre lien : celui qui reste
    // ne compte plus le sortant, le sortant se compte encore.
    const lienDe = { a: await porteur(a.dossier), b: await porteur(b.dossier) }
    const monBail = async (jwt) => {
      const r = await appeler(jwt, 'ma_colocation')
      assert.equal(r.status, 200)
      return r.corps
    }
    const bail = (colocataires) => [
      {
        colocataires,
        loyer_total_cents: 120000,
        etendue: 'part',
        garantis: 1,
        solvabilite: 'individuelle',
      },
    ]
    assert.deepEqual(await monBail(lienDe.b), bail(2))
    assert.deepEqual(await monBail(lienDe.a), bail(3))
    console.log(
      'OK : un seul conge retenu sur quatre saisies simultanees, lu par l agence, le registre et les locataires',
    )

    // 4. Le dossier du remplacant entre dans la colocation signee.
    for (const [le_sortant, le_loyer, pourquoi] of [
      [a.dossier, 0, 'd une part nulle'],
      [a.dossier, 120001, 'd une part superieure au loyer du bail'],
      [b.dossier, 40000, 'a la suite d un colocataire qui reste'],
      [voisine.membres[0].dossier, 40000, 'dans la colocation d une autre agence'],
      [seul, 40000, 'a sa propre suite'],
    ])
      assert.deepEqual(
        await rattacher(seul, le_sortant, le_loyer),
        oui(false),
        `Entree ${pourquoi}`,
      )
    assert.deepEqual(await traces(), { ...avant, evenements: 1 })
    assert.deepEqual(await rattacher(seul, a.dossier, 45000), oui(true))
    assert.deepEqual(
      (
        await db.query('select colocation_id, loyer_cents::int, statut from dossiers where id=$1', [
          seul,
        ])
      ).rows[0],
      { colocation_id: T.c, loyer_cents: 45000, statut: 'ouvert' },
    )
    assert.equal((await lus()).colocataires, 3)
    assert.deepEqual(await membre(a), { ...sorti, places: 0, remplacants: [seul] })
    // La place est prise : un second dossier n'y entre pas, et reste seul.
    const second = await dossierNeuf(A)
    assert.deepEqual(await rattacher(second, a.dossier), oui(false))
    assert.deepEqual(await etatDe(a.dossier, second), { conge: true, rattache: false })
    // Le conge ne s'annule plus tant que le dossier ouvert a sa suite vit.
    assert.deepEqual(await annuler(a.dossier, 'conge'), oui(0))
    // Le remplacant lit le bail entier, et non le seul sien.
    assert.deepEqual(await monBail(await porteur(seul)), bail(3))
    assert.deepEqual(await monBail(lienDe.b), bail(3))

    // 5. L'arrivee du remplacant au bail : un fait, jamais une date a venir.
    assert.deepEqual(await noter(a.dossier, 'remplacement', await jour(1)), oui(0))
    assert.deepEqual(await noter(a.dossier, 'remplacement', hier), oui(1))
    assert.deepEqual(await noter(a.dossier, 'remplacement', hier), oui(0))
    // Le conge a pris effet et le remplacant figure au bail : la solidarite
    // prend fin a la plus tardive des deux dates.
    assert.deepEqual(await membre(a), {
      ...sorti,
      remplace_le: hier,
      fin_le: hier,
      places: 0,
      remplacants: [seul],
    })
    const remplace = await ligne(a.acte)
    assert.deepEqual(
      [remplace.fin_le, remplace.motif, remplace.etat],
      [hier, 'fin_solidarite', 'termine'],
    )
    assert.deepEqual(remplace.evenements.map((e) => [e.nature, e.effet_le]).sort(), [
      ['conge', conge],
      ['remplacement', hier],
    ])
    // L'agence annule l'arrivee seule : le conge reste, et son maximum avec lui.
    assert.deepEqual(await annuler(a.dossier, 'remplacement'), oui(1))
    assert.deepEqual(await annuler(a.dossier, 'remplacement'), oui(0))
    assert.deepEqual(await membre(a), { ...sorti, places: 0, remplacants: [seul] })
    assert.equal((await ligne(a.acte)).fin_le, auPlusTard)
    console.log(
      'OK : remplacant entre dans la colocation signee, arrivee notee puis annulee, par les appels de l application',
    )

    // 6. Sous concurrence reelle, sur deux connexions.
    const ouvrir = async () => {
      const clients = [0, 1].map(
        () => new Client({ connectionString: connexion, connectionTimeoutMillis: 2000 }),
      )
      const connectes = new Set()
      const fermer = () =>
        Promise.all(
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
      try {
        for (const c of clients) {
          await c.connect()
          connectes.add(c)
          await c.query("begin; set local role authenticated; set local statement_timeout='5s'")
          await c.query("select set_config('request.jwt.claims',$1,true)", [
            JSON.stringify({ role: 'authenticated', sub: A.membre, aal: 'aal2' }),
          ])
        }
      } catch (erreur) {
        await fermer()
        throw erreur
      }
      return { clients, fermer }
    }
    /** La premiere transaction reste ouverte : la seconde attend-elle ? */
    const attendre = (seconde) =>
      Promise.race([
        seconde.then(() => 'rendue'),
        new Promise((r) => setTimeout(() => r('attend'), 400)),
      ])
    const entrer = (c, entrant, sortant) =>
      c
        .query('select rattacher_remplacant($1,$2,40000) r', [entrant, sortant])
        .then((r) => r.rows[0].r)

    // Deux remplacants pour la meme place : le second attend la colocation,
    // puis constate que la place est prise.
    assert.deepEqual(await noter(k.dossier, 'conge', conge), oui(1))
    const candidats = [await dossierNeuf(A), await dossierNeuf(A)]
    {
      const { clients, fermer } = await ouvrir()
      try {
        assert.equal(await entrer(clients[0], candidats[0], k.dossier), true)
        const seconde = entrer(clients[1], candidats[1], k.dossier)
        const etat = await attendre(seconde)
        await clients[0].query('commit')
        assert.deepEqual({ etat, seconde: await seconde }, { etat: 'attend', seconde: false })
        await clients[1].query('commit')
      } finally {
        await fermer()
      }
    }
    assert.deepEqual((await membre(k)).remplacants, [candidats[0]])
    assert.deepEqual(await etatDe(k.dossier, candidats[1]), { conge: true, rattache: false })

    // Un conge qui s'annule pendant qu'un remplacant entre : l'annulation
    // attend la colocation, puis se refuse, puisqu'un dossier suit ce depart.
    definition = (
      await db.query(
        "select pg_get_functiondef('public.annuler_evenement_colocataire(uuid,text)'::regprocedure) texte",
      )
    ).rows[0].texte
    const verrou =
      /(perform 1 from public\.colocations k where k\.id = la_colocation and k\.agence_id = l_agence) for update;/
    assert.match(definition, verrou)
    async function course() {
      const depart = await colocationSignee(A, 2, signeLe)
      const [sortant] = depart.membres
      const entrant = await dossierNeuf(A)
      assert.deepEqual(await noter(sortant.dossier, 'conge', conge), oui(1))
      const { clients, fermer } = await ouvrir()
      try {
        assert.equal(await entrer(clients[0], entrant, sortant.dossier), true)
        const seconde = clients[1]
          .query("select annuler_evenement_colocataire($1,'conge') r", [sortant.dossier])
          .then((r) => r.rows[0].r)
        const etat = await attendre(seconde)
        await clients[0].query('commit')
        const annule = await seconde
        await clients[1].query('commit')
        return { etat, annule, ...(await etatDe(sortant.dossier, entrant)) }
      } finally {
        await fermer()
      }
    }
    const attendu = { etat: 'attend', annule: 0, conge: true, rattache: true }
    assert.deepEqual(await course(), attendu, 'Conge annule sous un remplacant')
    try {
      await db.query(definition.replace(verrou, '$1;'))
      // Sans le verrou, l'annulation n'attend pas : elle ne voit pas encore le
      // remplacant, et le laisse dans une colocation signee sans personne a
      // remplacer.
      assert.deepEqual(await course(), { etat: 'rendue', annule: 1, conge: false, rattache: true })
    } finally {
      await db.query(definition)
    }
    assert.deepEqual(await course(), attendu, 'Verrou des departs non restaure')
    console.log(
      'OK : une place par remplacant et un conge fige sous son remplacant, sur deux connexions, avec contre-preuve restauree',
    )
  } finally {
    await db.query('reset role')
    if (definition) await db.query(definition)
    await db.query('delete from evenements_cautionnement where acte_id=any($1::uuid[])', [actes])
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
    // Le dossier emporte son appariement, son lien et son engagement.
    await db.query('delete from dossiers where id=any($1::uuid[])', [dossiers])
    await db.query('delete from journal_parcours where parcours=any($1::uuid[])', [parcours])
    // Un dossier signe a facture son acte a l'agence : la facture lui survit.
    await db.query('delete from factures_actes where agence_id=any($1::uuid[])', [agences])
    // L'agence emporte ses colocations.
    await db.query('delete from agences where id=any($1::uuid[])', [agences])
    await db.query('delete from auth.users where id=any($1::uuid[])', [comptes])
  }
}
