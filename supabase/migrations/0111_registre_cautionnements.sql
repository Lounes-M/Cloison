-- Le registre des cautionnements et de leurs echeances.
--
-- Un acte signe engage un garant pendant des annees, et le dossier qui l'a
-- produit part au bout de trois mois. L'agence ne gardait alors de son acte
-- qu'un modele et une date (`archives_de_mon_agence`, 0058) : rien ne lui
-- disait quand un engagement a duree determinee prenait fin, ni qu'un garant
-- avait resilie le sien.
--
-- Cette migration donne a chaque acte archive une ligne de registre :
--
--   1. `cautionnements` : l'agence, le logement et la colocation du dossier,
--      et la duree de l'engagement telle que le dossier l'enoncait le jour de
--      la signature. Aucun nom, aucune adresse, aucun montant : ce que le
--      registre montre des parties reste dans le contexte chiffre de l'acte,
--      que seul le serveur ouvre, pour l'agence de l'acte ;
--   2. `evenements_cautionnement` : ce que l'agence note ensuite. La
--      resiliation recue du garant, pour un engagement a duree indeterminee
--      (article 22-1 de la loi du 6 juillet 1989), et la fin du bail ;
--   3. `renouvellements` : le dossier que l'agence ouvre pour renouveler un
--      engagement qui arrive a son terme ;
--   4. l'alerte : quatre-vingt-dix jours avant la fin d'un engagement a duree
--      determinee, l'agence est prevenue une fois, par courriel.
--
-- La ligne nait avec l'archivage, dans la meme transaction, par un
-- declencheur : ni l'application ni un rattrapage n'ont a s'en souvenir. Elle
-- part avec la cle de l'acte, comme l'empreinte du garant (0108).
--
-- Aucun role ne lit ces tables. Tout passe par des fonctions.

-- ---------------------------------------------------------------------------
-- 1. Les tables
-- ---------------------------------------------------------------------------

create table public.cautionnements (
  acte_id uuid primary key references public.actes_signature(id),
  agence_id uuid not null references public.agences(id),
  -- Le bien et la colocation ne decrivent que le bail : ils survivent a la
  -- purge du dossier (0069, 0092), et la ligne s'en detache s'ils partent.
  logement_id uuid references public.logements(id) on delete set null,
  colocation_id uuid references public.colocations(id) on delete set null,
  -- `inconnue` : un acte archive avant cette migration, dont le dossier
  -- n'existait deja plus. Seul l'acte dit alors sa duree.
  duree text not null check (duree in ('determinee', 'indeterminee', 'inconnue')),
  jusqu_au date,
  -- L'acte que celui-ci renouvelle.
  renouvelle uuid references public.actes_signature(id),
  inscrit_le timestamptz not null default clock_timestamp(),
  -- Le jour ou l'agence a ete prevenue de l'echeance.
  alerte_le timestamptz,
  constraint cautionnements_duree_et_sa_date check ((duree = 'determinee') = (jusqu_au is not null)),
  constraint cautionnements_pas_soi_meme check (renouvelle is null or renouvelle <> acte_id)
);
create index cautionnements_agence on public.cautionnements (agence_id);
create index cautionnements_echeance on public.cautionnements (jusqu_au)
  where jusqu_au is not null and alerte_le is null;
create index cautionnements_renouvelle on public.cautionnements (renouvelle)
  where renouvelle is not null;

create table public.evenements_cautionnement (
  id uuid primary key default gen_random_uuid(),
  acte_id uuid not null references public.cautionnements(acte_id) on delete cascade,
  nature text not null check (nature in ('resiliation', 'fin_bail')),
  -- Le jour ou l'evenement prend effet : le terme du bail en cours pour une
  -- resiliation, le dernier jour du bail pour sa fin.
  effet_le date not null check (effet_le between date '2000-01-01' and date '2200-01-01'),
  -- Pour une resiliation, le jour ou le bailleur en a recu la notification.
  recu_le date,
  saisi_par uuid,
  saisi_le timestamptz not null default clock_timestamp(),
  annule_le timestamptz,
  annule_par uuid,
  constraint evenements_cautionnement_reception check ((nature = 'resiliation') = (recu_le is not null)),
  constraint evenements_cautionnement_ordre check (recu_le is null or recu_le <= effet_le)
);
-- Un seul evenement en vigueur par nature : l'agence annule avant de corriger,
-- et l'annulation reste.
create unique index evenements_cautionnement_en_vigueur
  on public.evenements_cautionnement (acte_id, nature) where annule_le is null;

