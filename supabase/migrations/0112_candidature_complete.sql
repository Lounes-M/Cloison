-- La candidature complete : le dossier du locataire, et la garantie d'organisme.
--
-- Cloison ne recoit que la partie du dossier qui concerne le garant, et
-- seulement les candidats qui ont un garant physique. Le dossier propre au
-- locataire arrivait a l'agence par un autre canal, et un candidat couvert par
-- un organisme (Visale, par exemple) n'apparaissait nulle part.
--
-- Cette migration ajoute deux faits, que le locataire donne lui-meme :
--
--   1. `liens_dossierfacile` : le lien de partage de son DossierFacile, le
--      service de l'Etat ou vit son propre dossier. Cloison ne stocke aucune
--      piece du locataire : il garde le lien, scelle par l'application avec la
--      cle maitresse avant d'atteindre la base (meme partage que les pieces et
--      que les identifiants Apimo : le chiffre ici, la cle ailleurs). La base
--      ne lit jamais le lien ; elle sait seulement s'il mene au dossier
--      complet ou a sa synthese sans pieces, et combien de fois l'agence l'a
--      ouvert ;
--   2. `garanties_declarees` : le locataire sans garant physique declare la
--      garantie d'un organisme. C'est une declaration, rien de plus : aucune
--      piece, aucun numero, aucun acte. L'agence la verifie aupres de
--      l'organisme, hors de Cloison.
--
-- Les deux ne vivent que tant que le dossier est en cours aupres de la meme
-- agence : une signature, un refus, une cloture ou un changement d'agence les
-- effacent, dans la transaction qui change le dossier. Designer un garant
-- efface la declaration : un dossier a un garant, ou une garantie declaree,
-- jamais les deux.
--
-- Un dossier a garantie declaree n'attend plus rien de son locataire : il
-- sort des relances (0089) et des dossiers bloques du tableau de bord (0099).
--
-- La mesure du parcours (0109) compte deux etapes de plus, toujours sans
-- donnee de dossier.
--
-- Aucun role ne lit ces tables. Tout passe par des fonctions.

-- ---------------------------------------------------------------------------
-- 1. Les tables
-- ---------------------------------------------------------------------------

create table public.liens_dossierfacile (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  -- Le lien, scelle par l'application : du base64, que la base ne sait pas lire.
  -- Les bornes s'ecrivent sans BETWEEN : place en tete d'un AND, PostgreSQL le
  -- range autrement quand il relit sa propre definition, et la contrainte
  -- restauree d'une sauvegarde ne serait plus celle de la source.
  scelle text not null check (char_length(scelle) >= 60
                              and char_length(scelle) <= 600
                              and scelle ~ '^[A-Za-z0-9+/]+={0,2}$'),
  -- Ce que le lien montre : le dossier avec ses pieces, ou sa synthese sans
  -- pieces. C'est le locataire qui choisit, en choisissant son lien.
  sorte text not null check (sorte in ('complet', 'synthese')),
  partage_le timestamptz not null default clock_timestamp(),
  -- Les ouvertures par l'agence, que le locataire lit de son cote.
  ouvertures integer not null default 0 check (ouvertures between 0 and 100000),
  ouvert_le timestamptz,
  constraint liens_dossierfacile_ouverture check ((ouvertures = 0) = (ouvert_le is null))
);

create table public.garanties_declarees (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  organisme text not null check (organisme in ('visale', 'autre')),
  -- Le nom de l'organisme, quand ce n'est pas Visale. Rien d'autre.
  nom text check (nom is null or (nom = btrim(nom) and char_length(nom) between 2 and 60
                                  and nom !~ '[[:cntrl:]]')),
  declaree_le timestamptz not null default clock_timestamp(),
  constraint garanties_declarees_nom check ((organisme = 'autre') = (nom is not null))
);

alter table public.liens_dossierfacile enable row level security;
alter table public.garanties_declarees enable row level security;
revoke all on public.liens_dossierfacile, public.garanties_declarees
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

comment on table public.liens_dossierfacile is
  'Le lien de partage DossierFacile du locataire, scelle par l''application, tant que le dossier est en cours. Aucune piece du locataire. Aucun role ne lit la table.';
comment on table public.garanties_declarees is
  'La garantie d''organisme que declare un locataire sans garant physique, tant que le dossier est ouvert. Une declaration, sans piece ni numero. Aucun role ne lit la table.';

-- ---------------------------------------------------------------------------
-- 2. Quand le locataire peut partager, et quand il peut declarer
-- ---------------------------------------------------------------------------

