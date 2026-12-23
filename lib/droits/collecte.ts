import { createHash } from 'node:crypto'
import { z } from 'zod'
import { collecterComptesDroits } from './comptes.ts'

const uuid = z.uuid().transform((v) => v.toLowerCase())
const schema = z
  .strictObject({
    version: z.literal(1),
    demande: uuid,
    revision: uuid,
    operateur: uuid,
    nature: z.enum(['acces', 'portabilite']),
    destinataire: z.strictObject({
      reference: uuid,
      email: z.email().max(180),
      identiteSha256: z.string().regex(/^[a-f0-9]{64}$/),
      mandat: z.enum(['non_requis', 'verifie']),
    }),
    expireLe: z.iso.datetime(),
    brouillons: z
      .array(z.strictObject({ dossier: uuid, revision: uuid }))
      .min(1)
      .max(50)
      .optional(),
    pieces: z
      .array(z.strictObject({ id: uuid, dossier: uuid }))
      .min(1)
      .max(100)
      .optional(),
    comptes: z.array(uuid).min(1).max(10).optional(),
    dossiers: z
      .array(z.strictObject({ id: uuid, partie: z.enum(['locataire', 'garant']) }))
      .max(50),
  })
  .superRefine((d, ctx) => {
    if (!d.dossiers.length && !d.comptes?.length)
      ctx.addIssue({ code: 'custom', message: 'Selection vide.' })
    if (d.comptes && new Set(d.comptes).size !== d.comptes.length)
      ctx.addIssue({ code: 'custom', message: 'Compte duplique.' })
    if (
      d.brouillons &&
      (new Set(d.brouillons.map((b) => b.dossier)).size !== d.brouillons.length ||
        d.brouillons.some(
          (b) => !d.dossiers.some((s) => s.id === b.dossier && s.partie === 'garant'),
        ))
    )
      ctx.addIssue({ code: 'custom', message: 'Brouillons hors selection.' })
    if (
      d.pieces &&
      (new Set(d.pieces.map((p) => p.id)).size !== d.pieces.length ||
        d.pieces.some((p) => !d.dossiers.some((s) => s.id === p.dossier && s.partie === 'garant')))
    )
      ctx.addIssue({ code: 'custom', message: 'Pieces hors selection.' })
    if (new Set(d.dossiers.map((s) => `${s.id}/${s.partie}`)).size !== d.dossiers.length)
      ctx.addIssue({ code: 'custom', message: 'Selection dupliquee.' })
  })

export type BaseCollecte = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
}
const refuser = (): never => {
  throw new Error('Collecte individuelle refusee.')
}

/** L'empreinte porte sur les octets UTF-8 exacts approuves, y compris leur mise en forme. */
export function decisionCollecte(brut: string) {
  try {
    if (typeof brut !== 'string' || Buffer.byteLength(brut) > 65536) return refuser()
    const d = schema.parse(JSON.parse(brut))
    if (Date.parse(d.expireLe) <= Date.now()) return refuser()
    return { decision: d, empreinte: createHash('sha256').update(brut, 'utf8').digest('hex') }
  } catch {
    return refuser()
  }
}

/** Controle ponctuel de la derniere decision. Ne constitue pas une reservation de remise. */
export async function verifierSuiviCollecte(db: BaseCollecte, brut: string) {
  try {
    const { decision: d, empreinte } = decisionCollecte(brut)
    const r = await db.query(
      `select operation from public.suivi_demandes_droits s
    where s.demande=$1 and s.operation=$2 and s.operateur=$3 and s.nature=$4
    and s.etat='en_cours' and s.preuve_sha256=$5
    and s.effacer_le>clock_timestamp() and $6::timestamptz>clock_timestamp()
    and $6::timestamptz<=s.effacer_le and $6::timestamptz<=s.inscrit_le+interval '72 hours'
    and not exists(select 1 from public.suivi_demandes_droits n where n.precedente=s.operation)`,
      [d.demande, d.revision, d.operateur, d.nature, empreinte, d.expireLe],
    )
    if (r.rows.length !== 1 || r.rows[0]?.operation !== d.revision) refuser()
  } catch {
    return refuser()
  }
}

const texte = z.string().nullable()
const instant = z.iso.datetime({ offset: true })
const cents = z
  .string()
  .regex(/^\d{1,20}$/)
  .nullable()
