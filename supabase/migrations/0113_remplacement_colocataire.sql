-- Le remplacement d'un colocataire apres la signature.
--
-- Une colocation signee etait une colocation fermee : « on n'y ajoute plus »
-- (0092), et le depart d'un colocataire restait hors de Cloison (ADR 0020,
-- « Limites »). C'est pourtant l'evenement courant d'une colocation, et chaque
-- entrant demande un nouvel acte de cautionnement.
--
-- Cette migration donne a l'agence de quoi le suivre :
--
--   1. le depart se note par colocataire, sur ses actes signes. Deux natures
--      de plus dans `evenements_cautionnement` (0111) : `conge`, la date
--      d'effet du conge du colocataire que l'acte designe, et `remplacement`,
--      le jour ou un nouveau colocataire figure au bail. Un colocataire a deux
--      garants a deux actes : les deux sont notes ensemble, ou aucun ;
--   2. la fin de la solidarite se calcule en base (VI de l'article 8-1 de la
--      loi du 6 juillet 1989, que l'acte reproduit) : a la date d'effet du
--      conge quand un nouveau colocataire figure au bail, et au plus tard six
--      mois apres. Elle devient une fin du cautionnement dans le registre ;
--   3. le remplacant entre dans la colocation signee : un dossier de l'agence,
--      apparie au dossier du colocataire sorti, dans la limite du nombre de
--      colocataires que celui-ci couvrait. Tout autre ajout reste refuse ;
--   4. les comptes de colocataires ne comptent plus celui dont le depart est
--      note, et comptent ceux dont le dossier signe a deja ete purge de son
--      coffre : sans cela, le remplacant serait seul dans son bail.
--
-- Les tables du registre ne sont toujours lues par aucun role, et la nouvelle
-- table non plus. Tout passe par des fonctions.

-- ---------------------------------------------------------------------------
-- 1. Deux natures de plus : le conge, et l'arrivee du remplacant au bail
-- ---------------------------------------------------------------------------

alter table public.evenements_cautionnement
  drop constraint evenements_cautionnement_nature_check;
alter table public.evenements_cautionnement
  add constraint evenements_cautionnement_nature_check
  check (nature in ('resiliation', 'fin_bail', 'conge', 'remplacement'));
comment on table public.evenements_cautionnement is
  'Ce que l''agence note sur un cautionnement signe : resiliation recue du garant, fin du bail, conge du colocataire que l''acte designe, arrivee d''un nouveau colocataire au bail. Aucun role ne lit la table.';

-- ---------------------------------------------------------------------------
-- 2. La fin de la solidarite, et ce qu'elle fait de la ligne du registre
-- ---------------------------------------------------------------------------

-- La fin de la solidarite d'un colocataire sortant et de sa caution : a la
-- date d'effet du conge quand un nouveau colocataire figure au bail, et au
-- plus tard six mois apres cette date. Sans remplacant note, la date rendue
-- est ce « plus tard ». Le delai se compte de quantieme a quantieme : un conge
-- a effet du 31 aout s'eteint le dernier jour de fevrier.
create function public.fin_de_solidarite(le_conge date, le_remplacement date) returns date
language sql immutable set search_path = '' as $$
  select case
    when le_conge is null then null
    when le_remplacement is null then (le_conge + interval '6 months')::date
    else least(greatest(le_conge, le_remplacement), (le_conge + interval '6 months')::date)
  end;
$$;

-- Reprend la 0111 et y ajoute la fin de la solidarite : un conge en vigueur
-- est une fin de plus, a cote de l'echeance, de la resiliation et de la fin
-- du bail. La plus proche l'emporte, comme avant.
create or replace function public.situation_cautionnement(l_acte uuid)
returns table (fin_le date, motif text, etat text)
language sql stable security definer set search_path = '' as $$
  with jour as (select (now() at time zone 'Europe/Paris')::date as j),
  fins as (
    select c.jusqu_au as le, 'echeance'::text as motif, 3 as rang
      from public.cautionnements c
     where c.acte_id = l_acte and c.jusqu_au is not null
    union all
    select e.effet_le, e.nature, case e.nature when 'fin_bail' then 0 else 2 end
      from public.evenements_cautionnement e
     where e.acte_id = l_acte and e.annule_le is null
       and e.nature in ('resiliation', 'fin_bail')
    union all
    select public.fin_de_solidarite(g.effet_le, r.effet_le), 'fin_solidarite', 1
      from public.evenements_cautionnement g
      left join public.evenements_cautionnement r
        on r.acte_id = g.acte_id and r.nature = 'remplacement' and r.annule_le is null
     where g.acte_id = l_acte and g.nature = 'conge' and g.annule_le is null
  ),
  premiere as (select f.le, f.motif from fins f order by f.le, f.rang limit 1)
  select p.le, p.motif,
         case when p.le is null then 'en_cours'
              when p.le < j.j then 'termine'
              when p.le <= j.j + 90 then 'fin_proche'
              else 'en_cours' end
    from jour j left join premiere p on true;
$$;

-- Le conge et l'arrivee du remplacant se notent par colocataire, sur tous ses
-- actes a la fois (section 5) : ils ne s'annulent pas acte par acte, ce qui
-- laisserait les deux garants d'un meme colocataire en desaccord.
create or replace function public.annuler_evenement_cautionnement(l_evenement uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare e public.evenements_cautionnement;
begin
  select x.* into e from public.evenements_cautionnement x
    join public.cautionnements c on c.acte_id = x.acte_id
   where x.id = l_evenement and x.annule_le is null
     and x.nature in ('resiliation', 'fin_bail')
     and c.agence_id = public.agence_courante()
   for update of x;
  if not found or not public.acte_signature_accessible(e.acte_id) then return false; end if;
  update public.evenements_cautionnement
     set annule_le = clock_timestamp(), annule_par = auth.uid()
   where id = l_evenement;
  return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 3. Le colocataire sorti, et le dossier ouvert a sa suite
-- ---------------------------------------------------------------------------

create table public.remplacements_colocataire (
  -- Le dossier du remplacant.
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  -- Le dossier signe du colocataire qu'il remplace, dans la meme colocation.
  sortant uuid not null references public.dossiers(id) on delete cascade,
  cree_le timestamptz not null default clock_timestamp(),
  constraint remplacements_colocataire_pas_soi_meme check (dossier_id <> sortant)
);
create index remplacements_colocataire_sortant on public.remplacements_colocataire (sortant);
alter table public.remplacements_colocataire enable row level security;
revoke all on public.remplacements_colocataire
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;
comment on table public.remplacements_colocataire is
  'Le dossier ouvert pour remplacer un colocataire sorti d''une colocation signee, et le dossier de celui qu''il remplace. Aucune donnee de candidat. Aucun role ne lit la table.';

-- Les actes archives d'un colocataire : celui de son dossier, et celui du
-- dossier de son second garant (0067). Un acte de test n'engage personne et
-- ne compte pas. Interne, et sans regard pour la session : un declencheur et
-- le porteur d'un lien passent aussi par ici.
create function public.actes_du_colocataire(le_dossier uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.acte_id
    from public.dossiers x
    join public.demandes_signature s on s.dossier_id = x.id
    join public.actes_signature a on a.id = s.id
    join public.cautionnements c on c.acte_id = a.id
   where le_dossier is not null and (x.id = le_dossier or x.dossier_principal = le_dossier)
     and s.environnement = 'production' and a.etape = 'archive'
     and a.cle_scellee is not null and a.conserver_jusqu_au > clock_timestamp();
$$;

-- La date d'effet du conge note pour un colocataire, ou rien. Celui dont un
-- acte porte un conge en vigueur est sorti du bail, ou en sort. Interne.
create function public.conge_du_colocataire(le_dossier uuid) returns date
language sql stable security definer set search_path = '' as $$
  select min(e.effet_le)
    from public.evenements_cautionnement e
   where e.nature = 'conge' and e.annule_le is null
     and e.acte_id in (select public.actes_du_colocataire(le_dossier));
$$;

-- Combien de colocataires couvrent les dossiers ouverts a la suite d'un
-- depart et encore vivants dans la meme colocation : signes, ou en cours.
-- `sauf` : le dossier en train d'entrer, qui ne se compte pas lui-meme.
-- Interne.
create function public.remplacants_du_sortant(le_sortant uuid, sauf uuid default null)
returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(x.colocataires_garantis), 0)::integer
    from public.remplacements_colocataire r
    join public.dossiers s on s.id = r.sortant
    join public.dossiers x on x.id = r.dossier_id
   where r.sortant = le_sortant and x.colocation_id = s.colocation_id
     and (sauf is null or x.id <> sauf)
     and (x.statut = 'signe' or (x.expire_le > now() and x.statut not in ('refuse', 'expire')));
$$;

-- ---------------------------------------------------------------------------
-- 4. Les comptes de colocataires
-- ---------------------------------------------------------------------------

-- Combien de colocataires compte le bail, tel que Cloison le sait : ceux des
-- dossiers signes, meme purges de leur coffre, et ceux des dossiers en cours,
-- sans ceux dont le depart est note. `le_mien` : le dossier de celui qui
-- demande, compte meme s'il part, puisqu'il est encore au bail. Interne.
create function public.colocataires_au_bail(la_colocation uuid, le_mien uuid default null)
returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(o.colocataires_garantis), 0)::integer
    from public.dossiers o
   where o.colocation_id = la_colocation
     and (o.statut = 'signe' or (o.expire_le > now() and o.statut not in ('refuse', 'expire')))
     and (o.id = le_mien or public.conge_du_colocataire(o.id) is null);
$$;

-- La 0094, avec le compte ci-dessus : le remplacant d'un colocataire sorti
-- lit le nombre de colocataires de son bail, et non le seul sien.
create or replace function public.ma_colocation()
returns table(colocataires integer, loyer_total_cents bigint, etendue text,
              garantis integer, solvabilite text)
language sql stable security definer set search_path='' as $$
  select public.colocataires_au_bail(c.id, coalesce(d.dossier_principal, d.id)),
         c.loyer_total_cents, c.etendue,
         coalesce(p.colocataires_garantis, d.colocataires_garantis)::int, c.solvabilite
    from public.dossiers d
    left join public.dossiers p on p.id = d.dossier_principal
    join public.colocations c on c.id = coalesce(d.colocation_id, p.colocation_id)
   where d.id = public.dossier_courant()
     and public.partie_courante() in ('locataire','garant')
     and d.expire_le > now();
$$;

-- Reprend la 0094 et y ajoute le remplacant. Une colocation signee reste
-- fermee, sauf au dossier apparie a un colocataire dont le depart est note
-- (`rattacher_remplacant`, section 5), et dans la limite du nombre de
-- colocataires que ce dossier-la couvrait. Le plafond de huit ne compte plus
-- celui qui sort : son remplacant prend sa place, il ne s'y ajoute pas.
create or replace function public.verifier_colocation_du_dossier() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  c public.colocations; entre boolean; change boolean;
  le_sortant uuid; couverts integer;
begin
  if new.colocation_id is null then
    if new.colocataires_garantis <> 1 then
      -- Le dossier qui quitte sa colocation redevient un dossier seul.
      if tg_op = 'UPDATE' and old.colocation_id is not null then
        new.colocataires_garantis := 1;
      else
        raise exception 'Le garant commun n''existe que dans une colocation.' using errcode='42501';
      end if;
    end if;
    return new;
  end if;
  entre := tg_op = 'INSERT' or old.colocation_id is distinct from new.colocation_id;
  change := tg_op = 'UPDATE' and new.colocataires_garantis is distinct from old.colocataires_garantis;

  -- Le loyer d'un colocataire se regle par l'agence : il decoule du bail.
  if not entre and new.loyer_cents is distinct from old.loyer_cents
     and public.partie_courante() is not null then
    raise exception 'Le loyer d''une colocation se regle par l''agence.' using errcode='42501';
  end if;

  if new.dossier_principal is not null then
    raise exception 'La colocation se rattache au dossier principal.' using errcode='42501';
  end if;
  if new.demonstration then
    raise exception 'Pas de colocation en demonstration.' using errcode='42501';
  end if;

  select * into c from public.colocations k where k.id = new.colocation_id for update;
  if c.id is null or c.agence_id is distinct from new.agence_id then
    raise exception 'Colocation inconnue pour cette agence.' using errcode='42501';
  end if;

  -- Le garant qui a saisi sa mention sait de qui il se porte caution : le
  -- nombre de colocataires couverts ne change plus derriere lui.
  if change and not entre and (
       old.statut not in ('ouvert','depot_en_cours','complet','garant_insuffisant')
       or exists(select 1 from public.engagements e
                  where e.dossier_id = new.id and e.mention is not null)) then
    raise exception 'Le garant commun ne se modifie plus sur ce dossier.' using errcode='42501';
  end if;

  -- Le colocataire sorti que ce dossier remplace, s'il en remplace un : un
  -- dossier signe de la meme colocation, dont le conge est toujours note.
  select r.sortant, s.colocataires_garantis into le_sortant, couverts
    from public.remplacements_colocataire r
    join public.dossiers s on s.id = r.sortant
   where r.dossier_id = new.id and s.colocation_id = c.id and s.statut = 'signe'
     and public.conge_du_colocataire(s.id) is not null;

  if entre then
    if new.expire_le <= now()
       or new.statut not in ('ouvert','depot_en_cours','complet','garant_insuffisant') then
      raise exception 'Ce dossier ne peut plus rejoindre une colocation.' using errcode='42501';
    end if;
    -- Une colocation dont un acte est signe est faite : on n'y ajoute plus,
    -- sinon le remplacant d'un colocataire qui en sort.
    if le_sortant is null
       and exists(select 1 from public.dossiers d
                   where d.colocation_id = c.id and d.id <> new.id and d.statut = 'signe') then
      raise exception 'Cette colocation est deja signee.' using errcode='42501';
    end if;
    -- Deux colocataires distincts, et aucun n'est le garant d'un autre.
    if exists(select 1 from public.dossiers d
               where d.colocation_id = c.id and d.id <> new.id and d.expire_le > now()
                 and d.statut not in ('refuse','expire')
                 and (d.email_locataire = new.email_locataire
                   or d.email_garant = new.email_locataire
                   or d.email_locataire = new.email_garant)) then
      raise exception 'Cette adresse figure deja dans la colocation.' using errcode='42501';
    end if;
  end if;

  -- Les remplacants ne couvrent pas plus de colocataires que le sortant.
  if le_sortant is not null and (entre or change)
     and public.remplacants_du_sortant(le_sortant, new.id) + new.colocataires_garantis > couverts then
    raise exception 'Ce colocataire est deja remplace.' using errcode='42501';
  end if;

  if (entre or change)
     and (select coalesce(sum(d.colocataires_garantis), 0) from public.dossiers d
           where d.colocation_id = c.id and d.id <> new.id and d.expire_le > now()
             and d.statut not in ('refuse','expire')
             and public.conge_du_colocataire(d.id) is null) + new.colocataires_garantis > 8 then
    raise exception 'Une colocation compte au plus huit colocataires.' using errcode='42501';
  end if;

  if c.etendue = 'loyer_entier' then
    new.loyer_cents := c.loyer_total_cents;
  end if;
  return new;
end;
$$;

-- Le verdict commun (0094), sans les revenus du garant d'un colocataire dont
-- le depart est note : il ne repondra plus du loyer, et son remplacant ne
-- doit pas etre juge solvable grace a lui. Le reste du corps est celui de la
-- 0094, avec le chemin vide de la 0100.
create or replace function public.recalculer_colocation(la_colocation uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c record;
  m record;
  total bigint := 0;
  tous boolean := true;
  ouverts uuid[] := '{}';
  verdict text;
begin
  select k.id, k.loyer_total_cents, coalesce(a.seuil_ratio, 3.00) as seuil into c
    from public.colocations k
    left join public.agences a on a.id = k.agence_id
   where k.id = la_colocation and k.solvabilite = 'commune';
  if c.id is null then
    return;
  end if;

  -- Meme ordre de verrouillage que `recalculer_dossier` : par identifiant.
  for m in
    select d.id, d.statut, d.loyer_cents, e.revenu_net_mensuel_cents as revenu
      from public.dossiers d
      left join public.engagements e on e.dossier_id = d.id
     where (d.colocation_id = la_colocation
            or d.dossier_principal in (select p.id from public.dossiers p
                                        where p.colocation_id = la_colocation))
       and d.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant',
                        'transmis', 'signe')
       and public.conge_du_colocataire(coalesce(d.dossier_principal, d.id)) is null
     order by d.id
       for update of d
  loop
    if m.statut in ('transmis', 'signe') then
      total := total + coalesce(m.revenu, 0);
      continue;
    end if;
    ouverts := ouverts || m.id;
    if m.loyer_cents is null or m.revenu is null then
      update public.engagements set ratio = null, calcule_le = null
       where dossier_id = m.id and ratio is not null;
      tous := false;
    else
      -- Tronque, jamais arrondi : voir la 0011.
      update public.engagements
         set ratio = least(trunc(m.revenu::numeric / m.loyer_cents::numeric, 2), 999.99),
             calcule_le = now()
       where dossier_id = m.id;
      total := total + m.revenu;
      if not public.pieces_suffisantes(m.id) then
        tous := false;
      end if;
    end if;
  end loop;

  if tous then
    verdict := case
      when least(trunc(total::numeric / c.loyer_total_cents::numeric, 2), 999.99) >= c.seuil
        then 'complet'
      else 'garant_insuffisant' end;
    update public.dossiers set statut = verdict
     where id = any(ouverts) and statut <> verdict;
  else
    -- Un garant n'a pas fini quelque part : aucun verdict commun ne tient.
    update public.dossiers set statut = 'depot_en_cours'
     where id = any(ouverts) and statut in ('complet', 'garant_insuffisant');
  end if;
end;
$$;

-- Le ratio commun de la fiche (0094), sans les memes revenus.
create or replace function public.solvabilite_commune(la_colocation uuid) returns numeric
language sql stable security definer set search_path='' as $$
  select case when bool_and(e.revenu_net_mensuel_cents is not null)
           then least(trunc(sum(e.revenu_net_mensuel_cents)::numeric
                            / k.loyer_total_cents::numeric, 2), 999.99) end
    from public.colocations k
    join public.dossiers p on p.colocation_id = k.id
    join public.dossiers d on d.id = p.id or d.dossier_principal = p.id
    left join public.engagements e on e.dossier_id = d.id
   where k.id = la_colocation
     and k.agence_id = (select public.agence_courante())
     and d.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant',
                      'transmis', 'signe')
     and public.conge_du_colocataire(p.id) is null
   group by k.id, k.loyer_total_cents;
