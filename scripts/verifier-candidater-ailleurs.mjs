import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { SignJWT } from 'jose'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/
/** Les cles que l'application valide (`lib/candidatures/lecture.ts`). */
const CLES_OUVERTURE = ['agence', 'demande', 'dossier', 'expire_le', 'jti', 'reference']
const CLES_RECHERCHE = [
  'a_regler',
  'candidatures',
  'garant_origine',
  'ouvrable',
  'presentation',
  'proposable',
  'reglee',
]
const CLES_CANDIDATURE = [
  'agence',
  'courante',
  'dossier',
  'logement',
  'ouverte_le',
  'reference',
  'statut',
]
const CLES_DEMANDE_DU_LOCATAIRE = ['agence', 'demandee_le', 'etat', 'garant', 'repondue_le']
const CLES_PRESENTATIONS = ['attendue', 'demandes', 'recue']
const CLES_DEMANDE = [
  'a_copier',
  'agence',
  'copiees',
  'demandee_le',
  'dossier',
  'echecs',
  'etat',
  'locataire',
  'logement',
  'repondue_le',
  'terminee_le',
]
const CLES_RECUE = ['acceptee_le', 'agence', 'copiees', 'echecs', 'origine', 'terminee_le']
// Cinq refus portent le code 42501 : celui des droits SQL, et ceux que les
// fonctions prononcent. Le message dit lequel a parle.
const ACCES = 'Acces refuse.'
const INDISPONIBLE = 'Candidature indisponible.'
const SANS_PRESENTATION = 'Presentation indisponible.'
const INTROUVABLE = 'Agence verifiee introuvable.'
const DEJA = 'Candidature deja en cours pour ce logement.'
const PRONONCES = [ACCES, INDISPONIBLE, SANS_PRESENTATION, INTROUVABLE, DEJA]
const COPIE_REFUSEE = 'Copie non autorisee'
const EMPREINTE = 'a'.repeat(64)
const EN_COURS = ['ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant', 'transmis']

/**
 * Candidater ailleurs sans tout refaire (0115), sur PostgreSQL et PostgREST
 * reels : ce que PGlite ne peut pas montrer.
 *
 *   - les droits tels que HTTP les voit : dix fonctions pour le seul lien d'un
 *     porteur, une pour le seul serveur, les fonctions internes et les trois
 *     tables pour personne, sous chaque role qui se presente avec un vrai
 *     jeton. Le lien de l'autre partie, un lien revoque et le porteur d'un
 *     dossier voisin n'obtiennent rien ;
 *   - le JSON que l'application recoit : ses cles, ses identifiants, ses
 *     instants ;
 *   - une recherche suivie de bout en bout par les appels de l'application :
 *     l'ouverture, la demande au garant, son accord, la copie de ses pieces
 *     sous le role de depot, la fin de la copie, puis un refus et le tarif ;
 *   - quatre courses sur deux connexions. Deux ouvertures simultanees ne
 *     depassent pas le plafond de la recherche, et un paiement recu pendant
 *     une ouverture vaut toujours pour elle : chacune avec sa contre-preuve.
 *     Un accord et un retrait simultanes, une piece copiee pendant la fin de
 *     la copie : le second geste attend le premier, et l'etat reste coherent.
 */
