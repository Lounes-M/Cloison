import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { SignJWT } from 'jose'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/
const EMPREINTE = /^[0-9a-f]{64}$/
/** Les cles que l'application valide (`lib/agences/action-accord-bailleur.ts`). */
const CLES_RESERVATION = ['agence', 'expire_le', 'id', 'issue', 'logement', 'reference']
/** Celles d'un lien relu par l'agence (`lib/agences/accords-bailleur.ts`). */
const CLES_LIEN = [
  'a_jour',
  'accepte_le',
  'destinataire',
  'discussion_le',
  'envoye_le',
  'etat',
  'expire_le',
  'id',
  'langue',
  'ouvert_le',
  'ouvertures',
  'par',
  'retire_le',
]
/** Celles de la page du bailleur (`lib/bailleur/accord.ts`). */
const CLES_PAGE = [
  'accepte_le',
  'agence',
  'consultable',
  'discussion_le',
  'empreinte',
  'epuise',
  'expire_le',
  'id',
  'langue',
  'logement',
  'reference',
  'synthese',
]
/** Celles de la synthese (`lib/dossiers/synthese-donnees.ts`) : aucune pour un revenu. */
const CLES_SYNTHESE = [
  'acte',
  'agence',
  'demonstration',
  'engagement',
  'groupe',
  'locataire',
  'logement',
  'loyer_cents',
  'pieces',
  'reference',
  'seuil',
  'statut',
]
const CLES_ENGAGEMENT = [
  'calcule_le',
  'couvre',
  'garant',
  'jusqu_au',
  'mention_le',
  'plafond_cents',
  'ratio',
  'solidaire',
]
const CHIFFRE = Buffer.alloc(90, 5).toString('base64')
const sha = (texte) => createHash('sha256').update(texte).digest('hex')
const masque = (adresse) => `${adresse[0]}***@${adresse.split('@')[1]}`

/**
 * L'accord du bailleur par lien (0117), sur PostgreSQL et PostgREST reels : ce
 * que PGlite ne peut pas montrer.
 *
 *   - un lien suivi de bout en bout par les appels de l'application : reserve
 *     sous la session de l'agence, emis sous l'identite du serveur, lu sans
 *     rien du candidat, affiche, repondu, relu par l'agence, puis retire. Le
 *     JSON que l'application recoit a chaque etape porte les cles que ses
 *     schemas stricts attendent, et aucune pour un revenu ;
 *   - les droits tels que HTTP les voit : trois fonctions pour la seule
 *     session d'agence, quatre pour le seul serveur, les fonctions internes et
 *     la table pour personne, sous chaque role qui se presente avec un vrai
 *     jeton. Une autre agence et une session sans second facteur n'obtiennent
 *     rien, et aucun appel refuse n'ecrit ;
 *   - trois courses sur deux connexions, chacune avec sa contre-preuve : deux
 *     reservations simultanees ne depassent pas le plafond ; un accord donne
 *     pendant un retrait n'est pas pris ; deux affichages simultanes
 *     n'inscrivent qu'une ligne a l'historique.
 */