create table public.renouvellements (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  acte_id uuid not null references public.actes_signature(id),
  cree_le timestamptz not null default clock_timestamp()
);
create index renouvellements_acte on public.renouvellements (acte_id);

alter table public.cautionnements enable row level security;
alter table public.evenements_cautionnement enable row level security;
alter table public.renouvellements enable row level security;
revoke all on public.cautionnements, public.evenements_cautionnement, public.renouvellements
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

comment on table public.cautionnements is
  'Une ligne par acte archive : agence, logement, colocation et duree de l''engagement. Aucun nom, aucune adresse, aucun montant. Aucun role ne lit la table.';
comment on table public.evenements_cautionnement is
  'Ce que l''agence note sur un cautionnement signe : resiliation recue du garant, fin du bail. Aucun role ne lit la table.';
comment on table public.renouvellements is
  'Le dossier ouvert pour renouveler un cautionnement qui arrive a son terme. Aucun role ne lit la table.';

-- Le journal des signatures recoit deux faits de plus : l'export du registre,
-- qui sort de la base ce que l'acte dit des parties, et l'export du dossier de
-- mise en jeu.
alter table public.journal_signatures drop constraint journal_signatures_action_check;
alter table public.journal_signatures add constraint journal_signatures_action_check
  check (action in (
    'prepare', 'valide', 'refuse', 'ouvert', 'archive',
    'bail_attendu', 'bail_differe', 'bail_depose', 'bail_ouvert', 'bail_consulte',
    'acces_emis',
    'registre_exporte', 'mise_en_jeu'
  ));

-- ---------------------------------------------------------------------------
-- 2. La ligne nait avec l'archivage, et part avec la cle
-- ---------------------------------------------------------------------------

-- Ce que le dossier dit du cautionnement au moment ou l'acte est archive.
-- `publier_archive_signature` (0058) tient alors le dossier verrouille : son
-- engagement existe encore, la purge ne l'a pas emporte. Le dossier d'un
-- second garant (0067) n'a ni logement ni colocation : ceux du principal.
create function public.inscrire_cautionnement() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  d public.dossiers; p public.dossiers; e public.engagements;
  le_logement uuid; la_colocation uuid; le_precedent uuid;
  la_duree text := 'inconnue'; la_fin date;
begin
  select x.* into d from public.demandes_signature s
    join public.dossiers x on x.id = s.dossier_id where s.id = new.id;
  if found then
    if d.dossier_principal is not null then
      select * into p from public.dossiers where id = d.dossier_principal;
    end if;
    le_logement := coalesce(d.logement_id, p.logement_id);
    la_colocation := coalesce(d.colocation_id, p.colocation_id);
    select * into e from public.engagements where dossier_id = d.id;
    if found then
      la_fin := e.jusqu_au;
      la_duree := case when e.jusqu_au is null then 'indeterminee' else 'determinee' end;
    end if;
    -- Un acte ne renouvelle qu'un cautionnement de la meme agence.
    select r.acte_id into le_precedent from public.renouvellements r
      join public.cautionnements c on c.acte_id = r.acte_id
     where r.dossier_id = coalesce(d.dossier_principal, d.id)
       and c.agence_id = new.agence_id and r.acte_id <> new.id;
  end if;
  begin
    insert into public.cautionnements(acte_id, agence_id, logement_id, colocation_id, duree,
      jusqu_au, renouvelle)
    values (new.id, new.agence_id, le_logement, la_colocation, la_duree, la_fin, le_precedent)
    on conflict (acte_id) do nothing;
  exception when foreign_key_violation then
    -- Un logement ou une colocation supprimes a l'instant : l'acte s'archive
    -- quand meme, et sa ligne s'en passe.
    insert into public.cautionnements(acte_id, agence_id, duree, jusqu_au)
    values (new.id, new.agence_id, la_duree, la_fin)
    on conflict (acte_id) do nothing;
  end;
  return new;
end;$$;

