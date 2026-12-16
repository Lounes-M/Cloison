-- La mesure du parcours, sans donnee nominative.
--
-- Le suivi du pilote etait une photographie (0031, 0040) : six compteurs sur
-- les dossiers des vingt-huit derniers jours, dont les dossiers purges
-- disparaissent. Les compteurs mensuels de l'agence (0068, 0099) survivent a
-- la purge, mais ils ne suivent pas un dossier d'une etape a l'autre : ils ne
-- donnent ni taux de passage ni delai median.
--
-- Cette migration tient un journal d'etapes :
--
--   1. une ligne dit qu'un parcours a franchi une etape, pour quelle agence
--      et dans quelle heure. Ni nom, ni adresse, ni montant, ni reference, ni
--      identifiant de dossier ;
--   2. un parcours est un identifiant tire au hasard, propre au journal. Sa
--      correspondance avec le dossier vit dans une table qu'aucun role ne lit
--      et part avec le dossier : apres la purge, aucune cle ne relie plus une
--      ligne du journal a un dossier ;
--   3. le journal survit a la purge, vingt-quatre mois ;
--   4. seul l'exploitant le lit, en session aal2, et seulement par des
--      nombres : un entonnoir et des delais medians, par semaine et par
--      agence.
--
-- Les dossiers de demonstration et ceux d'un second garant ne sont pas suivis,
-- comme dans la 0068 : le second garant n'est pas un nouveau candidat. Les
-- dossiers ouverts avant cette migration non plus : une etape passee ne se
-- reconstitue pas.

-- ---------------------------------------------------------------------------
-- 1. La correspondance, et le journal
-- ---------------------------------------------------------------------------

-- Le seul endroit ou un parcours et un dossier se rencontrent. La ligne part
-- avec le dossier (cle etrangere), et la purge la retire elle-meme quand elle
-- garde la ligne d'un dossier signe (section 4).
create table public.parcours_dossiers (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  parcours uuid not null unique default gen_random_uuid()
);
comment on table public.parcours_dossiers is
  'Le parcours de chaque dossier suivi, tant que le dossier vit. Aucun role ne lit la table.';

-- L'heure, sans les minutes : assez pour un delai median, trop peu pour
-- rapprocher une ligne d'un courriel ou d'un paiement date a la seconde.
create table public.journal_parcours (
  id bigint generated always as identity primary key,
  parcours uuid not null,
  etape text not null check (etape in (
    'cree', 'rattache', 'garant_designe', 'paye', 'premier_depot', 'complet',
    'garant_insuffisant', 'complement_demande', 'pris', 'refuse', 'clos',
    'acte_prepare', 'acte_refuse', 'acte_valide', 'acte_signe', 'acte_regle', 'purge'
  )),
  -- Qui a ouvert le dossier, et par ou il est arrive a l'agence : le lien de
  -- candidature d'un logement, sa fiche de visite, ou le domaine de l'agence.
  -- Rien d'autre.
  detail text null,
  -- L'agence du dossier au moment de l'etape. Sans elle avant le rattachement.
  agence_id uuid null references public.agences(id) on delete set null,
  heure timestamptz not null check (heure = date_trunc('hour', heure, 'UTC')),
  constraint journal_parcours_detail check (case etape
    when 'cree' then coalesce(detail in ('agence', 'locataire'), false)
    when 'rattache' then coalesce(detail in ('candidature', 'fiche', 'domaine'), false)
    else detail is null end)
);
comment on table public.journal_parcours is
  'Les etapes franchies par chaque parcours : une etape, une agence, une heure. Aucune donnee de dossier : le journal survit a la purge, vingt-quatre mois.';

-- Une etape se franchit une fois : la premiere compte. Trois evenements se
-- repetent et se comptent : un complement demande, un projet d'acte prepare,
-- un projet refuse par le garant.
create unique index journal_parcours_une_fois on public.journal_parcours (parcours, etape)
  where etape not in ('complement_demande', 'acte_prepare', 'acte_refuse');
