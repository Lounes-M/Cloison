import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { SignJWT } from 'jose'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/
/** Les cles que l'application valide (`lib/invitations/lecture.ts`). */
const CLES_INVITATION = ['cle', 'code', 'courriel_le', 'creee_le']
/** Celles de la console (`lib/exploitation/console/invitations.ts`). */
const CLES_CONSOLE = [
  'activation_demandee_le',
  'agence',
  'agence_id',
  'cle',
  'courriels',
  'dossiers',
  'independante',
  'premiere_le',
  'statut',
]
// Quatre refus portent le code 42501 : celui des droits SQL, et ceux que
// prononcent la console, la fonction du locataire et l'etat du dossier. Le
// message dit lequel a parle.
const RESERVEE = 'Console reservee a l exploitant.'
const ACCES = 'Acces refuse.'
const INDISPONIBLE = 'Invitation indisponible.'
const DESIGNATION = 'Agence a designer par son domaine ou son adresse.'
const CHIFFRE = Buffer.alloc(90, 5).toString('base64')

/**
 * Inviter mon agence (0114), sur PostgreSQL et PostgREST reels : ce que PGlite
 * ne peut pas montrer.
 *
 *   - les droits tels que HTTP les voit : trois fonctions pour le seul lien du
 *     locataire, quatre pour le seul serveur, une pour le seul exploitant, les
 *     fonctions internes et les trois tables pour personne, sous chaque role
 *     qui se presente avec un vrai jeton. Un lien de garant, un lien revoque
 *     et le locataire d'un autre dossier n'obtiennent rien ;
 *   - le JSON que l'application recoit : ses cles, son code, ses instants,
 *     l'adresse masquee de la page publique ;
 *   - une invitation suivie de bout en bout par les appels de l'application :
 *     le courriel unique, le refus du destinataire, le signal du bailleur
 *     particulier, la console, puis la decision de l'exploitant qui rattache
 *     le dossier et previent le locataire ;
 *   - quatre courses sur deux connexions, chacune avec sa contre-preuve : une
 *     invitation ecrite pendant la verification de l'agence, dans les deux
 *     ordres, n'est jamais laissee en attente ; une invitation retiree pendant
 *     la verification n'est pas honoree ; deux courriels simultanes vers la
 *     meme adresse n'en font partir qu'un.
 */