create trigger cautionnement_a_l_archivage after update of etape on public.actes_signature
  for each row when (new.etape = 'archive' and old.etape is distinct from 'archive')
  execute function public.inscrire_cautionnement();

-- Meme regle qu'en 0108 pour l'empreinte du garant : quel que soit le chemin
-- qui efface la cle d'un acte, sa ligne de registre et ses evenements ne lui
-- survivent pas.
create function public.oublier_cautionnement() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.renouvellements where acte_id = new.id;
  update public.cautionnements set renouvelle = null where renouvelle = new.id;
  delete from public.cautionnements where acte_id = new.id;
  return new;
end;$$;

create trigger cautionnement_sans_cle after update of cle_scellee on public.actes_signature
  for each row when (new.cle_scellee is null) execute function public.oublier_cautionnement();

-- Les actes deja archives. Ceux dont le dossier et l'engagement existent
-- encore recoivent leur duree ; les autres sont inscrits sans elle.
insert into public.cautionnements(acte_id, agence_id, logement_id, colocation_id, duree, jusqu_au)
select a.id, a.agence_id,
       coalesce(d.logement_id, p.logement_id), coalesce(d.colocation_id, p.colocation_id),
       case when e.dossier_id is null then 'inconnue'
            when e.jusqu_au is null then 'indeterminee' else 'determinee' end,
       e.jusqu_au
  from public.actes_signature a
  join public.demandes_signature s on s.id = a.id
  left join public.dossiers d on d.id = s.dossier_id
  left join public.dossiers p on p.id = d.dossier_principal
  left join public.engagements e on e.dossier_id = d.id
 where a.etape = 'archive' and a.cle_scellee is not null
on conflict (acte_id) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Ou en est un cautionnement
-- ---------------------------------------------------------------------------

-- La fin la plus proche entre l'echeance de l'engagement et les evenements
-- notes par l'agence, et ce qu'elle fait de la ligne aujourd'hui, a l'heure de
-- Paris : `en_cours`, `fin_proche` dans les quatre-vingt-dix jours, `termine`
-- le lendemain de la fin. Toujours une ligne. Interne : les lectures
-- ci-dessous l'appellent apres avoir verifie l'agence.
create function public.situation_cautionnement(l_acte uuid)
returns table (fin_le date, motif text, etat text)
language sql stable security definer set search_path = '' as $$
  with jour as (select (now() at time zone 'Europe/Paris')::date as j),
  fins as (
    select c.jusqu_au as le, 'echeance'::text as motif, 2 as rang
      from public.cautionnements c
     where c.acte_id = l_acte and c.jusqu_au is not null
    union all
    select e.effet_le, e.nature, case e.nature when 'fin_bail' then 0 else 1 end
      from public.evenements_cautionnement e
     where e.acte_id = l_acte and e.annule_le is null
  ),
  premiere as (select f.le, f.motif from fins f order by f.le, f.rang limit 1)
  select p.le, p.motif,
         case when p.le is null then 'en_cours'
              when p.le < j.j then 'termine'
              when p.le <= j.j + 90 then 'fin_proche'
              else 'en_cours' end
    from jour j left join premiere p on true;
$$;