$$;

-- ---------------------------------------------------------------------------
-- 5. Ce que l'agence note, et ce qu'elle lit
-- ---------------------------------------------------------------------------

-- Le conge d'un colocataire, ou l'arrivee de son remplacant au bail. Rend le
-- nombre d'actes ou l'evenement est note, zero quand il est refuse :
--   - le dossier n'est pas le dossier signe d'un colocataire de l'agence, ou
--     aucun de ses actes n'est un acte archive et lisible ;
--   - un conge deja note : l'agence l'annule avant de le corriger ;
--   - une date d'effet du conge anterieure a la signature de l'acte, ou a
--     plus de deux ans ;
--   - une arrivee sans conge note, anterieure a la signature, ou a venir : la
--     presence du remplacant au bail est un fait, pas une prevision.
create function public.noter_evenement_colocataire(le_dossier uuid, la_nature text, le_jour date)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  l_agence uuid := public.agence_courante();
  la_colocation uuid; actes uuid[]; signe_le date; n integer;
  jour date := (now() at time zone 'Europe/Paris')::date;
begin
  if l_agence is null or le_dossier is null or le_jour is null
     or la_nature is null or la_nature not in ('conge', 'remplacement') then
    return 0;
  end if;
  select d.colocation_id into la_colocation from public.dossiers d
   where d.id = le_dossier and d.agence_id = l_agence and d.dossier_principal is null
     and d.colocation_id is not null and d.statut = 'signe';
  if not found then return 0; end if;
  -- Le verrou sur la colocation met en file tout ce qui touche a ses departs.
  perform 1 from public.colocations k where k.id = la_colocation and k.agence_id = l_agence for update;
  if not found then return 0; end if;
  -- Les lignes du registre, dans l'ordre de leur identifiant : une saisie
  -- acte par acte (0111) attend, au lieu de passer entre deux actes.
  perform 1 from public.cautionnements c
   where c.acte_id in (select public.actes_du_colocataire(le_dossier)) and c.agence_id = l_agence
   order by c.acte_id for update;
  select array_agg(c.acte_id order by c.acte_id),
         max((a.archive_le at time zone 'Europe/Paris')::date)
    into actes, signe_le
    from public.cautionnements c
    join public.actes_signature a on a.id = c.acte_id
   where c.acte_id in (select public.actes_du_colocataire(le_dossier))
     and c.agence_id = l_agence and public.acte_signature_accessible(a.id);
  if actes is null or signe_le is null then return 0; end if;

  if la_nature = 'conge' then
    if le_jour < signe_le or le_jour > jour + 731
       or exists(select 1 from public.evenements_cautionnement e
                  where e.acte_id = any(actes) and e.nature = 'conge' and e.annule_le is null) then
      return 0;
    end if;
    insert into public.evenements_cautionnement(acte_id, nature, effet_le, saisi_par)
    select t.acte, 'conge', le_jour, auth.uid() from unnest(actes) as t(acte)
    on conflict (acte_id, nature) where annule_le is null do nothing;
  else
    if le_jour < signe_le or le_jour > jour then return 0; end if;
    insert into public.evenements_cautionnement(acte_id, nature, effet_le, saisi_par)
    select g.acte_id, 'remplacement', le_jour, auth.uid()
      from public.evenements_cautionnement g
     where g.acte_id = any(actes) and g.nature = 'conge' and g.annule_le is null
    on conflict (acte_id, nature) where annule_le is null do nothing;
  end if;
  get diagnostics n = row_count;
  -- Le verdict commun ne compte plus les revenus du garant d'un sortant.
  if n > 0 then perform public.recalculer_colocation(la_colocation); end if;
  return n;
