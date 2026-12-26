-- Facturation mensuelle par prelevement : un releve des actes du mois, une
-- facture numerotee, un mandat SEPA, la carte en repli.
--
-- Depuis la 0059, une agence regle chaque acte par carte, un par un, et rien
-- ne lui remet de facture. Cette migration ajoute le circuit d'un usage
-- quotidien :
--
--   1. les coordonnees de facturation de l'agence, saisies par un
--      administrateur. Le SIREN reste celui de l'activation ;
--   2. le mandat de prelevement SEPA. Il se signe sur la page hebergee du
--      prestataire : aucun IBAN ne passe par Cloison, qui ne garde que la
--      reference du mandat et les quatre derniers caracteres du compte ;
--   3. le releve du mois, qui est une facture : un numero pris dans une suite
--      continue, les mentions du vendeur et de l'acheteur figees a l'emission,
--      une ligne par acte. Une fois emis, il ne se modifie ni ne se supprime ;
--   4. le reglement du releve, par prelevement ou par carte, avec les memes
--      gardes que le reglement d'un acte : une reservation avant l'appel au
--      prestataire, une lecture fraiche pour decider, un seul reglement actif ;
--   5. la cloture, appelee par le serveur. Elle ne releve que les mois finis,
--      n'emet jamais une facture sans les coordonnees de l'acheteur, et attend
--      qu'un reglement par carte en cours sur un acte du mois soit termine.
--
-- Le reglement acte par acte (0059) reste en place. Un acte deja regle par
-- carte figure sur le releve comme deja regle ; un acte porte sur un releve ne
-- se regle plus seul. Aucun role ne lit les nouvelles tables : tout passe par
-- des fonctions.

-- ---------------------------------------------------------------------------
-- 1. Les tables
-- ---------------------------------------------------------------------------

-- Les mentions de l'acheteur sur la facture, et son identifiant client chez le
-- prestataire de paiement. Le SIREN n'est pas ici : c'est celui de `agences`,
-- controle a l'activation.
create table public.facturation_agences (
  agence_id uuid primary key references public.agences(id) on delete cascade,
  -- Les bornes s'ecrivent sans BETWEEN : place en tete d'un AND, PostgreSQL le
  -- range autrement quand il relit sa propre definition, et la contrainte
  -- restauree d'une sauvegarde ne serait plus celle de la source.
  raison_sociale text not null check (
    char_length(btrim(raison_sociale)) >= 2 and char_length(btrim(raison_sociale)) <= 160
    and raison_sociale !~ '[[:cntrl:]]'),
  adresse text not null check (
    char_length(btrim(adresse)) >= 3 and char_length(btrim(adresse)) <= 200
    and adresse !~ '[[:cntrl:]]'),
  code_postal text not null check (code_postal ~ '^[0-9]{5}$'),
  ville text not null check (
    char_length(btrim(ville)) >= 1 and char_length(btrim(ville)) <= 100
    and ville !~ '[[:cntrl:]]'),
  tva text check (tva ~ '^FR[0-9A-HJ-NP-Z]{2}[0-9]{9}$'),
  client_ref text unique check (client_ref ~ '^cus_[A-Za-z0-9_]{1,190}$'),
  enregistre_le timestamptz not null default clock_timestamp()
);

-- Un mandat de prelevement. `en_cours` : la page du prestataire est ouverte.
-- `actif` : le mandat est signe. `inactif` : abandonne, refuse, remplace,
-- retire par l'agence ou revoque par sa banque. Le moyen de paiement d'un
-- mandat inactif est detache chez le prestataire, et `detache_le` le dit.
create table public.mandats_prelevement (
  id uuid primary key default gen_random_uuid(),
  agence_id uuid not null references public.agences(id),
  etat text not null default 'en_cours' check (etat in ('en_cours', 'actif', 'inactif')),
  demande_par uuid references auth.users(id) on delete set null,
  cree_le timestamptz not null default clock_timestamp(),
  session_ref text unique check (session_ref ~ '^cs_[A-Za-z0-9_]{1,190}$'),
  moyen_ref text unique check (moyen_ref ~ '^pm_[A-Za-z0-9_]{1,190}$'),
  mandat_ref text unique check (mandat_ref ~ '^mandate_[A-Za-z0-9_]{1,190}$'),
  -- La reference unique du mandat (RUM), telle que la banque de l'agence la voit.
  reference text check (reference ~ '^[A-Za-z0-9 ./&_+?:(),''-]{1,35}$'),
  iban_fin text check (iban_fin ~ '^[A-Za-z0-9]{4}$'),
  pays text check (pays ~ '^[A-Z]{2}$'),
  actif_le timestamptz,
  inactif_le timestamptz,
  motif text check (motif in ('abandonne', 'refuse', 'remplace', 'retire', 'revoque')),
  detache_le timestamptz,
  prochain_rapprochement timestamptz not null default clock_timestamp(),
  check ((etat = 'inactif') = (inactif_le is not null)),
  check ((etat = 'inactif') = (motif is not null)),
  check (etat <> 'actif' or (actif_le is not null and moyen_ref is not null
    and mandat_ref is not null and reference is not null and iban_fin is not null))
);
create unique index un_mandat_actif on public.mandats_prelevement (agence_id)
  where etat = 'actif';
create unique index un_mandat_en_cours on public.mandats_prelevement (agence_id)
  where etat = 'en_cours';
create index mandats_prelevement_agence on public.mandats_prelevement (agence_id, cree_le desc);

-- La numerotation des factures : une suite par annee d'emission, sans trou.
-- Le compteur avance dans la transaction qui emet la facture, et recule avec
-- elle si elle echoue.
create table public.series_factures (
  serie text primary key check (serie ~ '^F[0-9]{4}$'),
  dernier integer not null check (dernier between 1 and 999999)
);

-- Le releve des actes d'un mois, qui est la facture. Tout ce qu'il affirme
-- est fige a l'emission : les montants, le regime de TVA, les mentions du
-- vendeur et de l'acheteur, les lignes. `rang` vaut 1 ; un releve
-- complementaire du meme mois, pour un acte ecarte puis regularise, prend le
-- rang suivant.
create table public.releves_actes (
  id uuid primary key default gen_random_uuid(),
  agence_id uuid not null references public.agences(id),
  mois date not null check (extract(day from mois) = 1),
  rang smallint not null default 1 check (rang between 1 and 99),
  numero text not null unique check (numero ~ '^F[0-9]{4}-[0-9]{6}$'),
  emis_le timestamptz not null,
  actes integer not null check (actes between 1 and 100000),
  total_ht_cents integer not null check (total_ht_cents > 0),
  total_tva_cents integer not null check (total_tva_cents >= 0),
  total_ttc_cents integer not null check (total_ttc_cents = total_ht_cents + total_tva_cents),
  -- Nul : franchise en base, la facture porte la mention de l'article 293 B.
  tva_taux numeric(4, 2) check (tva_taux > 0),
  deja_regle_cents integer not null check (deja_regle_cents between 0 and total_ttc_cents),
  net_cents integer not null check (net_cents = total_ttc_cents - deja_regle_cents),
  vendeur jsonb not null,
  acheteur jsonb not null,
  lignes jsonb not null check (
    jsonb_typeof(lignes) = 'array' and jsonb_array_length(lignes) = actes),
  echeance_le date not null,
  -- Le prelevement annonce sur la facture, et le mandat qu'elle cite.
  prelevement_prevu_le date,
  mandat_id uuid references public.mandats_prelevement(id),
  paye_le timestamptz,
  -- Le PDF de la facture, rendu une fois par le serveur puis garde tel quel.
  document bytea check (octet_length(document) between 200 and 2000000),
  document_empreinte text check (document_empreinte ~ '^[0-9a-f]{64}$'),
  document_le timestamptz,
  annonce_le timestamptz,
  unique (agence_id, mois, rang),
  check (tva_taux is not null or total_tva_cents = 0),
  check ((prelevement_prevu_le is null) = (mandat_id is null)),
  check ((document is null) = (document_empreinte is null)),
  check ((document is null) = (document_le is null)),
  check (net_cents > 0 or paye_le is not null)
);
-- Le numero departage deux releves emis au meme instant : il suit l'ordre
-- d'emission, ce qu'un identifiant tire au hasard ne fait pas.
create index releves_actes_agence
  on public.releves_actes (agence_id, emis_le desc, numero desc);
