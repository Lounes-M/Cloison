-- L'acces durable du garant a son acte.
--
-- Les liens du garant meurent avec le dossier, trois mois environ apres son
-- rattachement, alors que l'acte signe reste conserve des annees. Passe ce
-- delai, le garant n'avait plus aucun moyen de retrouver son acte, sa preuve
-- de signature ni le bail qui lui a ete remis.
--
-- Cette migration lui rend un acces, reduit a l'acte :
--
--   1. le serveur garde, pour chaque acte archive, une empreinte de l'adresse
--      du garant. L'adresse elle-meme reste ou elle etait, scellee dans le
--      contexte de l'acte : l'empreinte est calculee avec une cle qui vit hors
--      de la base, et qui lit la table n'y lit aucune adresse ;
--   2. le garant saisit son adresse sur la page « Retrouver mon acte ». Si
--      des actes archives portent cette empreinte, un acces de sept jours est
--      ouvert sur eux et un lien part a l'adresse scellee dans l'acte, jamais
--      a celle qui vient d'etre saisie. La reponse est la meme dans les deux
--      cas ;
--   3. le lien porte un role Postgres a part, `porteur_acte`, qui n'atteint
--      rien d'autre que la lecture de ces actes : ni dossier, ni piece, ni
--      aucune des fonctions des porteurs de lien ;
--   4. chaque emission et chaque ouverture se journalisent avec l'acces qui
--      les a permises.
--
-- L'empreinte et les acces disparaissent avec la cle de l'acte, a la fin de
-- sa conservation.

-- ---------------------------------------------------------------------------
-- 1. Un role qui ne lit que des actes
-- ---------------------------------------------------------------------------
--
-- La frontiere est le role, comme pour `depot_piece` (0024) et
-- `archive_signature` (0058) : aucune fonction ni aucune politique ecrite pour
-- `porteur_lien` n'est atteignable avec ce jeton, quelle que soit l'erreur
-- commise dans leur corps. Le role n'a aucun droit de table.

create role porteur_acte nologin noinherit;
grant porteur_acte to authenticator;
grant usage on schema public to porteur_acte;

-- ---------------------------------------------------------------------------
-- 2. L'empreinte de l'adresse du garant, et les acces ouverts
-- ---------------------------------------------------------------------------

-- Une ligne par acte archive. L'empreinte est un HMAC-SHA-256 de l'adresse
-- normalisee, precede de l'identifiant de la cle qui l'a produit : une
-- rotation de la cle maitresse se voit, et l'index se recalcule de lui-meme.
create table public.empreintes_garants (
  acte_id uuid primary key references public.actes_signature(id),
  empreinte text not null check (empreinte ~ '^[0-9a-f]{16}:[0-9a-f]{64}$'),
  indexe_le timestamptz not null default clock_timestamp()
);
create index empreintes_garants_empreinte on public.empreintes_garants (empreinte);

-- Un acces est un lien emis : il couvre les actes trouves au moment de la
-- demande, et eux seuls. Un acte archive plus tard demande un nouveau lien.
create table public.acces_actes (
  id uuid not null,
  acte_id uuid not null references public.actes_signature(id),
  expire_le timestamptz not null,
  cree_le timestamptz not null default clock_timestamp(),
  primary key (id, acte_id)
);
create index acces_actes_acte on public.acces_actes (acte_id);
create index acces_actes_expiration on public.acces_actes (expire_le);

-- L'intention d'envoyer le lien, ecrite avec l'acces : une panne entre la
-- demande et l'envoi ne perd pas le courriel, la maintenance le reprend.
create table public.livraisons_acces_actes (
  id uuid primary key,
  langue text not null check (langue in ('fr', 'en')),
  expire_le timestamptz not null,
  cree_le timestamptz not null default clock_timestamp()
);