export async function verifierCandidaterAilleurs(db, connexion, adresse, secret) {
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
  /** Un refus au code 42501. Sans message attendu, ce sont les droits SQL qui parlent. */
  const refuse = (reponse, quoi, message = null) => {
    assert([401, 403].includes(reponse.status), `${quoi} accessible : HTTP ${reponse.status}`)
    assert.equal(reponse.corps?.code, '42501', `${quoi} doit etre refuse`)
    const prononce = PRONONCES.includes(reponse.corps.message) ? reponse.corps.message : null
    assert.equal(
      prononce,
      message,
      `${quoi} : refus attendu ${message ? `« ${message} »` : 'des droits SQL'}, recu « ${reponse.corps.message} »`,
    )
  }
  const oui = (corps) => ({ status: 200, corps })

  // Tout ce que cet essai ecrit porte ce suffixe, ou l'un de ces identifiants.
  const suffixe = randomUUID().replaceAll('-', '')
  const domaine = (nom) => `${nom}-${suffixe}.invalid`
  const LOCATAIRE = `locataire-${suffixe}@example.invalid`
  const GARANT = `garant-${suffixe}@example.invalid`
  const agences = []
  const comptes = []
  const chemins = []
  const definitions = new Map()

  /** Une agence verifiee, designee par son domaine. */
  async function agence(nom) {
    const id = randomUUID()
    await db.query(
      `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le,activation_demandee_le)
       values($1,$2,$3,'123456789','CPI recette','verifiee',now(),now())`,
      [id, `Agence ${nom} ${suffixe.slice(0, 8)}`, domaine(nom)],
    )
    agences.push(id)
    return { id, nom: `Agence ${nom} ${suffixe.slice(0, 8)}`, domaine: domaine(nom) }
  }
  /** Un logement de cette agence, et le code de son lien de candidature. */
  async function logement(agenceId, libelle) {
    const code = randomUUID().replaceAll('-', '')
    await db.query('insert into logements(agence_id,libelle,code_candidature) values($1,$2,$3)', [
      agenceId,
      libelle,
      code,
    ])
    return { code, libelle }
  }
  const ligne = async (dossier) =>
    (await db.query('select * from dossiers where id=$1', [dossier])).rows[0]
  const presentation = async (dossier) =>
    (await db.query('select * from presentations_garant where dossier_id=$1', [dossier])).rows[0]
  const aRegler = async (dossier) =>
    (await db.query('select public.dossier_a_regler($1) r', [dossier])).rows[0].r
  /** Le lien d'une partie, pose par l'essai : ses revendications et le jeton qui les porte. */
  async function lien(dossier, partie = 'locataire') {
    const claims = {
      role: 'porteur_lien',
      role_partie: partie,
      dossier_id: dossier,
      jti: randomUUID(),
    }
    await db.query(
      `insert into jetons_actifs(dossier_id,partie,jti,expire_le)
       values ($1,$2,$3,now()+interval '1 day')
       on conflict (dossier_id,partie) do update set jti=excluded.jti, expire_le=excluded.expire_le`,
      [dossier, partie, claims.jti],
    )
    return { claims, jeton: await signer(claims) }
  }
  /** Le lien que la base a emis elle-meme : l'application le signe, comme ici. */
  async function lienEmis(dossier, partie, jti = null) {
    const actif =
      jti ??
      (
        await db.query(
          'select jti from jetons_actifs where dossier_id=$1 and partie=$2 and expire_le>now()',
          [dossier, partie],
        )
      ).rows[0]?.jti
    assert.match(String(actif), UUID, `Aucun lien ${partie} emis pour ce dossier`)
    const claims = { role: 'porteur_lien', role_partie: partie, dossier_id: dossier, jti: actif }
    return { claims, jeton: await signer(claims) }
  }
  /**
   * La candidature d'origine : ouverte par son locataire, rattachee par lui a
   * une agence, avec un garant qui y a depose ses pieces. `reglee` la fait
   * payer comme le fait le webhook, par le serveur.
   */
  async function origine(agenceId, { reglee = true, pieces = 2 } = {}) {
    const id = randomUUID()
    await db.query(
      `insert into dossiers(id,email_locataire,email_garant,locataire_nom,agence_id,
                            rattache_par_locataire,cree_le)
       values($1,$2,$3,'Camille Martin',$4,true,now()-interval '1 hour')`,
      [id, LOCATAIRE, GARANT, agenceId],
    )
    const deposees = []
    for (let i = 0; i < pieces; i++)
      deposees.push(
        (
          await db.query(
            `insert into pieces(dossier_id,type,chemin,taille_octets,type_reel)
             values($1::uuid,$2,$1::text||'/'||gen_random_uuid(),100,'application/pdf') returning id`,
            [id, i === 0 ? 'piece_identite' : 'bulletin_paie'],
          )
        ).rows[0].id,
      )
    if (reglee)
      assert.deepEqual(
        await appeler(await signer({ role: 'serveur' }), 'marquer_dossier_paye', {
          le_dossier: id,
          la_reference: `pi_${randomUUID()}`,
        }),
        oui(true),
      )
    return { id, pieces: deposees, ...(await lien(id)) }
  }
  /** Les etapes du parcours d'un dossier, dans l'ordre. */
  const etapes = async (dossier) =>
    (
      await db.query(
        `select j.etape, j.detail from journal_parcours j
           join parcours_dossiers p on p.parcours=j.parcours
          where p.dossier_id=$1 order by j.id`,
        [dossier],
      )
    ).rows.map((l) => (l.detail ? `${l.etape}:${l.detail}` : l.etape))
  /** Ce que cet essai a ecrit : un appel refuse n'y change rien. */
  const traces = async () =>
    (
      await db.query(
        `with miens as (select id from dossiers where email_locataire=$1)
         select (select count(*)::int from miens) dossiers,
                (select count(*)::int from candidatures_recherche
                  where dossier_id in (select id from miens)) candidatures,
                (select count(*)::int from recherches r where exists(
                   select 1 from candidatures_recherche c
                    where c.recherche_id=r.id and c.dossier_id in (select id from miens))) recherches,
                array(select p.etat from presentations_garant p
                       where p.dossier_id in (select id from miens) order by p.etat) presentations,
                (select count(*)::int from provenances_pieces
                  where dossier_id in (select id from miens)) copies,
                (select count(*)::int from dossiers
                  where id in (select id from miens) and email_garant is not null) garants`,
        [LOCATAIRE],
      )
    ).rows[0]
  /** Reserve le chemin d'une piece a deposer, comme le fait l'application avant l'envoi. */
  async function reserver(dossier) {
    const chemin = `${dossier}/${randomUUID()}`
    chemins.push(chemin)
    await db.query('insert into reservations_depot(chemin,dossier_id) values ($1,$2)', [
      chemin,
      dossier,
    ])
    await db.query("insert into storage.objects(bucket_id,name) values ('pieces',$1)", [chemin])
    return chemin
  }
  /** Les revendications du depot d'une copie : la capacite de la 0056, et sa provenance. */
  const depotDeCopie = (source, cible, pieceSource, version) => ({
    role: 'depot_piece',
    role_partie: 'garant',
    dossier_id: cible.claims.dossier_id,
    jti: cible.claims.jti,
    copie_version: version,
    copie_dossier: source.claims.dossier_id,
    copie_jti: source.claims.jti,
    copie_piece: pieceSource,
    copie_empreinte: EMPREINTE,
  })
  /** La copie d'une piece, telle que l'application la depose par HTTP. */
  async function copier(source, cible, pieceSource, version = 'presentation-v1') {
    const type = (await db.query('select type from pieces where id=$1', [pieceSource])).rows[0].type
    const chemin = await reserver(cible.claims.dossier_id)
    return demander(
      await signer(depotDeCopie(source, cible, pieceSource, version)),
      '/pieces',
      'POST',
      {
        dossier_id: cible.claims.dossier_id,
        type,
        chemin,
        taille_octets: 100,
        type_reel: 'application/pdf',
      },
    )
  }
  const copieRefusee = (reponse, quoi) => {
    assert.equal(reponse.status, 400, `${quoi} : HTTP ${reponse.status} ${reponse.corps?.message}`)
    assert.equal(reponse.corps?.message, COPIE_REFUSEE, quoi)
  }

  try {
    const A = await agence('origine')
    const B = await agence('ailleurs')
    const C = await agence('logis')
    const annonce = await logement(C.id, 'T2 rue des Lilas')
    // Un collaborateur de l'agence qui recoit la candidature : la session
    // d'agence qui se presente aux fonctions et aux tables.
    const membre = randomUUID()
    await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', [
      membre,
      `admin@${B.domaine}`,
    ])
    comptes.push(membre)
    await db.query(
      "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
      [B.id, membre],
    )
    const jetons = {
      serveur: await signer({ role: 'serveur' }),
      agence: await signer({ role: 'authenticated', sub: membre, aal: 'aal2' }),
    }

    // 1. Le locataire ouvre une autre candidature, par l'appel de l'application.
    const o = await origine(A.id)
    const garantInitial = await lien(o.id, 'garant')
    const avantRecherche = await appeler(o.jeton, 'mes_candidatures')
    assert.equal(avantRecherche.status, 200)
    assert.deepEqual(Object.keys(avantRecherche.corps).sort(), CLES_RECHERCHE)
    // Sans recherche encore : rien a lister, et une candidature de plus serait
    // deja couverte par le paiement de ce dossier.
    assert.deepEqual(avantRecherche.corps, {
      a_regler: false,
      reglee: true,
      ouvrable: true,
      candidatures: [],
      presentation: null,
      proposable: false,
      garant_origine: null,
    })
    const ouverte = await appeler(o.jeton, 'ouvrir_autre_candidature', { l_agence: B.domaine })
    assert.equal(ouverte.status, 200, `Ouverture : ${ouverte.corps?.message}`)
    assert.deepEqual(Object.keys(ouverte.corps).sort(), CLES_OUVERTURE)
    assert.match(ouverte.corps.dossier, UUID)
    assert.match(ouverte.corps.jti, UUID)
    assert.match(ouverte.corps.expire_le, INSTANT)
    assert.deepEqual(
      { agence: ouverte.corps.agence, demande: ouverte.corps.demande },
      { agence: B.nom, demande: true },
    )
    const b = await lienEmis(ouverte.corps.dossier, 'locataire', ouverte.corps.jti)
    // Un dossier neuf, au meme locataire, rattache par lui a l'agence designee.
    const nouvelle = await ligne(b.claims.dossier_id)
    assert.deepEqual(
      {
        email_locataire: nouvelle.email_locataire,
        locataire_nom: nouvelle.locataire_nom,
        agence_id: nouvelle.agence_id,
        rattache_par_locataire: nouvelle.rattache_par_locataire,
        email_garant: nouvelle.email_garant,
        garant_verrouille: nouvelle.garant_verrouille,
        reference: nouvelle.reference,
        paye_le: nouvelle.paye_le,
      },
      {
        email_locataire: LOCATAIRE,
        locataire_nom: 'Camille Martin',
        agence_id: B.id,
        rattache_par_locataire: true,
        email_garant: GARANT,
        garant_verrouille: false,
        reference: ouverte.corps.reference,
        paye_le: null,
      },
    )
    // Le parcours de la nouvelle candidature : nee d'une autre, puis son garant repris.
    assert.deepEqual(await etapes(b.claims.dossier_id), [
      'cree:locataire',
      'rattache:domaine',
      'candidature_ailleurs',
      'garant_designe',
    ])
    // La demande part avec le lien de la candidature d'origine, que la base
    // vient de reemettre : l'ancien lien du garant ne vaut plus rien.
    assert.deepEqual(await appeler(garantInitial.jeton, 'mes_presentations'), oui(null))
    const g = await lienEmis(o.id, 'garant')
    assert.notEqual(g.claims.jti, garantInitial.claims.jti)
    // Aucun lien de garant n'ouvre la nouvelle candidature avant son accord.
    assert.equal(
      (
        await db.query(
          "select count(*)::int n from jetons_actifs where dossier_id=$1 and partie='garant'",
          [b.claims.dossier_id],
        )
      ).rows[0].n,
      0,
    )
    // Le serveur lit a qui la demande s'adresse, pour ecrire le courriel du
    // lien (cote source) et la relance (cote destination).
    for (const [le_dossier, a_la_source, attendu] of [
      [o.id, true, B.nom],
      [b.claims.dossier_id, false, B.nom],
      [o.id, false, null],
      [b.claims.dossier_id, true, null],
    ])
      assert.deepEqual(
        await appeler(jetons.serveur, 'demande_de_presentation', { le_dossier, a_la_source }),
        oui(attendu),
        `demande_de_presentation ${a_la_source ? 'source' : 'destination'}`,
      )
    // Tant que le garant n'a rien accepte, aucun lien ne parle d'un accord.
    for (const le_dossier of [o.id, b.claims.dossier_id])
      assert.deepEqual(
        await appeler(jetons.serveur, 'presentation_recue', { le_dossier }),
        oui(null),
        'presentation_recue avant l accord',
      )
    // Ce que le locataire lit de sa recherche, depuis la nouvelle candidature.
    const recherche = await appeler(b.jeton, 'mes_candidatures')
    assert.equal(recherche.status, 200)
    assert.deepEqual(Object.keys(recherche.corps).sort(), CLES_RECHERCHE)
    assert.deepEqual(
      recherche.corps.candidatures.map((c) => Object.keys(c).sort()),
      [CLES_CANDIDATURE, CLES_CANDIDATURE],
    )
    assert.deepEqual(
      recherche.corps.candidatures.map((c) => [c.dossier, c.agence, c.logement, c.courante]),
      [
        [o.id, A.nom, null, false],
        [b.claims.dossier_id, B.nom, null, true],
      ],
    )
    for (const c of recherche.corps.candidatures) assert.match(c.ouverte_le, INSTANT)
    assert.deepEqual(Object.keys(recherche.corps.presentation).sort(), CLES_DEMANDE_DU_LOCATAIRE)
    assert.deepEqual(
      {
        ...recherche.corps,
        candidatures: null,
        presentation: { ...recherche.corps.presentation, demandee_le: null },
      },
      {
        // Le paiement de l'origine vaut pour la nouvelle candidature.
        a_regler: false,
        reglee: true,
        ouvrable: true,
        candidatures: null,
        presentation: {
          etat: 'demandee',
          demandee_le: null,
          repondue_le: null,
          agence: B.nom,
          garant: GARANT,
        },
        proposable: false,
        garant_origine: null,
      },
    )
    assert.equal(await aRegler(b.claims.dossier_id), false)
    // Passer d'une candidature a l'autre rend le lien qui vit encore, sans rien revoquer.
    const retour = await appeler(b.jeton, 'entrer_dans_candidature', { le_dossier: o.id })
    assert.equal(retour.status, 200)
    assert.equal(retour.corps.length, 1)
    assert.equal(retour.corps[0].jti, o.claims.jti)
    console.log(
      'OK : candidature ouverte depuis une autre, rattachee, couverte par le paiement et demande portee au garant, par HTTP',
    )

    // 2. Les droits, tels que PostgREST les applique a chaque role.
    const voisin = await origine(A.id, { pieces: 1 })
    const garantVoisin = await lien(voisin.id, 'garant')
    const POUR_LE_PORTEUR = {
      ouvrir_autre_candidature: { l_agence: B.domaine },
      entrer_dans_candidature: { le_dossier: o.id },
      demander_presentation: {},
      retirer_demande_presentation: {},
      mes_candidatures: {},
      accepter_presentation: { le_dossier: b.claims.dossier_id },
      refuser_presentation: { le_dossier: b.claims.dossier_id },
      ouvrir_presentation: { le_dossier: b.claims.dossier_id },
      terminer_presentation: { le_dossier: b.claims.dossier_id, les_echecs: 0 },
      mes_presentations: {},
    }
    const POUR_LE_SERVEUR = {
      demande_de_presentation: { le_dossier: o.id, a_la_source: true },
      presentation_recue: { le_dossier: b.claims.dossier_id },
    }
    const INTERNES = {
      candidature_ouvrable: { le_dossier: o.id },
      presentation_possible: { le_dossier: b.claims.dossier_id },
      preparer_presentation: { le_dossier: b.claims.dossier_id },
      dossier_a_regler: { le_dossier: b.claims.dossier_id },
      pilote_regroupements: { les_semaines: 4 },
    }
    const laRecherche = (
      await db.query('select recherche_id from candidatures_recherche where dossier_id=$1', [o.id])
    ).rows[0].recherche_id
    const TABLES = {
      recherches: [{ id: randomUUID() }, `id=eq.${laRecherche}`],
      candidatures_recherche: [
        { dossier_id: voisin.id, recherche_id: laRecherche },
        `dossier_id=eq.${o.id}`,
      ],
      presentations_garant: [
        { dossier_id: voisin.id, source_id: o.id, agence_id: B.id },
        `dossier_id=eq.${b.claims.dossier_id}`,
      ],
    }
    const identites = {
      anonyme: null,
      anon: await signer({ role: 'anon' }),
      porteur_lien: o.jeton,
      depot_piece: await signer({ ...g.claims, role: 'depot_piece' }),
      service_role: await signer({ role: 'service_role' }),
      archive_signature: await signer({ role: 'archive_signature' }),
      porteur_acte: await signer({ role: 'porteur_acte', acces_acte: randomUUID() }),
      agence: jetons.agence,
      serveur: jetons.serveur,
    }
    const avant = await traces()
    assert.deepEqual(avant, {
      dossiers: 3,
      candidatures: 2,
      recherches: 1,
      presentations: ['demandee'],
      copies: 0,
      garants: 3,
    })
    let refus = 0
    for (const [role, jwt] of Object.entries(identites)) {
      const essais = Object.entries(INTERNES).map(([f, args]) => [f, `/rpc/${f}`, 'POST', args])
      if (role !== 'porteur_lien')
        for (const [f, args] of Object.entries(POUR_LE_PORTEUR))
          essais.push([f, `/rpc/${f}`, 'POST', args])
      if (role !== 'serveur')
        for (const [f, args] of Object.entries(POUR_LE_SERVEUR))
          essais.push([f, `/rpc/${f}`, 'POST', args])
      for (const [table, [nouvelleLigne, filtre]] of Object.entries(TABLES))
        essais.push(
          [`lire ${table}`, `/${table}?select=*&limit=1`],
          [`ecrire ${table}`, `/${table}`, 'POST', nouvelleLigne],
          [`modifier ${table}`, `/${table}?${filtre}`, 'PATCH', nouvelleLigne],
          [`effacer ${table}`, `/${table}?${filtre}`, 'DELETE'],
        )
      for (const [quoi, chemin, methode, corps] of essais) {
        refuse(await demander(jwt, chemin, methode, corps), `${quoi} sous ${role}`)
        refus++
      }
      // Une fonction de declencheur ne s'appelle pas : PostgREST ne la sert pas.
      for (const f of [
        'fermer_recherche_vide',
        'oublier_candidature_purgee',
        'regler_la_recherche',
        'retirer_presentation_caduque',
        'inscrire_provenance_piece',
      ]) {
        const r = await appeler(jwt, f)
        assert(
          (r.status === 404 && r.corps?.code === 'PGRST202') ||
            ([401, 403].includes(r.status) && r.corps?.code === '42501'),
          `${f} sous ${role} : HTTP ${r.status} ${r.corps?.code}`,
        )
        refus++
      }
    }
    // Le role du porteur ne suffit pas : il faut le lien de la bonne partie,
    // actif, sur un dossier de la recherche.
    const DU_LOCATAIRE = [
      'ouvrir_autre_candidature',
      'entrer_dans_candidature',
      'demander_presentation',
      'retirer_demande_presentation',
    ]
    const DU_GARANT = [
      'accepter_presentation',
      'refuser_presentation',
      'ouvrir_presentation',
      'terminer_presentation',
    ]
    const revoques = {
      locataire: await signer({ ...b.claims, jti: randomUUID() }),
      garant: await signer({ ...g.claims, jti: randomUUID() }),
    }
    for (const [qui, jwt] of Object.entries({
      'le garant': g.jeton,
      'un lien de locataire revoque': revoques.locataire,
      'un lien de garant revoque': revoques.garant,
    })) {
      for (const f of DU_LOCATAIRE)
        refuse(await appeler(jwt, f, POUR_LE_PORTEUR[f]), `${f} par ${qui}`, ACCES)
      assert.deepEqual(
        await appeler(jwt, 'mes_candidatures'),
        oui(null),
        `recherche lue par ${qui}`,
      )
    }
    for (const [qui, jwt] of Object.entries({
      'le locataire': b.jeton,
      'un lien de locataire revoque': revoques.locataire,
      'un lien de garant revoque': revoques.garant,
    })) {
      for (const f of DU_GARANT)
        refuse(await appeler(jwt, f, POUR_LE_PORTEUR[f]), `${f} par ${qui}`, ACCES)
      assert.deepEqual(
        await appeler(jwt, 'mes_presentations'),
        oui(null),
        `demandes lues par ${qui}`,
      )
    }
    // Le locataire d'un dossier voisin n'entre pas dans cette recherche, et
    // n'a aucune demande a faire ni a retirer.
    refuse(
      await appeler(voisin.jeton, 'entrer_dans_candidature', { le_dossier: b.claims.dossier_id }),
      'Entree du voisin dans la candidature',
      INDISPONIBLE,
    )
    for (const f of ['demander_presentation', 'retirer_demande_presentation'])
      refuse(await appeler(voisin.jeton, f), `${f} par le voisin`, SANS_PRESENTATION)
    // Le garant d'un dossier voisin ne repond pas a cette demande et ne la lit pas.
    for (const f of DU_GARANT)
      refuse(
        await appeler(garantVoisin.jeton, f, POUR_LE_PORTEUR[f]),
        `${f} par le garant voisin`,
        SANS_PRESENTATION,
      )
    assert.deepEqual(
      await appeler(garantVoisin.jeton, 'mes_presentations'),
      oui({ demandes: [], recue: null, attendue: null }),
    )
    // Une copie de presentation n'entre pas sans accord, meme avec les deux liens.
    const prematuree = await lien(b.claims.dossier_id, 'garant')
    // Arrive la par « Retrouver mon dossier », le garant lit qu'une demande l'attend ailleurs.
    assert.deepEqual(
      await appeler(prematuree.jeton, 'mes_presentations'),
      oui({ demandes: [], recue: null, attendue: B.nom }),
    )
    copieRefusee(await copier(g, prematuree, o.pieces[0]), 'Copie avant l accord')
    await db.query("delete from jetons_actifs where dossier_id=$1 and partie='garant'", [
      b.claims.dossier_id,
    ])
    assert.deepEqual(await traces(), avant, 'Un appel refuse a ecrit')
    console.log(
      `OK : recherche et presentations fermees via HTTP, ${refus} refus sous neuf identites, et rien sans le lien de la bonne partie`,
    )

    // 3. Le garant lit la demande, l'accepte, et ses pieces sont copiees.
    const demandes = await appeler(g.jeton, 'mes_presentations')
    assert.equal(demandes.status, 200)
    assert.deepEqual(Object.keys(demandes.corps).sort(), CLES_PRESENTATIONS)
    assert.deepEqual(
      demandes.corps.demandes.map((d) => Object.keys(d).sort()),
      [CLES_DEMANDE],
    )
    assert.match(demandes.corps.demandes[0].demandee_le, INSTANT)
    assert.deepEqual(
      { ...demandes.corps, demandes: [{ ...demandes.corps.demandes[0], demandee_le: null }] },
      {
        demandes: [
          {
            dossier: b.claims.dossier_id,
            agence: B.nom,
            logement: null,
            locataire: LOCATAIRE,
            etat: 'demandee',
            demandee_le: null,
            repondue_le: null,
            terminee_le: null,
            copiees: 0,
            echecs: null,
            a_copier: 2,
          },
        ],
        recue: null,
        attendue: null,
      },
    )
    // Avant l'accord, rien ne s'ouvre ni ne se termine.
    for (const f of ['ouvrir_presentation', 'terminer_presentation'])
      refuse(
        await appeler(g.jeton, f, POUR_LE_PORTEUR[f]),
        `${f} avant l accord`,
        SANS_PRESENTATION,
      )
    assert.deepEqual(
      await appeler(g.jeton, 'accepter_presentation', { le_dossier: b.claims.dossier_id }),
      oui(true),
    )
    const accord = await presentation(b.claims.dossier_id)
    assert.deepEqual(
      {
        etat: accord.etat,
        source_id: accord.source_id,
        agence_id: accord.agence_id,
        consentement_version: accord.consentement_version,
        repondue: accord.repondue_le !== null,
        terminee_le: accord.terminee_le,
      },
      {
        etat: 'acceptee',
        source_id: o.id,
        agence_id: B.id,
        consentement_version: 'presentation-v1',
        repondue: true,
        terminee_le: null,
      },
    )
    // L'accord fige le garant de la nouvelle candidature.
    assert.equal((await ligne(b.claims.dossier_id)).garant_verrouille, true)
    assert.equal((await etapes(b.claims.dossier_id)).at(-1), 'dossier_presente')
    // Le lien de cette candidature partira avec les mots de l'accord : le
    // serveur y lit l'agence. Celui de la candidature d'origine ne change pas.
    assert.deepEqual(
      await appeler(jetons.serveur, 'presentation_recue', { le_dossier: b.claims.dossier_id }),
      oui(B.nom),
    )
    assert.deepEqual(
      await appeler(jetons.serveur, 'presentation_recue', { le_dossier: o.id }),
      oui(null),
    )
    // Un accord ne se redonne, ne se refuse et ne se retire plus.
    for (const f of ['accepter_presentation', 'refuser_presentation'])
      refuse(
        await appeler(g.jeton, f, POUR_LE_PORTEUR[f]),
        `${f} apres l accord`,
        SANS_PRESENTATION,
      )
    refuse(
      await appeler(b.jeton, 'retirer_demande_presentation'),
      'Retrait apres l accord',
      SANS_PRESENTATION,
    )
    // La base tire le lien du garant vers la nouvelle candidature : le temps de la copie.
    const ouvertureCopie = await appeler(g.jeton, 'ouvrir_presentation', {
      le_dossier: b.claims.dossier_id,
    })
    assert.equal(ouvertureCopie.status, 200)
    assert.equal(ouvertureCopie.corps.length, 1)
    assert.deepEqual(Object.keys(ouvertureCopie.corps[0]).sort(), ['expire_le', 'jti'])
    const gb = await lienEmis(b.claims.dossier_id, 'garant', ouvertureCopie.corps[0].jti)
    // Le meme lien est rendu tant qu'il vit : rien n'est revoque en cours de copie.
    assert.deepEqual(
      await appeler(g.jeton, 'ouvrir_presentation', { le_dossier: b.claims.dossier_id }),
      ouvertureCopie,
    )
    const premiere = await copier(g, gb, o.pieces[0])
    assert.equal(premiere.status, 201, `Copie sous l accord : ${premiere.corps?.message}`)
    assert.deepEqual(
      (
        await db.query(
          `select v.source_piece_id, v.consentement_version, v.empreinte_original, p.type
             from provenances_pieces v join pieces p on p.id=v.piece_id where v.dossier_id=$1`,
          [b.claims.dossier_id],
        )
      ).rows,
      [
        {
          source_piece_id: o.pieces[0],
          consentement_version: 'presentation-v1',
          empreinte_original: EMPREINTE,
          type: 'piece_identite',
        },
      ],
    )
    // La meme piece ne se copie pas deux fois.
    const doublon = await copier(g, gb, o.pieces[0])
    assert.deepEqual(
      [doublon.status, doublon.corps?.code],
      [409, '23505'],
      `Doublon de copie : ${doublon.corps?.message}`,
    )
    // L'accord vaut pour ces deux candidatures : pas pour une piece d'un
    // dossier voisin, meme avec son lien de garant.
    copieRefusee(
      await copier(garantVoisin, gb, voisin.pieces[0]),
      'Copie de presentation depuis un dossier voisin',
    )
    const enCours = (await appeler(g.jeton, 'mes_presentations')).corps.demandes[0]
    assert.deepEqual(
      [enCours.etat, enCours.copiees, enCours.echecs, enCours.a_copier, enCours.terminee_le],
      ['acceptee', 1, null, 1, null],
    )
    // La fin de la copie : le bilan se compte dans la base, sur les provenances.
    const fin = await appeler(g.jeton, 'terminer_presentation', {
      le_dossier: b.claims.dossier_id,
      les_echecs: 1,
    })
    assert.deepEqual(fin, oui([ouvertureCopie.corps[0]]))
    const bilan = await presentation(b.claims.dossier_id)
    assert.deepEqual(
      [bilan.pieces_copiees, bilan.pieces_en_echec, bilan.terminee_le !== null],
      [1, 1, true],
    )
    // Apres la fin, plus rien ne passe sous cet accord.
    copieRefusee(await copier(g, gb, o.pieces[1]), 'Copie de presentation apres la fin')
    for (const f of ['ouvrir_presentation', 'terminer_presentation'])
      refuse(await appeler(g.jeton, f, POUR_LE_PORTEUR[f]), `${f} apres la fin`, SANS_PRESENTATION)
    // La copie volontaire de la 0056, piece par piece, reste le moyen de completer.
    const volontaire = await copier(g, gb, o.pieces[1], 'copie-v1')
    assert.equal(volontaire.status, 201, `Copie volontaire : ${volontaire.corps?.message}`)
    assert.deepEqual(await presentation(b.claims.dossier_id), bilan)
    // Ce que le garant lit ensuite, des deux cotes.
    const apresCopie = (await appeler(g.jeton, 'mes_presentations')).corps
    assert.deepEqual(
      apresCopie.demandes.map((d) => [d.etat, d.copiees, d.echecs, d.a_copier]),
      [['acceptee', 1, 1, 0]],
    )
    const recue = await appeler(gb.jeton, 'mes_presentations')
    assert.equal(recue.status, 200)
    assert.deepEqual(Object.keys(recue.corps.recue).sort(), CLES_RECUE)
    for (const instant of [recue.corps.recue.acceptee_le, recue.corps.recue.terminee_le])
      assert.match(instant, INSTANT)
    assert.deepEqual(
      { ...recue.corps, recue: { ...recue.corps.recue, acceptee_le: null, terminee_le: null } },
      {
        demandes: [],
        recue: {
          agence: B.nom,
          acceptee_le: null,
          terminee_le: null,
          copiees: 1,
          echecs: 1,
          origine: (await ligne(o.id)).reference,
        },
        attendue: null,
      },
    )
    console.log(
      'OK : demande lue par le garant, accord donne, pieces copiees sous le role de depot, bilan compte par la base, par HTTP',
    )

    // 4. Le lien d'une annonce, le refus du garant, et le tarif.
    const parAnnonce = await appeler(b.jeton, 'ouvrir_autre_candidature', {
      le_code: annonce.code,
      l_origine: 'fiche',
    })
    assert.equal(parAnnonce.status, 200, `Ouverture par annonce : ${parAnnonce.corps?.message}`)
    assert.deepEqual(
      { agence: parAnnonce.corps.agence, demande: parAnnonce.corps.demande },
      { agence: C.nom, demande: true },
    )
    const c = await lienEmis(parAnnonce.corps.dossier, 'locataire', parAnnonce.corps.jti)
    const parLogement = await ligne(c.claims.dossier_id)
    assert.deepEqual(
      [parLogement.agence_id, parLogement.rattache_par_locataire, parLogement.email_garant],
      [C.id, false, GARANT],
    )
    assert.deepEqual(await etapes(c.claims.dossier_id), [
      'cree:locataire',
      'rattache:fiche',
      'candidature_ailleurs',
      'garant_designe',
    ])
    assert.deepEqual(
      (await appeler(c.jeton, 'mes_candidatures')).corps.candidatures.map((x) => [
        x.dossier,
        x.agence,
        x.logement,
        x.courante,
      ]),
      [
        [o.id, A.nom, null, false],
        [b.claims.dossier_id, B.nom, null, false],
        [c.claims.dossier_id, C.nom, annonce.libelle, true],
      ],
    )
    // Les refus prononces a l'ouverture, chacun par son message.
    for (const [quoi, args, message] of [
      ['la meme annonce une seconde fois', { le_code: annonce.code }, DEJA],
      ['une agence inconnue', { l_agence: domaine('inconnue') }, INTROUVABLE],
      [
        'une agence et un code a la fois',
        { l_agence: B.domaine, le_code: annonce.code },
        INDISPONIBLE,
      ],
      ['ni agence ni code', {}, INDISPONIBLE],
      ['un code qui n ouvre rien', { le_code: 'f'.repeat(32) }, INDISPONIBLE],
    ])
      refuse(
        await appeler(o.jeton, 'ouvrir_autre_candidature', args),
        `Ouverture vers ${quoi}`,
        message,
      )
    // Cette demande part de la candidature d'ou elle a ete ouverte : c'est
    // depuis celle-ci que le garant repond, avec le lien que la base a reemis.
    const g2 = await lienEmis(b.claims.dossier_id, 'garant')
    assert.notEqual(g2.claims.jti, gb.claims.jti)
    assert.deepEqual(
      (await appeler(g2.jeton, 'mes_presentations')).corps.demandes.map((d) => [
        d.dossier,
        d.agence,
        d.logement,
        d.etat,
        d.a_copier,
      ]),
      [[c.claims.dossier_id, C.nom, annonce.libelle, 'demandee', 2]],
    )
    // Le lien de la toute premiere candidature ne repond pas a cette demande.
    refuse(
      await appeler(g.jeton, 'refuser_presentation', { le_dossier: c.claims.dossier_id }),
      'Refus depuis une autre candidature que la source',
      SANS_PRESENTATION,
    )
    assert.deepEqual(
      await appeler(g2.jeton, 'refuser_presentation', { le_dossier: c.claims.dossier_id }),
      oui(true),
    )
    const refusee = await presentation(c.claims.dossier_id)
    assert.deepEqual(
      [refusee.etat, refusee.consentement_version, refusee.repondue_le !== null],
      ['refusee', null, true],
    )
    // Le garant est retire de la candidature, et le locataire sera prevenu.
    assert.equal((await ligne(c.claims.dossier_id)).email_garant, null)
    assert.equal((await etapes(c.claims.dossier_id)).at(-1), 'presentation_refusee')
    const aLivrer = await appeler(jetons.serveur, 'notifications_a_livrer', {
      le_dossier: c.claims.dossier_id,
    })
    assert.equal(aLivrer.status, 200)
    assert(
      aLivrer.corps.map((n) => n.dossier.statut).includes('presentation_refusee'),
      'Le refus du garant doit etre a livrer au locataire',
    )
    // Un refus est tenu : la demande ne repart pas, et une copie n'entre pas.
    refuse(
      await appeler(c.jeton, 'demander_presentation'),
      'Demande apres un refus',
      SANS_PRESENTATION,
    )
    const lueApresRefus = (await appeler(c.jeton, 'mes_candidatures')).corps
    assert.deepEqual(
      [lueApresRefus.presentation.etat, lueApresRefus.proposable, lueApresRefus.garant_origine],
      ['refusee', false, null],
    )
    for (const f of ['accepter_presentation', 'ouvrir_presentation'])
      refuse(
        await appeler(g2.jeton, f, { le_dossier: c.claims.dossier_id }),
        `${f} apres un refus`,
        SANS_PRESENTATION,
      )
    // Le tarif : une recherche que personne n'a reglee fait payer la
    // candidature que le locataire rattache lui-meme, une seule fois.
    const impayee = await origine(A.id, { reglee: false })
    const payante = await appeler(impayee.jeton, 'ouvrir_autre_candidature', {
      l_agence: B.domaine,
    })
    assert.equal(payante.status, 200)
    // Rien ne part vers le garant tant que rien n'est regle.
    assert.equal(payante.corps.demande, false)
    const p = await lienEmis(payante.corps.dossier, 'locataire', payante.corps.jti)
    const avantPaiement = (await appeler(p.jeton, 'mes_candidatures')).corps
    assert.deepEqual(
      [avantPaiement.a_regler, avantPaiement.reglee, avantPaiement.presentation],
      [true, false, null],
    )
    assert.equal(await aRegler(impayee.id), true)
    refuse(
      await appeler(p.jeton, 'demander_presentation'),
      'Demande avant le paiement',
      SANS_PRESENTATION,
    )
    // Le paiement d'une candidature vaut pour toutes celles de la recherche.
    assert.deepEqual(
      await appeler(jetons.serveur, 'marquer_dossier_paye', {
        le_dossier: p.claims.dossier_id,
        la_reference: `pi_${randomUUID()}`,
      }),
      oui(true),
    )
    for (const jwt of [p.jeton, impayee.jeton]) {
      const lue = (await appeler(jwt, 'mes_candidatures')).corps
      assert.deepEqual([lue.a_regler, lue.reglee], [false, true])
    }
    assert.equal(await aRegler(impayee.id), false)
    assert.equal((await ligne(impayee.id)).paye_le, null)
    // La demande au garant devient possible, et rend la candidature d'origine.
    assert.equal((await appeler(p.jeton, 'mes_candidatures')).corps.proposable, true)
    assert.deepEqual(await appeler(p.jeton, 'demander_presentation'), oui(impayee.id))
    // Le locataire y renonce tant que le garant n'a pas repondu.
    assert.deepEqual(await appeler(p.jeton, 'retirer_demande_presentation'), oui(true))
    assert.equal(await presentation(p.claims.dossier_id), undefined)
    assert.equal((await ligne(p.claims.dossier_id)).email_garant, null)
    console.log(
      'OK : candidature par le lien d une annonce, refus du garant tenu et notifie, un seul paiement pour toute la recherche, par HTTP',
    )

    // 5. Sous concurrence reelle, sur deux connexions.
    const ouvrirSessions = async (sessions) => {
      const clients = sessions.map(
        () => new Client({ connectionString: connexion, connectionTimeoutMillis: 2000 }),
      )
      const connectes = new Set()
      const fermer = () =>
        Promise.all(
          clients.map(async (client) => {
            try {
              if (connectes.has(client)) await client.query('rollback')
            } catch {
              /* Connexion non ouverte ou deja fermee. */
            } finally {
              await client.end()
            }
          }),
        )
      try {
        for (const [i, client] of clients.entries()) {
          await client.connect()
          connectes.add(client)
          const claims = sessions[i]
          if (!/^[a-z_]+$/.test(claims.role)) throw new Error('Role invalide')
          await client.query(
            `begin; set local role ${claims.role}; set local statement_timeout='5s'`,
          )
          await client.query("select set_config('request.jwt.claims',$1,true)", [
            JSON.stringify(claims),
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
    /** Un geste rend son resultat, ou le message du refus qu'il a recu. */
    const tenter = (promesse) =>
      promesse.then(
        (r) => r,
        (erreur) => erreur.message,
      )
    /** Deux gestes, le second lance pendant que le premier n'est pas valide. */
    async function course(sessions, premierGeste, secondGeste) {
      const { clients, fermer } = await ouvrirSessions(sessions)
      try {
        const debut = await tenter(premierGeste(clients[0]))
        const seconde = tenter(secondGeste(clients[1]))
        const attente = await attendre(seconde)
        await clients[0].query('commit')
        const fin = await seconde
        await clients[1].query('commit')
        return { debut, attente, fin }
      } finally {
        await fermer()
      }
    }
    /** Remplace une fonction le temps d'une contre-preuve, puis la remet. */
    async function sans(signature, motif, remplacement, contrePreuve) {
      const texte = (
        await db.query('select pg_get_functiondef($1::regprocedure) texte', [signature])
      ).rows[0].texte
      assert.match(texte, motif, `Garde introuvable dans ${signature}`)
      definitions.set(signature, texte)
      try {
        await db.query(texte.replace(motif, remplacement))
        await contrePreuve()
      } finally {
        await db.query(texte)
        definitions.delete(signature)
      }
    }
    const SERVEUR = { role: 'serveur' }
    const OUVERTURE = 'public.ouvrir_autre_candidature(text,text,text)'
    const ouvrirPar = (client, cle) =>
      client
        .query('select ouvrir_autre_candidature($1) r', [cle])
        .then((r) => ({ ouverte: r.rows[0].r.dossier }))
    const payerPar = (client, dossier) =>
      client
        .query('select marquer_dossier_paye($1,$2) r', [dossier, `pi_${randomUUID()}`])
        .then((r) => r.rows[0].r)
    const enCoursDans = async (dossier) =>
      (
        await db.query(
          `select count(*)::int n from candidatures_recherche c
             join candidatures_recherche v on v.recherche_id=c.recherche_id
             join dossiers x on x.id=v.dossier_id
            where c.dossier_id=$1 and x.statut=any($2::text[]) and x.expire_le>now()`,
          [dossier, EN_COURS],
        )
      ).rows[0].n

    // a. Deux candidatures de la meme recherche en ouvrent chacune une autre
    //    quand il ne reste qu'une place : la seconde attend, puis se refuse.
    async function deuxOuverturesAuPlafond() {
      const premiere = await origine(A.id, { pieces: 1 })
      const soeurs = []
      for (let i = 0; i < 3; i++) {
        const r = await appeler(premiere.jeton, 'ouvrir_autre_candidature', {
          l_agence: B.domaine,
        })
        assert.equal(r.status, 200, `Candidature ${i + 2} : ${r.corps?.message}`)
        soeurs.push(await lienEmis(r.corps.dossier, 'locataire', r.corps.jti))
      }
      assert.equal(await enCoursDans(premiere.id), 4)
      // Deux agences differentes : rien d'autre que la recherche n'est commun
      // aux deux ouvertures. Vers la meme agence, elles se suivraient deja sur
      // le compteur d'activite de celle-ci, qui ne protege pas le plafond.
      const r = await course(
        [premiere.claims, soeurs[0].claims],
        (client) => ouvrirPar(client, A.domaine),
        (client) => ouvrirPar(client, C.domaine),
      )
      return {
        debut: typeof r.debut === 'string' ? r.debut : 'ouverte',
        attente: r.attente,
        fin: typeof r.fin === 'string' ? r.fin : 'ouverte',
        enCours: await enCoursDans(premiere.id),
      }
    }
    const plafondTenu = { debut: 'ouverte', attente: 'attend', fin: INDISPONIBLE, enCours: 5 }
    assert.deepEqual(await deuxOuverturesAuPlafond(), plafondTenu, 'Deux ouvertures au plafond')
    await sans(
      OUVERTURE,
      /perform 1 from public\.recherches r where r\.id = la_recherche for update;/,
      'perform 1 from public.recherches r where r.id = la_recherche;',
      async () => {
        // Sans le verrou de la recherche, aucune n'attend l'autre, et la
        // recherche compte une candidature de trop.
        assert.deepEqual(await deuxOuverturesAuPlafond(), {
          debut: 'ouverte',
          attente: 'rendue',
          fin: 'ouverte',
          enCours: 6,
        })
      },
    )
    assert.deepEqual(
      await deuxOuverturesAuPlafond(),
      plafondTenu,
      'Verrou de la recherche non restaure',
    )

    // b. Un paiement arrive pendant la premiere ouverture, ou l'inverse : la
    //    recherche nait reglee, ou le devient. La nouvelle candidature n'est
    //    jamais a regler une seconde fois.
    async function paiementEtOuverture(paiementDabord) {
      const premiere = await origine(A.id, { reglee: false, pieces: 1 })
      const gestes = [
        (client) => ouvrirPar(client, B.domaine),
        (client) => payerPar(client, premiere.id),
      ]
      const r = await course(
        paiementDabord ? [SERVEUR, premiere.claims] : [premiere.claims, SERVEUR],
        gestes[paiementDabord ? 1 : 0],
        gestes[paiementDabord ? 0 : 1],
      )
      const ouverture = paiementDabord ? r.fin : r.debut
      assert.match(String(ouverture.ouverte), UUID, `Ouverture pendant un paiement : ${ouverture}`)
      assert.equal(paiementDabord ? r.debut : r.fin, true, 'Paiement non enregistre')
      return {
        attente: r.attente,
        reglee: (
          await db.query(
            `select s.reglee_le is not null reglee from candidatures_recherche c
               join recherches s on s.id=c.recherche_id where c.dossier_id=$1`,
            [premiere.id],
          )
        ).rows[0].reglee,
        aRegler: await aRegler(ouverture.ouverte),
      }
    }
    const couverte = { attente: 'attend', reglee: true, aRegler: false }
    assert.deepEqual(await paiementEtOuverture(false), couverte, 'Paiement pendant l ouverture')
    assert.deepEqual(await paiementEtOuverture(true), couverte, 'Ouverture pendant le paiement')
    await sans(
      OUVERTURE,
      /select \* into a from public\.dossiers where id = public\.dossier_courant\(\) for update;/,
      'select * into a from public.dossiers where id = public.dossier_courant();',
      async () => {
        // Sans le verrou du dossier, l'ouverture lit un dossier pas encore
        // regle : la recherche nait impayee, et la nouvelle candidature
        // ferait payer une seconde fois.
        const r = await paiementEtOuverture(true)
        assert.deepEqual([r.reglee, r.aRegler], [false, true])
      },
    )
    assert.deepEqual(await paiementEtOuverture(true), couverte, 'Verrou du dossier non restaure')

    // c. Le garant accepte pendant que le locataire retire sa demande, ou
    //    l'inverse : le second attend, puis se refuse. Jamais d'accord sans
    //    garant, jamais de retrait apres un accord.
    async function accordEtRetrait(accordDabord) {
      const premiere = await origine(A.id, { pieces: 1 })
      const r = await appeler(premiere.jeton, 'ouvrir_autre_candidature', { l_agence: B.domaine })
      assert.deepEqual([r.status, r.corps?.demande], [200, true])
      const locataire = await lienEmis(r.corps.dossier, 'locataire', r.corps.jti)
      const leGarant = await lienEmis(premiere.id, 'garant')
      const gestes = [
        (client) =>
          client
            .query('select accepter_presentation($1) r', [r.corps.dossier])
            .then((l) => l.rows[0].r),
        (client) =>
          client.query('select retirer_demande_presentation() r').then((l) => l.rows[0].r),
      ]
      const resultat = await course(
        accordDabord ? [leGarant.claims, locataire.claims] : [locataire.claims, leGarant.claims],
        gestes[accordDabord ? 0 : 1],
        gestes[accordDabord ? 1 : 0],
      )
      const apres = await ligne(r.corps.dossier)
      return {
        ...resultat,
        etat: (await presentation(r.corps.dossier))?.etat ?? null,
        garant: apres.email_garant !== null,
        fige: apres.garant_verrouille,
      }
    }
    assert.deepEqual(
      await accordEtRetrait(true),
      {
        debut: true,
        attente: 'attend',
        fin: SANS_PRESENTATION,
        etat: 'acceptee',
        garant: true,
        fige: true,
      },
      'Retrait pendant l accord',
    )
    assert.deepEqual(
      await accordEtRetrait(false),
      {
        debut: true,
        attente: 'attend',
        fin: SANS_PRESENTATION,
        etat: null,
        garant: false,
        fige: false,
      },
      'Accord pendant le retrait',
    )

    // d. Une piece est copiee pendant que la copie est declaree finie, ou
    //    l'inverse : la piece est comptee au bilan, ou elle n'entre pas.
    async function copieEtFin(copieDabord) {
      const premiere = await origine(A.id, { pieces: 1 })
      const r = await appeler(premiere.jeton, 'ouvrir_autre_candidature', { l_agence: B.domaine })
      assert.deepEqual([r.status, r.corps?.demande], [200, true])
      const leGarant = await lienEmis(premiere.id, 'garant')
      assert.deepEqual(
        await appeler(leGarant.jeton, 'accepter_presentation', { le_dossier: r.corps.dossier }),
        oui(true),
      )
      const ouvert = await appeler(leGarant.jeton, 'ouvrir_presentation', {
        le_dossier: r.corps.dossier,
      })
      assert.equal(ouvert.status, 200)
      const destination = await lienEmis(r.corps.dossier, 'garant', ouvert.corps[0].jti)
      const chemin = await reserver(r.corps.dossier)
      const depot = depotDeCopie(leGarant, destination, premiere.pieces[0], 'presentation-v1')
      const gestes = [
        (client) =>
          client
            .query(
              "insert into pieces(dossier_id,type,chemin,taille_octets,type_reel) values($1,'piece_identite',$2,100,'application/pdf')",
              [r.corps.dossier, chemin],
            )
            .then(() => 'copiee'),
        (client) =>
          client
            .query('select * from terminer_presentation($1,0)', [r.corps.dossier])
            .then(() => 'finie'),
      ]
      const resultat = await course(
        copieDabord ? [depot, leGarant.claims] : [leGarant.claims, depot],
        gestes[copieDabord ? 0 : 1],
        gestes[copieDabord ? 1 : 0],
      )
      const apres = await presentation(r.corps.dossier)
      return {
        ...resultat,
        bilan: apres.pieces_copiees,
        provenances: (
          await db.query('select count(*)::int n from provenances_pieces where dossier_id=$1', [
            r.corps.dossier,
          ])
        ).rows[0].n,
      }
    }
    assert.deepEqual(
      await copieEtFin(true),
      { debut: 'copiee', attente: 'attend', fin: 'finie', bilan: 1, provenances: 1 },
      'Fin de la copie pendant une copie',
    )
    assert.deepEqual(
      await copieEtFin(false),
      { debut: 'finie', attente: 'attend', fin: COPIE_REFUSEE, bilan: 0, provenances: 0 },
      'Copie pendant la fin de la copie',
    )
    console.log(
      'OK : plafond tenu et paiement jamais perdu sous deux ouvertures, accord et retrait exclusifs, bilan de copie exact, sur deux connexions, avec deux contre-preuves restaurees',
    )
  } finally {
    await db.query('reset role')
    for (const texte of definitions.values()) await db.query(texte)
    const dossiers = (
      await db.query('select id from dossiers where email_locataire=$1', [LOCATAIRE])
    ).rows.map((l) => l.id)
    // Le journal du parcours ne tient plus au dossier : ses lignes se
    // retirent par leur identifiant de parcours, lu avant le dossier.
    const parcours = (
      await db.query('select parcours from parcours_dossiers where dossier_id=any($1::uuid[])', [
        dossiers,
      ])
    ).rows.map((l) => l.parcours)
    // Le dossier emporte ses liens, ses pieces, sa place dans la recherche,
    // et la recherche part avec le dernier.
    await db.query('delete from dossiers where id=any($1::uuid[])', [dossiers])
    await db.query('delete from journal_parcours where parcours=any($1::uuid[])', [parcours])
    await db.query(
      "delete from storage.objects where bucket_id='pieces' and name=any($1::text[])",
      [chemins],
    )
    await db.query('delete from reservations_depot where chemin=any($1::text[])', [chemins])
    await db.query('delete from objets_a_supprimer where chemin like any($1::text[])', [
      dossiers.map((id) => `${id}/%`),
    ])
    await db.query('delete from agences where id=any($1::uuid[])', [agences])
    await db.query('delete from auth.users where id=any($1::uuid[])', [comptes])
  }
}