-- Les lignes du registre d'une agence, de l'acte le plus recemment archive au
-- plus ancien. Chaque ligne porte la cle scellee et le contexte chiffre de
-- son acte quand `avec_contexte` le demande : le serveur les ouvre pour
-- afficher les parties, comme il le fait pour un acte (`lire_acte_signature`,
-- 0058). Interne : appelee seulement par les fonctions de lecture ci-dessous.
create function public.lire_cautionnements(
  l_agence uuid, le_filtre text, avant uuid, la_limite integer, l_acte uuid,
  avec_contexte boolean
) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(t) order by t.archive_le desc, t.id desc), '[]'::jsonb)
    from (
      select a.id, a.modele, a.archive_le, a.conserver_jusqu_au, s.environnement,
             case when avec_contexte then a.cle_scellee end as cle_scellee,
             case when avec_contexte then a.contexte_chiffre end as contexte_chiffre,
             c.duree, c.jusqu_au, v.fin_le, v.motif, v.etat,
             c.logement_id, l.libelle as logement, c.colocation_id,
             c.renouvelle,
             (select n.acte_id from public.cautionnements n
               where n.renouvelle = c.acte_id and n.agence_id = c.agence_id
               order by n.inscrit_le desc, n.acte_id limit 1) as renouvele_par,
             (select r.dossier_id from public.renouvellements r
                join public.dossiers d on d.id = r.dossier_id
               where r.acte_id = c.acte_id and d.agence_id = c.agence_id
                 and d.expire_le > now() and d.statut not in ('refuse', 'expire', 'signe')
               order by r.cree_le desc, r.dossier_id limit 1) as dossier_renouvellement,
             coalesce((select jsonb_agg(jsonb_build_object(
                         'id', e.id, 'nature', e.nature, 'effet_le', e.effet_le,
                         'recu_le', e.recu_le, 'saisi_le', e.saisi_le) order by e.saisi_le, e.id)
                         from public.evenements_cautionnement e
                        where e.acte_id = c.acte_id and e.annule_le is null), '[]'::jsonb)
               as evenements
        from public.cautionnements c
        join public.actes_signature a on a.id = c.acte_id
        join public.demandes_signature s on s.id = a.id
        left join public.logements l on l.id = c.logement_id
        cross join lateral public.situation_cautionnement(c.acte_id) v
       where l_agence is not null and c.agence_id = l_agence
         and a.etape = 'archive' and public.acte_signature_accessible(a.id)
         and (l_acte is null or c.acte_id = l_acte)
         and case le_filtre
               when 'tous' then true
               when 'en_cours' then v.etat in ('en_cours', 'fin_proche')
               when 'fin_proche' then v.etat = 'fin_proche'
               when 'termines' then v.etat = 'termine'
               else false end
         and (avant is null or (a.archive_le, a.id) < (
               select x.archive_le, x.id from public.actes_signature x
                where x.id = avant and x.agence_id = l_agence))
       order by a.archive_le desc, a.id desc
       limit least(greatest(coalesce(la_limite, 20), 1), 100)
    ) t;
$$;

-- ---------------------------------------------------------------------------
-- 4. Ce que l'agence lit
-- ---------------------------------------------------------------------------

-- Une page du registre. `le_filtre` : `en_cours`, `fin_proche`, `termines` ou
-- `tous` ; toute autre valeur ne rend rien. `avant` : le dernier acte de la
-- page precedente.
create function public.cautionnements_de_mon_agence(
  le_filtre text default 'en_cours', avant uuid default null, la_limite integer default 20
) returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.lire_cautionnements(public.agence_courante(), le_filtre, avant, la_limite, null, true);
$$;