-- Le lien se partage avec une agence, pas dans le vide : le dossier est reel,
-- suivi par une agence verifiee, en cours et dans les temps. Le dossier d'un
-- second garant (0067) n'a pas de locataire a lui : celui du principal.
create function public.dossierfacile_partageable(le_dossier uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.dossiers d
      join public.agences a on a.id = d.agence_id
     where d.id = le_dossier and a.statut = 'verifiee' and not d.demonstration
       and d.dossier_principal is null and d.expire_le > now()
       and d.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant', 'transmis'));
$$;

-- La garantie se declare a la place du garant, pas a cote : aucun garant
-- designe, donc un dossier encore `ouvert`. Pas dans une colocation (0092) :
-- sa solvabilite se juge sur les garants de ses dossiers.
create function public.garantie_declarable(le_dossier uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.dossiers d
      join public.agences a on a.id = d.agence_id
     where d.id = le_dossier and a.statut = 'verifiee' and not d.demonstration
       and d.dossier_principal is null and d.colocation_id is null and d.expire_le > now()
       and d.statut = 'ouvert' and d.email_garant is null);
$$;

-- Partager, declarer et retirer sont une activite du dossier (0052, 0089) :
-- les relances repartent de la, et un rappel encore en file est obsolete.
-- L'ouverture du lien par l'agence n'en est pas une, comme toute consultation.
create function public.candidature_modifiee(le_dossier uuid) returns void
language sql security definer set search_path = '' as $$
  update public.dossiers
     set activite_rappel_le = clock_timestamp(), revision_rappel = gen_random_uuid()
   where id = le_dossier;
$$;

-- ---------------------------------------------------------------------------
-- 3. Le locataire
-- ---------------------------------------------------------------------------

-- Ce que le locataire lit de sa candidature : ce qu'il a donne, ce qu'il peut
-- encore donner, et combien de fois l'agence a ouvert son lien. Jamais le lien.
create function public.ma_candidature() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'partageable', public.dossierfacile_partageable(d.id),
    'declarable', public.garantie_declarable(d.id),
    'dossierfacile', (
      select jsonb_build_object('sorte', l.sorte, 'partage_le', l.partage_le,
               'ouvertures', l.ouvertures, 'ouvert_le', l.ouvert_le)
        from public.liens_dossierfacile l where l.dossier_id = d.id),
    'garantie', (
      select jsonb_build_object('organisme', g.organisme, 'nom', g.nom,
               'declaree_le', g.declaree_le)
        from public.garanties_declarees g where g.dossier_id = d.id))
    from public.dossiers d
   where public.partie_courante() = 'locataire' and d.id = public.dossier_courant()
     and d.expire_le > now();
$$;