const piece = z.strictObject({
  id: uuid,
  type: z.string().max(50),
  taille_octets: z.number().int().positive(),
  depose_le: instant,
  nombre_documents: z.number().int().positive(),
})
const ETATS_PRESENTATION = ['demandee', 'acceptee', 'refusee'] as const
const compte = z.number().int().min(0).max(20).nullable()
/** Une demande de presentation et la reponse du garant, telle qu'elle est conservee. */
const reponsePresentation = z.strictObject({
  agence: z.string().min(1).max(400),
  etat: z.enum(ETATS_PRESENTATION),
  demandee_le: instant,
  repondue_le: instant.nullable(),
  // La version du consentement note a l'accord ; `null` sans accord.
  consentement: z.literal('presentation-v1').nullable(),
  terminee_le: instant.nullable(),
  // Le bilan de la copie : observe par Cloison, donc absent d'une portabilite.
  pieces_copiees: compte,
  pieces_en_echec: compte,
})
const ligne = z.strictObject({
  id: uuid,
  partie: z.enum(['locataire', 'garant']),
  reference: z.string().max(32),
  email: z.email().max(180),
  nom_locataire: texte,
  statut: z.string().max(30),
  cree_le: instant,
  expire_le: instant,
  coffre_purge_le: instant.nullable(),
  loyer_cents: cents,
  engagement: z
    .strictObject({
      nom: texte,
      prenom: texte,
      adresse: texte,
      mention: texte,
      mention_saisie_le: instant.nullable(),
      couvre: z.string(),
      montant_max_cents: cents,
      jusqu_au: z.iso.date().nullable(),
      solidaire: z.boolean(),
      revenu_net_mensuel_cents: cents,
      ratio: texte,
      calcule_le: instant.nullable(),
      profil_ressources: z.string(),
      version_conditions: z.number().int(),
    })
    .nullable(),
  pieces: z.array(piece).max(20),
  // Ce que le locataire a donne de sa candidature (0112). Jamais le lien scelle.
  candidature: z.strictObject({
    garantie: z
      .strictObject({
        organisme: z.enum(['visale', 'autre']),
        nom: texte,
        declaree_le: instant,
      })
      .nullable(),
    dossierfacile: z
      .strictObject({
        sorte: z.enum(['complet', 'synthese']),
        partage_le: instant,
        ouvertures: z.number().int().min(0).nullable(),
        ouvert_le: instant.nullable(),
      })
      .nullable(),
    // L'agence qu'il a invitee (0114), telle qu'il l'a designee, tant que
    // l'invitation est en cours. Rien de l'adresse a laquelle Cloison a ecrit.
    invitation: z
      .strictObject({
        agence: z.string().min(4).max(180),
        invitee_le: instant,
        courriel_le: instant.nullable(),
      })
      .nullable(),
    // La recherche a laquelle cette candidature appartient (0115), et la
    // candidature d'ou le locataire l'a ouverte : une autre des siennes.
    recherche: z
      .strictObject({
        ouverte_le: instant,
        inscrite_le: instant,
        origine: z.string().max(32).nullable(),
      })
      .nullable(),
    // La demande qu'il a faite a son garant pour cette candidature, et ou
    // elle en est. Rien de ce que le garant a copie.
    demande_presentation: z
      .strictObject({
        etat: z.enum(ETATS_PRESENTATION),
        demandee_le: instant,
        repondue_le: instant.nullable(),
      })
      .nullable(),
  }),
  // Ce que le garant a repondu aux demandes de presentation (0115) : son
  // accord ou son refus, agence par agence. `demandes` pour la candidature
  // d'ou viennent ses pieces, `recue` pour celle ou elles ont ete copiees.
  // Rien du locataire qui a demande. `null` dans la collecte d'un locataire.
  presentations: z
    .strictObject({
      demandes: z.array(reponsePresentation).max(50),
      recue: reponsePresentation
        .omit({ etat: true, demandee_le: true })
        .extend({ origine: z.string().max(32).nullable() })
        .nullable(),
    })
    .nullable(),
})