alter table public.empreintes_garants enable row level security;
alter table public.acces_actes enable row level security;
alter table public.livraisons_acces_actes enable row level security;
revoke all on public.empreintes_garants, public.acces_actes, public.livraisons_acces_actes
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

comment on table public.empreintes_garants is
  'Empreinte de l''adresse du garant d''un acte archive, pour le retrouver sans lire son contexte. Aucun role ne lit la table.';
comment on table public.acces_actes is
  'Les actes que couvre un lien d''acces durable, sept jours au plus. Aucun role ne lit la table.';
comment on table public.livraisons_acces_actes is
  'Les liens d''acces durable qui restent a envoyer. Aucun role ne lit la table.';

-- Le journal des signatures dit par quel acces une ouverture est passee.
alter table public.journal_signatures add column acces_id uuid;
alter table public.journal_signatures drop constraint journal_signatures_action_check;
alter table public.journal_signatures add constraint journal_signatures_action_check
  check (action in (
    'prepare', 'valide', 'refuse', 'ouvert', 'archive',
    'bail_attendu', 'bail_differe', 'bail_depose', 'bail_ouvert', 'bail_consulte',
    'acces_emis'
  ));
-- Une emission designe toujours son acces.
alter table public.journal_signatures add constraint journal_signatures_acces_designe
  check (action <> 'acces_emis' or acces_id is not null);

-- ---------------------------------------------------------------------------
-- 3. Qui porte un acces, et ce qu'il ouvre
-- ---------------------------------------------------------------------------

-- L'acces que porte la requete, s'il vit encore. Le role est relu dans le
-- jeton : un jeton de porteur de lien n'a pas d'acces, quel que soit ce que
-- ses autres claims pretendent.
create function public.acces_acte_courant() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare c jsonb; resultat uuid;
begin
  c := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  if c is null or c->>'role' is distinct from 'porteur_acte' then return null; end if;
  select x.id into resultat from public.acces_actes x
   where x.id = (c->>'acces_acte')::uuid and x.expire_le > clock_timestamp()
   limit 1;
  return resultat;
exception when invalid_text_representation then return null;
end;$$;

-- Meme fonction qu'en 0058, une voie de plus : l'acces durable, pour un acte
-- archive qu'il couvre. Rien d'autre ne change pour l'agence ni pour le lien
-- du garant.
create or replace function public.acte_signature_accessible(le_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.actes_signature a
 join public.demandes_signature s on s.id=a.id
 left join public.dossiers d on d.id=s.dossier_id
 where a.id=le_id and a.conserver_jusqu_au>clock_timestamp() and a.cle_scellee is not null
 and (a.etape='archive' or a.expire_signature>clock_timestamp())
 and ((a.agence_id=public.agence_courante() and exists(select 1 from public.agences g where g.id=a.agence_id and g.statut='verifiee')
 and (a.etape='archive' or (d.expire_le>clock_timestamp() and d.statut='transmis')))
 or (public.partie_courante()='garant' and public.dossier_courant()=s.dossier_id and d.statut in ('transmis','signe'))
 or (a.etape='archive' and exists(select 1 from public.acces_actes x
  where x.id=public.acces_acte_courant() and x.acte_id=a.id and x.expire_le>clock_timestamp()))));
$$;

-- Les actes de l'acces courant, du plus recent au plus ancien, avec ce qu'il
-- faut pour les presenter : qui a prepare l'acte, quand il a ete archive,
-- jusqu'a quand il est conserve, et quand l'acces se ferme.
create function public.actes_de_mon_acces() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'modele', a.modele, 'agence', g.nom, 'archive_le', a.archive_le,
      'conserver_jusqu_au', a.conserver_jusqu_au, 'environnement', s.environnement,
      'expire_le', x.expire_le
    ) order by a.archive_le desc, a.id), '[]'::jsonb)
    from public.acces_actes x
    join public.actes_signature a on a.id = x.acte_id
    join public.demandes_signature s on s.id = a.id
    join public.agences g on g.id = a.agence_id
   where x.id = public.acces_acte_courant() and public.acte_signature_accessible(a.id);