-- Le locataire partage son lien, ou le remplace : un seul lien par dossier,
-- et un lien neuf n'a encore ete ouvert par personne. Le verrou sur le dossier
-- met en file une decision ou une cloture qui arriverait au meme instant.
create function public.partager_mon_dossierfacile(le_scelle text, la_sorte text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare le_dossier uuid;
begin
  if public.partie_courante() is distinct from 'locataire' then return false; end if;
  le_dossier := public.dossier_courant();
  if le_dossier is null or le_scelle is null or la_sorte is null
     or char_length(le_scelle) not between 60 and 600
     or le_scelle !~ '^[A-Za-z0-9+/]+={0,2}$'
     or la_sorte not in ('complet', 'synthese') then
    return false;
  end if;
  perform 1 from public.dossiers d where d.id = le_dossier for update;
  if not public.dossierfacile_partageable(le_dossier) then return false; end if;
  insert into public.liens_dossierfacile(dossier_id, scelle, sorte)
  values (le_dossier, le_scelle, la_sorte)
  on conflict (dossier_id) do update
    set scelle = excluded.scelle, sorte = excluded.sorte, partage_le = clock_timestamp(),
        ouvertures = 0, ouvert_le = null;
  perform public.candidature_modifiee(le_dossier);
  return true;
end;$$;

-- Le locataire retire son lien quand il veut, tant que son acces vaut : ce
-- qu'il a donne, il le reprend, ou qu'en soit le dossier.
create function public.retirer_mon_dossierfacile() returns boolean
language plpgsql security definer set search_path = '' as $$
declare le_dossier uuid;
begin
  if public.partie_courante() is distinct from 'locataire' then return false; end if;
  le_dossier := public.dossier_courant();
  delete from public.liens_dossierfacile where dossier_id = le_dossier;
  if not found then return false; end if;
  perform public.candidature_modifiee(le_dossier);
  return true;
end;$$;

-- Le locataire declare la garantie d'un organisme, ou corrige sa declaration.
-- Visale se nomme toute seule ; un autre organisme se nomme en deux a soixante
-- caracteres, sans retour a la ligne ni caractere de controle.
create function public.declarer_ma_garantie(l_organisme text, le_nom text default null)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  le_dossier uuid;
  propre text := nullif(btrim(coalesce(le_nom, '')), '');
begin
  if public.partie_courante() is distinct from 'locataire' then return false; end if;
  le_dossier := public.dossier_courant();
  if le_dossier is null or l_organisme is null or l_organisme not in ('visale', 'autre') then
    return false;
  end if;
  if l_organisme = 'visale' then
    propre := null;
  elsif propre is null or char_length(propre) not between 2 and 60
        or propre ~ '[[:cntrl:]]' then
    return false;
  end if;
  perform 1 from public.dossiers d where d.id = le_dossier for update;
  if not public.garantie_declarable(le_dossier) then return false; end if;
  insert into public.garanties_declarees(dossier_id, organisme, nom)
  values (le_dossier, l_organisme, propre)
  on conflict (dossier_id) do update
    set organisme = excluded.organisme, nom = excluded.nom, declaree_le = clock_timestamp();
  perform public.candidature_modifiee(le_dossier);
  return true;
end;$$;

create function public.retirer_ma_garantie() returns boolean
language plpgsql security definer set search_path = '' as $$
declare le_dossier uuid;
begin
  if public.partie_courante() is distinct from 'locataire' then return false; end if;
  le_dossier := public.dossier_courant();
  delete from public.garanties_declarees where dossier_id = le_dossier;
  if not found then return false; end if;
  perform public.candidature_modifiee(le_dossier);
  return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 4. L'agence
-- ---------------------------------------------------------------------------

-- Ce que l'agence lit des candidatures de ses dossiers, deux cents au plus
-- (la page d'un logement en compare autant) : la garantie declaree, et
-- l'existence d'un lien DossierFacile. Jamais le lien : il ne sort que par
-- `ouvrir_dossierfacile`. Une ligne par dossier qui a l'un ou l'autre.
create function public.candidatures_des_dossiers(les_dossiers uuid[])
returns table(dossier_id uuid, organisme text, nom text, declaree_le timestamptz,
  sorte text, partage_le timestamptz, ouvertures integer, ouvert_le timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.id, g.organisme, g.nom, g.declaree_le, l.sorte, l.partage_le, l.ouvertures, l.ouvert_le
    from public.dossiers d
    left join public.garanties_declarees g on g.dossier_id = d.id
    left join public.liens_dossierfacile l on l.dossier_id = d.id
   where cardinality(les_dossiers) between 1 and 200 and d.id = any(les_dossiers)
     and d.agence_id = public.agence_courante() and not d.demonstration
     and d.expire_le > now()
     and d.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant', 'transmis')
     and (g.dossier_id is not null or l.dossier_id is not null)
   order by d.id;
$$;

-- Les dossiers de l'agence dont le locataire a declare une garantie : cinq
-- cents identifiants au plus, que l'agence voit deja. Le tableau de bord les
-- retire des dossiers « sans garant » et « sans nouvelles » : ils n'attendent
-- ni l'un ni l'autre.
create function public.dossiers_a_garantie_declaree() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select d.id
    from public.garanties_declarees g
    join public.dossiers d on d.id = g.dossier_id
   where d.agence_id = public.agence_courante() and not d.demonstration
     and d.expire_le > now() and d.statut = 'ouvert'
   order by g.declaree_le desc, d.id
   limit 500;
$$;

-- L'agence ouvre le lien : la fonction rend le scelle, que seule
-- l'application sait ouvrir, et compte l'ouverture dans la meme transaction.
-- Rien pour un dossier d'une autre agence, echu, ou qui n'est plus en cours.
create function public.ouvrir_dossierfacile(le_dossier uuid) returns text
language sql security definer set search_path = '' as $$
  update public.liens_dossierfacile l
     set ouvertures = least(l.ouvertures + 1, 100000), ouvert_le = clock_timestamp()
    from public.dossiers d
   where l.dossier_id = le_dossier and d.id = l.dossier_id
     and d.agence_id = public.agence_courante() and not d.demonstration
     and d.expire_le > now()
     and d.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant', 'transmis')
  returning l.scelle;
$$;

-- ---------------------------------------------------------------------------
-- 5. Ce qui efface le lien et la declaration
-- ---------------------------------------------------------------------------

-- Le dossier n'est plus en cours (signe, refuse, clos), ou il change d'agence :
-- le lien et la declaration partent, dans la transaction qui change le
-- dossier. Un garant designe, ou un dossier qui quitte `ouvert`, efface la
-- declaration seule. La purge, elle, emporte tout par la cle etrangere.
create function public.nettoyer_candidature() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (old.agence_id is not null and new.agence_id is distinct from old.agence_id)
     or new.statut not in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant', 'transmis')
  then
    delete from public.liens_dossierfacile where dossier_id = new.id;
    delete from public.garanties_declarees where dossier_id = new.id;
  elsif new.email_garant is not null or new.statut <> 'ouvert' then
    delete from public.garanties_declarees where dossier_id = new.id;
  end if;
  return null;
end;$$;

-- Une condition plutot qu'une liste de colonnes : un declencheur anterieur
-- peut changer le statut sans que la requete le nomme.
create trigger candidature_nettoyee after update on public.dossiers
  for each row
  when (old.statut is distinct from new.statut
        or old.agence_id is distinct from new.agence_id
        or old.email_garant is distinct from new.email_garant)
  execute function public.nettoyer_candidature();

-- ---------------------------------------------------------------------------
-- 6. Les relances et le tableau de bord
-- ---------------------------------------------------------------------------

-- Meme fonction qu'en 0089, une ligne de plus : une garantie declaree, et le
-- dossier n'attend plus rien de son locataire. Ni reglement (le lien du garant
-- n'a pas a partir), ni designation, ni loyer (aucun ratio a calculer).
create or replace function public.motif_relance_locataire(le_dossier uuid)
returns text language sql stable security definer set search_path='' as $$
 select case
  when d.demonstration or d.dossier_principal is not null or d.expire_le<=clock_timestamp() then null
  when exists(select 1 from public.garanties_declarees g where g.dossier_id=d.id) then null
  when d.statut in ('ouvert','depot_en_cours') and public.dossier_a_regler(d.id) then 'paiement'
  when d.statut in ('ouvert','depot_en_cours') and d.email_garant is null then 'garant'
  when d.statut in ('ouvert','depot_en_cours','complet') and d.loyer_cents is null then 'loyer'
 end
 from public.dossiers d where d.id=le_dossier;
$$;

-- Meme fonction qu'en 0099, une condition de plus : un dossier a garantie
-- declaree n'est bloque par personne. Il attend la decision de l'agence, qui
-- se prend hors de Cloison.
create or replace function public.blocages_agence(l_agence uuid)
returns table(id uuid, reference text, statut text, motif text, attend text,
  depuis timestamptz, echeance_proche boolean)
language sql stable security definer set search_path='' as $$
  with motifs as (
    select d.id, d.reference, d.statut, d.activite_rappel_le, d.expire_le,
      case
        when exists(select 1 from public.complements_documentaires c
                     where c.dossier_id = d.id and c.etat = 'fourni')
          then 'remplacement_a_examiner'
        when d.statut in ('ouvert', 'depot_en_cours') then case
          when public.dossier_a_regler(d.id) then 'paiement'
          when d.email_garant is null then 'garant_non_designe'
          when d.loyer_cents is null then 'loyer_non_declare'
          when exists(
            select 1 from public.rappels_dossiers r
             where r.dossier_id = d.id and r.nature = 'depot'
               and r.cree_le > coalesce(d.relances_depuis, '-infinity')
               and exists(select 1 from public.courriels_sortants c where c.rappel_id = r.id)
            having count(*) >= 3 and d.activite_rappel_le <= max(r.cree_le))
            then 'relances_epuisees'
          when exists(select 1 from public.complements_documentaires c
                       where c.dossier_id = d.id and c.etat = 'demande')
            then 'complement_attendu'
          else 'depot_inacheve' end
        when d.statut = 'complet' and d.loyer_cents is null then 'loyer_non_declare'
        when d.statut in ('complet', 'garant_insuffisant') then 'decision_attendue'
        when d.statut = 'transmis' then 'signature_attendue'
      end as motif
      from public.dossiers d
     where l_agence is not null and d.agence_id = l_agence
       and not d.demonstration and d.dossier_principal is null
       and d.expire_le > clock_timestamp()
       and d.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant', 'transmis')
       and not exists(select 1 from public.garanties_declarees g where g.dossier_id = d.id)
  ), parties as (
    select m.*,
      case
        when m.motif in ('remplacement_a_examiner', 'decision_attendue') then 'agence'
        when m.motif in ('paiement', 'garant_non_designe', 'loyer_non_declare') then 'locataire'
        when m.motif = 'signature_attendue' then 'signataires'
        else 'garant' end as attend
      from motifs m
  )
  select p.id, p.reference, p.statut, p.motif, p.attend, p.activite_rappel_le,
    p.expire_le <= clock_timestamp() + interval '7 days'
    from parties p
   where p.motif = 'relances_epuisees'
      or p.activite_rappel_le
         <= clock_timestamp() - make_interval(days => public.seuil_blocage(p.attend));
$$;

-- ---------------------------------------------------------------------------
-- 7. La mesure du parcours
-- ---------------------------------------------------------------------------

-- Deux etapes de plus au journal de la 0109 : la garantie declaree, et le
-- dossier du locataire partage. La premiere fois compte, comme pour les
-- autres. Sans detail : ni l'organisme, ni la sorte du lien.
alter table public.journal_parcours drop constraint journal_parcours_etape_check;
alter table public.journal_parcours add constraint journal_parcours_etape_check
  check (etape in (
    'cree', 'rattache', 'garant_designe', 'paye', 'premier_depot', 'complet',
    'garant_insuffisant', 'complement_demande', 'pris', 'refuse', 'clos',
    'acte_prepare', 'acte_refuse', 'acte_valide', 'acte_signe', 'acte_regle', 'purge',
    'garantie_declaree', 'dossier_locataire_partage'
  ));

-- L'etape s'ecrit avec la ligne qui nait, quel que soit le chemin. Un
-- remplacement ne cree pas de ligne : il ne compte pas deux fois.
create function public.suivre_parcours_candidature() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.inscrire_etape_parcours(new.dossier_id,
    case tg_table_name when 'garanties_declarees' then 'garantie_declaree'
                       else 'dossier_locataire_partage' end);
  return new;
end;$$;
create trigger parcours_garantie_declaree after insert on public.garanties_declarees
  for each row execute function public.suivre_parcours_candidature();
create trigger parcours_dossier_locataire after insert on public.liens_dossierfacile
  for each row execute function public.suivre_parcours_candidature();

-- Memes regroupements qu'en 0109, deux compteurs de plus, a la suite des
-- compteurs existants. Le type rendu change : la fonction est recreee. Les
-- deux lectures de l'exploitant la lisent par nom de colonne et n'ont pas a
-- changer ; le code deja deploye ignore les deux colonnes qu'il ne connait pas.
drop function public.pilote_regroupements(integer);
create function public.pilote_regroupements(les_semaines integer)
returns table (
  regroupement text, semaine date, agence_id uuid, agence text,
  crees integer, origine_agence integer, origine_candidature integer, origine_fiche integer,
  origine_domaine integer,
  garants_designes integer, payes integer, premiers_depots integer, complets integer,
  garants_insuffisants integer, complements integer, pris integer, refuses integer,
  clos integer, actes_prepares integer, actes_refuses integer, actes_valides integer,
  actes_signes integer, actes_regles integer, purges_sans_issue integer, en_cours integer,
  garanties_declarees integer, dossiers_locataire_partages integer,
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
      min(j.heure) filter (where j.etape = 'purge') as purge,
      min(j.heure) filter (where j.etape = 'garantie_declaree') as garantie_declaree,
      min(j.heure) filter (where j.etape = 'dossier_locataire_partage') as dossier_locataire_partage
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
    count(d.garantie_declaree)::integer,
    count(d.dossier_locataire_partage)::integer,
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

-- ---------------------------------------------------------------------------
-- 8. Les droits, explicites
-- ---------------------------------------------------------------------------

revoke all on function
  public.dossierfacile_partageable(uuid),
  public.garantie_declarable(uuid),
  public.candidature_modifiee(uuid),
  public.ma_candidature(),
  public.partager_mon_dossierfacile(text, text),
  public.retirer_mon_dossierfacile(),
  public.declarer_ma_garantie(text, text),
  public.retirer_ma_garantie(),
  public.candidatures_des_dossiers(uuid[]),
  public.dossiers_a_garantie_declaree(),
  public.ouvrir_dossierfacile(uuid),
  public.nettoyer_candidature(),
  public.suivre_parcours_candidature(),
  public.pilote_regroupements(integer)
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

grant execute on function
  public.ma_candidature(),
  public.partager_mon_dossierfacile(text, text),
  public.retirer_mon_dossierfacile(),
  public.declarer_ma_garantie(text, text),
  public.retirer_ma_garantie()
  to porteur_lien;

grant execute on function
  public.candidatures_des_dossiers(uuid[]),
  public.dossiers_a_garantie_declaree(),
  public.ouvrir_dossierfacile(uuid)
  to authenticated;

notify pgrst, 'reload schema';