-- La ligne d'un acte, pour sa page de suivi. Sans la cle ni le contexte : la
-- page les lit deja par `lire_acte_signature`. Rien pour un acte d'une autre
-- agence, non archive, ou efface.
create function public.cautionnement_de_l_acte(le_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when le_id is not null then
    public.lire_cautionnements(public.agence_courante(), 'tous', null, 1, le_id, false) -> 0 end;
$$;

-- Combien de lignes le registre d'une agence compte sous un filtre : les
-- memes lignes que `lire_cautionnements`, sans les lire. Interne.
create function public.compter_cautionnements(l_agence uuid, le_filtre text) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer
    from public.cautionnements c
    join public.actes_signature a on a.id = c.acte_id
    cross join lateral public.situation_cautionnement(c.acte_id) v
   where l_agence is not null and c.agence_id = l_agence
     and a.etape = 'archive' and public.acte_signature_accessible(a.id)
     and case le_filtre
           when 'tous' then true
           when 'en_cours' then v.etat in ('en_cours', 'fin_proche')
           when 'fin_proche' then v.etat = 'fin_proche'
           when 'termines' then v.etat = 'termine'
           else false end;
$$;

-- Combien de cautionnements de l'agence prennent fin dans les
-- quatre-vingt-dix jours : le rappel du tableau de bord.
create function public.cautionnements_a_surveiller() returns integer
language sql stable security definer set search_path = '' as $$
  select public.compter_cautionnements(public.agence_courante(), 'fin_proche');
$$;

-- L'export du registre, cent lignes par appel. Les memes lignes que la page,
-- et une trace par acte dans le journal des signatures avant de les rendre :
-- ce que l'acte dit des parties ne sort pas de la base sans que ce soit note.
-- Au-dela de mille lignes sous le filtre, rien n'est rendu ni note (`null`) :
-- un fichier partiel passerait pour le registre entier.
create function public.exporter_cautionnements(le_filtre text default 'tous', avant uuid default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare lignes jsonb; l_agence uuid := public.agence_courante();
begin
  if l_agence is null then return '[]'::jsonb; end if;
  if public.compter_cautionnements(l_agence, le_filtre) > 1000 then return null; end if;
  lignes := public.lire_cautionnements(l_agence, le_filtre, avant, 100, null, true);
  insert into public.journal_signatures(acte_id, action, acteur)
  select (x->>'id')::uuid, 'registre_exporte', auth.uid() from jsonb_array_elements(lignes) x;
  return lignes;
end;$$;

-- Le journal d'un acte archive, pour le bordereau du dossier de mise en jeu :
-- chaque fait et sa date, et qui l'a produit sans le nommer (un membre de
-- l'agence, ou le garant par un acces durable). Les trois cents premiers.
create function public.journal_de_l_acte(le_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when exists(
      select 1 from public.cautionnements c join public.actes_signature a on a.id = c.acte_id
       where c.acte_id = le_id and c.agence_id = public.agence_courante()
         and a.etape = 'archive' and public.acte_signature_accessible(a.id))
    then coalesce((select jsonb_agg(jsonb_build_object(
             'action', j.action, 'quand', j.quand,
             'agence', j.acteur is not null, 'acces', j.acces_id is not null) order by j.id)
           from (select * from public.journal_signatures x where x.acte_id = le_id
                  order by x.id limit 300) j), '[]'::jsonb)
    end;
$$;

-- Note l'export du dossier de mise en jeu, avant son premier octet.
create function public.journaliser_mise_en_jeu(le_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.cautionnements c join public.actes_signature a on a.id = c.acte_id
   where c.acte_id = le_id and c.agence_id = public.agence_courante()
     and a.etape = 'archive' and public.acte_signature_accessible(a.id);
  if not found then return false; end if;
  insert into public.journal_signatures(acte_id, action, acteur)
  values (le_id, 'mise_en_jeu', auth.uid());
  return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 5. Ce que l'agence note
-- ---------------------------------------------------------------------------

-- Une resiliation recue du garant, ou la fin du bail. Rend l'evenement, ou
-- rien quand il est refuse :
--   - l'acte n'est pas un acte archive et lisible de l'agence ;
--   - une resiliation sur un engagement a duree determinee, qui ne se resilie
--     pas avant son terme ;
--   - une date d'effet anterieure a la signature de l'acte, ou a plus de
--     trente ans ; une reception dans le futur ou posterieure a l'effet ;
--   - un evenement de meme nature deja en vigueur : l'agence l'annule d'abord.
create function public.noter_evenement_cautionnement(
  le_id uuid, la_nature text, l_effet date, la_reception date default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c public.cautionnements; signe_le date; resultat uuid;
  jour date := (now() at time zone 'Europe/Paris')::date;
begin
  if le_id is null or la_nature is null or la_nature not in ('resiliation', 'fin_bail')
     or l_effet is null or (la_nature = 'resiliation') <> (la_reception is not null) then
    return null;
  end if;
  select x.* into c from public.cautionnements x
   where x.acte_id = le_id and x.agence_id = public.agence_courante() for update;
  if not found then return null; end if;
  select (a.archive_le at time zone 'Europe/Paris')::date into signe_le
    from public.actes_signature a
   where a.id = le_id and a.etape = 'archive' and public.acte_signature_accessible(a.id);
  if not found or signe_le is null then return null; end if;
  if la_nature = 'resiliation' and c.duree = 'determinee' then return null; end if;
  if l_effet < signe_le or l_effet > jour + 10958 then return null; end if;
  if la_reception is not null
     and (la_reception < signe_le or la_reception > jour or la_reception > l_effet) then
    return null;
  end if;
  insert into public.evenements_cautionnement(acte_id, nature, effet_le, recu_le, saisi_par)
  values (le_id, la_nature, l_effet, la_reception, auth.uid())
  on conflict (acte_id, nature) where annule_le is null do nothing
  returning id into resultat;
  return resultat;
end;$$;

-- L'agence annule ce qu'elle avait note. La ligne reste, avec qui et quand.
create function public.annuler_evenement_cautionnement(l_evenement uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare e public.evenements_cautionnement;
begin
  select x.* into e from public.evenements_cautionnement x
    join public.cautionnements c on c.acte_id = x.acte_id
   where x.id = l_evenement and x.annule_le is null
     and c.agence_id = public.agence_courante()
   for update of x;
  if not found or not public.acte_signature_accessible(e.acte_id) then return false; end if;
  update public.evenements_cautionnement
     set annule_le = clock_timestamp(), annule_par = auth.uid()
   where id = l_evenement;
  return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 6. Le renouvellement
-- ---------------------------------------------------------------------------

-- L'agence vient d'ouvrir un dossier pour renouveler un cautionnement : le
-- lien se pose dans le quart d'heure, sur un dossier neuf de la meme agence,
-- vers un acte archive et lisible. Le dossier d'un second garant suit le
-- principal et n'en porte pas. Un acte de test ne se renouvelle pas : le
-- dossier ouvert serait reel. Un seul renouvellement a la fois : rien si
-- l'acte est deja renouvele, ou si un autre dossier le renouvelle encore.
create function public.designer_renouvellement(le_dossier uuid, l_acte uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare l_agence uuid := public.agence_courante();
begin
  if l_agence is null or le_dossier is null or l_acte is null then return false; end if;
  perform 1 from public.dossiers d
   where d.id = le_dossier and d.agence_id = l_agence and not d.demonstration
     and d.dossier_principal is null and d.statut = 'ouvert'
     and d.cree_le > now() - interval '15 minutes' and d.expire_le > now()
   for update;
  if not found then return false; end if;
  -- Le verrou sur la ligne du registre met en file deux ouvertures simultanees.
  perform 1 from public.cautionnements c
   where c.acte_id = l_acte and c.agence_id = l_agence for update;
  if not found then return false; end if;
  perform 1 from public.actes_signature a join public.demandes_signature s on s.id = a.id
   where a.id = l_acte and a.etape = 'archive' and public.acte_signature_accessible(a.id)
     and s.environnement = 'production';
  if not found then return false; end if;
  if exists(select 1 from public.cautionnements n where n.renouvelle = l_acte)
     or exists(select 1 from public.renouvellements r
                 join public.dossiers d on d.id = r.dossier_id
                where r.acte_id = l_acte and r.dossier_id <> le_dossier
                  and d.expire_le > now() and d.statut not in ('refuse', 'expire', 'signe')) then
    return false;
  end if;
  insert into public.renouvellements(dossier_id, acte_id) values (le_dossier, l_acte)
  on conflict (dossier_id) do nothing;
  return found;
end;$$;

-- L'acte que renouvelle un dossier de l'agence, pour preremplir le nouvel
-- acte depuis le precedent. Rien si le dossier n'en renouvelle aucun.
create function public.renouvellement_du_dossier(le_dossier uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select r.acte_id from public.renouvellements r
    join public.dossiers d on d.id = r.dossier_id
    join public.cautionnements c on c.acte_id = r.acte_id
   where d.id = le_dossier and d.agence_id = public.agence_courante()
     and c.agence_id = d.agence_id and d.expire_le > now()
     and public.acte_signature_accessible(r.acte_id);
$$;

-- ---------------------------------------------------------------------------
-- 7. L'alerte avant l'echeance
-- ---------------------------------------------------------------------------

-- Les agences a prevenir : celles dont un engagement a duree determinee prend
-- fin dans les quatre-vingt-dix jours, sans que rien ne l'ait deja clos ni
-- renouvele. Vingt agences par passage, cinquante actes par agence. Les
-- contacts suivent les preferences de la 0051 : seul `aucun` fait taire
-- l'alerte, car `mes` designe des dossiers qui n'existent plus. Les actes de
-- test n'alertent personne.
create function public.echeances_cautionnement_a_alerter() returns jsonb
language sql stable security definer set search_path = '' as $$
  with jour as (select (now() at time zone 'Europe/Paris')::date as j),
  dues as (
    select c.agence_id, c.acte_id, c.jusqu_au,
           row_number() over (partition by c.agence_id order by c.jusqu_au, c.acte_id) as rang
      from public.cautionnements c
      join public.actes_signature a on a.id = c.acte_id
      join public.demandes_signature s on s.id = a.id
      join public.agences g on g.id = c.agence_id
      cross join jour
     where c.duree = 'determinee' and c.alerte_le is null
       and c.jusqu_au >= jour.j and c.jusqu_au <= jour.j + 90
       and s.environnement = 'production' and a.etape = 'archive'
       and a.cle_scellee is not null and a.conserver_jusqu_au > clock_timestamp()
       and g.statut = 'verifiee'
       and not exists(select 1 from public.evenements_cautionnement e
                       where e.acte_id = c.acte_id and e.annule_le is null
                         and e.effet_le <= c.jusqu_au)
       and not exists(select 1 from public.cautionnements n where n.renouvelle = c.acte_id)
  ),
  par_agence as (
    select d.agence_id, array_agg(d.acte_id order by d.rang) as actes,
           min(d.jusqu_au) as premiere, count(*)::integer as nombre
      from dues d where d.rang <= 50 group by d.agence_id
     order by min(d.jusqu_au), d.agence_id limit 20
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'agence', p.agence_id, 'actes', to_jsonb(p.actes), 'premiere', p.premiere,
           'nombre', p.nombre,
           'contacts', to_jsonb(array(
             select u.email::text from public.membres_agence m
               join auth.users u on u.id = m.utilisateur_id
               join public.agences g on g.id = m.agence_id
               left join public.preferences_notifications f on f.utilisateur_id = m.utilisateur_id
              where m.agence_id = p.agence_id and u.email_confirmed_at is not null
                and lower(split_part(u.email, '@', 2)) = lower(g.domaine)
                and (g.adresse_independante is null
                     or lower(btrim(u.email)) = g.adresse_independante)
                and coalesce(f.mode, 'tous') <> 'aucun'
              order by u.email limit 50))
         ) order by p.premiere, p.agence_id), '[]'::jsonb)
    from par_agence p;
$$;

-- Les alertes sont en file : ces actes n'alerteront plus. Rend leur nombre.
create function public.acquitter_alertes_cautionnement(les_actes uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if les_actes is null or cardinality(les_actes) > 50 then return 0; end if;
  update public.cautionnements set alerte_le = clock_timestamp()
   where acte_id = any(les_actes) and alerte_le is null and duree = 'determinee';
  get diagnostics n = row_count;
  return n;
end;$$;

-- ---------------------------------------------------------------------------
-- 8. Les droits, explicites
-- ---------------------------------------------------------------------------

revoke all on function
  public.inscrire_cautionnement(),
  public.oublier_cautionnement(),
  public.situation_cautionnement(uuid),
  public.lire_cautionnements(uuid, text, uuid, integer, uuid, boolean),
  public.compter_cautionnements(uuid, text),
  public.cautionnements_de_mon_agence(text, uuid, integer),
  public.cautionnement_de_l_acte(uuid),
  public.cautionnements_a_surveiller(),
  public.exporter_cautionnements(text, uuid),
  public.journal_de_l_acte(uuid),
  public.journaliser_mise_en_jeu(uuid),
  public.noter_evenement_cautionnement(uuid, text, date, date),
  public.annuler_evenement_cautionnement(uuid),
  public.designer_renouvellement(uuid, uuid),
  public.renouvellement_du_dossier(uuid),
  public.echeances_cautionnement_a_alerter(),
  public.acquitter_alertes_cautionnement(uuid[])
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

grant execute on function
  public.cautionnements_de_mon_agence(text, uuid, integer),
  public.cautionnement_de_l_acte(uuid),
  public.cautionnements_a_surveiller(),
  public.exporter_cautionnements(text, uuid),
  public.journal_de_l_acte(uuid),
  public.journaliser_mise_en_jeu(uuid),
  public.noter_evenement_cautionnement(uuid, text, date, date),
  public.annuler_evenement_cautionnement(uuid),
  public.designer_renouvellement(uuid, uuid),
  public.renouvellement_du_dossier(uuid)
  to authenticated;

grant execute on function
  public.echeances_cautionnement_a_alerter(),
  public.acquitter_alertes_cautionnement(uuid[])
  to serveur;

notify pgrst, 'reload schema';