/** Collecte SQL de travail uniquement : ni secrets, ni documents Storage, ni remise. */
export async function collecterDonneesDroits(db: BaseCollecte, brut: string) {
  const { decision: d, empreinte } = decisionCollecte(brut)
  let resultat
  try {
    await db.query('begin isolation level repeatable read read only')
    try {
      await db.query("set local statement_timeout='5s'")
      await db.query("set local lock_timeout='1s'")
      await db.query("set local idle_in_transaction_session_timeout='10s'")
      await verifierSuiviCollecte(db, brut)
      const observe = (
        await db.query(
          'select to_char(clock_timestamp() at time zone \'UTC\',\'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\') observe_le',
        )
      ).rows[0]?.observe_le
      if (!instant.safeParse(observe).success) return refuser()
      const { rows } = await db.query(
        `with selection as (
        select * from unnest($1::uuid[],$2::text[]) with ordinality as s(id,partie,ordre)
      ) select d.id,s.partie,d.reference,
        case when s.partie='locataire' then d.email_locataire else d.email_garant end email,
        case when s.partie='locataire' then d.locataire_nom else null end nom_locataire,
        d.statut,d.cree_le::text,d.expire_le::text,d.coffre_purge_le::text,d.loyer_cents::text,
        case when e.dossier_id is not null then jsonb_build_object(
          'nom',e.nom,'prenom',e.prenom,'adresse',e.adresse,'mention',e.mention,
          'mention_saisie_le',e.mention_saisie_le,'couvre',e.couvre,
          'montant_max_cents',e.montant_max_cents::text,'jusqu_au',e.jusqu_au,
          'solidaire',e.solidaire,'revenu_net_mensuel_cents',e.revenu_net_mensuel_cents::text,
          'ratio',case when $4='acces' then e.ratio::text else null end,
          'calcule_le',case when $4='acces' then e.calcule_le else null end,
          'profil_ressources',e.profil_ressources,'version_conditions',e.version_conditions
        ) else null end engagement,
        coalesce((select jsonb_agg(p.objet order by p.id) from (
          select p.id,jsonb_build_object('id',p.id,'type',p.type,'taille_octets',p.taille_octets,
            'depose_le',p.depose_le,'nombre_documents',p.nombre_documents) objet
          from public.pieces p where p.dossier_id=d.id and s.partie='garant'
          order by p.id limit 21
        ) p),'[]'::jsonb) pieces,
        jsonb_build_object(
          'garantie',(select jsonb_build_object('organisme',g.organisme,'nom',g.nom,
            'declaree_le',g.declaree_le)
            from public.garanties_declarees g where g.dossier_id=d.id and s.partie='locataire'),
          'dossierfacile',(select jsonb_build_object('sorte',l.sorte,'partage_le',l.partage_le,
            'ouvertures',case when $4='acces' then l.ouvertures else null end,
            'ouvert_le',case when $4='acces' then l.ouvert_le else null end)
            from public.liens_dossierfacile l where l.dossier_id=d.id and s.partie='locataire'),
          'invitation',(select jsonb_build_object('agence',v.cle,'invitee_le',v.creee_le,
            'courriel_le',v.courriel_le)
            from public.invitations_agence v where v.dossier_id=d.id and s.partie='locataire'),
          'recherche',(select jsonb_build_object('ouverte_le',r.ouverte_le,
            'inscrite_le',c.inscrite_le,
            'origine',(select o.reference from public.dossiers o where o.id=c.origine_id
              and lower(o.email_locataire)=lower(d.email_locataire)))
            from public.candidatures_recherche c
            join public.recherches r on r.id=c.recherche_id
            where c.dossier_id=d.id and s.partie='locataire'),
          'demande_presentation',(select jsonb_build_object('etat',g.etat,
            'demandee_le',g.demandee_le,'repondue_le',g.repondue_le)
            from public.presentations_garant g where g.dossier_id=d.id and s.partie='locataire')
        ) candidature,
        case when s.partie='garant' then jsonb_build_object(
          'demandes',coalesce((select jsonb_agg(x.objet order by x.demandee_le,x.id) from (
            select g.dossier_id id,g.demandee_le,jsonb_build_object('agence',a.nom,'etat',g.etat,
              'demandee_le',g.demandee_le,'repondue_le',g.repondue_le,
              'consentement',g.consentement_version,'terminee_le',g.terminee_le,
              'pieces_copiees',case when $4='acces' then g.pieces_copiees else null end,
              'pieces_en_echec',case when $4='acces' then g.pieces_en_echec else null end) objet
            from public.presentations_garant g join public.agences a on a.id=g.agence_id
            where g.source_id=d.id and d.garant_verrouille
            order by g.demandee_le,g.dossier_id limit 51
          ) x),'[]'::jsonb),
          'recue',(select jsonb_build_object('agence',a.nom,'repondue_le',g.repondue_le,
            'consentement',g.consentement_version,'terminee_le',g.terminee_le,
            'pieces_copiees',case when $4='acces' then g.pieces_copiees else null end,
            'pieces_en_echec',case when $4='acces' then g.pieces_en_echec else null end,
            'origine',(select o.reference from public.dossiers o where o.id=g.source_id
              and lower(o.email_garant)=lower(d.email_garant)))
            from public.presentations_garant g join public.agences a on a.id=g.agence_id
            where g.dossier_id=d.id and g.etat='acceptee' and d.garant_verrouille)
        ) else null end presentations
        from selection s join public.dossiers d on d.id=s.id
        left join public.engagements e on e.dossier_id=d.id and s.partie='garant'
        where lower(case when s.partie='locataire' then d.email_locataire else d.email_garant end)=lower($3)
        order by s.ordre`,
        [
          d.dossiers.map((s) => s.id),
          d.dossiers.map((s) => s.partie),
          d.destinataire.email,
          d.nature,
        ],
      )
      if (rows.length !== d.dossiers.length) return refuser()
      // Les dates de colonnes SQL sont normalisees sans arrondir les montants bigint.
      const dossiers = rows.map((r, i) => {
        const dates = Object.fromEntries(
          ['cree_le', 'expire_le', 'coffre_purge_le'].map((k) => [
            k,
            r[k] === null ? null : new Date(String(r[k])).toISOString(),
          ]),
        )
        const l = ligne.parse({ ...r, ...dates })
        const attendu = d.dossiers[i]!
        if (
          l.id !== attendu.id ||
          l.partie !== attendu.partie ||
          l.email.toLowerCase() !== d.destinataire.email.toLowerCase()
        )
          return refuser()
        if (l.partie === 'locataire' && (l.engagement !== null || l.pieces.length !== 0))
          return refuser()
        if (l.partie === 'garant' && l.nom_locataire !== null) return refuser()
        if (
          l.partie === 'garant' &&
          (l.candidature.garantie !== null ||
            l.candidature.dossierfacile !== null ||
            l.candidature.invitation !== null ||
            l.candidature.recherche !== null ||
            l.candidature.demande_presentation !== null)
        )
          return refuser()
        // Les reponses du garant ne sortent qu'avec sa propre collecte, et une
        // collecte de garant les porte toujours, meme vides.
        if ((l.partie === 'garant') !== (l.presentations !== null)) return refuser()
        return l
      })
      const comptes = d.comptes
        ? await collecterComptesDroits(db, d.comptes, d.destinataire.email, d.nature)
        : undefined
      resultat = {
        version: 1,
        usage: 'copie_de_travail_a_relire',
        remiseAutorisee: false,
        inventaireComplet: false,
        demande: d.demande,
        revision: d.revision,
        decisionSha256: empreinte,
        observeLe: observe,
        expireLe: d.expireLe,
        destinataireReference: d.destinataire.reference,
        nature: d.nature,
        dossiers,
        ...(comptes ? { comptes } : {}),
        exclusionsTechniques:
          d.nature === 'portabilite'
            ? [
                'ratio_calcule',
                'date_calcul_ratio',
                'ouvertures_dossierfacile',
                'bilan_copie_presentation',
                ...(comptes ? ['evenements_auth', 'rattachement_attribue'] : []),
              ]
            : [],
        sourcesNonCouvertes: [
          'contenu_pieces_storage',
          'brouillons_chiffres',
          'actes_signes',
          'lien_dossierfacile_scelle',
          ...(comptes
            ? [
                'comptes_non_selectionnes',
                'metadonnees_auth_et_identites_fournisseur',
                'preferences_et_journaux_compte',
              ]
            : ['comptes_agence_auth']),
          'paiements_et_prestataires',
          'correspondances',
          'journaux',
          // Les liens envoyes au bailleur et sa reponse (0117) : ce qu'un
          // locataire ou un garant peut en recevoir se decide a la main.
          'liens_et_reponses_bailleur',
          'autres_dossiers_non_selectionnes',
        ],
      }
      if (Buffer.byteLength(JSON.stringify(resultat)) > 4 * 1024 * 1024) return refuser()
    } finally {
      await db.query('rollback')
    }
    // Nouvelle lecture hors instantane : un changement de decision pendant la collecte refuse la sortie.
    await verifierSuiviCollecte(db, brut)
    return resultat
  } catch {
    return refuser()
  }
}