create index releves_actes_a_suivre on public.releves_actes (emis_le)
  where document is null or annonce_le is null or paye_le is null;

alter table public.factures_actes add column releve_id uuid references public.releves_actes(id);
create index factures_actes_releve on public.factures_actes (releve_id)
  where releve_id is not null;
create index factures_actes_a_relever on public.factures_actes (agence_id, cree_le)
  where releve_id is null;

-- Un essai de reglement d'un releve. La carte passe par `reserve`, `ouvert`
-- puis `paye` ou `expire` ; le prelevement par `reserve`, `en_cours` puis
-- `paye` ou `echec`. Un reglement confirme peut encore devenir `rembourse` ou
-- `litige`. Un seul essai vivant par releve : apres un echec ou une
-- expiration, un autre peut suivre.
create table public.reglements_releves (
  id uuid primary key default gen_random_uuid(),
  releve_id uuid not null references public.releves_actes(id),
  moyen text not null check (moyen in ('prelevement', 'carte')),
  etat text not null default 'reserve' check (etat in (
    'reserve', 'ouvert', 'en_cours', 'expire', 'echec', 'paye', 'rembourse', 'litige')),
  montant_cents integer not null check (montant_cents > 0),
  mandat_id uuid references public.mandats_prelevement(id),
  -- Vrai : presente par le serveur a la date annoncee. Faux : demande par un administrateur.
  automatique boolean not null default false,
  demande_par uuid references auth.users(id) on delete set null,
  session_ref text unique check (session_ref ~ '^cs_[A-Za-z0-9_]{1,190}$'),
  paiement_ref text unique check (paiement_ref ~ '^pi_[A-Za-z0-9_]{1,190}$'),
  motif_echec text check (motif_echec in ('provision', 'mandat', 'compte', 'conteste', 'autre')),
  cree_le timestamptz not null default clock_timestamp(),
  rapproche_le timestamptz,
  prochain_rapprochement timestamptz not null default clock_timestamp(),
  rembourse_cents integer not null default 0 check (rembourse_cents >= 0),
  anomalie boolean not null default false,
  echec_annonce_le timestamptz,
  check ((moyen = 'prelevement') = (mandat_id is not null)),
  check (moyen = 'carte' or session_ref is null),
  check (etat <> 'ouvert' or (moyen = 'carte' and session_ref is not null)),
  check (etat <> 'en_cours' or (moyen = 'prelevement' and paiement_ref is not null)),
  check ((etat = 'echec') = (motif_echec is not null)),
  check (etat <> 'echec' or moyen = 'prelevement'),
  check (etat <> 'expire' or moyen = 'carte')
);
create unique index un_reglement_releve_vivant on public.reglements_releves (releve_id)
  where etat not in ('expire', 'echec');
create index reglements_releves_releve on public.reglements_releves (releve_id, cree_le desc);
create index reglements_releves_a_rapprocher on public.reglements_releves (prochain_rapprochement)
  where etat not in ('expire', 'echec') and not anomalie;

alter table public.facturation_agences enable row level security;
alter table public.mandats_prelevement enable row level security;
alter table public.series_factures enable row level security;
alter table public.releves_actes enable row level security;
alter table public.reglements_releves enable row level security;
revoke all on public.facturation_agences, public.mandats_prelevement, public.series_factures,
  public.releves_actes, public.reglements_releves
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

-- ---------------------------------------------------------------------------
-- 2. Ce qui est emis ne bouge plus
-- ---------------------------------------------------------------------------

-- Une facture emise ne se corrige pas : elle s'annule par un avoir, que cette
-- migration n'emet pas. Seuls avancent, une fois chacun, la date du premier
-- reglement, le document et l'annonce.
create function public.releve_fige() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Un releve emis ne se supprime pas.' using errcode = '23514';
  end if;
  if new.id is distinct from old.id or new.agence_id is distinct from old.agence_id
     or new.mois is distinct from old.mois or new.rang is distinct from old.rang
     or new.numero is distinct from old.numero or new.emis_le is distinct from old.emis_le
     or new.actes is distinct from old.actes
     or new.total_ht_cents is distinct from old.total_ht_cents
     or new.total_tva_cents is distinct from old.total_tva_cents
     or new.total_ttc_cents is distinct from old.total_ttc_cents
     or new.tva_taux is distinct from old.tva_taux
     or new.deja_regle_cents is distinct from old.deja_regle_cents
     or new.net_cents is distinct from old.net_cents
     or new.vendeur is distinct from old.vendeur or new.acheteur is distinct from old.acheteur
     or new.lignes is distinct from old.lignes
     or new.echeance_le is distinct from old.echeance_le
     or new.prelevement_prevu_le is distinct from old.prelevement_prevu_le
     or new.mandat_id is distinct from old.mandat_id
     or (old.paye_le is not null and new.paye_le is distinct from old.paye_le)
     or (old.document is not null and (new.document is distinct from old.document
         or new.document_empreinte is distinct from old.document_empreinte
         or new.document_le is distinct from old.document_le))
     or (old.annonce_le is not null and new.annonce_le is distinct from old.annonce_le)
  then
    raise exception 'Un releve emis ne se modifie pas.' using errcode = '23514';
  end if;
  return new;
end;$$;
create trigger releve_fige before update or delete on public.releves_actes
  for each row execute function public.releve_fige();

-- La creance d'un acte porte sur un releve garde ce que la facture en dit.
-- Seule sa date de reglement peut encore s'inscrire, une fois, quand le
-- releve est regle. Le dossier, lui, peut toujours se detacher a la purge.
create function public.creance_relevee_figee() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.releve_id is not null then
      raise exception 'Une creance facturee ne se supprime pas.' using errcode = '23514';
    end if;
    return old;
  end if;
  if old.releve_id is not null and (
       new.releve_id is distinct from old.releve_id
       or new.agence_id is distinct from old.agence_id
       or new.montant_cents is distinct from old.montant_cents
       or new.cree_le is distinct from old.cree_le
       or new.tarif_version is distinct from old.tarif_version
       or new.paiement_ref is distinct from old.paiement_ref
       or (old.paye_le is not null and new.paye_le is distinct from old.paye_le))
  then
    raise exception 'Une creance facturee ne se modifie pas.' using errcode = '23514';
  end if;
  return new;
end;$$;
create trigger creance_relevee_figee before update or delete on public.factures_actes
  for each row execute function public.creance_relevee_figee();

-- ---------------------------------------------------------------------------
-- 3. Les coordonnees de facturation
-- ---------------------------------------------------------------------------

-- Vrai pour un administrateur de l'agence courante. `agence_courante` exige
-- deja la double authentification et une adresse confirmee.
create function public.administre_agence_courante() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.membres_agence m
     where m.agence_id = public.agence_courante() and m.utilisateur_id = auth.uid()
       and m.role = 'admin');
$$;