export async function verifierInvitationAgence(db, connexion, adresse, secret) {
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
    const prononce = [RESERVEE, ACCES, INDISPONIBLE].includes(reponse.corps.message)
      ? reponse.corps.message
      : null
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
  const boite = (nom) => `${nom}.${suffixe}@gmail.com`
  const empreinte = (texte) => createHash('sha256').update(`${suffixe}:${texte}`).digest('hex')
  const dossiers = []
  const agences = []
  const comptes = []
  const courriels = []
  const adresses = []
  const refusInscrits = []
  const exploitant = randomUUID()
  const definitions = new Map()

  /** Un dossier ouvert par son locataire : reel, sans agence. */
  async function dossierLibre() {
    const id = randomUUID()
    await db.query('insert into dossiers(id,email_locataire) values($1,$2)', [
      id,
      `locataire-${id.slice(0, 8)}@example.invalid`,
    ])
    dossiers.push(id)
    return id
  }
  /** Le lien actif d'une partie : ses revendications, et le jeton qui les porte. */
  async function lien(dossier, partie = 'locataire', role = 'porteur_lien') {
    const claims = { role, role_partie: partie, dossier_id: dossier, jti: randomUUID() }
    await db.query(
      "insert into jetons_actifs(dossier_id,partie,jti,expire_le) values ($1,$2,$3,now()+interval '1 hour')",
      [dossier, partie, claims.jti],
    )
    return { claims, jeton: await signer(claims) }
  }
  /** Un dossier libre et le lien de son locataire. */
  async function candidat() {
    const id = await dossierLibre()
    return { id, ...(await lien(id)) }
  }
  /** Une agence designee par sa cle : un domaine propre, ou une adresse grand public. */
  async function agence(cle, statut = 'decouverte') {
    const id = randomUUID()
    const independante = cle.includes('@')
    await db.query(
      `insert into agences(id,nom,domaine,adresse_independante,siren,carte_pro,statut,
                           verifiee_le,controle_renforce_le,activation_demandee_le)
       values($1,$2,$3,$4,'123456789','CPI recette',$5,
              case when $5='verifiee' then now() end,
              case when $5='verifiee' and $4::text is not null then now() end,now())`,
      [
        id,
        `Agence ${id.slice(0, 8)}`,
        independante ? cle.split('@')[1] : cle,
        independante ? cle : null,
        statut,
      ],
    )
    agences.push(id)
    return id
  }
  /** Ce que la base retient d'un dossier : son agence, son invitation, ce qui est programme. */
  const etat = async (dossier) =>
    (
      await db.query(
        `select d.agence_id, d.rattache_par_locataire,
                (select v.cle from invitations_agence v where v.dossier_id=d.id) invitation,
                array(select n.statut from notifications_statut n
                       where n.dossier_id=d.id order by n.statut) notifications
           from dossiers d where d.id=$1`,
        [dossier],
      )
    ).rows[0]
  const etapes = async (dossier) =>
    (
      await db.query(
        `select j.etape, j.detail from journal_parcours j
           join parcours_dossiers p on p.parcours=j.parcours
          where p.dossier_id=$1 order by j.id`,
        [dossier],
      )
    ).rows.map((l) => (l.detail ? `${l.etape}:${l.detail}` : l.etape))
  /** Ce que nos gestes ont ecrit hors des dossiers : un refus n'y change rien. */
  const traces = async () =>
    (
      await db.query(
        `select (select count(*)::int from invitations_agence where dossier_id=any($1::uuid[])) invitations,
                (select count(*)::int from courriels_invitation where adresse=any($2::text[])) envois,
                (select count(*)::int from courriels_sortants where id=any($3::uuid[])) en_file,
                (select count(*)::int from oppositions_invitation where empreinte=any($4::text[])) refus,
                (select count(*)::int from dossiers
                  where id=any($1::uuid[]) and agence_id is not null) rattaches`,
        [dossiers, adresses, courriels, refusInscrits],
      )
    ).rows[0]
  /** Les arguments d'un envoi : des empreintes, jamais l'adresse. */
  const envoi = (dossier, cle, destinataire) => {
    const id = randomUUID()
    courriels.push(id)
    const l_adresse = empreinte(`adresse:${destinataire}`)
    const l_opposition = empreinte(`refus:${destinataire}`)
    adresses.push(l_adresse)
    refusInscrits.push(l_opposition)
    return {
      identifiant: id,
      chiffre: CHIFFRE,
      le_dossier: dossier,
      la_cle: cle,
      l_adresse,
      le_domaine: cle.includes('@') ? null : empreinte(`domaine:${cle}`),
      l_opposition,
    }
  }

  try {
    await db.query('begin')
    try {
      await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', [
        exploitant,
        `exploitant-${exploitant}@cloison.invalid`,
      ])
      await db.query('insert into exploitants(utilisateur_id) values($1)', [exploitant])
      await db.query('commit')
    } catch (erreur) {
      await db.query('rollback')
      throw erreur
    }
    comptes.push(exploitant)
    // Une agence deja verifiee, et son administrateur : la session d'agence
    // qui se presente a la console, et l'agence qu'un locataire retrouve.
    const etablie = domaine('etablie')
    const agenceEtablie = await agence(etablie, 'verifiee')
    const admin = randomUUID()
    await db.query('insert into auth.users(id,email,email_confirmed_at) values ($1,$2,now())', [
      admin,
      `admin@${etablie}`,
    ])
    comptes.push(admin)
    await db.query(
      "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
      [agenceEtablie, admin],
    )
    const jetons = {
      serveur: await signer({ role: 'serveur' }),
      exploitant: await signer({ role: 'authenticated', sub: exploitant, aal: 'aal2' }),
      agence: await signer({ role: 'authenticated', sub: admin, aal: 'aal2' }),
    }

    // 1. Le locataire invite une agence absente, par l'appel de l'application.
    const attendue = domaine('logis')
    const premier = await candidat()
    const invitee = await appeler(premier.jeton, 'inviter_mon_agence', {
      la_designation: attendue,
    })
    assert.equal(invitee.status, 200)
    assert.deepEqual(Object.keys(invitee.corps).sort(), [...CLES_INVITATION, 'etat'].sort())
    assert.deepEqual(
      { ...invitee.corps, code: null, creee_le: null },
      { etat: 'invitee', cle: attendue, code: null, creee_le: null, courriel_le: null },
    )
    assert.match(invitee.corps.code, UUID)
    assert.match(invitee.corps.creee_le, INSTANT)
    const lue = Object.fromEntries(CLES_INVITATION.map((k) => [k, invitee.corps[k]]))
    assert.deepEqual(await appeler(premier.jeton, 'mon_invitation'), oui(lue))
    // La page du lien : la designation, et rien du dossier.
    assert.deepEqual(
      await appeler(jetons.serveur, 'invitation_par_code', { le_code: lue.code }),
      oui({ cle: attendue, independante: false }),
    )
    assert.deepEqual(await etapes(premier.id), ['cree:locataire', 'agence_invitee'])
    // La meme designation rend la meme invitation ; une adresse a ce domaine aussi.
    for (const saisie of [attendue, `  Contact@${attendue.toUpperCase()} `])
      assert.deepEqual(
        await appeler(premier.jeton, 'inviter_mon_agence', { la_designation: saisie }),
        oui(invitee.corps),
      )
    // Un fournisseur grand public seul ne designe personne.
    const vague = await appeler(premier.jeton, 'inviter_mon_agence', {
      la_designation: 'gmail.com',
    })
    assert.deepEqual(
      [vague.status, vague.corps?.code, vague.corps?.message],
      [400, '22023', DESIGNATION],
    )
    // Une agence independante est designee par son adresse entiere, que la
    // page publique ne montre pas.
    const independant = await candidat()
    const sonAdresse = boite('agent')
    const seule = await appeler(independant.jeton, 'inviter_mon_agence', {
      la_designation: sonAdresse,
    })
    assert.deepEqual([seule.status, seule.corps.cle], [200, sonAdresse])
    assert.deepEqual(
      await appeler(jetons.serveur, 'invitation_par_code', { le_code: seule.corps.code }),
      oui({ cle: `a***@gmail.com`, independante: true }),
    )
    console.log(
      'OK : invitation ecrite et relue par HTTP, cles, code et instants attendus par l application',
    )

    // 2. Les droits, vus par HTTP. Chaque appel porte des arguments valides :
    //    ouvert par erreur, il ecrirait, et le decompte final le dirait.
    const garant = await lien(premier.id, 'garant')
    const voisin = await candidat()
    const POUR_LE_LOCATAIRE = {
      inviter_mon_agence: { la_designation: domaine('usurpee') },
      retirer_mon_invitation: {},
      mon_invitation: {},
    }
    const POUR_LE_SERVEUR = () => ({
      mettre_invitation_en_file: envoi(premier.id, attendue, `contact@${attendue}`),
      invitation_par_code: { le_code: lue.code },
      signaler_bailleur_particulier: { le_code: lue.code },
      opposer_invitation: { l_empreinte: empreinte('refus:personne') },
    })
    refusInscrits.push(empreinte('refus:personne'))
    const INTERNES = {
      cle_d_invitation: { la_designation: attendue },
      agence_de_la_cle: { la_cle: etablie },
      dossier_invitable: { le_dossier: premier.id },
      verrouiller_invitations: { la_cle: attendue },
      rattacher_dossiers_invites: { l_agence: agenceEtablie },
    }
    const TABLES = {
      invitations_agence: [{ dossier_id: voisin.id, cle: attendue }, `dossier_id=eq.${premier.id}`],
      courriels_invitation: [{ adresse: empreinte('adresse:x') }, 'id=gt.0'],
      oppositions_invitation: [{ empreinte: empreinte('refus:x') }, 'empreinte=not.is.null'],
    }
    const identites = {
      anonyme: null,
      anon: await signer({ role: 'anon' }),
      porteur_lien: premier.jeton,
      depot_piece: await signer({
        role: 'depot_piece',
        role_partie: 'garant',
        dossier_id: premier.id,
        jti: randomUUID(),
      }),
      service_role: await signer({ role: 'service_role' }),
      archive_signature: await signer({ role: 'archive_signature' }),
      porteur_acte: await signer({ role: 'porteur_acte', acces_acte: randomUUID() }),
      agence: jetons.agence,
      serveur: jetons.serveur,
    }
    const avant = await traces()
    assert.deepEqual(avant, { invitations: 2, envois: 0, en_file: 0, refus: 0, rattaches: 0 })
    let refus = 0
    for (const [role, jwt] of Object.entries(identites)) {
      const essais = Object.entries(INTERNES).map(([f, args]) => [f, `/rpc/${f}`, 'POST', args])
      if (role !== 'porteur_lien')
        for (const [f, args] of Object.entries(POUR_LE_LOCATAIRE))
          essais.push([f, `/rpc/${f}`, 'POST', args])
      if (role !== 'serveur')
        for (const [f, args] of Object.entries(POUR_LE_SERVEUR()))
          essais.push([f, `/rpc/${f}`, 'POST', args])
      for (const [table, [ligne, filtre]] of Object.entries(TABLES))
        essais.push(
          [`lire ${table}`, `/${table}?select=*&limit=1`],
          [`ecrire ${table}`, `/${table}`, 'POST', ligne],
          [`modifier ${table}`, `/${table}?${filtre}`, 'PATCH', ligne],
          [`effacer ${table}`, `/${table}?${filtre}`, 'DELETE'],
        )
      for (const [quoi, chemin, methode, corps] of essais) {
        refuse(await demander(jwt, chemin, methode, corps), `${quoi} sous ${role}`)
        refus++
      }
      // La console : fermee a tous par les droits, sauf a une session de
      // compte, que la fonction refuse elle-meme si ce n'est pas l'exploitant.
      refuse(
        await appeler(jwt, 'exploitation_invitations'),
        `exploitation_invitations sous ${role}`,
        role === 'agence' ? RESERVEE : null,
      )
      refus++
      // Une fonction de declencheur ne s'appelle pas : PostgREST ne la sert pas.
      for (const f of [
        'honorer_invitations',
        'nettoyer_invitation',
        'suivre_parcours_invitation',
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
    // Un exploitant sans second facteur n'est pas l'exploitant.
    refuse(
      await appeler(
        await signer({ role: 'authenticated', sub: exploitant, aal: 'aal1' }),
        'exploitation_invitations',
      ),
      'exploitation_invitations sans second facteur',
      RESERVEE,
    )
    // Le role du locataire ne suffit pas : il faut son lien, actif, sur ce dossier.
    const revoque = await signer({ ...premier.claims, jti: randomUUID() })
    for (const [qui, jwt] of Object.entries({
      'le garant': garant.jeton,
      'un lien revoque': revoque,
    })) {
      for (const f of ['inviter_mon_agence', 'retirer_mon_invitation'])
        refuse(await appeler(jwt, f, POUR_LE_LOCATAIRE[f]), `${f} par ${qui}`, ACCES)
      assert.deepEqual(await appeler(jwt, 'mon_invitation'), oui(null), `mon_invitation par ${qui}`)
    }
    // Le locataire d'un autre dossier ne lit et ne retire que la sienne : il n'en a pas.
    assert.deepEqual(await appeler(voisin.jeton, 'mon_invitation'), oui(null))
    assert.deepEqual(await appeler(voisin.jeton, 'retirer_mon_invitation'), oui(false))
    assert.deepEqual(await traces(), avant, 'Un appel refuse a ecrit')
    assert.deepEqual(await appeler(premier.jeton, 'mon_invitation'), oui(lue))
    assert.deepEqual(await etapes(premier.id), ['cree:locataire', 'agence_invitee'])
    console.log(
      `OK : invitations fermees via HTTP, ${refus} refus sous neuf identites, et rien sans le lien du locataire`,
    )

    // 3. Le courriel unique, le refus du destinataire, le bailleur particulier.
    const sonCourriel = envoi(premier.id, attendue, `contact@${attendue}`)
    const echeance = (await db.query('select expire_le from dossiers where id=$1', [premier.id]))
      .rows[0].expire_le
    assert.deepEqual(
      await appeler(jetons.serveur, 'mettre_invitation_en_file', sonCourriel),
      oui('envoye'),
    )
    // Le courriel est en file, scelle, et part avec le dossier au plus tard.
    assert.deepEqual(
      (
        await db.query('select contenu, expire_le from courriels_sortants where id=$1', [
          sonCourriel.identifiant,
        ])
      ).rows,
      [{ contenu: CHIFFRE, expire_le: echeance }],
    )
    const ecrite = (await appeler(premier.jeton, 'mon_invitation')).corps
    assert.match(ecrite.courriel_le, INSTANT)
    assert.deepEqual({ ...ecrite, courriel_le: null }, lue)
    // Une invitation ne fait partir qu'un courriel, meme vers une autre adresse.
    assert.deepEqual(
      await appeler(
        jetons.serveur,
        'mettre_invitation_en_file',
        envoi(premier.id, attendue, `direction@${attendue}`),
      ),
      oui('deja'),
    )
    // Une cle qui n'est plus celle de l'invitation : rien ne part.
    assert.deepEqual(
      await appeler(
        jetons.serveur,
        'mettre_invitation_en_file',
        envoi(independant.id, attendue, `accueil@${attendue}`),
      ),
      oui('absente'),
    )
    // Le destinataire refuse : plus aucune invitation ne lui est ecrite.
    const sonRefus = envoi(independant.id, sonAdresse, sonAdresse)
    for (let fois = 0; fois < 2; fois++)
      assert.deepEqual(
        await appeler(jetons.serveur, 'opposer_invitation', {
          l_empreinte: sonRefus.l_opposition,
        }),
        oui(true),
      )
    assert.deepEqual(
      await appeler(jetons.serveur, 'mettre_invitation_en_file', sonRefus),
      oui('opposition'),
    )
    assert.deepEqual(await traces(), { ...avant, envois: 1, en_file: 1, refus: 1 })
    // Celui qui ouvre le lien se dit bailleur particulier : un fait, une fois.
    for (let fois = 0; fois < 2; fois++)
      assert.deepEqual(
        await appeler(jetons.serveur, 'signaler_bailleur_particulier', { le_code: lue.code }),
        oui(true),
      )
    assert.deepEqual(
      await appeler(jetons.serveur, 'signaler_bailleur_particulier', { le_code: randomUUID() }),
      oui(false),
    )
    assert.deepEqual(await etapes(premier.id), [
      'cree:locataire',
      'agence_invitee',
      'bailleur_particulier',
    ])
    console.log(
      'OK : un seul courriel par invitation, refus du destinataire tenu et bailleur particulier compte une fois, par HTTP',
    )

    // 4. La console, puis la decision de l'exploitant.
    const console_ = async () => {
      const r = await appeler(jetons.exploitant, 'exploitation_invitations')
      assert.equal(r.status, 200)
      return r.corps.filter((l) => l.cle.includes(suffixe) || l.cle === 'a***@gmail.com')
    }
    const second = await candidat()
    assert.equal(
      (await appeler(second.jeton, 'inviter_mon_agence', { la_designation: attendue })).status,
      200,
    )
    let lignes = await console_()
    for (const l of lignes) assert.deepEqual(Object.keys(l).sort(), CLES_CONSOLE)
    const sansCompte = { agence_id: null, agence: null, statut: null, activation_demandee_le: null }
    const laSienne = lignes.find((l) => l.cle === attendue)
    assert.match(laSienne.premiere_le, INSTANT)
    assert.deepEqual(
      { ...laSienne, premiere_le: null },
      {
        cle: attendue,
        independante: false,
        dossiers: 2,
        premiere_le: null,
        courriels: 1,
        ...sansCompte,
      },
    )
    // L'adresse d'une agence independante sans compte reste masquee, meme la.
    assert(!JSON.stringify(lignes).includes(sonAdresse), 'Adresse d un tiers lue par la console')
    assert(lignes.some((l) => l.independante && l.cle === 'a***@gmail.com'))
    // L'agence s'inscrit et demande son activation : rien ne bouge pour le
    // dossier, et la console la fait remonter avec son compte.
    const nouvelle = await agence(attendue)
    assert.deepEqual(await traces(), { ...avant, invitations: 3, envois: 1, en_file: 1, refus: 1 })
    lignes = await console_()
    const avecCompte = lignes.find((l) => l.cle === attendue)
    assert.deepEqual(
      [avecCompte.agence_id, avecCompte.statut, avecCompte.dossiers],
      [nouvelle, 'decouverte', 2],
    )
    assert.match(avecCompte.activation_demandee_le, INSTANT)
    assert.equal(
      lignes[0].cle,
      attendue,
      'Une agence invitee qui attend son activation passe en tete',
    )
    // Tant qu'elle n'est pas verifiee, le dossier n'a pas d'agence.
    assert.deepEqual(await etat(premier.id), {
      agence_id: null,
      rattache_par_locataire: false,
      invitation: attendue,
      notifications: [],
    })
    assert.deepEqual(
      await appeler(jetons.exploitant, 'exploitation_decider_agence', {
        l_agence: nouvelle,
        le_geste: 'verifier',
        statut_attendu: 'decouverte',
      }),
      oui('verifiee'),
    )
    // Les deux dossiers qui l'attendaient sont rattaches dans la meme
    // transaction, comme par `rattacher_mon_dossier` : meme drapeau.
    for (const d of [premier, second])
      assert.deepEqual(await etat(d.id), {
        agence_id: nouvelle,
        rattache_par_locataire: true,
        invitation: null,
        notifications: ['agence_rejointe', 'rattache'],
      })
    assert.deepEqual(await etat(independant.id), {
      agence_id: null,
      rattache_par_locataire: false,
      invitation: sonAdresse,
      notifications: [],
    })
    assert.deepEqual(await etapes(premier.id), [
      'cree:locataire',
      'agence_invitee',
      'bailleur_particulier',
      'rattache:invitation',
    ])
    // Le locataire n'a plus d'invitation, et le lien ne mene plus nulle part.
    assert.deepEqual(await appeler(premier.jeton, 'mon_invitation'), oui(null))
    assert.deepEqual(
      await appeler(jetons.serveur, 'invitation_par_code', { le_code: lue.code }),
      oui(null),
    )
    assert.deepEqual(
      await appeler(jetons.serveur, 'signaler_bailleur_particulier', { le_code: lue.code }),
      oui(false),
    )
    refuse(
      await appeler(premier.jeton, 'inviter_mon_agence', { la_designation: domaine('autre') }),
      'Invitation d un dossier deja rattache',
      INDISPONIBLE,
    )
    // Le serveur lit ce qu'il doit livrer : au locataire que son agence a
    // rejoint Cloison, a l'agence qu'un dossier l'attend.
    const aLivrer = await appeler(jetons.serveur, 'notifications_a_livrer', {
      le_dossier: premier.id,
    })
    assert.equal(aLivrer.status, 200)
    assert.deepEqual(aLivrer.corps.map((n) => n.dossier.statut).sort(), [
      'agence_rejointe',
      'rattache',
    ])
    // La console n'a plus rien a montrer de cette agence.
    assert.equal((await console_()).filter((l) => l.cle === attendue).length, 0)
    // Entre l'echec du rattachement et l'invitation, l'agence a pu etre
    // verifiee : l'invitation rattache alors tout de suite.
    const tardif = await candidat()
    const direct = await appeler(tardif.jeton, 'inviter_mon_agence', { la_designation: attendue })
    assert.equal(direct.status, 200)
    assert.deepEqual(Object.keys(direct.corps).sort(), ['agence', 'etat'])
    assert.equal(direct.corps.etat, 'rattache')
    assert.deepEqual(await etat(tardif.id), {
      agence_id: nouvelle,
      rattache_par_locataire: true,
      invitation: null,
      notifications: ['rattache'],
    })
    console.log(
      'OK : agence invitee vue par la console, verifiee par l exploitant, dossiers rattaches et locataire prevenu, par HTTP',
    )

    // 5. Sous concurrence reelle, sur deux connexions.
    const ouvrir = async (sessions) => {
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
      const { clients, fermer } = await ouvrir(sessions)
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
    const EXPLOITANT = { role: 'authenticated', sub: exploitant, aal: 'aal2' }
    const verifierAgence = (c, id) =>
      c
        .query("select exploitation_decider_agence($1,'verifier','decouverte') r", [id])
        .then((r) => r.rows[0].r)
    const inviterPar = (c, cle) =>
      c.query('select inviter_mon_agence($1) r', [cle]).then((r) => r.rows[0].r.etat)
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
    const VERROU_CLE =
      /select pg_advisory_xact_lock\(hashtextextended\('cloison:invitation:' \|\| la_cle, 0\)\);/

    // a. L'agence est en cours de verification quand le locataire l'invite :
    //    l'invitation attend la decision, puis rattache tout de suite.
    async function invitationPendantVerification() {
      const cle = domaine(`course-${randomUUID().slice(0, 8)}`)
      const a = await agence(cle)
      const c = await candidat()
      const r = await course(
        [EXPLOITANT, c.claims],
        (operateur) => verifierAgence(operateur, a),
        (locataire) => inviterPar(locataire, cle),
      )
      const apres = await etat(c.id)
      return { ...r, rattache: apres.agence_id === a, enAttente: apres.invitation !== null }
    }
    // b. Le locataire invite, et l'agence est verifiee avant qu'il ait fini :
    //    la verification attend l'invitation, puis l'honore.
    async function verificationPendantInvitation() {
      const cle = domaine(`course-${randomUUID().slice(0, 8)}`)
      const a = await agence(cle)
      const c = await candidat()
      const r = await course(
        [c.claims, EXPLOITANT],
        (locataire) => inviterPar(locataire, cle),
        (operateur) => verifierAgence(operateur, a),
      )
      const apres = await etat(c.id)
      return { ...r, rattache: apres.agence_id === a, enAttente: apres.invitation !== null }
    }
    assert.deepEqual(
      await invitationPendantVerification(),
      { debut: 'verifiee', attente: 'attend', fin: 'rattache', rattache: true, enAttente: false },
      'Invitation ecrite pendant la verification',
    )
    const honoree = {
      debut: 'invitee',
      attente: 'attend',
      fin: 'verifiee',
      rattache: true,
      enAttente: false,
    }
    assert.deepEqual(
      await verificationPendantInvitation(),
      honoree,
      'Verification pendant l invitation',
    )
    await sans('public.verrouiller_invitations(text)', VERROU_CLE, 'select 1;', async () => {
      // Sans le verrou, aucune des deux n'attend l'autre, et l'invitation
      // reste en attente d'une agence qui est deja verifiee : personne ne la
      // verra plus.
      const perdue = { attente: 'rendue', rattache: false, enAttente: true }
      assert.deepEqual(await invitationPendantVerification(), {
        debut: 'verifiee',
        fin: 'invitee',
        ...perdue,
      })
      assert.deepEqual(await verificationPendantInvitation(), {
        debut: 'invitee',
        fin: 'verifiee',
        ...perdue,
      })
    })
    assert.deepEqual(
      await verificationPendantInvitation(),
      honoree,
      'Verrou des invitations non restaure',
    )

    // c. Le locataire retire son invitation pendant que l'agence est
    //    verifiee : la verification attend le dossier, puis ne le rattache pas.
    async function retraitPendantVerification() {
      const cle = domaine(`course-${randomUUID().slice(0, 8)}`)
      const a = await agence(cle)
      const c = await candidat()
      assert.equal(
        (await appeler(c.jeton, 'inviter_mon_agence', { la_designation: cle })).status,
        200,
      )
      const r = await course(
        [c.claims, EXPLOITANT],
        (locataire) =>
          locataire.query('select retirer_mon_invitation() r').then((l) => l.rows[0].r),
        (operateur) => verifierAgence(operateur, a),
      )
      const apres = await etat(c.id)
      return { ...r, rattache: apres.agence_id === a, notifications: apres.notifications }
    }
    const retiree = {
      debut: true,
      attente: 'attend',
      fin: 'verifiee',
      rattache: false,
      notifications: [],
    }
    assert.deepEqual(await retraitPendantVerification(), retiree, 'Invitation retiree puis honoree')
    await sans(
      'public.rattacher_dossiers_invites(uuid)',
      /if retiree > 0 and public\.dossier_invitable\(i\.dossier_id\) then/,
      'if public.dossier_invitable(i.dossier_id) then',
      async () => {
        // Sans cette garde, le dossier rejoint l'agence que son locataire
        // venait de retirer.
        assert.deepEqual(await retraitPendantVerification(), {
          ...retiree,
          rattache: true,
          notifications: ['agence_rejointe', 'rattache'],
        })
      },
    )
    assert.deepEqual(await retraitPendantVerification(), retiree, 'Garde du retrait non restauree')

    // d. Deux courriels vers la meme adresse, pour deux dossiers : le second
    //    attend le premier, puis se refuse.
    async function deuxCourriels() {
      const cle = domaine(`course-${randomUUID().slice(0, 8)}`)
      const [un, deux] = [await candidat(), await candidat()]
      for (const c of [un, deux])
        assert.equal(
          (await appeler(c.jeton, 'inviter_mon_agence', { la_designation: cle })).status,
          200,
        )
      const mettre = (c, dossier) => {
        const e = envoi(dossier, cle, `contact@${cle}`)
        return c
          .query('select mettre_invitation_en_file($1,$2,$3,$4,$5,$6,$7) r', Object.values(e))
          .then((r) => r.rows[0].r)
      }
      return course(
        [{ role: 'serveur' }, { role: 'serveur' }],
        (c) => mettre(c, un.id),
        (c) => mettre(c, deux.id),
      )
    }
    const unSeul = { debut: 'envoye', attente: 'attend', fin: 'plafond' }
    assert.deepEqual(await deuxCourriels(), unSeul, 'Deux courriels vers la meme adresse')
    await sans(
      'public.mettre_invitation_en_file(uuid,text,uuid,text,text,text,text)',
      /perform pg_advisory_xact_lock\(hashtextextended\('cloison:courriels-invitation', 0\)\);/,
      '',
      async () => {
        // Sans le verrou, le second ne voit pas le premier : deux courriels
        // partent vers la meme adresse.
        assert.deepEqual(await deuxCourriels(), {
          debut: 'envoye',
          attente: 'rendue',
          fin: 'envoye',
        })
      },
    )
    assert.deepEqual(await deuxCourriels(), unSeul, 'Verrou des courriels non restaure')
    console.log(
      'OK : invitation jamais perdue ni honoree a tort, un seul courriel par adresse, sur deux connexions, avec trois contre-preuves restaurees',
    )
  } finally {
    await db.query('reset role')
    for (const texte of definitions.values()) await db.query(texte)
    await db.query('delete from courriels_sortants where id=any($1::uuid[])', [courriels])
    await db.query('delete from courriels_invitation where adresse=any($1::text[])', [adresses])
    await db.query('delete from oppositions_invitation where empreinte=any($1::text[])', [
      refusInscrits,
    ])
    // Le journal du parcours ne tient plus au dossier : ses lignes se
    // retirent par leur identifiant de parcours, lu avant le dossier.
    const parcours = (
      await db.query('select parcours from parcours_dossiers where dossier_id=any($1::uuid[])', [
        dossiers,
      ])
    ).rows.map((l) => l.parcours)
    // Le dossier emporte son invitation, ses liens et ses notifications.
    await db.query('delete from dossiers where id=any($1::uuid[])', [dossiers])
    await db.query('delete from journal_parcours where parcours=any($1::uuid[])', [parcours])
    // Le journal d'exploitation est immuable : sa garde s'ecarte le temps de
    // retirer les decisions de cet essai, dans une transaction.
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
    await db.query('delete from agences where id=any($1::uuid[])', [agences])
    await db.query('delete from auth.users where id=any($1::uuid[])', [comptes])
  }
}