create index journal_parcours_parcours on public.journal_parcours (parcours);
create index journal_parcours_heure on public.journal_parcours (heure);

alter table public.parcours_dossiers enable row level security;
alter table public.journal_parcours enable row level security;
revoke all on public.parcours_dossiers, public.journal_parcours
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

-- ---------------------------------------------------------------------------
-- 2. L'inscription d'une etape
-- ---------------------------------------------------------------------------

-- Le seul chemin d'ecriture du journal. Interne : aucun role ne l'appelle, les
-- declencheurs ci-dessous seulement. Un dossier sans parcours (demonstration,
-- second garant, dossier anterieur a cette migration, dossier purge) n'inscrit
-- rien, et une etape deja franchie ne s'inscrit pas deux fois.
create function public.inscrire_etape_parcours(le_dossier uuid, l_etape text, le_detail text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare le_parcours uuid; l_agence uuid;
begin
  select m.parcours, d.agence_id into le_parcours, l_agence
    from public.parcours_dossiers m
    join public.dossiers d on d.id = m.dossier_id
   where m.dossier_id = le_dossier;
  if not found then return; end if;
  insert into public.journal_parcours(parcours, etape, detail, agence_id, heure)
  values (le_parcours, l_etape, le_detail, l_agence, date_trunc('hour', now(), 'UTC'))
  on conflict do nothing;
end;$$;

-- ---------------------------------------------------------------------------
-- 3. Les declencheurs : l'etape s'ecrit avec le fait, dans sa transaction
-- ---------------------------------------------------------------------------
--
-- Chaque etape est attachee a la donnee qui change, pas a la fonction qui la
-- change : quel que soit le chemin, present ou futur, le journal le voit.

create function public.suivre_parcours_dossier() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.demonstration or new.dossier_principal is not null then
      return new;
    end if;
    insert into public.parcours_dossiers(dossier_id) values (new.id) on conflict do nothing;
    perform public.inscrire_etape_parcours(new.id, 'cree',
      case when new.agence_id is null then 'locataire' else 'agence' end);
    if new.email_garant is not null then
      perform public.inscrire_etape_parcours(new.id, 'garant_designe');
    end if;
    return new;
  end if;

  if old.agence_id is null and new.agence_id is not null then
    -- Par le domaine de l'agence, ou par le lien de candidature d'un logement.
    -- Ce lien se lit aussi sur la fiche de visite du logement : la fonction qui
    -- recoit une candidature venue de la fiche le dit par un reglage local a sa
    -- transaction, que personne d'autre ne pose.
    perform public.inscrire_etape_parcours(new.id, 'rattache',
      case when new.logement_id is null then 'domaine'
           when current_setting('cloison.origine_candidature', true) = 'fiche' then 'fiche'
           else 'candidature' end);
  end if;
  if old.email_garant is null and new.email_garant is not null then
    perform public.inscrire_etape_parcours(new.id, 'garant_designe');
  end if;
  if old.paye_le is null and new.paye_le is not null then
    perform public.inscrire_etape_parcours(new.id, 'paye');
  end if;
  -- `complet_le` est pose par le declencheur de la 0087, avant celui-ci.
  if old.complet_le is null and new.complet_le is not null then
    perform public.inscrire_etape_parcours(new.id, 'complet');
  end if;
  if new.statut is distinct from old.statut then
    if new.statut = 'garant_insuffisant' then
      perform public.inscrire_etape_parcours(new.id, 'garant_insuffisant');
    elsif new.statut = 'transmis' then
      perform public.inscrire_etape_parcours(new.id, 'pris');
    elsif new.statut = 'refuse' then
      perform public.inscrire_etape_parcours(new.id, 'refuse');
    elsif new.statut = 'expire' and new.expire_le <= now() and old.expire_le > now() then
      -- La cloture anticipee de la 0066, reconnue comme dans la 0068.
      perform public.inscrire_etape_parcours(new.id, 'clos');
    end if;
  end if;
  return new;
end;$$;

-- `a_` : avant les autres declencheurs de creation. Si l'un d'eux modifie le
-- dossier qu'il vient de voir naitre, le parcours existe deja.
create trigger a_parcours_ouvert after insert on public.dossiers
  for each row execute function public.suivre_parcours_dossier();
create trigger parcours_au_changement
  after update of statut, agence_id, email_garant, paye_le on public.dossiers
  for each row execute function public.suivre_parcours_dossier();

create function public.suivre_parcours_piece() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.inscrire_etape_parcours(new.dossier_id, 'premier_depot');
  return new;
end;$$;
create trigger parcours_premier_depot after insert on public.pieces
  for each row execute function public.suivre_parcours_piece();

create function public.suivre_parcours_complement() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.inscrire_etape_parcours(new.dossier_id, 'complement_demande');
  return new;
end;$$;
create trigger parcours_complement_demande after insert on public.complements_documentaires
  for each row execute function public.suivre_parcours_complement();

-- L'acte : projet pret a relire, refuse ou valide par le garant, puis archive.
-- Les etapes techniques de la signature (document, signataire, activation) ne
-- sont pas des etapes du parcours.
create function public.suivre_parcours_acte() returns trigger
language plpgsql security definer set search_path = '' as $$
declare le_dossier uuid; l_etape text;
begin
  if new.etape is not distinct from old.etape then return new; end if;
  l_etape := case new.etape
    when 'a_valider' then 'acte_prepare'
    when 'refuse' then 'acte_refuse'
    when 'valide' then 'acte_valide'
    when 'archive' then 'acte_signe' end;
  if l_etape is null then return new; end if;
  select s.dossier_id into le_dossier from public.demandes_signature s where s.id = new.id;
  if le_dossier is not null then
    perform public.inscrire_etape_parcours(le_dossier, l_etape);
  end if;
  return new;
end;$$;
create trigger parcours_de_l_acte after update of etape on public.actes_signature
  for each row execute function public.suivre_parcours_acte();

create function public.suivre_parcours_facture() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.paye_le is null and new.paye_le is not null and new.dossier_id is not null then
    perform public.inscrire_etape_parcours(new.dossier_id, 'acte_regle');
  end if;
  return new;
end;$$;
create trigger parcours_acte_regle after update of paye_le on public.factures_actes
  for each row execute function public.suivre_parcours_facture();

-- ---------------------------------------------------------------------------
-- 4. La purge : le parcours se detache du dossier, le journal vieillit
-- ---------------------------------------------------------------------------
--
-- Meme fonction qu'en 0087, trois gestes de plus : les lignes du journal de
-- plus de vingt-quatre mois partent, chaque dossier purge inscrit sa derniere
-- etape, puis sa correspondance est retiree. Elle l'est ici, et pas seulement
-- par la cle etrangere : la ligne d'un dossier signe reste en base apres la
-- purge de son coffre, et son parcours ne doit pas lui rester attache.

create or replace function public.purger_les_dossiers_expires()
returns integer language plpgsql security definer set search_path=public,pg_temp as $$
declare d record; nombre integer := 0;
begin
  delete from public.journal_administration_agence where id in (
    select id from public.journal_administration_agence where quand < now()-interval '90 days' order by quand limit 5000
  );
  delete from public.debits where (cle, fenetre) in (
    select cle, fenetre from public.debits where fenetre < now()-interval '1 hour' order by fenetre limit 5000
  );
  delete from public.demandes_agence where id in (
    select id from public.demandes_agence where cree_le < now()-interval '12 months' order by cree_le limit 5000
  );
  delete from public.journal_parcours where id in (
    select id from public.journal_parcours where heure < now()-interval '24 months' order by heure limit 5000
  );
  for d in select id,statut from public.dossiers
    where expire_le < now() and coffre_purge_le is null
    order by expire_le limit 200 for update skip locked loop
    insert into public.objets_a_supprimer(chemin)
      select name from storage.objects where bucket_id='pieces' and name like d.id::text||'/%'
      union select chemin from public.pieces where dossier_id=d.id
      on conflict do nothing;
    -- Plus aucune cle vivante, meme si Storage est momentanement indisponible.
    delete from public.jetons_actifs where dossier_id=d.id;
    delete from public.cles_dossier where dossier_id=d.id;
    delete from public.engagements where dossier_id=d.id;
    delete from public.pieces where dossier_id=d.id;
    delete from public.journal_acces where dossier_id=d.id;
    -- Derniere etape du parcours, puis plus rien ne le relie au dossier.
    perform public.inscrire_etape_parcours(d.id, 'purge');
    delete from public.parcours_dossiers where dossier_id=d.id;
    if d.statut='signe' then
      update public.dossiers set coffre_purge_le=now() where id=d.id;
    else
      delete from public.dossiers where id=d.id;
    end if;
    nombre := nombre + 1;
  end loop;
  return nombre;
end $$;
comment on function public.purger_les_dossiers_expires() is
  'Detruit les cles et met les octets expires en file, deux cents dossiers par passage, detache le parcours de chaque dossier purge, et retire les demandes d''agence de plus de douze mois comme les lignes du journal des parcours de plus de vingt-quatre mois. Le travailleur doit ensuite appeler Storage.remove et acquitter chaque chemin.';

-- ---------------------------------------------------------------------------
-- 5. La lecture : des nombres, pour l'exploitant
-- ---------------------------------------------------------------------------

-- Le delai entre deux etapes, en heures. Sans l'une des deux, pas de delai :
-- un parcours qui n'a pas franchi l'etape ne pese pas sur la mediane. Une etape
-- franchie avant la precedente (une reprise apres un complement) vaut zero,
-- jamais un delai negatif.
create function public.heures_entre(debut timestamptz, fin timestamptz) returns double precision
language sql immutable set search_path = '' as $$
  select case when fin < debut then 0
              else (extract(epoch from fin - debut) / 3600)::double precision end;
$$;

-- Les parcours ouverts dans la fenetre, regroupes quatre fois d'un seul
-- passage : par semaine et par agence, par semaine, par agence, et au total.
-- Une semaine commence le lundi, a l'heure de Paris, et un parcours appartient
-- a la semaine de son ouverture, ou qu'il en soit aujourd'hui. Les delais sont
-- des medianes en heures, de la premiere fois qu'une etape est franchie a la
-- premiere fois que la suivante l'est. Interne : les deux lectures ci-dessous
-- l'appellent apres avoir verifie l'exploitant.
create function public.pilote_regroupements(les_semaines integer)
returns table (
  regroupement text, semaine date, agence_id uuid, agence text,
  crees integer, origine_agence integer, origine_candidature integer, origine_fiche integer,
  origine_domaine integer,
  garants_designes integer, payes integer, premiers_depots integer, complets integer,
  garants_insuffisants integer, complements integer, pris integer, refuses integer,
  clos integer, actes_prepares integer, actes_refuses integer, actes_valides integer,
  actes_signes integer, actes_regles integer, purges_sans_issue integer, en_cours integer,
  h_garant numeric, h_depot numeric, h_complet numeric, h_creation_complet numeric,
  h_decision numeric, h_acte numeric, h_validation numeric, h_signature numeric,
  h_reglement numeric, h_total numeric
)
language sql stable security definer set search_path = '' as $$
  with cohortes as (
    select j.parcours, j.heure as cree, j.detail as ouverture
      from public.journal_parcours j
     where j.etape = 'cree'
       and j.heure >= (date_trunc('week', now() at time zone 'Europe/Paris')
                       - make_interval(weeks => les_semaines - 1)) at time zone 'Europe/Paris'
  ), p as (
    select c.parcours, c.cree, c.ouverture,
      date_trunc('week', c.cree at time zone 'Europe/Paris')::date as semaine,
      (array_agg(j.agence_id order by j.id) filter (where j.agence_id is not null))[1] as agence_id,
      min(j.detail) filter (where j.etape = 'rattache') as rattachement,
      min(j.heure) filter (where j.etape = 'garant_designe') as garant_designe,
      min(j.heure) filter (where j.etape = 'paye') as paye,
      min(j.heure) filter (where j.etape = 'premier_depot') as premier_depot,
      min(j.heure) filter (where j.etape = 'complet') as complet,
      min(j.heure) filter (where j.etape = 'garant_insuffisant') as garant_insuffisant,
      count(*) filter (where j.etape = 'complement_demande') as complements,
      min(j.heure) filter (where j.etape = 'pris') as pris,
      min(j.heure) filter (where j.etape = 'refuse') as refuse,
      min(j.heure) filter (where j.etape = 'clos') as clos,
      min(j.heure) filter (where j.etape = 'acte_prepare') as acte_prepare,
      min(j.heure) filter (where j.etape = 'acte_refuse') as acte_refuse,
      min(j.heure) filter (where j.etape = 'acte_valide') as acte_valide,
      min(j.heure) filter (where j.etape = 'acte_signe') as acte_signe,
      min(j.heure) filter (where j.etape = 'acte_regle') as acte_regle,
      min(j.heure) filter (where j.etape = 'purge') as purge
      from cohortes c
      join public.journal_parcours j on j.parcours = c.parcours
     group by c.parcours, c.cree, c.ouverture
  ), d as (
    select p.*,
      public.heures_entre(p.cree, p.garant_designe) as d_garant,
      public.heures_entre(p.garant_designe, p.premier_depot) as d_depot,
      public.heures_entre(p.premier_depot, p.complet) as d_complet,
      public.heures_entre(p.cree, p.complet) as d_creation_complet,
      public.heures_entre(p.complet, least(p.pris, p.refuse)) as d_decision,
      public.heures_entre(p.pris, p.acte_prepare) as d_acte,
      public.heures_entre(p.acte_prepare, p.acte_valide) as d_validation,
      public.heures_entre(p.acte_valide, p.acte_signe) as d_signature,
      public.heures_entre(p.acte_signe, p.acte_regle) as d_reglement,
      public.heures_entre(p.cree, p.acte_signe) as d_total
      from p
  )
  select
    case when grouping(d.semaine) = 0 and grouping(d.agence_id) = 0 then 'semaine_agence'
         when grouping(d.semaine) = 0 then 'semaine'
         when grouping(d.agence_id) = 0 then 'agence'
         else 'total' end,
    d.semaine,
    d.agence_id,
    case when grouping(d.agence_id) = 0 then max(a.nom) end,
    count(*)::integer,
    (count(*) filter (where d.ouverture = 'agence'))::integer,
    (count(*) filter (where d.ouverture = 'locataire' and d.rattachement = 'candidature'))::integer,
    (count(*) filter (where d.ouverture = 'locataire' and d.rattachement = 'fiche'))::integer,
    (count(*) filter (where d.ouverture = 'locataire' and d.rattachement = 'domaine'))::integer,
    count(d.garant_designe)::integer,
    count(d.paye)::integer,
    count(d.premier_depot)::integer,
    count(d.complet)::integer,
    count(d.garant_insuffisant)::integer,
    coalesce(sum(d.complements), 0)::integer,
    count(d.pris)::integer,
    count(d.refuse)::integer,
    count(d.clos)::integer,
    count(d.acte_prepare)::integer,
    count(d.acte_refuse)::integer,
    count(d.acte_valide)::integer,
    count(d.acte_signe)::integer,
    count(d.acte_regle)::integer,
    (count(*) filter (where d.purge is not null and d.refuse is null and d.clos is null
                        and d.acte_signe is null))::integer,
    (count(*) filter (where d.purge is null and d.refuse is null and d.clos is null
                        and d.acte_signe is null))::integer,
    round((percentile_cont(0.5) within group (order by d.d_garant))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_depot))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_complet))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_creation_complet))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_decision))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_acte))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_validation))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_signature))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_reglement))::numeric, 1),
    round((percentile_cont(0.5) within group (order by d.d_total))::numeric, 1)
    from d
    left join public.agences a on a.id = d.agence_id
   group by grouping sets ((d.semaine, d.agence_id), (d.semaine), (d.agence_id), ());