end;$$;

-- L'agence annule ce qu'elle avait note : l'arrivee du remplacant seule, ou
-- le conge avec elle. Les lignes restent, avec qui et quand. Un conge ne
-- s'annule plus tant qu'un dossier ouvert a sa suite est en cours ou signe :
-- ce dossier resterait dans une colocation signee sans personne a remplacer.
-- Rend le nombre de saisies annulees.
create function public.annuler_evenement_colocataire(le_dossier uuid, la_nature text)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  l_agence uuid := public.agence_courante();
  la_colocation uuid; actes uuid[]; n integer;
begin
  if l_agence is null or le_dossier is null
     or la_nature is null or la_nature not in ('conge', 'remplacement') then
    return 0;
  end if;
  select d.colocation_id into la_colocation from public.dossiers d
   where d.id = le_dossier and d.agence_id = l_agence and d.dossier_principal is null
     and d.colocation_id is not null and d.statut = 'signe';
  if not found then return 0; end if;
  -- Le meme verrou que `rattacher_remplacant` : l'un attend l'autre.
  perform 1 from public.colocations k where k.id = la_colocation and k.agence_id = l_agence for update;
  if not found then return 0; end if;
  perform 1 from public.cautionnements c
   where c.acte_id in (select public.actes_du_colocataire(le_dossier)) and c.agence_id = l_agence
   order by c.acte_id for update;
  select array_agg(c.acte_id order by c.acte_id) into actes
    from public.cautionnements c
    join public.actes_signature a on a.id = c.acte_id
   where c.acte_id in (select public.actes_du_colocataire(le_dossier))
     and c.agence_id = l_agence and public.acte_signature_accessible(a.id);
  if actes is null then return 0; end if;
  if la_nature = 'conge' and public.remplacants_du_sortant(le_dossier) > 0 then return 0; end if;
  update public.evenements_cautionnement
     set annule_le = clock_timestamp(), annule_par = auth.uid()
   where acte_id = any(actes) and annule_le is null
     and (nature = la_nature or (la_nature = 'conge' and nature = 'remplacement'));
  get diagnostics n = row_count;
  if n > 0 then perform public.recalculer_colocation(la_colocation); end if;
  return n;