$$;

-- Le garant ferme son acces : le lien ne s'ouvre plus, sur aucun appareil.
create function public.fermer_mon_acces_acte() returns boolean
language plpgsql security definer set search_path = '' as $$
declare l_acces uuid := public.acces_acte_courant();
begin
  if l_acces is null then return false; end if;
  delete from public.acces_actes where id = l_acces;
  delete from public.livraisons_acces_actes where id = l_acces;
  return true;
end;$$;

-- Les ouvertures passees par un acces durable le designent.
create or replace function public.journaliser_lecture_acte(le_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not public.acte_signature_accessible(le_id) then return false;end if;
 insert into public.journal_signatures(acte_id,action,acteur,acces_id)
 values(le_id,'ouvert',auth.uid(),public.acces_acte_courant());
 return true;
end;$$;

-- Sous un acces durable, c'est encore le garant qui ouvre le bail : le fait
-- s'ecrit `bail_ouvert`, comme sous son lien de dossier, et designe l'acces.
create or replace function public.journaliser_ouverture_bail(le_bail uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare b public.baux_remis; l_acces uuid := public.acces_acte_courant();
begin
  select * into b from public.baux_remis where id = le_bail and confirme_le is not null;
  if not found or not public.acte_signature_accessible(b.acte_id) then return false; end if;
  insert into public.journal_signatures(acte_id, action, acteur, bail_id, acces_id)
  values (b.acte_id,
          case when public.partie_courante() = 'garant' or l_acces is not null
               then 'bail_ouvert' else 'bail_consulte' end,
          auth.uid(), le_bail, l_acces);
  return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 4. Le serveur indexe, ouvre un acces et envoie le lien
-- ---------------------------------------------------------------------------

-- Les actes archives qui n'ont pas d'empreinte, ou dont l'empreinte vient
-- d'une autre cle que la cle courante. Au hasard : un acte illisible ne
-- retient pas indefiniment les autres en tete de file.
create function public.actes_a_indexer(la_cle text) returns setof uuid
language sql security definer set search_path = '' as $$
  select a.id from public.actes_signature a
    left join public.empreintes_garants i on i.acte_id = a.id
   where la_cle ~ '^[0-9a-f]{16}$' and a.etape = 'archive'
     and a.cle_scellee is not null and a.conserver_jusqu_au > clock_timestamp()
     and (i.acte_id is null or left(i.empreinte, 16) <> la_cle)
   order by random() limit 5;
$$;

create function public.indexer_garant_acte(le_id uuid, l_empreinte text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if l_empreinte is null or l_empreinte !~ '^[0-9a-f]{16}:[0-9a-f]{64}$' then return false; end if;
  perform 1 from public.actes_signature a
   where a.id = le_id and a.etape = 'archive' and a.cle_scellee is not null
     and a.conserver_jusqu_au > clock_timestamp() for update;
  if not found then return false; end if;
  insert into public.empreintes_garants(acte_id, empreinte) values (le_id, l_empreinte)
  on conflict (acte_id) do update set empreinte = excluded.empreinte, indexe_le = clock_timestamp();
  return true;
end;$$;

-- Ouvre un acces sur les actes archives qui portent une de ces empreintes, et
-- note qu'un lien est a envoyer. Rend l'acces, ou rien : l'appelant repond la
-- meme chose dans les deux cas. Plusieurs empreintes pour une meme adresse :
-- une par cle encore en service pendant une rotation.
--
-- Trois liens par jour pour les actes d'une meme adresse, pas davantage : la
-- page envoie un courriel a quiconque saisit l'adresse d'un garant, et ce
-- plafond borne ce qu'un tiers peut lui faire recevoir. Il vit ici, avec les
-- acces eux-memes, et non dans les empreintes de debit, qui ne durent qu'une
-- heure (0087). Le garant n'y perd rien : les liens deja recus valent encore.
create function public.ouvrir_acces_acte(les_empreintes text[], la_langue text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  l_acces uuid := gen_random_uuid();
  echeance timestamptz := clock_timestamp() + interval '7 days';
  nombre integer;
begin
  if les_empreintes is null or cardinality(les_empreintes) not between 1 and 6
     or exists(select 1 from unnest(les_empreintes) e
                where e is null or e !~ '^[0-9a-f]{16}:[0-9a-f]{64}$')
     or la_langue is null or la_langue not in ('fr', 'en') then
    return null;
  end if;
  -- Les acces et les intentions perimes partent ici : la table reste bornee
  -- sans tache de fond a surveiller.
  delete from public.acces_actes where expire_le <= clock_timestamp();
  delete from public.livraisons_acces_actes where expire_le <= clock_timestamp();
  -- Deux demandes simultanees pour la meme adresse passent l'une apres
  -- l'autre : le compte qui suit ne se contourne pas par la course.
  perform 1 from public.empreintes_garants i
   where i.empreinte = any(les_empreintes) order by i.acte_id for update;
  select count(distinct x.id) into nombre
    from public.acces_actes x
    join public.empreintes_garants i on i.acte_id = x.acte_id
   where i.empreinte = any(les_empreintes)
     and x.cree_le > clock_timestamp() - interval '1 day';
  if nombre >= 3 then return null; end if;
  insert into public.acces_actes(id, acte_id, expire_le)
  select l_acces, a.id, least(echeance, a.conserver_jusqu_au)
    from public.empreintes_garants i
    join public.actes_signature a on a.id = i.acte_id
   where i.empreinte = any(les_empreintes) and a.etape = 'archive'
     and a.cle_scellee is not null and a.conserver_jusqu_au > clock_timestamp()
   order by a.archive_le desc, a.id limit 10;
  get diagnostics nombre = row_count;
  if nombre = 0 then return null; end if;
  insert into public.journal_signatures(acte_id, action, acces_id)
  select x.acte_id, 'acces_emis', l_acces from public.acces_actes x where x.id = l_acces;
  insert into public.livraisons_acces_actes(id, langue, expire_le)
  values (l_acces, la_langue, (select max(x.expire_le) from public.acces_actes x where x.id = l_acces));
  return l_acces;
end;$$;

-- Les liens a envoyer, avec l'acte dont le contexte scelle donne l'adresse.
-- Un acces dont plus aucun acte n'est lisible n'a plus rien a envoyer : il
-- n'est pas rendu, et s'efface a son echeance.
create function public.acces_actes_a_livrer(le_id uuid default null)
returns table(id uuid, langue text, expire_le timestamptz, acte_id uuid)
language sql stable security definer set search_path = '' as $$
  select l.id, l.langue, l.expire_le, v.acte_id
    from public.livraisons_acces_actes l
    cross join lateral (
      select x.acte_id from public.acces_actes x
        join public.actes_signature a on a.id = x.acte_id
       where x.id = l.id and x.expire_le > clock_timestamp() and a.etape = 'archive'
         and a.cle_scellee is not null and a.conserver_jusqu_au > clock_timestamp()
       order by a.archive_le desc, a.id limit 1
    ) v
   where l.expire_le > clock_timestamp() and (le_id is null or l.id = le_id)
   order by l.cree_le, l.id limit 5;
$$;

-- Le courriel entre en file et l'intention s'efface, d'un seul geste : comme
-- pour les liens de dossier (0037), un envoi ne part ni deux fois ni zero.
create function public.mettre_acces_acte_en_file(identifiant uuid, chiffre text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare expiration timestamptz;
begin
  if chiffre is null or length(chiffre) = 0 or length(chiffre) > 1048576 then
    raise exception 'Contenu chiffre requis' using errcode = 'check_violation';
  end if;
  select l.expire_le into expiration from public.livraisons_acces_actes l
   where l.id = identifiant and l.expire_le > clock_timestamp()
     and exists(select 1 from public.acces_actes x
                 where x.id = l.id and x.expire_le > clock_timestamp())
   for update;
  if not found then
    return exists(select 1 from public.courriels_sortants c
                   where c.id = identifiant and c.annule_le is null and c.expire_le > now());
  end if;
  insert into public.courriels_sortants(id, contenu, expire_le)
  values (identifiant, chiffre, expiration)
  on conflict (id) do nothing;
  delete from public.livraisons_acces_actes where id = identifiant;
  return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 5. L'empreinte et les acces partent avec la cle de l'acte
-- ---------------------------------------------------------------------------
--
-- La fin de conservation efface la cle (`expirer_archives_signature`, 0058).
-- Le declencheur attache la regle a la donnee plutot qu'a cette fonction :
-- quel que soit le chemin qui efface une cle, l'empreinte de l'adresse et les
-- acces ouverts ne lui survivent pas.

create function public.oublier_garant_acte() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.empreintes_garants where acte_id = new.id;
  delete from public.acces_actes where acte_id = new.id;
  return new;
end;$$;

create trigger acte_sans_cle after update of cle_scellee on public.actes_signature
  for each row when (new.cle_scellee is null) execute function public.oublier_garant_acte();

-- ---------------------------------------------------------------------------
-- 6. Le debit de la page « Retrouver mon acte »
-- ---------------------------------------------------------------------------
--
-- Meme fonction qu'en 0063, deux sujets de plus : cinq demandes par quart
-- d'heure et par adresse IP bornent les essais, trois par heure et par adresse
-- saisie bornent l'insistance sur une meme personne. Aucune fenetre ne depasse
-- l'heure : les empreintes de debit sont effacees au bout d'une heure (0087),
-- et la politique de confidentialite le dit. Le plafond a la journee, lui, est
-- tenu par `ouvrir_acces_acte`.

create or replace function public.consommer_debit(le_sujet text, l_empreinte text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  plafond  integer;
  duree    interval;
  la_cle   text;
  debut    timestamptz;
  atteint  integer;
begin
  -- Les plafonds vivent ici, hors de portee de l'appelant.
  case le_sujet
    when 'remise_ip' then plafond := 30; duree := interval '15 minutes';
    when 'remise_global' then plafond := 300; duree := interval '15 minutes';
    when 'depot_dossier' then plafond := 20; duree := interval '15 minutes';
    when 'depot_ip' then plafond := 60; duree := interval '15 minutes';
    when 'depot_global' then plafond := 300; duree := interval '15 minutes';
    -- Le formulaire agence : du bruit ordinaire, rien de sensible derriere.
    when 'demande_agence' then
      plafond := 5;  duree := interval '10 minutes';

    -- Les points qui envoient un e-mail a une adresse choisie par l'appelant.
    when 'lien_locataire' then
      plafond := 3;  duree := interval '15 minutes';
    when 'lien_garant' then
      plafond := 3;  duree := interval '15 minutes';

    -- L'acces durable a l'acte : par adresse IP, puis par adresse saisie.
    when 'acces_acte_ip' then
      plafond := 5;  duree := interval '15 minutes';
    when 'acces_acte' then
      plafond := 3;  duree := interval '1 hour';

    -- La connexion agence en fait partie, avec un plafond un peu plus large :
    -- un bureau derriere une seule adresse IP publique compte pour un, et
    -- plusieurs collaborateurs peuvent se connecter dans la meme heure.
    when 'connexion_agence' then
      plafond := 10; duree := interval '15 minutes';

    -- `ouvrir_dossier` est accessible en `anon` par construction : le locataire
    -- arrive avant d'avoir un jeton. Sans limite, on remplit la table.
    when 'ouverture_dossier' then
      plafond := 10; duree := interval '1 hour';

    else
      raise exception 'Sujet de limitation inconnu : %', le_sujet
        using errcode = 'check_violation';
  end case;

  -- Une empreinte, pas une adresse. Le refus est net : une valeur qui n'a pas
  -- cette forme signale un appelant qui a saute le calcul, donc une limite qui
  -- ne limiterait rien.
  if l_empreinte is null or l_empreinte !~ '^[0-9a-f]{64}$' then
    raise exception 'Empreinte attendue en sha256 hexadecimal.'
      using errcode = 'check_violation';
  end if;

  la_cle := le_sujet || ':' || l_empreinte;
  debut  := date_bin(duree, now(), timestamptz 'epoch');

  -- Les seaux passes de cette cle ne servent plus a rien. Les effacer ici borne
  -- la table a une ligne par cle vivante, sans tache de fond a surveiller.
  delete from public.debits d where d.cle = la_cle and d.fenetre < debut;

  insert into public.debits (cle, fenetre, compte)
  values (la_cle, debut, 1)
  on conflict (cle, fenetre) do update set compte = debits.compte + 1
  returning compte into atteint;

  return atteint <= plafond;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Les droits, explicites
-- ---------------------------------------------------------------------------

revoke all on function
  public.acces_acte_courant(),
  public.actes_de_mon_acces(),
  public.fermer_mon_acces_acte(),
  public.actes_a_indexer(text),
  public.indexer_garant_acte(uuid, text),
  public.ouvrir_acces_acte(text[], text),
  public.acces_actes_a_livrer(uuid),
  public.mettre_acces_acte_en_file(uuid, text),
  public.oublier_garant_acte()
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

-- Le porteur d'un acces : ses actes, leurs fichiers, leurs baux, et la sortie.
grant execute on function
  public.actes_de_mon_acces(),
  public.fermer_mon_acces_acte(),
  public.lire_acte_signature(uuid),
  public.journaliser_lecture_acte(uuid),
  public.lire_bail_remis(uuid),
  public.baux_de_l_acte(uuid),
  public.journaliser_ouverture_bail(uuid)
  to porteur_acte;

grant execute on function
  public.actes_a_indexer(text),
  public.indexer_garant_acte(uuid, text),
  public.ouvrir_acces_acte(text[], text),
  public.acces_actes_a_livrer(uuid),
  public.mettre_acces_acte_en_file(uuid, text)
  to serveur;

-- ---------------------------------------------------------------------------
-- 8. L'empreinte du schema surveille aussi le nouveau role
-- ---------------------------------------------------------------------------
--
-- Meme fonction qu'en 0063, un role de plus dans la liste des roles suivis.

create or replace function public.empreinte_schema()
returns jsonb language sql stable security definer set search_path='' as $empreinte$
with objets as (
 select n.nspname,c.* from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in ('r','p','v','m','S')
 and not exists(select 1 from pg_depend d where d.objid=c.oid and d.classid='pg_class'::regclass and d.deptype='e')
), fonctions as (
 select n.nspname,p.* from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prokind in ('f','p')
 and not exists(select 1 from pg_depend d where d.objid=p.oid and d.classid='pg_proc'::regclass and d.deptype='e')
)
, catalogue as (select jsonb_build_object(
 'tables',(select jsonb_agg(to_jsonb(t) order by t.nom) from (select relname as nom,relkind,relrowsecurity,relforcerowsecurity,pg_get_userbyid(relowner) as proprietaire,(select jsonb_agg(a::text order by a::text) from unnest(relacl) a) as droits from objets) t),
 'colonnes',(select jsonb_agg(to_jsonb(t) order by t.table_nom,t.nom) from (select c.relname as table_nom,a.attname as nom,format_type(a.atttypid,a.atttypmod) as type,a.attnotnull,a.attidentity,a.attgenerated,(select jsonb_agg(x::text order by x::text) from unnest(a.attacl) x) as droits,pg_get_expr(d.adbin,d.adrelid) as defaut from objets c join pg_attribute a on a.attrelid=c.oid left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum where a.attnum>0 and not a.attisdropped and c.relkind<>'S') t),
 'contraintes',(select jsonb_agg(to_jsonb(t) order by t.table_nom,t.nom) from (select c.relname as table_nom,k.conname as nom,pg_get_constraintdef(k.oid) as definition from objets c join pg_constraint k on k.conrelid=c.oid) t),
 'fonctions',(select jsonb_agg(to_jsonb(t) order by t.nom,t.arguments) from (select proname as nom,pg_get_function_identity_arguments(oid) as arguments,pg_get_userbyid(proowner) as proprietaire,(select jsonb_agg(a::text order by a::text) from unnest(proacl) a) as droits,pg_get_functiondef(oid) as definition from fonctions) t),
 'politiques',(select jsonb_agg(to_jsonb(t) order by schemaname,tablename,policyname) from (select schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check from pg_policies where schemaname='public' or (schemaname='storage' and tablename='objects' )) t),
 'declencheurs',(select jsonb_agg(to_jsonb(t) order by t.table_nom,t.nom) from (select c.relname as table_nom,t.tgname as nom,t.tgenabled,pg_get_triggerdef(t.oid) as definition from objets c join pg_trigger t on t.tgrelid=c.oid where not t.tgisinternal) t),
 'roles',(select jsonb_agg(to_jsonb(t) order by rolname) from (select rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolreplication,rolbypassrls from pg_roles where rolname in ('anon','authenticated','porteur_lien','serveur','depot_piece','archive_signature','porteur_acte')) t),
 'indexes',(select jsonb_agg(to_jsonb(t) order by tablename,indexname) from (select tablename,indexname,indexdef from pg_indexes where schemaname='public') t),
 'adhesions',(select jsonb_agg(to_jsonb(t) order by role_nom,membre) from (select r.rolname as role_nom,m.rolname as membre,a.admin_option,a.inherit_option,a.set_option from pg_auth_members a join pg_roles r on r.oid=a.roleid join pg_roles m on m.oid=a.member) t),
 'stockage',(select jsonb_agg(to_jsonb(t) order by t.nom) from (select c.relname as nom,c.relrowsecurity,c.relforcerowsecurity,(select jsonb_agg(a::text order by a::text) from unnest(c.relacl) a) as droits,(select jsonb_agg(to_jsonb(x) order by x.nom) from (select a.attname as nom,(select jsonb_agg(z::text order by z::text) from unnest(a.attacl) z) as droits from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) x) as colonnes from pg_class c where c.oid='storage.objects'::regclass) t),
 'bucket',(select jsonb_agg(to_jsonb(t) order by id) from (select id,public from storage.buckets where id in ('pieces','actes','exports-droits')) t),
 'schema',(select jsonb_agg(to_jsonb(t) order by nspname) from (select nspname,pg_get_userbyid(nspowner) as proprietaire,(select jsonb_agg(a::text order by a::text) from unnest(nspacl) a) as droits,(select jsonb_agg(to_jsonb(x) order by x.proprietaire,x.espace,x.objet) from (select pg_get_userbyid(d.defaclrole) as proprietaire,d.defaclnamespace::regnamespace::text as espace,d.defaclobjtype as objet,(select jsonb_agg(z::text order by z::text) from unnest(d.defaclacl) z) as droits from pg_default_acl d where d.defaclnamespace=0 or d.defaclnamespace=pg_namespace.oid) x) as droits_futurs from pg_namespace where nspname='public') t)
) as donnees)
select jsonb_build_object('version',1,'empreintes',
 (select jsonb_object_agg(cle,encode(sha256(convert_to(valeur::text,'UTF8')),'hex'))
 from catalogue cross join lateral jsonb_each(donnees) as e(cle,valeur)));

$empreinte$;

notify pgrst,'reload schema';