-- Enregistre les mentions de l'acheteur. Rend un code ferme : `enregistre`,
-- `refuse` (pas administrateur, agence non verifiee), `siren` (l'agence n'en a
-- pas), `invalide` (une mention hors bornes ou qui ne s'imprime pas), `tva`
-- (un numero qui ne correspond pas au SIREN de l'agence).
create function public.enregistrer_facturation(
  la_raison text, l_adresse text, le_code text, la_ville text, la_tva text
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  agence uuid := public.agence_courante();
  le_siren text;
  raison text := btrim(regexp_replace(coalesce(la_raison, ''), '\s+', ' ', 'g'));
  adresse_nette text := btrim(regexp_replace(coalesce(l_adresse, ''), '\s+', ' ', 'g'));
  code text := btrim(coalesce(le_code, ''));
  ville_nette text := btrim(regexp_replace(coalesce(la_ville, ''), '\s+', ' ', 'g'));
  tva_nette text := nullif(upper(regexp_replace(coalesce(la_tva, ''), '\s+', '', 'g')), '');
  -- Le latin et ses accents : ce que les polices de la facture savent ecrire.
  -- Un autre caractere laisserait le releve sans document.
  imprimable constant text := '^[\u0020-\u007e\u00a0-\u00ff\u0152\u0153\u0178\u2019]+$';
begin
  if agence is null or not public.administre_agence_courante() then return 'refuse'; end if;
  select a.siren into le_siren from public.agences a
   where a.id = agence and a.statut = 'verifiee' for update;
  if not found then return 'refuse'; end if;
  if le_siren is null then return 'siren'; end if;
  if char_length(raison) not between 2 and 160 or raison !~ imprimable
     or char_length(adresse_nette) not between 3 and 200 or adresse_nette !~ imprimable
     or code !~ '^[0-9]{5}$'
     or char_length(ville_nette) not between 1 and 100 or ville_nette !~ imprimable
  then return 'invalide'; end if;
  if tva_nette is not null
     and (tva_nette !~ '^FR[0-9A-HJ-NP-Z]{2}[0-9]{9}$' or right(tva_nette, 9) <> le_siren)
  then return 'tva'; end if;
  insert into public.facturation_agences as f
    (agence_id, raison_sociale, adresse, code_postal, ville, tva)
  values (agence, raison, adresse_nette, code, ville_nette, tva_nette)
  on conflict (agence_id) do update
    set raison_sociale = excluded.raison_sociale, adresse = excluded.adresse,
        code_postal = excluded.code_postal, ville = excluded.ville, tva = excluded.tva,
        enregistre_le = clock_timestamp();
  return 'enregistre';
end;$$;

-- Ce que la page de facturation montre a tout membre : les coordonnees, le
-- mandat, les actes du mois en cours et ceux des mois finis qui attendent
-- leur releve. `depuis` est le premier mois de la facturation mensuelle : les
-- actes d'avant ne seront jamais releves, et ne sont donc pas comptes.
create function public.ma_facturation(depuis date default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  with moi as (
    select public.agence_courante() as agence,
           date_trunc('month', now() at time zone 'Europe/Paris')::date as courant
  ),
  ouvertes as (
    select f.montant_cents, f.paye_le,
           date_trunc('month', f.cree_le at time zone 'Europe/Paris')::date as mois
      from public.factures_actes f, moi
     where f.agence_id = moi.agence and f.releve_id is null
       and (depuis is null
            or date_trunc('month', f.cree_le at time zone 'Europe/Paris')::date >= depuis)
  )
  select case when moi.agence is null then null else jsonb_build_object(
    'admin', public.administre_agence_courante(),
    'siren', (select a.siren from public.agences a where a.id = moi.agence),
    'coordonnees', (
      select jsonb_build_object('raison_sociale', f.raison_sociale, 'adresse', f.adresse,
               'code_postal', f.code_postal, 'ville', f.ville, 'tva', f.tva)
        from public.facturation_agences f where f.agence_id = moi.agence),
    'mandat', (
      select jsonb_build_object('reference', m.reference, 'iban_fin', m.iban_fin,
               'pays', m.pays, 'actif_le', m.actif_le)
        from public.mandats_prelevement m
       where m.agence_id = moi.agence and m.etat = 'actif'),
    'mandat_en_cours', exists(
      select 1 from public.mandats_prelevement m
       where m.agence_id = moi.agence and m.etat = 'en_cours' and m.session_ref is not null),
    'mois', (
      select jsonb_build_object('mois', moi.courant, 'actes', count(*)::integer,
               'total_cents', coalesce(sum(o.montant_cents), 0)::integer,
               'regle_cents',
               coalesce(sum(o.montant_cents) filter (where o.paye_le is not null), 0)::integer)
        from ouvertes o where o.mois = moi.courant),
    'attente', (
      select jsonb_build_object('actes', count(*)::integer,
               'total_cents', coalesce(sum(o.montant_cents), 0)::integer)
        from ouvertes o where o.mois < moi.courant)
  ) end
  from moi;
$$;

-- ---------------------------------------------------------------------------
-- 4. Le mandat
-- ---------------------------------------------------------------------------

-- Ouvre, ou reprend, la demande de mandat de l'agence. Rend ce que le serveur
-- porte au prestataire, ou nul : pas administrateur, agence non verifiee,
-- coordonnees absentes, trop de demandes en un jour. Une demande de plus de
-- vingt-trois heures est abandonnee : la page du prestataire a expire.
create function public.preparer_mandat() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  agence uuid := public.agence_courante();
  f public.facturation_agences;
  m public.mandats_prelevement;
  trouve boolean;
begin
  if agence is null or not public.administre_agence_courante() then return null; end if;
  -- Le verrou de l'agence met en file les gestes sur son mandat.
  perform 1 from public.agences a where a.id = agence and a.statut = 'verifiee' for update;
  if not found then return null; end if;
  select * into f from public.facturation_agences x where x.agence_id = agence;
  if not found then return null; end if;
  select * into m from public.mandats_prelevement x
   where x.agence_id = agence and x.etat = 'en_cours' for update;
  trouve := found;
  if trouve and m.cree_le < clock_timestamp() - interval '23 hours' then
    update public.mandats_prelevement
       set etat = 'inactif', inactif_le = clock_timestamp(), motif = 'abandonne'
     where id = m.id;
    trouve := false;
  end if;
  if not trouve then
    if (select count(*) from public.mandats_prelevement x
         where x.agence_id = agence and x.cree_le > clock_timestamp() - interval '1 day') >= 10
    then return null; end if;
    insert into public.mandats_prelevement (agence_id, demande_par)
    values (agence, auth.uid()) returning * into m;
  end if;
  return jsonb_build_object('id', m.id, 'agence', agence, 'client', f.client_ref,
    'raison_sociale', f.raison_sociale, 'session', m.session_ref, 'cree_le', m.cree_le);
end;$$;

-- Retire le mandat de l'agence et abandonne une demande en cours. Un
-- prelevement deja presente suit son cours : seule la suite s'arrete.
create function public.retirer_mandat() returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  agence uuid := public.agence_courante();
  n integer;
begin
  if agence is null or not public.administre_agence_courante() then return false; end if;
  perform 1 from public.agences a where a.id = agence for update;
  update public.mandats_prelevement
     set etat = 'inactif', inactif_le = clock_timestamp(),
         motif = case etat when 'actif' then 'retire' else 'abandonne' end
   where agence_id = agence and etat in ('actif', 'en_cours');
  get diagnostics n = row_count;
  return n > 0;
end;$$;

-- L'identifiant client du prestataire, inscrit une fois.
create function public.rattacher_client_facturation(l_agence uuid, le_client text)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if le_client is null or le_client !~ '^cus_[A-Za-z0-9_]{1,190}$' then return false; end if;
  update public.facturation_agences set client_ref = le_client
   where agence_id = l_agence and (client_ref is null or client_ref = le_client);
  return found;
end;$$;

create function public.rattacher_session_mandat(le_mandat uuid, la_session text)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if la_session is null or la_session !~ '^cs_[A-Za-z0-9_]{1,190}$' then return false; end if;
  update public.mandats_prelevement set session_ref = la_session
   where id = le_mandat and etat = 'en_cours'
     and (session_ref is null or session_ref = la_session);
  return found;
end;$$;

-- Ce que le prestataire dit de la demande de mandat, lu a l'instant par le
-- serveur : `ouvert`, `expire`, `refuse` ou `actif`. Un mandat actif remplace
-- le precedent. Une page terminee apres l'abandon de la demande n'active
-- rien : son moyen de paiement est garde pour etre detache.
create function public.rapprocher_mandat(
  le_mandat uuid, la_session text, le_client text, le_statut text,
  le_moyen text, la_ref_mandat text, la_reference text, l_iban_fin text, le_pays text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  l_agence uuid;
  m public.mandats_prelevement;
begin
  select x.agence_id into l_agence from public.mandats_prelevement x where x.id = le_mandat;
  if not found then return false; end if;
  perform 1 from public.agences a where a.id = l_agence for update;
  select * into m from public.mandats_prelevement x where x.id = le_mandat for update;
  if m.session_ref is null or m.session_ref is distinct from la_session
     or not exists(select 1 from public.facturation_agences f
                    where f.agence_id = l_agence and f.client_ref = le_client)
  then return false; end if;
  if le_statut = 'ouvert' then
    update public.mandats_prelevement
       set prochain_rapprochement = clock_timestamp() + interval '15 minutes'
     where id = m.id and etat = 'en_cours';
    return true;
  elsif le_statut in ('expire', 'refuse') then
    update public.mandats_prelevement
       set etat = 'inactif', inactif_le = clock_timestamp(),
           motif = case le_statut when 'expire' then 'abandonne' else 'refuse' end
     where id = m.id and etat = 'en_cours';
    return true;
  elsif le_statut = 'actif' then
    if le_moyen is null or le_moyen !~ '^pm_[A-Za-z0-9_]{1,190}$'
       or la_ref_mandat is null or la_ref_mandat !~ '^mandate_[A-Za-z0-9_]{1,190}$'
       or la_reference is null or la_reference !~ '^[A-Za-z0-9 ./&_+?:(),''-]{1,35}$'
       or l_iban_fin is null or l_iban_fin !~ '^[A-Za-z0-9]{4}$'
       or le_pays is null or le_pays !~ '^[A-Z]{2}$'
    then return false; end if;
    if m.etat = 'actif' then
      return m.moyen_ref = le_moyen and m.mandat_ref = la_ref_mandat;
    end if;
    if m.etat = 'inactif' then
      update public.mandats_prelevement
         set moyen_ref = coalesce(moyen_ref, le_moyen),
             mandat_ref = coalesce(mandat_ref, la_ref_mandat)
       where id = m.id and detache_le is null;
      return true;
    end if;
    update public.mandats_prelevement
       set etat = 'inactif', inactif_le = clock_timestamp(), motif = 'remplace'
     where agence_id = l_agence and etat = 'actif';
    update public.mandats_prelevement
       set etat = 'actif', actif_le = clock_timestamp(), moyen_ref = le_moyen,
           mandat_ref = la_ref_mandat, reference = la_reference, iban_fin = l_iban_fin,
           pays = le_pays
     where id = m.id;
    return true;
  end if;
  return false;
end;$$;

-- La banque de l'agence, ou l'agence aupres d'elle, a mis fin au mandat.
create function public.desactiver_mandat(la_ref_mandat text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.mandats_prelevement
     set etat = 'inactif', inactif_le = clock_timestamp(), motif = 'revoque'
   where mandat_ref = la_ref_mandat and etat = 'actif';
  return found;
end;$$;

-- Les demandes de mandat a relire chez le prestataire, deux par passage. Une
-- demande restee sans page depuis vingt-trois heures est abandonnee au passage.
create function public.mandats_a_rapprocher() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare resultat jsonb;
begin
  update public.mandats_prelevement
     set etat = 'inactif', inactif_le = clock_timestamp(), motif = 'abandonne'
   where etat = 'en_cours' and session_ref is null
     and cree_le < clock_timestamp() - interval '23 hours';
  with candidats as (
    select id from public.mandats_prelevement
     where etat = 'en_cours' and session_ref is not null
       and prochain_rapprochement <= clock_timestamp()
     order by prochain_rapprochement, id for update skip locked limit 2
  ), reserves as (
    update public.mandats_prelevement
       set prochain_rapprochement = clock_timestamp() + interval '5 minutes'
     where id in (select id from candidats) returning id, session_ref
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'session_ref', session_ref)),
                  '[]'::jsonb) into resultat from reserves;
  return resultat;
end;$$;

-- Les moyens de paiement des mandats eteints, a detacher chez le prestataire.
-- Un prelevement encore en vol garde son moyen jusqu'a son issue.
create function public.mandats_a_detacher() returns jsonb
language sql volatile security definer set search_path = '' as $$
  with candidats as (
    select m.id from public.mandats_prelevement m
     where m.etat = 'inactif' and m.moyen_ref is not null and m.detache_le is null
       and m.prochain_rapprochement <= clock_timestamp()
       and not exists(select 1 from public.reglements_releves q
                       where q.mandat_id = m.id and q.etat in ('reserve', 'en_cours'))
     order by m.prochain_rapprochement, m.id for update skip locked limit 2
  ), reserves as (
    update public.mandats_prelevement
       set prochain_rapprochement = clock_timestamp() + interval '1 hour'
     where id in (select id from candidats) returning id, moyen_ref
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'moyen_ref', moyen_ref)), '[]'::jsonb)
    from reserves;
$$;

create function public.mandat_detache(le_mandat uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.mandats_prelevement set detache_le = clock_timestamp()
   where id = le_mandat and etat = 'inactif' and detache_le is null;
  return found;
end;$$;

-- ---------------------------------------------------------------------------
-- 5. La cloture du mois
-- ---------------------------------------------------------------------------

-- Les mentions du vendeur, telles que le serveur les porte a la cloture. La
-- base ne lit pas la configuration : elle verifie la forme, puis fige.
create function public.vendeur_de_facture_valide(v jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select v is not null and jsonb_typeof(v) = 'object'
     and (select count(*) from jsonb_object_keys(v)) = 8
     and v ?& array['denomination', 'forme', 'capital', 'siren', 'rcs', 'adresse',
                    'courriel', 'tva']
     and not exists(
       select 1 from jsonb_each(v) e
        where e.key <> 'tva'
          and (jsonb_typeof(e.value) <> 'string'
               or char_length(btrim(e.value #>> '{}')) not between 1 and 200
               or (e.value #>> '{}') ~ '[[:cntrl:]]'))
     and (v ->> 'siren') ~ '^[0-9]{9}$'
     and (jsonb_typeof(v -> 'tva') = 'null'
          or (jsonb_typeof(v -> 'tva') = 'string'
              and (v ->> 'tva') ~ '^FR[0-9A-HJ-NP-Z]{2}[0-9]{9}$'
              and right(v ->> 'tva', 9) = (v ->> 'siren')));
$$;

-- Emet les releves des mois finis, `le_maximum` par passage.
--
-- `le_vendeur` et `le_taux` viennent de la configuration du serveur : un taux
-- nul veut dire franchise en base, et va avec un vendeur sans numero de TVA.
-- `le_depuis` est le premier mois releve : les actes d'avant restent au
-- reglement acte par acte.
--
-- Pour chaque agence et chaque mois fini :
--   - sans coordonnees ou sans SIREN, rien n'est emis (`incomplets`) : une
--     facture ne part pas avec une mention obligatoire en moins ;
--   - si un reglement par carte est en cours sur un acte du mois, la cloture
--     attend son issue (`reportes`) ;
--   - un acte dont le reglement est en anomalie, rembourse, conteste ou reste
--     sans issue est ecarte du releve (`ecartes`) et attend l'exploitant.
--
-- Le prix d'un acte est toutes taxes comprises : la TVA se calcule ligne par
-- ligne, et les totaux sont la somme des lignes.
create function public.cloturer_releves(
  le_vendeur jsonb, le_taux numeric, le_depuis date, le_maximum integer default 3
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  delai_prelevement constant integer := 5;
  delai_echeance constant integer := 30;
  -- La marge laisse finir une signature commencee a la derniere seconde du mois.
  courant constant date := date_trunc('month',
    (clock_timestamp() - interval '15 minutes') at time zone 'Europe/Paris')::date;
  c record;
  f public.facturation_agences;
  m public.mandats_prelevement;
  le_siren text;
  le_statut text;
  les_lignes jsonb;
  n_actes integer;
  n_ecartes integer;
  ttc integer;
  ht integer;
  regle integer;
  la_serie text;
  suivant integer;
  le_moment timestamptz;
  le_jour date;
  le_releve uuid;
  avec_mandat boolean;
  emis integer := 0;
  reportes integer := 0;
  incomplets integer := 0;
  ecartes integer := 0;
begin
  if le_depuis is null or extract(day from le_depuis) <> 1
     or le_maximum is null or le_maximum not between 1 and 10
     or not public.vendeur_de_facture_valide(le_vendeur)
     or (le_taux is null) <> (jsonb_typeof(le_vendeur -> 'tva') = 'null')
     or (le_taux is not null
         and (le_taux < 0.01 or le_taux > 99.99 or le_taux <> round(le_taux, 2)))
  then
    raise exception 'Cloture mal parametree.' using errcode = '22023';
  end if;
  -- Une seule cloture a la fois : la suite des numeros est continue, et leur
  -- ordre est celui des dates d'emission.
  perform pg_advisory_xact_lock(hashtextextended('cloison.releves_actes', 0));
  for c in
    select x.agence_id,
           date_trunc('month', x.cree_le at time zone 'Europe/Paris')::date as mois
      from public.factures_actes x
     where x.releve_id is null
       and (x.cree_le at time zone 'Europe/Paris') < courant
       and (x.cree_le at time zone 'Europe/Paris') >= le_depuis
     group by 1, 2 order by 2, 1
  loop
    exit when emis >= le_maximum;
    select a.siren, a.statut into le_siren, le_statut
      from public.agences a where a.id = c.agence_id;
    select * into f from public.facturation_agences x where x.agence_id = c.agence_id;
    if not found or le_siren is null then
      incomplets := incomplets + 1;
      continue;
    end if;
    -- Les creances du mois sont verrouillees avant tout examen : un reglement
    -- par carte qui se reserve au meme instant attend, puis se voit refuse.
    perform 1 from public.factures_actes x
      where x.agence_id = c.agence_id and x.releve_id is null
        and date_trunc('month', x.cree_le at time zone 'Europe/Paris')::date = c.mois
      for update;
    if exists(
      select 1 from public.factures_actes x
        join public.reglements_actes r on r.facture_id = x.id
       where x.agence_id = c.agence_id and x.releve_id is null
         and date_trunc('month', x.cree_le at time zone 'Europe/Paris')::date = c.mois
         and r.etat in ('reserve', 'ouvert') and not r.anomalie
         and r.cree_le > clock_timestamp() - interval '25 hours')
    then
      reportes := reportes + 1;
      continue;
    end if;
    with retenues as (
      select x.id, x.montant_cents, x.cree_le, x.tarif_version, d.reference,
             (x.paye_le is not null) as deja_regle,
             case when le_taux is null then x.montant_cents
                  else round(x.montant_cents * 100 / (100 + le_taux))::integer end as hors_taxe
        from public.factures_actes x
        left join public.dossiers d on d.id = x.dossier_id
        left join public.reglements_actes r on r.facture_id = x.id and r.etat <> 'expire'
       where x.agence_id = c.agence_id and x.releve_id is null
         and date_trunc('month', x.cree_le at time zone 'Europe/Paris')::date = c.mois
         and ((r.id is null)
              or (r.etat = 'paye' and not r.anomalie and x.paye_le is not null))
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'facture', t.id, 'reference', t.reference, 'signe_le', t.cree_le,
             'tarif', t.tarif_version, 'ttc_cents', t.montant_cents,
             'ht_cents', t.hors_taxe, 'tva_cents', t.montant_cents - t.hors_taxe,
             'regle', t.deja_regle) order by t.cree_le, t.id), '[]'::jsonb),
           count(*)::integer, coalesce(sum(t.montant_cents), 0)::integer,
           coalesce(sum(t.hors_taxe), 0)::integer,
           coalesce(sum(t.montant_cents) filter (where t.deja_regle), 0)::integer
      into les_lignes, n_actes, ttc, ht, regle
      from retenues t;
    select count(*)::integer - n_actes into n_ecartes
      from public.factures_actes x
     where x.agence_id = c.agence_id and x.releve_id is null
       and date_trunc('month', x.cree_le at time zone 'Europe/Paris')::date = c.mois;
    ecartes := ecartes + n_ecartes;
    continue when n_actes = 0;

    le_moment := clock_timestamp();
    le_jour := (le_moment at time zone 'Europe/Paris')::date;
    la_serie := 'F' || to_char(le_jour, 'YYYY');
    insert into public.series_factures as s (serie, dernier) values (la_serie, 1)
      on conflict (serie) do update set dernier = s.dernier + 1
      returning dernier into suivant;
    -- Le prelevement n'est annonce que si le mandat est signe a l'emission.
    select * into m from public.mandats_prelevement x
     where x.agence_id = c.agence_id and x.etat = 'actif';
    avec_mandat := found and le_statut = 'verifiee' and ttc > regle;
    insert into public.releves_actes (
      agence_id, mois, rang, numero, emis_le, actes, total_ht_cents, total_tva_cents,
      total_ttc_cents, tva_taux, deja_regle_cents, net_cents, vendeur, acheteur, lignes,
      echeance_le, prelevement_prevu_le, mandat_id, paye_le
    ) values (
      c.agence_id, c.mois,
      1 + coalesce((select max(v.rang) from public.releves_actes v
                     where v.agence_id = c.agence_id and v.mois = c.mois), 0),
      la_serie || '-' || lpad(suivant::text, 6, '0'), le_moment, n_actes, ht, ttc - ht,
      ttc, le_taux, regle, ttc - regle, le_vendeur,
      jsonb_build_object('raison_sociale', f.raison_sociale, 'adresse', f.adresse,
        'code_postal', f.code_postal, 'ville', f.ville, 'pays', 'FR', 'siren', le_siren,
        'tva', f.tva),
      les_lignes, le_jour + delai_echeance,
      case when avec_mandat then le_jour + delai_prelevement end,
      case when avec_mandat then m.id end,
      case when ttc = regle then le_moment end
    ) returning id into le_releve;
    update public.factures_actes x set releve_id = le_releve
     where x.id in (select (l ->> 'facture')::uuid from jsonb_array_elements(les_lignes) l);
    emis := emis + 1;
  end loop;
  return jsonb_build_object('emis', emis, 'reportes', reportes, 'incomplets', incomplets,
    'ecartes', ecartes);
end;$$;

-- Les releves dont le document reste a rendre, trois par passage, avec tout
-- ce que la facture affirme.
create function public.releves_sans_document() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id, 'numero', v.numero, 'mois', v.mois, 'rang', v.rang,
           'emis_le', v.emis_le, 'actes', v.actes, 'total_ht_cents', v.total_ht_cents,
           'total_tva_cents', v.total_tva_cents, 'total_ttc_cents', v.total_ttc_cents,
           'tva_taux', v.tva_taux, 'deja_regle_cents', v.deja_regle_cents,
           'net_cents', v.net_cents, 'vendeur', v.vendeur, 'acheteur', v.acheteur,
           'lignes', v.lignes, 'echeance_le', v.echeance_le,
           'prelevement_prevu_le', v.prelevement_prevu_le,
           'mandat', case when m.id is null then null else
             jsonb_build_object('reference', m.reference, 'iban_fin', m.iban_fin) end
         ) order by v.emis_le, v.numero), '[]'::jsonb)
    from (select * from public.releves_actes x where x.document is null
           order by x.emis_le, x.numero limit 3) v
    left join public.mandats_prelevement m on m.id = v.mandat_id;
$$;

-- Garde le document rendu, une fois. L'empreinte est recalculee ici : un
-- document abime en route n'entre pas. Le meme document presente deux fois
-- est accepte, tout autre est refuse.
create function public.consigner_document_releve(
  le_releve uuid, le_document text, l_empreinte text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  octets bytea;
  v public.releves_actes;
begin
  if le_document is null or char_length(le_document) > 2800000
     or le_document !~ '^[A-Za-z0-9+/]+={0,2}$' then return false; end if;
  octets := decode(le_document, 'base64');
  if l_empreinte is null or encode(sha256(octets), 'hex') <> l_empreinte
     or substring(octets from 1 for 5) <> '\x255044462d'::bytea then return false; end if;
  select * into v from public.releves_actes x where x.id = le_releve for update;
  if not found then return false; end if;
  if v.document is not null then return v.document_empreinte = l_empreinte; end if;
  update public.releves_actes
     set document = octets, document_empreinte = l_empreinte, document_le = clock_timestamp()
   where id = le_releve;
  return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 6. Le reglement d'un releve
-- ---------------------------------------------------------------------------

-- Ce que le serveur porte au prestataire pour un essai.
create function public.reservation_de_releve(q public.reglements_releves) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', q.id, 'releve', v.id, 'numero', v.numero, 'montant', q.montant_cents,
    'moyen', q.moyen, 'session', q.session_ref, 'paiement', q.paiement_ref,
    'client', f.client_ref, 'moyen_ref', m.moyen_ref, 'mandat_ref', m.mandat_ref,
    'cree_le', q.cree_le)
    from public.releves_actes v
    left join public.facturation_agences f on f.agence_id = v.agence_id
    left join public.mandats_prelevement m on m.id = q.mandat_id
   where v.id = q.releve_id;
$$;

-- Un administrateur demande a regler un releve, par carte ou par prelevement.
-- Rend la reservation, ou nul : releve deja regle, essai vivant d'un autre
-- moyen, reglement a examiner, mandat absent, plafond atteint. Trois
-- prelevements au plus par releve : un compte qui refuse ne se sollicite pas
-- sans fin.
create function public.reserver_reglement_releve(le_releve uuid, le_moyen text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  agence uuid := public.agence_courante();
  v public.releves_actes;
  q public.reglements_releves;
  m public.mandats_prelevement;
begin
  if agence is null or not public.administre_agence_courante()
     or le_moyen is null or le_moyen not in ('carte', 'prelevement') then return null; end if;
  if not exists(select 1 from public.agences a where a.id = agence and a.statut = 'verifiee')
  then return null; end if;
  select * into v from public.releves_actes x
   where x.id = le_releve and x.agence_id = agence for update;
  if not found or v.paye_le is not null or v.net_cents <= 0 then return null; end if;
  select * into q from public.reglements_releves x
   where x.releve_id = v.id and x.etat not in ('expire', 'echec');
  if found then
    -- La meme reservation reprend apres une interruption, jamais une seconde.
    if q.anomalie or q.moyen <> le_moyen or q.etat not in ('reserve', 'ouvert') then
      return null;
    end if;
    return public.reservation_de_releve(q);
  end if;
  if (select count(*) from public.reglements_releves x where x.releve_id = v.id) >= 12 then
    return null;
  end if;
  if le_moyen = 'prelevement' then
    if (select count(*) from public.reglements_releves x
         where x.releve_id = v.id and x.moyen = 'prelevement') >= 3 then return null; end if;
    select * into m from public.mandats_prelevement x
     where x.agence_id = agence and x.etat = 'actif';
    if not found then return null; end if;
    insert into public.reglements_releves (releve_id, moyen, montant_cents, mandat_id, demande_par)
    values (v.id, 'prelevement', v.net_cents, m.id, auth.uid()) returning * into q;
  else
    insert into public.reglements_releves (releve_id, moyen, montant_cents, demande_par)
    values (v.id, 'carte', v.net_cents, auth.uid()) returning * into q;
  end if;
  return public.reservation_de_releve(q);
end;$$;

-- Les prelevements a presenter, deux par passage : ceux que la facture a
-- annonces et dont la date est venue, et les reservations qu'un passage
-- interrompu a laissees.
--
-- Le prelevement annonce part une seule fois, deux jours au moins apres le
-- courriel qui l'annonce, et jamais si un prelevement a deja ete tente. Il
-- passe par le mandat actif du jour. Sans mandat actif, ou pour une agence
-- qui n'est plus verifiee, l'essai est inscrit en echec sans rien presenter :
-- l'agence en est prevenue comme d'un refus de sa banque.
create function public.prelevements_a_presenter() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  le_jour constant date := (clock_timestamp() at time zone 'Europe/Paris')::date;
  v public.releves_actes;
  q public.reglements_releves;
  m public.mandats_prelevement;
  resultat jsonb := '[]'::jsonb;
begin
  for q in
    select x.* from public.reglements_releves x
     where x.moyen = 'prelevement' and x.etat = 'reserve' and not x.anomalie
       and x.cree_le > clock_timestamp() - interval '23 hours'
       and x.prochain_rapprochement <= clock_timestamp()
     order by x.cree_le, x.id for update skip locked limit 2
  loop
    update public.reglements_releves
       set prochain_rapprochement = clock_timestamp() + interval '5 minutes'
     where id = q.id;
    resultat := resultat || jsonb_build_array(public.reservation_de_releve(q));
  end loop;
  for v in
    select x.* from public.releves_actes x
     where x.paye_le is null and x.prelevement_prevu_le <= le_jour
       and x.annonce_le <= clock_timestamp() - interval '2 days'
       and not exists(select 1 from public.reglements_releves p
                       where p.releve_id = x.id
                         and (p.moyen = 'prelevement' or p.etat not in ('expire', 'echec')))
     order by x.prelevement_prevu_le, x.id for update skip locked limit 2
  loop
    exit when jsonb_array_length(resultat) >= 2;
    select * into m from public.mandats_prelevement x
     where x.agence_id = v.agence_id and x.etat = 'actif'
       and exists(select 1 from public.agences a
                   where a.id = v.agence_id and a.statut = 'verifiee')
       and exists(select 1 from public.facturation_agences f
                   where f.agence_id = v.agence_id and f.client_ref is not null);
    if not found then
      insert into public.reglements_releves
        (releve_id, moyen, etat, montant_cents, mandat_id, automatique, motif_echec)
      values (v.id, 'prelevement', 'echec', v.net_cents, v.mandat_id, true, 'mandat');
      continue;
    end if;
    insert into public.reglements_releves
      (releve_id, moyen, montant_cents, mandat_id, automatique, prochain_rapprochement)
    values (v.id, 'prelevement', v.net_cents, m.id, true,
            clock_timestamp() + interval '5 minutes')
    returning * into q;
    resultat := resultat || jsonb_build_array(public.reservation_de_releve(q));
  end loop;
  return resultat;
end;$$;

-- Rattache a l'essai la reference rendue par le prestataire : la session
-- d'une carte, le paiement d'un prelevement.
create function public.rattacher_reglement_releve(
  le_id uuid, la_session text, le_paiement text
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if la_session is not null and le_paiement is null then
    if la_session !~ '^cs_[A-Za-z0-9_]{1,190}$' then return false; end if;
    update public.reglements_releves set session_ref = la_session, etat = 'ouvert'
     where id = le_id and moyen = 'carte' and not anomalie and etat in ('reserve', 'ouvert')
       and (session_ref is null or session_ref = la_session);
    return found;
  elsif le_paiement is not null and la_session is null then
    if le_paiement !~ '^pi_[A-Za-z0-9_]{1,190}$' then return false; end if;
    update public.reglements_releves set paiement_ref = le_paiement, etat = 'en_cours'
     where id = le_id and moyen = 'prelevement' and not anomalie
       and etat in ('reserve', 'en_cours')
       and (paiement_ref is null or paiement_ref = le_paiement);
    return found;
  end if;
  return false;
end;$$;

-- Ce que le prestataire dit de l'essai, lu a l'instant par le serveur. Une
-- lecture qui contredit ce que la base a reserve marque l'essai en anomalie
-- et ne regle rien. Un reglement confirme ne se defait jamais par une lecture
-- ancienne. A la confirmation, le releve et ses actes prennent leur date de
-- reglement, une fois.
create function public.rapprocher_reglement_releve(
  le_id uuid, le_releve uuid, la_session text, le_paiement text, montant integer,
  devise text, statut text, le_motif text, rembourse integer, conteste boolean
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v public.releves_actes;
  q public.reglements_releves;
  le_moment timestamptz;
begin
  select * into v from public.releves_actes x where x.id = le_releve for update;
  if not found then return false; end if;
  select * into q from public.reglements_releves x
   where x.id = le_id and x.releve_id = v.id for update;
  if not found then return false; end if;
  if q.anomalie or q.montant_cents is distinct from montant or devise is distinct from 'eur'
     or statut is null or rembourse is null or rembourse < 0 or rembourse > montant
     or conteste is null
     or (q.moyen = 'carte' and (statut not in ('ouvert', 'expire', 'paye')
          or q.session_ref is null or q.session_ref is distinct from la_session))
     or (q.moyen = 'prelevement' and (statut not in ('en_cours', 'echec', 'paye')
          or la_session is not null
          or q.paiement_ref is null or q.paiement_ref is distinct from le_paiement))
     or (statut = 'paye' and (le_paiement is null or le_paiement !~ '^pi_[A-Za-z0-9_]{1,190}$'))
     or (q.paiement_ref is not null and q.paiement_ref is distinct from le_paiement)
     or (statut = 'echec' and (le_motif is null
          or le_motif not in ('provision', 'mandat', 'compte', 'conteste', 'autre')))
     or (statut <> 'echec' and le_motif is not null)
     -- Un remboursement ou une contestation ne portent que sur un paiement confirme.
     or (statut <> 'paye' and (conteste or rembourse > 0))
     or (q.etat in ('expire', 'echec') and statut is distinct from q.etat)
  then
    update public.reglements_releves set anomalie = true where id = le_id;
    return false;
  end if;
  -- Une lecture ancienne ou hors ordre ne revoque jamais un paiement confirme.
  if q.etat in ('paye', 'rembourse', 'litige') and statut <> 'paye' then return false; end if;
  update public.reglements_releves
     set etat = case when conteste or q.etat = 'litige' then 'litige'
                     when rembourse > 0 or q.etat = 'rembourse' then 'rembourse'
                     else statut end,
         paiement_ref = coalesce(le_paiement, paiement_ref),
         motif_echec = case when statut = 'echec' then le_motif end,
         rembourse_cents = greatest(rembourse, rembourse_cents),
         rapproche_le = clock_timestamp(),
         prochain_rapprochement = clock_timestamp() + case statut
           when 'ouvert' then interval '1 hour'
           when 'en_cours' then interval '6 hours'
           else interval '1 day' end
   where id = le_id;
  if statut = 'paye' and v.paye_le is null then
    le_moment := clock_timestamp();
    update public.releves_actes set paye_le = le_moment where id = v.id;
    update public.factures_actes set paye_le = le_moment
     where releve_id = v.id and paye_le is null;
  end if;
  -- La banque a refuse au nom du mandat : il ne servira plus.
  if statut = 'echec' and le_motif = 'mandat' then
    update public.mandats_prelevement
       set etat = 'inactif', inactif_le = clock_timestamp(), motif = 'revoque'
     where id = q.mandat_id and etat = 'actif';
  end if;
  return true;
end;$$;

-- Les essais a relire chez le prestataire, trois par passage. Un reglement
-- confirme est relu chaque jour pendant quatorze mois, le temps qu'une
-- contestation de prelevement reste possible.
create function public.reglements_releves_a_rapprocher() returns jsonb
language sql volatile security definer set search_path = '' as $$
  with candidats as (
    select q.id from public.reglements_releves q
     where (q.session_ref is not null or q.paiement_ref is not null)
       and not q.anomalie and q.etat not in ('expire', 'echec')
       and q.prochain_rapprochement <= clock_timestamp()
       and q.cree_le > clock_timestamp() - interval '14 months'
     order by q.prochain_rapprochement, q.id for update skip locked limit 3
  ), reserves as (
    update public.reglements_releves
       set prochain_rapprochement = clock_timestamp() + interval '5 minutes'
     where id in (select id from candidats)
    returning id, moyen, session_ref, paiement_ref
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'moyen', moyen,
           'session_ref', session_ref, 'paiement_ref', paiement_ref)), '[]'::jsonb)
    from reserves;
$$;

-- Ce que l'exploitant doit regarder : un essai en anomalie, une reservation
-- restee sans reference, un releve sans document depuis plus d'une heure.
create function public.releves_a_examiner() returns integer
language sql stable security definer set search_path = '' as $$
  select (
    (select count(*) from public.reglements_releves q
      where q.anomalie
         or (q.etat = 'reserve' and q.session_ref is null and q.paiement_ref is null
             and q.cree_le < clock_timestamp() - interval '23 hours'))
    + (select count(*) from public.releves_actes v
        where v.document is null and v.emis_le < clock_timestamp() - interval '1 hour')
  )::integer;
$$;

-- ---------------------------------------------------------------------------
-- 7. Ce que l'agence lit
-- ---------------------------------------------------------------------------

-- Les releves de l'agence, douze par page, du plus recent au plus ancien ;
-- a instant d'emission egal, du numero le plus grand au plus petit.
-- `reglement` est l'etat de l'essai vivant ; `dernier_echec` le motif du
-- dernier prelevement refuse quand plus aucun essai n'est vivant.
create function public.releves_de_mon_agence(avant uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(t), '[]'::jsonb) from (
    select v.id, v.numero, v.mois, v.rang, v.emis_le, v.actes, v.total_ttc_cents,
           v.deja_regle_cents, v.net_cents, v.echeance_le, v.prelevement_prevu_le,
           v.paye_le, (v.document is not null) as document,
           q.moyen, q.etat as reglement, coalesce(q.anomalie, false) as anomalie,
           case when q.id is null then (
             select p.motif_echec from public.reglements_releves p
              where p.releve_id = v.id and p.etat = 'echec'
                and not exists(select 1 from public.reglements_releves s
                                where s.releve_id = v.id and s.cree_le > p.cree_le)
              limit 1) end as dernier_echec,
           (select count(*)::integer from public.reglements_releves p
             where p.releve_id = v.id and p.moyen = 'prelevement') as prelevements
      from public.releves_actes v
      left join public.reglements_releves q
        on q.releve_id = v.id and q.etat not in ('expire', 'echec')
     where v.agence_id = public.agence_courante()
       and (avant is null or (v.emis_le, v.numero) < (
             select x.emis_le, x.numero from public.releves_actes x
              where x.id = avant and x.agence_id = public.agence_courante()))
     order by v.emis_le desc, v.numero desc limit 12) t;
$$;

-- Le document d'un releve de l'agence, en base64 sur une seule ligne, ou nul.
create function public.document_de_mon_releve(le_releve uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('numero', v.numero,
           'document', translate(encode(v.document, 'base64'), E'\n', ''),
           'empreinte', v.document_empreinte)
    from public.releves_actes v
   where v.id = le_releve and v.agence_id = public.agence_courante()
     and v.document is not null;
$$;

-- La liste des actes garde sa forme (0059) : la page et l'export d'avant
-- cette migration la lisent encore. Un acte porte sur un releve y prend
-- l'etat du reglement de ce releve, et une cle de plus nomme sa facture.
create or replace function public.factures_de_mon_agence(avant uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(t), '[]'::jsonb) from (
    select f.id, f.montant_cents, f.cree_le, f.paye_le, f.tarif_version,
           coalesce(r.etat, case q.etat when 'en_cours' then 'ouvert' else q.etat end,
                    case when f.paye_le is not null then 'paye' else 'a_regler' end) as etat,
           coalesce(r.anomalie, q.anomalie) as anomalie, r.rembourse_cents,
           v.numero as releve
      from public.factures_actes f
      left join public.reglements_actes r on r.facture_id = f.id and r.etat <> 'expire'
      left join public.releves_actes v on v.id = f.releve_id
      left join public.reglements_releves q
        on q.releve_id = v.id and q.etat not in ('expire', 'echec')
     where f.agence_id = public.agence_courante()
       and (avant is null or (f.cree_le, f.id) < (
             select x.cree_le, x.id from public.factures_actes x
              where x.id = avant and x.agence_id = public.agence_courante()))
     order by f.cree_le desc, f.id desc limit 20) t;
$$;

-- Un acte porte sur un releve ne se regle plus seul : sa facture se regle
-- d'un bloc. Le reste de la fonction est celui de la 0059.
create or replace function public.reserver_reglement_acte(la_facture uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f public.factures_actes; r public.reglements_actes;
begin
  select * into f from public.factures_actes
   where id = la_facture and agence_id = public.agence_courante() for update;
  if not found or f.paye_le is not null or f.releve_id is not null
     or not exists(select 1 from public.agences where id = f.agence_id and statut = 'verifiee')
  then return null; end if;
  select * into r from public.reglements_actes where facture_id = f.id and etat <> 'expire';
  if not found then
    if (select count(*) from public.reglements_actes where facture_id = f.id) >= 10 then
      return null;
    end if;
    insert into public.reglements_actes (facture_id) values (f.id) returning * into r;
  end if;
  if r.anomalie or r.etat not in ('reserve', 'ouvert') then return null; end if;
  return jsonb_build_object('id', r.id, 'facture', f.id, 'montant', f.montant_cents,
    'tarif', f.tarif_version, 'session', r.session_ref, 'cree_le', r.cree_le);
end;$$;

-- ---------------------------------------------------------------------------
-- 8. Les courriels
-- ---------------------------------------------------------------------------

-- Les administrateurs de l'agence. Une facture et l'annonce d'un prelevement
-- ne sont pas des notifications : les preferences de la 0051 ne les font pas
-- taire.
create function public.contacts_facturation(l_agence uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(array(
    select u.email::text from public.membres_agence m
      join auth.users u on u.id = m.utilisateur_id
      join public.agences g on g.id = m.agence_id
     where m.agence_id = l_agence and m.role = 'admin' and u.email_confirmed_at is not null
       and lower(split_part(u.email, '@', 2)) = lower(g.domaine)
       and (g.adresse_independante is null
            or lower(btrim(u.email)) = g.adresse_independante)
     order by u.email limit 20));
$$;

-- Les releves dont la facture est prete et pas encore annoncee, trois par passage.
create function public.releves_a_annoncer() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id, 'numero', v.numero, 'mois', v.mois, 'actes', v.actes,
           'total_cents', v.total_ttc_cents, 'net_cents', v.net_cents,
           'echeance_le', v.echeance_le, 'prelevement_prevu_le', v.prelevement_prevu_le,
           'reference', m.reference, 'iban_fin', m.iban_fin,
           'contacts', public.contacts_facturation(v.agence_id)
         ) order by v.emis_le, v.numero), '[]'::jsonb)
    from (select * from public.releves_actes x
           where x.document is not null and x.annonce_le is null
           order by x.emis_le, x.numero limit 3) v
    left join public.mandats_prelevement m on m.id = v.mandat_id;
$$;

create function public.annoncer_releve(le_releve uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.releves_actes set annonce_le = clock_timestamp()
   where id = le_releve and annonce_le is null and document is not null;
  return found;
end;$$;

-- Les prelevements refuses dont l'agence n'est pas encore prevenue, trois par
-- passage. Un releve regle depuis, ou en cours de reglement, ne previent plus.
create function public.echecs_prelevement_a_annoncer() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', q.id, 'releve', v.id, 'numero', v.numero, 'mois', v.mois,
           'net_cents', v.net_cents, 'echeance_le', v.echeance_le, 'motif', q.motif_echec,
           'contacts', public.contacts_facturation(v.agence_id)
         ) order by q.cree_le, q.id), '[]'::jsonb)
    from (select x.* from public.reglements_releves x
           where x.etat = 'echec' and x.echec_annonce_le is null
             and not exists(select 1 from public.reglements_releves s
                             where s.releve_id = x.releve_id
                               and s.etat not in ('expire', 'echec'))
           order by x.cree_le, x.id limit 3) q
    join public.releves_actes v on v.id = q.releve_id and v.paye_le is null;
$$;

create function public.annoncer_echec_prelevement(le_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.reglements_releves set echec_annonce_le = clock_timestamp()
   where id = le_id and etat = 'echec' and echec_annonce_le is null;
  return found;
end;$$;

-- ---------------------------------------------------------------------------
-- 9. Les droits, explicites
-- ---------------------------------------------------------------------------

revoke all on function
  public.releve_fige(),
  public.creance_relevee_figee(),
  public.administre_agence_courante(),
  public.enregistrer_facturation(text, text, text, text, text),
  public.ma_facturation(date),
  public.preparer_mandat(),
  public.retirer_mandat(),
  public.rattacher_client_facturation(uuid, text),
  public.rattacher_session_mandat(uuid, text),
  public.rapprocher_mandat(uuid, text, text, text, text, text, text, text, text),
  public.desactiver_mandat(text),
  public.mandats_a_rapprocher(),
  public.mandats_a_detacher(),
  public.mandat_detache(uuid),
  public.vendeur_de_facture_valide(jsonb),
  public.cloturer_releves(jsonb, numeric, date, integer),
  public.releves_sans_document(),
  public.consigner_document_releve(uuid, text, text),
  public.reservation_de_releve(public.reglements_releves),
  public.reserver_reglement_releve(uuid, text),
  public.prelevements_a_presenter(),
  public.rattacher_reglement_releve(uuid, text, text),
  public.rapprocher_reglement_releve(uuid, uuid, text, text, integer, text, text, text, integer, boolean),
  public.reglements_releves_a_rapprocher(),
  public.releves_a_examiner(),
  public.releves_de_mon_agence(uuid),
  public.document_de_mon_releve(uuid),
  public.factures_de_mon_agence(uuid),
  public.reserver_reglement_acte(uuid),
  public.contacts_facturation(uuid),
  public.releves_a_annoncer(),
  public.annoncer_releve(uuid),
  public.echecs_prelevement_a_annoncer(),
  public.annoncer_echec_prelevement(uuid)
from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
     archive_signature, porteur_acte;

grant execute on function
  public.enregistrer_facturation(text, text, text, text, text),
  public.ma_facturation(date),
  public.preparer_mandat(),
  public.retirer_mandat(),
  public.reserver_reglement_releve(uuid, text),
  public.releves_de_mon_agence(uuid),
  public.document_de_mon_releve(uuid),
  public.factures_de_mon_agence(uuid),
  public.reserver_reglement_acte(uuid)
to authenticated;

grant execute on function
  public.rattacher_client_facturation(uuid, text),
  public.rattacher_session_mandat(uuid, text),
  public.rapprocher_mandat(uuid, text, text, text, text, text, text, text, text),
  public.desactiver_mandat(text),
  public.mandats_a_rapprocher(),
  public.mandats_a_detacher(),
  public.mandat_detache(uuid),
  public.cloturer_releves(jsonb, numeric, date, integer),
  public.releves_sans_document(),
  public.consigner_document_releve(uuid, text, text),
  public.prelevements_a_presenter(),
  public.rattacher_reglement_releve(uuid, text, text),
  public.rapprocher_reglement_releve(uuid, uuid, text, text, integer, text, text, text, integer, boolean),
  public.reglements_releves_a_rapprocher(),
  public.releves_a_examiner(),
  public.releves_a_annoncer(),
  public.annoncer_releve(uuid),
  public.echecs_prelevement_a_annoncer(),
  public.annoncer_echec_prelevement(uuid)
to serveur;

notify pgrst, 'reload schema';