export async function verifierAccordBailleur(db, connexion, adresse, secret) {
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
  /** Un refus des droits SQL : la fonction ou la table n'est pas ouverte a ce role. */
  const refuse = (reponse, quoi) => {
    assert([401, 403].includes(reponse.status), `${quoi} accessible : HTTP ${reponse.status}`)
    assert.equal(reponse.corps?.code, '42501', `${quoi} doit etre refuse par les droits SQL`)
  }
  const oui = (corps) => ({ status: 200, corps })

  // Tout ce que cet essai ecrit porte ce suffixe, ou l'un de ces identifiants.
  const suffixe = randomUUID().replaceAll('-', '')
  const dossiers = []
  const agences = []
  const comptes = []
  const courriels = []
  const definitions = new Map()
  let gardeEcartee = false

  /** Une agence verifiee et son administrateur, avec la session qu'il presente. */
  async function agence(nom) {
    const id = randomUUID()
    const domaine = `${nom}-${suffixe}.invalid`
    await db.query(
      `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le,activation_demandee_le,seuil_ratio)
       values($1,$2,$3,'123456789','CPI recette','verifiee',now(),now(),3)`,
      [id, `Agence ${nom}`, domaine],
    )
    agences.push(id)
    const admin = randomUUID()
    const courriel = `admin@${domaine}`
    await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', [
      admin,
      courriel,
    ])
    comptes.push(admin)
    await db.query(
      "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
      [id, admin],
    )
    const logement = randomUUID()
    await db.query("insert into logements(id,agence_id,libelle) values($1,$2,'T2 rue des Lilas')", [
      logement,
      id,
    ])
    const claims = { role: 'authenticated', sub: admin, aal: 'aal2' }
    return {
      id,
      nom: `Agence ${nom}`,
      domaine,
      admin,
      courriel,
      logement,
      claims,
      jeton: await signer(claims),
    }
  }
  /** Un dossier reel et complet de cette agence, avec son garant. */
  async function dossierComplet(a) {
    const id = randomUUID()
    const court = id.slice(0, 8)
    const locataire = `locataire-${court}@example.invalid`
    const garant = `garant-${court}@example.invalid`
    await db.query(
      `insert into dossiers(id,agence_id,statut,email_locataire,email_garant,locataire_nom,loyer_cents,logement_id)
       values($1,$2,'complet',$3,$4,'Camille Durand',100000,$5)`,
      [id, a.id, locataire, garant, a.logement],
    )
    dossiers.push(id)
    await db.query(
      `insert into engagements(dossier_id,nom,prenom,couvre,montant_max_cents,solidaire,revenu_net_mensuel_cents,ratio,calcule_le)
       values($1,'Durand','Dominique','loyer_charges',3600000,true,320000,3.2,now())`,
      [id],
    )
    // Les ecritures recalculent le statut : il se fixe en dernier.
    await db.query("update dossiers set statut='complet',complet_le=now() where id=$1", [id])
    const { rows } = await db.query('select reference from dossiers where id=$1', [id])
    return { id, reference: rows[0].reference, locataire, garant }
  }
  const jetonServeur = await signer({ role: 'serveur' })
  /** Ce que le serveur presente pour emettre : des empreintes, jamais l'adresse ni le jeton. */
  const emission = (accord, destinataire) => {
    const jeton = randomBytes(32).toString('base64url')
    const identifiant = randomUUID()
    courriels.push(identifiant)
    return {
      jeton,
      empreinte: sha(jeton),
      args: {
        l_accord: accord,
        l_empreinte: sha(jeton),
        le_destinataire: masque(destinataire),
        l_adresse: sha(destinataire),
        identifiant,
        chiffre: CHIFFRE,
      },
    }
  }
  /** Un lien envoye, par les deux appels de l'application. */
  async function envoyer(a, dossier, destinataire = `pierre.martin@bailleur-${suffixe}.invalid`) {
    const reserve = await appeler(a.jeton, 'demander_accord_bailleur', {
      le_dossier: dossier.id,
      la_langue: 'fr',
    })
    assert.deepEqual([reserve.status, reserve.corps?.issue], [200, 'reserve'])
    const e = emission(reserve.corps.id, destinataire)
    assert.deepEqual(await appeler(jetonServeur, 'emettre_accord_bailleur', e.args), oui('envoye'))
    return { id: reserve.corps.id, ...e }
  }
  const lire = (empreinte) =>
    appeler(jetonServeur, 'lire_accord_bailleur', { l_empreinte: empreinte })
  const ouvrir = (empreinte) =>
    appeler(jetonServeur, 'ouvrir_accord_bailleur', { l_empreinte: empreinte })
  const repondre = (empreinte, reponse, vue) =>
    appeler(jetonServeur, 'repondre_accord_bailleur', {
      l_empreinte: empreinte,
      la_reponse: reponse,
      l_empreinte_vue: vue,
    })
  const ligne = async (accord) =>
    (await db.query('select * from accords_bailleur where id=$1', [accord])).rows[0]
  /** Ce que nos gestes ont ecrit : un appel refuse n'y change rien. */
  const traces = async () =>
    (
      await db.query(
        `select (select count(*)::int from accords_bailleur where dossier_id=any($1::uuid[])) liens,
                (select count(*)::int from accords_bailleur
                  where dossier_id=any($1::uuid[]) and etat='retire') retires,
                (select coalesce(sum(ouvertures),0)::int from accords_bailleur
                  where dossier_id=any($1::uuid[])) affichages,
                (select count(*)::int from accords_bailleur
                  where dossier_id=any($1::uuid[])
                    and (accepte_le is not null or discussion_le is not null)) reponses,
                (select count(*)::int from journal_acces
                  where dossier_id=any($1::uuid[]) and action like 'accord_bailleur_%') historique,
                (select count(*)::int from courriels_sortants where id=any($2::uuid[])) en_file`,
        [dossiers, courriels],
      )
    ).rows[0]

  try {
    const lilas = await agence('lilas')
    const voisine = await agence('voisine')
    const dossier = await dossierComplet(lilas)

    // 1. Un lien suivi de bout en bout, par les appels de l'application.
    const reserve = await appeler(lilas.jeton, 'demander_accord_bailleur', {
      le_dossier: dossier.id,
      la_langue: 'en',
    })
    assert.equal(reserve.status, 200)
    assert.deepEqual(Object.keys(reserve.corps).sort(), CLES_RESERVATION)
    assert.match(reserve.corps.id, UUID)
    assert.match(reserve.corps.expire_le, INSTANT)
    assert.deepEqual(
      { ...reserve.corps, id: null, expire_le: null },
      {
        issue: 'reserve',
        id: null,
        expire_le: null,
        reference: dossier.reference,
        agence: lilas.nom,
        logement: 'T2 rue des Lilas',
      },
    )
    // Sept jours, a quelques secondes pres : c'est ce que le courriel annoncera.
    const validite = new Date(reserve.corps.expire_le).getTime() - Date.now()
    assert(validite > 7 * 86400000 - 60000 && validite <= 7 * 86400000, 'Validite du lien')
    // Une reservation n'est pas un lien : l'agence n'en relit aucun.
    assert.deepEqual(
      await appeler(lilas.jeton, 'accords_bailleur_du_dossier', { le_dossier: dossier.id }),
      oui({ envoi: 'ouvert', liens: [] }),
    )
    const bailleur = `pierre.martin@bailleur-${suffixe}.invalid`
    const premier = emission(reserve.corps.id, bailleur)
    assert.deepEqual(
      await appeler(jetonServeur, 'emettre_accord_bailleur', premier.args),
      oui('envoye'),
    )
    // La base ne tient ni l'adresse ni le jeton : une forme masquee, une empreinte.
    const ecrite = await ligne(reserve.corps.id)
    assert.deepEqual(
      [ecrite.etat, ecrite.langue, ecrite.destinataire, ecrite.empreinte_jeton, ecrite.demande_par],
      ['envoye', 'en', masque(bailleur), premier.empreinte, lilas.admin],
    )
    for (const secret of [bailleur, 'pierre.martin', premier.jeton])
      assert(!JSON.stringify(ecrite).includes(secret), 'Adresse ou jeton lisible en base')
    // Le courriel est en file, scelle, et ne vit pas plus longtemps que le lien.
    assert.deepEqual(
      (
        await db.query('select contenu, expire_le from courriels_sortants where id=$1', [
          premier.args.identifiant,
        ])
      ).rows,
      [{ contenu: CHIFFRE, expire_le: ecrite.expire_le }],
    )
    // Emettre deux fois la meme reservation : le second appel ne trouve plus rien.
    assert.deepEqual(
      await appeler(
        jetonServeur,
        'emettre_accord_bailleur',
        emission(reserve.corps.id, bailleur).args,
      ),
      oui('absente'),
    )
    // L'agence relit son lien : ni adresse entiere, ni jeton, ni empreinte.
    const relu = await appeler(lilas.jeton, 'accords_bailleur_du_dossier', {
      le_dossier: dossier.id,
    })
    assert.equal(relu.status, 200)
    assert.deepEqual(Object.keys(relu.corps).sort(), ['envoi', 'liens'])
    assert.equal(relu.corps.liens.length, 1)
    const [lien] = relu.corps.liens
    assert.deepEqual(Object.keys(lien).sort(), CLES_LIEN)
    for (const instant of [lien.envoye_le, lien.expire_le]) assert.match(instant, INSTANT)
    assert.deepEqual(
      { ...lien, envoye_le: null, expire_le: null },
      {
        id: reserve.corps.id,
        destinataire: masque(bailleur),
        langue: 'en',
        par: lilas.courriel,
        envoye_le: null,
        expire_le: null,
        etat: 'ouvert',
        ouvert_le: null,
        ouvertures: 0,
        discussion_le: null,
        accepte_le: null,
        a_jour: null,
        retire_le: null,
      },
    )
    for (const secret of [premier.jeton, premier.empreinte, bailleur])
      assert(!JSON.stringify(relu.corps).includes(secret), 'Lien ou adresse rendus a l agence')

    // La porte : l'agence, le logement, la reference. Rien du candidat.
    const porte = await lire(premier.empreinte)
    assert.equal(porte.status, 200)
    assert.deepEqual(Object.keys(porte.corps).sort(), CLES_PAGE)
    assert.match(porte.corps.expire_le, INSTANT)
    assert.deepEqual(
      { ...porte.corps, expire_le: null },
      {
        id: reserve.corps.id,
        langue: 'en',
        expire_le: null,
        reference: dossier.reference,
        agence: lilas.nom,
        logement: 'T2 rue des Lilas',
        consultable: false,
        epuise: false,
        discussion_le: null,
        accepte_le: null,
        synthese: null,
        empreinte: null,
      },
    )
    // Une empreinte inconnue, ou qui n'en est pas une : rien, sans dire pourquoi.
    for (const inconnue of [sha('pas-ce-lien'), 'pas-une-empreinte', premier.jeton])
      assert.deepEqual(await lire(inconnue), oui(null))
    // Sans le geste, aucune reponse n'est recue, et rien n'est a l'historique.
    assert.deepEqual(await repondre(premier.empreinte, 'accepte', sha('rien')), oui('relire'))
    assert.equal((await traces()).historique, 1)

    // Le geste affiche la synthese : ses cles, et aucune pour un revenu.
    assert.deepEqual(await ouvrir(premier.empreinte), oui(true))
    const page = (await lire(premier.empreinte)).corps
    assert.equal(page.consultable, true)
    assert.match(page.empreinte, EMPREINTE)
    assert.deepEqual(Object.keys(page.synthese).sort(), CLES_SYNTHESE)
    assert.deepEqual(Object.keys(page.synthese.engagement).sort(), CLES_ENGAGEMENT)
    assert.deepEqual(
      {
        ...page.synthese,
        engagement: { ...page.synthese.engagement, calcule_le: null },
      },
      {
        reference: dossier.reference,
        statut: 'complet',
        demonstration: false,
        locataire: 'Camille Durand',
        loyer_cents: 100000,
        logement: 'T2 rue des Lilas',
        agence: lilas.nom,
        seuil: 3,
        engagement: {
          garant: 'Dominique Durand',
          couvre: 'loyer_charges',
          plafond_cents: 3600000,
          jusqu_au: null,
          solidaire: true,
          mention_le: null,
          ratio: 3.2,
          calcule_le: null,
        },
        groupe: null,
        pieces: [],
        acte: null,
      },
    )
    // Le revenu du garant est en base, et nulle part dans ce que la page recoit.
    assert(!/revenu|320000/.test(JSON.stringify(page)), 'Revenu rendu a la page du bailleur')
    // Un second geste pendant l'affichage n'ajoute rien.
    assert.deepEqual(await ouvrir(premier.empreinte), oui(true))
    assert.deepEqual(await traces(), {
      liens: 1,
      retires: 0,
      affichages: 1,
      reponses: 0,
      historique: 2,
      en_file: 1,
    })

    // La reponse : en parler d'abord, puis l'accord, sur ce qui est affiche.
    // L'agence est prevenue de chacune, et elle seule.
    const aLivrer = async () => {
      const r = await appeler(jetonServeur, 'notifications_a_livrer', { le_dossier: dossier.id })
      assert.equal(r.status, 200)
      return r.corps.filter((n) => n.dossier.statut.startsWith('bailleur_'))
    }
    assert.deepEqual(await aLivrer(), [])
    assert.deepEqual(await repondre(premier.empreinte, 'refuse', page.empreinte), oui('refus'))
    assert.deepEqual(
      await repondre(premier.empreinte, 'discussion', page.empreinte),
      oui('discussion'),
    )
    assert.deepEqual(await repondre(premier.empreinte, 'discussion', page.empreinte), oui('deja'))
    assert.deepEqual(
      (await aLivrer()).map((n) => [n.dossier.statut, n.dossier.secondaire, n.contacts]),
      [['bailleur_discussion', false, [lilas.courriel]]],
    )
    assert.deepEqual(await repondre(premier.empreinte, 'accepte', sha('autre')), oui('change'))
    assert.deepEqual(await repondre(premier.empreinte, 'accepte', page.empreinte), oui('accepte'))
    assert.deepEqual(await repondre(premier.empreinte, 'accepte', page.empreinte), oui('deja'))
    // Une demande d'en parler que l'accord a suivie ne part plus : seul l'accord s'annonce.
    assert.deepEqual(
      (await aLivrer()).map((n) => [n.dossier.statut, n.contacts]),
      [['bailleur_accepte', [lilas.courriel]]],
    )
    const accepte = (
      await appeler(lilas.jeton, 'accords_bailleur_du_dossier', { le_dossier: dossier.id })
    ).corps.liens[0]
    for (const instant of [accepte.ouvert_le, accepte.discussion_le, accepte.accepte_le])
      assert.match(instant, INSTANT)
    assert.deepEqual([accepte.ouvertures, accepte.a_jour, accepte.etat], [1, true, 'ouvert'])
    // L'historique du dossier : l'envoi par l'agent, l'affichage par le bailleur.
    const historique = await appeler(lilas.jeton, 'journal_du_dossier', {
      le_dossier: dossier.id,
    })
    assert.equal(historique.status, 200)
    assert.deepEqual(
      historique.corps
        .filter((l) => l.action.startsWith('accord_bailleur_'))
        .map((l) => [l.action, l.acteur, l.identite])
        .sort(),
      [
        ['accord_bailleur_demande', 'agence', lilas.courriel],
        ['accord_bailleur_ouvert', 'bailleur', null],
      ],
    )
    // L'accord donne se relit tel qu'il a ete donne, meme si le dossier change.
    await db.query('update agences set seuil_ratio=3.5 where id=$1', [lilas.id])
    await db.query("update dossiers set statut='garant_insuffisant' where id=$1", [dossier.id])
    const apres = (await lire(premier.empreinte)).corps
    assert.deepEqual([apres.synthese.seuil, apres.empreinte], [3, page.empreinte])
    assert.equal(
      (await appeler(lilas.jeton, 'accords_bailleur_du_dossier', { le_dossier: dossier.id })).corps
        .liens[0].a_jour,
      false,
    )
    await db.query('update agences set seuil_ratio=3 where id=$1', [lilas.id])
    await db.query("update dossiers set statut='complet' where id=$1", [dossier.id])

    // L'adresse du locataire ou du garant : la base la refuse sur son
    // empreinte, et la reservation qui n'a pas servi ne reste pas.
    for (const interdite of [dossier.locataire, dossier.garant]) {
      const tentative = await appeler(lilas.jeton, 'demander_accord_bailleur', {
        le_dossier: dossier.id,
        la_langue: 'fr',
      })
      assert.equal(tentative.corps.issue, 'reserve')
      assert.deepEqual(
        await appeler(
          jetonServeur,
          'emettre_accord_bailleur',
          emission(tentative.corps.id, interdite).args,
        ),
        oui('adresse'),
      )
      assert.equal(await ligne(tentative.corps.id), undefined)
    }
    // Une adresse au domaine de l'agence : refusee de meme, sur sa forme masquee.
    const interne = await appeler(lilas.jeton, 'demander_accord_bailleur', {
      le_dossier: dossier.id,
      la_langue: 'fr',
    })
    assert.deepEqual(
      await appeler(
        jetonServeur,
        'emettre_accord_bailleur',
        emission(interne.corps.id, `direction@${lilas.domaine}`).args,
      ),
      oui('adresse'),
    )
    assert.equal((await traces()).liens, 1)

    // L'agence retire un lien : il ne s'ouvre plus, par aucun appel.
    const second = await envoyer(lilas, dossier, `anne.durand@bailleur-${suffixe}.invalid`)
    assert.deepEqual(await ouvrir(second.empreinte), oui(true))
    const vue = (await lire(second.empreinte)).corps.empreinte
    assert.deepEqual(
      await appeler(lilas.jeton, 'retirer_accord_bailleur', { l_accord: second.id }),
      oui(true),
    )
    assert.deepEqual(
      await appeler(lilas.jeton, 'retirer_accord_bailleur', { l_accord: second.id }),
      oui(false),
    )
    assert.deepEqual(await lire(second.empreinte), oui(null))
    assert.deepEqual(await ouvrir(second.empreinte), oui(false))
    assert.deepEqual(await repondre(second.empreinte, 'accepte', vue), oui('absent'))
    // Son courriel attendait encore : il ne partira pas.
    const annule = (
      await db.query('select contenu, annule_le from courriels_sortants where id=$1', [
        second.args.identifiant,
      ])
    ).rows[0]
    assert(annule.contenu === null && annule.annule_le !== null, 'Courriel d un lien retire')
    console.log(
      'OK : lien du bailleur reserve, emis, lu sans le candidat, affiche, repondu, relu par l agence et retire, par HTTP',
    )

    // 2. Les droits, vus par HTTP. Chaque appel porte des arguments valides :
    //    ouvert par erreur, il ecrirait ou rendrait, et le decompte le dirait.
    const troisieme = await envoyer(lilas, dossier, `luc.petit@bailleur-${suffixe}.invalid`)
    assert.deepEqual(await ouvrir(troisieme.empreinte), oui(true))
    const saVue = (await lire(troisieme.empreinte)).corps.empreinte
    const locataire = {
      role: 'porteur_lien',
      role_partie: 'locataire',
      dossier_id: dossier.id,
      jti: randomUUID(),
    }
    await db.query(
      "insert into jetons_actifs(dossier_id,partie,jti,expire_le) values ($1,'locataire',$2,now()+interval '1 hour')",
      [dossier.id, locataire.jti],
    )
    const POUR_L_AGENCE = {
      demander_accord_bailleur: { le_dossier: dossier.id, la_langue: 'fr' },
      accords_bailleur_du_dossier: { le_dossier: dossier.id },
      retirer_accord_bailleur: { l_accord: troisieme.id },
    }
    const POUR_LE_SERVEUR = () => ({
      emettre_accord_bailleur: emission(randomUUID(), bailleur).args,
      lire_accord_bailleur: { l_empreinte: troisieme.empreinte },
      ouvrir_accord_bailleur: { l_empreinte: troisieme.empreinte },
      repondre_accord_bailleur: {
        l_empreinte: troisieme.empreinte,
        la_reponse: 'accepte',
        l_empreinte_vue: saVue,
      },
    })
    const INTERNES = {
      groupe_pour_synthese: { le_dossier: dossier.id },
      synthese_du_dossier: { le_dossier: dossier.id },
      empreinte_synthese: { la_synthese: {} },
      dossier_presentable_au_bailleur: { le_dossier: dossier.id, l_agence: lilas.id },
      plafond_accord_bailleur: { le_dossier: dossier.id, l_agence: lilas.id },
      empreinte_adresse: { l_adresse: bailleur },
      accord_bailleur_vivant: { l_empreinte: troisieme.empreinte },
    }
    const identites = {
      anonyme: null,
      anon: await signer({ role: 'anon' }),
      porteur_lien: await signer(locataire),
      depot_piece: await signer({
        role: 'depot_piece',
        role_partie: 'garant',
        dossier_id: dossier.id,
        jti: randomUUID(),
      }),
      service_role: await signer({ role: 'service_role' }),
      archive_signature: await signer({ role: 'archive_signature' }),
      porteur_acte: await signer({ role: 'porteur_acte', acces_acte: randomUUID() }),
      agence: lilas.jeton,
      serveur: jetonServeur,
    }
    const avant = await traces()
    let refus = 0
    for (const [role, jwt] of Object.entries(identites)) {
      const essais = Object.entries(INTERNES).map(([f, args]) => [f, `/rpc/${f}`, 'POST', args])
      if (role !== 'agence')
        for (const [f, args] of Object.entries(POUR_L_AGENCE))
          essais.push([f, `/rpc/${f}`, 'POST', args])
      if (role !== 'serveur')
        for (const [f, args] of Object.entries(POUR_LE_SERVEUR()))
          essais.push([f, `/rpc/${f}`, 'POST', args])
      essais.push(
        ['lire accords_bailleur', '/accords_bailleur?select=*&limit=1'],
        [
          'ecrire accords_bailleur',
          '/accords_bailleur',
          'POST',
          { dossier_id: dossier.id, agence_id: lilas.id, langue: 'fr', expire_le: '2030-01-01' },
        ],
        [
          'modifier accords_bailleur',
          `/accords_bailleur?id=eq.${troisieme.id}`,
          'PATCH',
          { accepte_le: '2026-01-01' },
        ],
        ['effacer accords_bailleur', `/accords_bailleur?id=eq.${troisieme.id}`, 'DELETE'],
      )
      for (const [quoi, chemin, methode, corps] of essais) {
        refuse(await demander(jwt, chemin, methode, corps), `${quoi} sous ${role}`)
        refus++
      }
      // Une fonction de declencheur ne s'appelle pas : PostgREST ne la sert pas.
      for (const f of [
        'figer_accord_bailleur',
        'annuler_courriel_accord_bailleur',
        'nettoyer_accords_bailleur',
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
    // Une session ne suffit pas : il faut celle de l'agence du dossier, avec
    // son second facteur. Les autres recoivent le refus que l'application
    // attend, sans rien apprendre du dossier.
    for (const [qui, jwt] of Object.entries({
      'une autre agence': voisine.jeton,
      'une session sans second facteur': await signer({ ...lilas.claims, aal: 'aal1' }),
      'un compte sans agence': await signer({
        role: 'authenticated',
        sub: randomUUID(),
        aal: 'aal2',
      }),
    })) {
      assert.deepEqual(
        await appeler(jwt, 'demander_accord_bailleur', POUR_L_AGENCE.demander_accord_bailleur),
        oui({ issue: 'refus' }),
        `Reservation par ${qui}`,
      )
      assert.deepEqual(
        await appeler(jwt, 'accords_bailleur_du_dossier', { le_dossier: dossier.id }),
        oui(null),
        `Liens lus par ${qui}`,
      )
      assert.deepEqual(
        await appeler(jwt, 'retirer_accord_bailleur', { l_accord: troisieme.id }),
        oui(false),
        `Retrait par ${qui}`,
      )
    }
    // Une langue que Cloison n'ecrit pas ne reserve rien.
    assert.deepEqual(
      await appeler(lilas.jeton, 'demander_accord_bailleur', {
        le_dossier: dossier.id,
        la_langue: 'de',
      }),
      oui({ issue: 'refus' }),
    )
    assert.deepEqual(await traces(), avant, 'Un appel refuse a ecrit')
    assert.equal((await ligne(troisieme.id)).accepte_le, null)
    console.log(
      `OK : accord du bailleur ferme via HTTP, ${refus} refus sous neuf identites, et rien sans la session de l agence du dossier`,
    )

    // 3. Sous concurrence reelle, sur deux connexions.
    const ouvrirSessions = async (sessions) => {
      const clients = sessions.map(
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
        for (const [i, c] of clients.entries()) {
          await c.connect()
          connectes.add(c)
          const claims = sessions[i]
          if (!/^[a-z_]+$/.test(claims.role)) throw new Error('Role invalide')
          await c.query(`begin; set local role ${claims.role}; set local statement_timeout='5s'`)
          await c.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify(claims)])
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
    /** Deux gestes, le second lance pendant que le premier n'est pas valide. */
    async function course(sessions, premierGeste, secondGeste) {
      const { clients, fermer } = await ouvrirSessions(sessions)
      try {
        const debut = await premierGeste(clients[0])
        const seconde = secondGeste(clients[1])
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
    // Les courses ont leur agence : ses reservations ne pesent sur aucun autre plafond.
    const course_ = await agence('courses')
    /** Le resultat d'une requete, ou le code de l'erreur qu'elle leve. */
    const rendu = (requete) =>
      requete.then(
        (r) => r.rows[0].r,
        (erreur) => `erreur ${erreur.code}`,
      )

    // a. Deux liens sont ouverts, deux reservations arrivent ensemble : la
    //    seconde attend la premiere, puis trouve le plafond.
    async function deuxReservations() {
      const d = await dossierComplet(course_)
      for (const n of [1, 2]) await envoyer(course_, d, `bailleur${n}@bailleur-${suffixe}.invalid`)
      const reserver = (c) =>
        rendu(c.query("select demander_accord_bailleur($1,'fr')->>'issue' r", [d.id]))
      const r = await course([course_.claims, course_.claims], reserver, reserver)
      const { rows } = await db.query(
        "select count(*)::int n from accords_bailleur where dossier_id=$1 and etat in ('envoye','reserve')",
        [d.id],
      )
      return { ...r, ouverts: rows[0].n }
    }
    const plafonne = { debut: 'reserve', attente: 'attend', fin: 'plafond', ouverts: 3 }
    assert.deepEqual(await deuxReservations(), plafonne, 'Deux reservations au plafond')
    await sans(
      'public.demander_accord_bailleur(uuid,text)',
      /perform pg_advisory_xact_lock\(7117001, hashtext\(mienne::text\)\);/,
      '',
      async () => {
        // Sans le verrou, la seconde ne voit pas la premiere : quatre liens
        // pour un plafond de trois.
        assert.deepEqual(await deuxReservations(), {
          debut: 'reserve',
          attente: 'rendue',
          fin: 'reserve',
          ouverts: 4,
        })
      },
    )
    assert.deepEqual(await deuxReservations(), plafonne, 'Verrou des reservations non restaure')

    // b. L'agence retire le lien pendant que le bailleur accepte : la reponse
    //    attend le retrait, puis n'est pas prise.
    async function accordPendantRetrait() {
      const d = await dossierComplet(course_)
      const l = await envoyer(course_, d)
      assert.deepEqual(await ouvrir(l.empreinte), oui(true))
      const affichee = (await lire(l.empreinte)).corps.empreinte
      const r = await course(
        [course_.claims, SERVEUR],
        (agent) => rendu(agent.query('select retirer_accord_bailleur($1) r', [l.id])),
        (serveur) =>
          rendu(
            serveur.query("select repondre_accord_bailleur($1,'accepte',$2) r", [
              l.empreinte,
              affichee,
            ]),
          ),
      )
      const apresCourse = await ligne(l.id)
      return { ...r, etat: apresCourse.etat, accepte: apresCourse.accepte_le !== null }
    }
    const retire = { debut: true, attente: 'attend', fin: 'absent', etat: 'retire', accepte: false }
    assert.deepEqual(await accordPendantRetrait(), retire, 'Accord donne pendant un retrait')
    await sans(
      'public.repondre_accord_bailleur(text,text,text)',
      /if not found or b\.etat <> 'envoye' or b\.expire_le <= clock_timestamp\(\) then/,
      'if not found then',
      async () => {
        // Sans la relecture de l'etat, la reponse s'ecrirait sur un lien
        // retire : le declencheur qui fige les liens la refuse encore.
        assert.deepEqual(await accordPendantRetrait(), { ...retire, fin: 'erreur 23514' })
        // Sans lui non plus, l'accord est pris sur un lien que l'agence a ferme.
        gardeEcartee = true
        await db.query('alter table public.accords_bailleur disable trigger accord_bailleur_fige')
        try {
          assert.deepEqual(await accordPendantRetrait(), {
            ...retire,
            fin: 'accepte',
            accepte: true,
          })
        } finally {
          await db.query('alter table public.accords_bailleur enable trigger accord_bailleur_fige')
          gardeEcartee = false
        }
      },
    )
    assert.deepEqual(await accordPendantRetrait(), retire, 'Gardes du retrait non restaurees')

    // c. Deux affichages demandes ensemble (deux onglets, un double clic) : le
    //    second attend le premier, et n'inscrit rien de plus.
    async function deuxAffichages() {
      const d = await dossierComplet(course_)
      const l = await envoyer(course_, d)
      const afficher = (c) => rendu(c.query('select ouvrir_accord_bailleur($1) r', [l.empreinte]))
      const r = await course([SERVEUR, SERVEUR], afficher, afficher)
      const { rows } = await db.query(
        "select count(*)::int n from journal_acces where dossier_id=$1 and action='accord_bailleur_ouvert'",
        [d.id],
      )
      return { ...r, affichages: (await ligne(l.id)).ouvertures, lignes: rows[0].n }
    }
    const unSeul = { debut: true, attente: 'attend', fin: true, affichages: 1, lignes: 1 }
    assert.deepEqual(await deuxAffichages(), unSeul, 'Deux affichages simultanes')
    await sans(
      'public.ouvrir_accord_bailleur(text)',
      /where x\.id = public\.accord_bailleur_vivant\(l_empreinte\) for update;/,
      'where x.id = public.accord_bailleur_vivant(l_empreinte);',
      async () => {
        // Sans le verrou, le second lit le lien avant le premier : deux
        // affichages comptes, deux lignes a l'historique, pour un seul geste utile.
        assert.deepEqual(await deuxAffichages(), { ...unSeul, affichages: 2, lignes: 2 })
      },
    )
    assert.deepEqual(await deuxAffichages(), unSeul, 'Verrou des affichages non restaure')
    console.log(
      'OK : plafond tenu, accord jamais pris sur un lien retire, un seul affichage inscrit, sur deux connexions, avec quatre contre-preuves restaurees',
    )
  } finally {
    await db.query('reset role')
    for (const texte of definitions.values()) await db.query(texte)
    if (gardeEcartee)
      await db.query('alter table public.accords_bailleur enable trigger accord_bailleur_fige')
    await db.query('delete from courriels_sortants where id=any($1::uuid[])', [courriels])
    // Le journal du parcours ne tient plus au dossier : ses lignes se
    // retirent par leur identifiant de parcours, lu avant le dossier.
    const parcours = (
      await db.query('select parcours from parcours_dossiers where dossier_id=any($1::uuid[])', [
        dossiers,
      ])
    ).rows.map((l) => l.parcours)
    // Le dossier emporte ses liens, son historique et ses notifications.
    await db.query('delete from dossiers where id=any($1::uuid[])', [dossiers])
    await db.query('delete from journal_parcours where parcours=any($1::uuid[])', [parcours])
    await db.query('delete from agences where id=any($1::uuid[])', [agences])
    await db.query('delete from auth.users where id=any($1::uuid[])', [comptes])
  }
}