end;$$;

-- Le dossier du remplacant entre dans la colocation signee, a la place d'un
-- colocataire dont le conge est note. Un seul geste : l'appariement et le
-- rattachement tiennent ensemble, ou aucun des deux. Faux quand c'est refuse :
--   - l'agence n'est pas verifiee ;
--   - le dossier n'est pas un dossier principal de l'agence, en cours, encore
--     seul, hors demonstration ;
--   - le sortant n'est pas le dossier signe d'un colocataire de l'agence dont
--     le conge est note, ou ses remplacants couvrent deja autant de
--     colocataires que lui ;
--   - une part de loyer nulle, ou superieure au loyer du bail.
-- En engagement sur la part, `le_loyer` est la part proposee au remplacant ;
-- en bail solidaire, le declencheur pose le loyer entier (0092). Ce que le
-- declencheur refuse encore (adresse deja presente, huit colocataires) leve
-- son erreur, et rien n'est garde.
create function public.rattacher_remplacant(
  le_dossier uuid, le_sortant uuid, le_loyer bigint default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  l_agence uuid := public.agence_courante();
  s public.dossiers; k public.colocations;
begin
  -- Une agence qui n'est pas verifiee ne lit pas son registre (0058) : elle
  -- n'ouvre pas non plus une colocation signee.
  if l_agence is null or le_dossier is null or le_sortant is null or le_dossier = le_sortant
     or not exists(select 1 from public.agences g
                    where g.id = l_agence and g.statut = 'verifiee') then
    return false;
  end if;
  perform 1 from public.dossiers d
   where d.id = le_dossier and d.agence_id = l_agence and not d.demonstration
     and d.dossier_principal is null and d.colocation_id is null and d.expire_le > now()
     and d.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant')
   for update;
  if not found then return false; end if;
  select x.* into s from public.dossiers x
   where x.id = le_sortant and x.agence_id = l_agence and x.dossier_principal is null
     and x.colocation_id is not null and x.statut = 'signe';
  if not found then return false; end if;
  -- Le verrou sur la colocation : deux remplacants simultanes ne prennent
  -- pas la meme place, et un conge ne s'annule pas pendant qu'on y entre.
  select x.* into k from public.colocations x
   where x.id = s.colocation_id and x.agence_id = l_agence for update;
  if not found then return false; end if;
  if public.conge_du_colocataire(le_sortant) is null
     or public.remplacants_du_sortant(le_sortant, le_dossier) + 1 > s.colocataires_garantis then
    return false;
  end if;
  if k.etendue = 'part' and le_loyer is not null
     and (le_loyer <= 0 or le_loyer > k.loyer_total_cents) then
    return false;
  end if;
  insert into public.remplacements_colocataire(dossier_id, sortant) values (le_dossier, le_sortant)
  on conflict (dossier_id) do update set sortant = excluded.sortant, cree_le = clock_timestamp();
  update public.dossiers
     set colocation_id = k.id,
         logement_id = coalesce(k.logement_id, logement_id),
         loyer_cents = case when k.etendue = 'part' then coalesce(le_loyer, loyer_cents)
                            else loyer_cents end
   where id = le_dossier;
  return true;
end;$$;

-- Ce que la fiche d'une colocation montre de ses departs : le nombre de
-- colocataires au bail, et, pour chaque colocataire signe, ses actes, le conge
-- note, l'arrivee du remplacant, la fin de la solidarite qui en decoule, les
-- places qu'il laisse et les dossiers ouverts a sa suite. Des identifiants et
-- des dates, aucun nom. Rien pour la colocation d'une autre agence, ni pour
-- une agence qui n'est pas verifiee : elle ne lit pas non plus son registre.
create function public.departs_de_la_colocation(la_colocation uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'colocataires', public.colocataires_au_bail(k.id),
    'membres', coalesce((
      select jsonb_agg(to_jsonb(t) order by t.dossier)
        from (
          select d.id as dossier, d.colocataires_garantis::integer as garantis,
                 v.actes, v.signe_le, v.conge_le, v.remplace_le,
                 public.fin_de_solidarite(v.conge_le, v.remplace_le) as fin_le,
                 (v.conge_le + interval '6 months')::date as au_plus_tard,
                 case when v.conge_le is null then 0
                      else greatest(d.colocataires_garantis
                                    - public.remplacants_du_sortant(d.id), 0)
                 end::integer as places,
                 coalesce((select jsonb_agg(r.dossier_id order by r.cree_le, r.dossier_id)
                             from public.remplacements_colocataire r
                             join public.dossiers x on x.id = r.dossier_id
                            where r.sortant = d.id and x.colocation_id = d.colocation_id
                              and (x.statut = 'signe'
                                   or (x.expire_le > now()
                                       and x.statut not in ('refuse', 'expire')))),
                          '[]'::jsonb) as remplacants
            from public.dossiers d
            cross join lateral (
              select count(distinct c.acte_id)::integer as actes,
                     max((a.archive_le at time zone 'Europe/Paris')::date) as signe_le,
                     min(e.effet_le) filter (where e.nature = 'conge') as conge_le,
                     min(e.effet_le) filter (where e.nature = 'remplacement') as remplace_le
                from public.cautionnements c
                join public.actes_signature a on a.id = c.acte_id
                left join public.evenements_cautionnement e
                  on e.acte_id = c.acte_id and e.annule_le is null
                 and e.nature in ('conge', 'remplacement')
               where c.acte_id in (select public.actes_du_colocataire(d.id))
                 and c.agence_id = k.agence_id and public.acte_signature_accessible(a.id)
            ) v
           where d.colocation_id = k.id and d.dossier_principal is null and d.statut = 'signe'
           order by d.id
           limit 50
        ) t), '[]'::jsonb))
    from public.colocations k
   where k.id = la_colocation and k.agence_id = public.agence_courante()
     and exists(select 1 from public.agences g where g.id = k.agence_id and g.statut = 'verifiee');
$$;

-- ---------------------------------------------------------------------------
-- 6. Les droits, explicites
-- ---------------------------------------------------------------------------

revoke all on function
  public.fin_de_solidarite(date, date),
  public.actes_du_colocataire(uuid),
  public.conge_du_colocataire(uuid),
  public.remplacants_du_sortant(uuid, uuid),
  public.colocataires_au_bail(uuid, uuid),
  public.noter_evenement_colocataire(uuid, text, date),
  public.annuler_evenement_colocataire(uuid, text),
  public.rattacher_remplacant(uuid, uuid, bigint),
  public.departs_de_la_colocation(uuid)
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

grant execute on function
  public.noter_evenement_colocataire(uuid, text, date),
  public.annuler_evenement_colocataire(uuid, text),
  public.rattacher_remplacant(uuid, uuid, bigint),
  public.departs_de_la_colocation(uuid)
  to authenticated;

notify pgrst, 'reload schema';