$$;

-- L'ecran « Pilote » : le total, les semaines, puis les agences. Avec une
-- agence, le total et les semaines sont les siens ; la liste des agences reste
-- entiere, pour passer de l'une a l'autre. Aucune ligne de journal : ce sont
-- des nombres, pas une fiche.
create function public.exploitation_pilote(les_semaines integer default 12, l_agence uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare resultat jsonb;
begin
  perform public.exiger_exploitant();
  if les_semaines is null or les_semaines not between 1 and 104 then
    raise exception 'Fenetre invalide.' using errcode = '22023';
  end if;
  with r as materialized (
    select * from public.pilote_regroupements(les_semaines)
  )
  select jsonb_build_object(
    'genere_le', clock_timestamp(),
    'semaines', les_semaines,
    'depuis', (date_trunc('week', now() at time zone 'Europe/Paris')
               - make_interval(weeks => les_semaines - 1))::date,
    'agence', l_agence,
    'total', (
      select to_jsonb(x) - 'regroupement' from r x
       where case when l_agence is null then x.regroupement = 'total'
                  else x.regroupement = 'agence' and x.agence_id = l_agence end),
    'par_semaine', coalesce((
      select jsonb_agg(to_jsonb(x) - 'regroupement' order by x.semaine desc) from r x
       where case when l_agence is null then x.regroupement = 'semaine'
                  else x.regroupement = 'semaine_agence' and x.agence_id = l_agence end),
      '[]'::jsonb),
    'par_agence', coalesce((
      select jsonb_agg(to_jsonb(x) - 'regroupement'
                       order by x.crees desc, x.agence nulls last, x.agence_id)
        from r x where x.regroupement = 'agence'), '[]'::jsonb)
  ) into resultat;
  return resultat;
end;$$;

-- L'export : une ligne par semaine et par agence. Il sort de la console, il
-- s'inscrit donc au journal d'exploitation, dans la meme transaction.
create function public.exploitation_pilote_export(les_semaines integer default 12)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare lignes jsonb;
begin
  perform public.exiger_exploitant();
  if les_semaines is null or les_semaines not between 1 and 104 then
    raise exception 'Fenetre invalide.' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) - 'regroupement'
                            order by x.semaine desc, x.agence nulls last, x.agence_id), '[]'::jsonb)
    into lignes
    from public.pilote_regroupements(les_semaines) x
   where x.regroupement = 'semaine_agence';
  perform public.consigner_exploitation('pilote_exporte', null,
    jsonb_build_object('semaines', les_semaines, 'lignes', jsonb_array_length(lignes)));
  return jsonb_build_object('genere_le', clock_timestamp(), 'semaines', les_semaines,
    'lignes', lignes);
end;$$;

-- ---------------------------------------------------------------------------
-- 6. Les droits, explicites
-- ---------------------------------------------------------------------------

revoke all on function
  public.inscrire_etape_parcours(uuid, text, text),
  public.heures_entre(timestamptz, timestamptz),
  public.suivre_parcours_dossier(),
  public.suivre_parcours_piece(),
  public.suivre_parcours_complement(),
  public.suivre_parcours_acte(),
  public.suivre_parcours_facture(),
  public.pilote_regroupements(integer),
  public.exploitation_pilote(integer, uuid),
  public.exploitation_pilote_export(integer)
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

grant execute on function
  public.exploitation_pilote(integer, uuid),
  public.exploitation_pilote_export(integer)
  to authenticated;

notify pgrst, 'reload schema';
