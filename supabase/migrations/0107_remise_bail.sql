-- La remise du bail au garant, avec preuve.
--
-- L'article 22-1 de la loi du 6 juillet 1989 veut que le bailleur remette a la
-- caution un exemplaire du contrat de location, a peine de nullite du
-- cautionnement. Jusqu'ici, Cloison faisait signer l'acte sans rien savoir de
-- cette remise : le modele d'acte la faisait reconnaitre par le garant, et
-- personne ne pouvait la prouver.
--
-- Cette migration donne au bail sa place dans la chaine de l'acte (0058) :
--
--   1. l'agence depose le bail, chiffre avec la cle de l'acte, par morceaux de
--      3 Mio au plus (une action serveur ne recoit pas davantage) ;
--   2. le garant l'ouvre depuis son espace, et chaque ouverture est
--      journalisee avec l'empreinte du fichier remis ;
--   3. un bail remis avant la validation doit avoir ete ouvert pour que le
--      garant puisse valider l'acte, et l'agence peut annoncer qu'un bail est
--      attendu : la validation attend alors qu'il soit depose ;
--   4. un bail signe apres l'acte se depose plus tard, jusqu'a la fin de la
--      conservation de l'acte.
--
-- Le bail suit l'acte : meme cle, meme echeance, meme effacement. Rien n'est
-- ajoute a `fichiers_signature`, dont les trois natures restent celles que
-- lisent les fonctions de la 0058 et l'application deja deployee.

-- ---------------------------------------------------------------------------
-- 1. Ce que l'agence annonce
-- ---------------------------------------------------------------------------

alter table public.actes_signature
  add column bail_attendu boolean not null default false;

comment on column public.actes_signature.bail_attendu is
  'L''agence a annonce qu''elle joint le bail avant la validation : le garant ne valide qu''apres l''avoir ouvert.';

-- ---------------------------------------------------------------------------
-- 2. Les baux remis et leurs morceaux
-- ---------------------------------------------------------------------------

create table public.baux_remis (
  id uuid primary key default gen_random_uuid(),
  acte_id uuid not null references public.actes_signature(id),
  -- L'empreinte et la taille du PDF entier, tel que l'agence l'a choisi.
  empreinte text not null check (empreinte ~ '^[0-9a-f]{64}$'),
  taille integer not null check (taille between 8 and 20971520),
  morceaux smallint not null check (morceaux between 1 and 7),
  depose_par uuid,
  reserve_le timestamptz not null default clock_timestamp(),
  -- Nul tant que le serveur n'a pas relu et verifie le fichier entier.
  confirme_le timestamptz,
  -- Tous les morceaux font 3 Mio, sauf le dernier, qui porte le reste.
  constraint baux_remis_decoupage check (morceaux = (taille + 3145727) / 3145728),
  -- Un meme fichier n'est remis qu'une fois pour un acte.
  unique (acte_id, empreinte)
);

-- Un seul depot en cours par acte : le suivant le remplace.
create unique index baux_remis_en_cours on public.baux_remis (acte_id) where confirme_le is null;

create table public.morceaux_bail (
  id uuid primary key default gen_random_uuid(),
  bail_id uuid not null references public.baux_remis(id) on delete cascade,
  rang smallint not null check (rang between 0 and 6),
  empreinte text not null check (empreinte ~ '^[0-9a-f]{64}$'),
  taille integer not null check (taille between 1 and 3145728),
  nonce bytea not null check (octet_length(nonce) = 12),
  confirme boolean not null default false,
  unique (bail_id, rang),
  unique (bail_id, nonce)
);

alter table public.baux_remis enable row level security;
alter table public.morceaux_bail enable row level security;
revoke all on public.baux_remis, public.morceaux_bail
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role, archive_signature;

comment on table public.baux_remis is
  'Un bail depose par l''agence pour le garant d''un acte. Aucun role ne lit la table : tout passe par des fonctions.';
comment on table public.morceaux_bail is
  'Les morceaux chiffres d''un bail remis, dans le bucket actes sous acte/morceau.';

-- Le journal des signatures recoit les faits de la remise.
alter table public.journal_signatures
  add column bail_id uuid references public.baux_remis(id);
alter table public.journal_signatures drop constraint journal_signatures_action_check;
alter table public.journal_signatures add constraint journal_signatures_action_check
  check (action in (
    'prepare', 'valide', 'refuse', 'ouvert', 'archive',
    'bail_attendu', 'bail_differe', 'bail_depose', 'bail_ouvert', 'bail_consulte'
  ));
-- Les trois faits qui portent sur un bail le designent, et seulement eux.
alter table public.journal_signatures add constraint journal_signatures_bail_designe
  check ((action in ('bail_depose', 'bail_ouvert', 'bail_consulte')) = (bail_id is not null));
create index journal_signatures_bail on public.journal_signatures (bail_id) where bail_id is not null;

-- ---------------------------------------------------------------------------
-- 3. L'agence annonce, reserve et depose
-- ---------------------------------------------------------------------------

-- Tant que le garant n'a pas valide, l'agence dit si un bail est attendu
-- avant la validation, ou s'il sera remis plus tard. Les deux se journalisent.
create function public.annoncer_bail_acte(le_id uuid, attendu boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if attendu is null then return false; end if;
  update public.actes_signature a set bail_attendu = attendu
   where a.id = le_id and a.agence_id = public.agence_courante()
     and a.etape in ('preparation', 'a_valider')
     and public.acte_signature_accessible(a.id);
  if not found then return false; end if;
  insert into public.journal_signatures(acte_id, action, acteur)
  values (le_id, case when attendu then 'bail_attendu' else 'bail_differe' end, auth.uid());
  return true;
end;$$;

-- La reservation rend l'empreinte, la taille et le decoupage immuables. Le
-- meme fichier reprend son depot interrompu ; un autre fichier remplace le
-- depot en cours, dont les morceaux deja ecrits partent en suppression.
create function public.reserver_bail(le_id uuid, l_empreinte text, la_taille integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.actes_signature; b public.baux_remis; ancien record;
begin
  if l_empreinte is null or l_empreinte !~ '^[0-9a-f]{64}$'
     or la_taille is null or la_taille < 8 or la_taille > 20971520 then return null; end if;
  select * into a from public.actes_signature where id = le_id for update;
  if not found or a.agence_id is distinct from public.agence_courante() or a.etape = 'refuse'
     or not public.acte_signature_accessible(le_id) then return null; end if;
  select * into b from public.baux_remis where acte_id = le_id and empreinte = l_empreinte;
  if found then
    -- Deja remis, ou meme empreinte pour une autre taille : rien a reprendre.
    if b.confirme_le is not null or b.taille is distinct from la_taille then return null; end if;
  else
    for ancien in select id from public.baux_remis where acte_id = le_id and confirme_le is null loop
      insert into public.archives_signature_a_supprimer(chemin)
        select le_id::text || '/' || m.id::text from public.morceaux_bail m where m.bail_id = ancien.id
        on conflict do nothing;
      delete from public.baux_remis where id = ancien.id;
    end loop;
    if (select count(*) from public.baux_remis where acte_id = le_id) >= 3 then return null; end if;
    insert into public.baux_remis(acte_id, empreinte, taille, morceaux, depose_par)
    values (le_id, l_empreinte, la_taille, (la_taille + 3145727) / 3145728, auth.uid())
    returning * into b;
  end if;
  return jsonb_build_object(
    'id', b.id, 'acte_id', b.acte_id, 'empreinte', b.empreinte, 'taille', b.taille, 'morceaux', b.morceaux,
    'confirmes', coalesce((select jsonb_agg(m.rang order by m.rang) from public.morceaux_bail m
                           where m.bail_id = b.id and m.confirme), '[]'::jsonb));
end;$$;

create function public.reserver_morceau_bail(le_bail uuid, le_rang integer, l_empreinte text, la_taille integer, le_nonce bytea)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare b public.baux_remis; m public.morceaux_bail;
begin
  select * into b from public.baux_remis where id = le_bail for update;
  if not found or b.confirme_le is not null then return null; end if;
  perform 1 from public.actes_signature a
   where a.id = b.acte_id and a.agence_id = public.agence_courante() and a.etape <> 'refuse'
     and public.acte_signature_accessible(a.id);
  if not found then return null; end if;
  if le_rang is null or le_rang < 0 or le_rang >= b.morceaux
     or l_empreinte is null or l_empreinte !~ '^[0-9a-f]{64}$'
     or le_nonce is null or octet_length(le_nonce) <> 12
     or la_taille is distinct from (case when le_rang < b.morceaux - 1 then 3145728
                                         else b.taille - 3145728 * (b.morceaux - 1) end)
  then return null; end if;
  select * into m from public.morceaux_bail where bail_id = le_bail and rang = le_rang;
  if found then
    -- Un morceau reserve ne change plus de contenu : son nonce ne sert qu'une fois.
    if m.empreinte is distinct from l_empreinte then return null; end if;
  else
    insert into public.morceaux_bail(bail_id, rang, empreinte, taille, nonce)
    values (le_bail, le_rang, l_empreinte, la_taille, le_nonce) returning * into m;
  end if;
  return to_jsonb(m) || jsonb_build_object('acte_id', b.acte_id, 'total', b.morceaux);
end;$$;

create function public.confirmer_morceau_bail(le_morceau uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare m public.morceaux_bail; b public.baux_remis;
begin
  select * into m from public.morceaux_bail where id = le_morceau;
  if not found then return false; end if;
  select * into b from public.baux_remis where id = m.bail_id for update;
  if not found or b.confirme_le is not null then return false; end if;
  perform 1 from public.actes_signature a
   where a.id = b.acte_id and a.agence_id = public.agence_courante() and a.etape <> 'refuse'
     and public.acte_signature_accessible(a.id);
  if not found then return false; end if;
  if not exists(select 1 from storage.objects
                 where bucket_id = 'actes' and name = b.acte_id::text || '/' || m.id::text) then
    return false;
  end if;
  update public.morceaux_bail set confirme = true where id = le_morceau;
  return true;
end;$$;

-- Le serveur confirme le bail apres avoir relu tous les morceaux et verifie
-- l'empreinte du fichier entier : aucun membre ne peut le faire a sa place.
-- L'acte est verrouille avant le bail, comme dans `reserver_bail` et dans
-- `valider_acte_signature` : une validation et un depot ne se croisent pas.
create function public.confirmer_bail(le_bail uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare b public.baux_remis; l_acte uuid;
begin
  select acte_id into l_acte from public.baux_remis where id = le_bail;
  if not found then return false; end if;
  perform 1 from public.actes_signature a
   where a.id = l_acte and a.conserver_jusqu_au > clock_timestamp() and a.cle_scellee is not null
     and a.etape <> 'refuse' for update;
  if not found then return false; end if;
  select * into b from public.baux_remis where id = le_bail for update;
  if not found then return false; end if;
  if b.confirme_le is not null then return true; end if;
  if (select count(*) from public.morceaux_bail where bail_id = le_bail and confirme) <> b.morceaux
     or (select coalesce(sum(taille), 0) from public.morceaux_bail where bail_id = le_bail and confirme) <> b.taille
  then return false; end if;
  update public.baux_remis set confirme_le = clock_timestamp() where id = le_bail;
  insert into public.journal_signatures(acte_id, action, acteur, bail_id)
  values (b.acte_id, 'bail_depose', b.depose_par, le_bail);
  return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 4. L'agence et le garant lisent, et la lecture se journalise
-- ---------------------------------------------------------------------------

-- Le garant ne lit qu'un bail confirme ; l'agence lit aussi son depot en
-- cours, pour le reprendre. Qui a depose n'est pas rendu.
create function public.lire_bail_remis(le_bail uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'bail', jsonb_build_object('id', b.id, 'acte_id', b.acte_id, 'empreinte', b.empreinte,
                               'taille', b.taille, 'morceaux', b.morceaux, 'confirme_le', b.confirme_le),
    'morceaux', coalesce((select jsonb_agg(to_jsonb(m) order by m.rang)
                            from public.morceaux_bail m where m.bail_id = b.id), '[]'::jsonb))
    from public.baux_remis b join public.actes_signature a on a.id = b.acte_id
   where b.id = le_bail and public.acte_signature_accessible(a.id)
     and (b.confirme_le is not null or a.agence_id = public.agence_courante());
$$;

-- Les baux remis d'un acte, avec la premiere ouverture par le garant.
create function public.baux_de_l_acte(le_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id, 'empreinte', b.empreinte, 'taille', b.taille, 'confirme_le', b.confirme_le,
    'ouvert_le', (select min(j.quand) from public.journal_signatures j
                   where j.bail_id = b.id and j.action = 'bail_ouvert'),
    'ouvertures', (select count(*) from public.journal_signatures j
                    where j.bail_id = b.id and j.action = 'bail_ouvert')
  ) order by b.confirme_le, b.id), '[]'::jsonb)
    from public.baux_remis b
   where b.acte_id = le_id and b.confirme_le is not null and public.acte_signature_accessible(le_id);
$$;

-- `bail_ouvert` ne s'ecrit que sous le lien du garant de ce dossier : c'est
-- le fait que l'attestation de remise rapporte. L'agence qui relit son propre
-- depot ecrit `bail_consulte`.
create function public.journaliser_ouverture_bail(le_bail uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare b public.baux_remis;
begin
  select * into b from public.baux_remis where id = le_bail and confirme_le is not null;
  if not found or not public.acte_signature_accessible(b.acte_id) then return false; end if;
  insert into public.journal_signatures(acte_id, action, acteur, bail_id)
  values (b.acte_id,
          case when public.partie_courante() = 'garant' then 'bail_ouvert' else 'bail_consulte' end,
          auth.uid(), le_bail);
  return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 5. Le stockage : un jeton ne porte qu'un morceau
-- ---------------------------------------------------------------------------

create function public.acces_morceau_bail(le_chemin text, ecriture boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.morceaux_bail m
      join public.baux_remis b on b.id = m.bail_id
      join public.actes_signature a on a.id = b.acte_id
     where le_chemin = a.id::text || '/' || m.id::text
       and m.id::text = nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'morceau_bail'
       and a.conserver_jusqu_au > clock_timestamp() and a.cle_scellee is not null
       and (not ecriture or (not m.confirme and b.confirme_le is null and a.etape <> 'refuse')));
$$;

create policy "Morceau de bail borne en lecture" on storage.objects for select to archive_signature
  using (bucket_id = 'actes' and public.acces_morceau_bail(name, false));
create policy "Morceau de bail immuable" on storage.objects for insert to archive_signature
  with check (bucket_id = 'actes' and public.acces_morceau_bail(name, true));

-- ---------------------------------------------------------------------------
-- 6. La validation du garant attend le bail
-- ---------------------------------------------------------------------------
--
-- Meme fonction qu'en 0058, une condition de plus : accepter n'est possible
-- que si tout bail remis a ete ouvert par le garant, et si le bail annonce
-- par l'agence est bien la. Refuser reste toujours possible.

create or replace function public.valider_acte_signature(le_id uuid,empreinte text,accepter boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare a public.actes_signature; s public.demandes_signature;
begin
 select * into s from public.demandes_signature where id=le_id;
 if not found or public.partie_courante()<>'garant' or public.dossier_courant() is distinct from s.dossier_id then return false;end if;
 perform 1 from public.dossiers d where d.id=s.dossier_id and d.statut='transmis' and not d.demonstration and d.expire_le>clock_timestamp() and exists(select 1 from public.agences g where g.id=d.agence_id and g.statut='verifiee') for update;
 if not found then return false;end if;
 select * into a from public.actes_signature where id=le_id for update;
 if not found or a.etape<>'a_valider' or a.expire_signature<=clock_timestamp() or s.empreinte_acte is distinct from empreinte or accepter is null then return false;end if;
 if not exists(select 1 from public.engagements e where e.dossier_id=s.dossier_id and e.version_conditions=a.version_conditions and e.mention is not null) then return false;end if;
 if accepter and (
  (a.bail_attendu and not exists(select 1 from public.baux_remis b where b.acte_id=le_id and b.confirme_le is not null))
  or exists(select 1 from public.baux_remis b where b.acte_id=le_id and b.confirme_le is not null
   and not exists(select 1 from public.journal_signatures j where j.bail_id=b.id and j.action='bail_ouvert'))
 ) then return false;end if;
 update public.actes_signature set etape=case when accepter then 'valide' else 'refuse' end,valide_le=case when accepter then clock_timestamp() end where id=le_id;
 insert into public.journal_signatures(acte_id,action) values(le_id,case when accepter then 'valide' else 'refuse' end);
 return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 7. Les droits, explicites
-- ---------------------------------------------------------------------------

revoke all on function
  public.annoncer_bail_acte(uuid, boolean),
  public.reserver_bail(uuid, text, integer),
  public.reserver_morceau_bail(uuid, integer, text, integer, bytea),
  public.confirmer_morceau_bail(uuid),
  public.confirmer_bail(uuid),
  public.lire_bail_remis(uuid),
  public.baux_de_l_acte(uuid),
  public.journaliser_ouverture_bail(uuid),
  public.acces_morceau_bail(text, boolean)
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role, archive_signature;

grant execute on function
  public.annoncer_bail_acte(uuid, boolean),
  public.reserver_bail(uuid, text, integer),
  public.reserver_morceau_bail(uuid, integer, text, integer, bytea),
  public.confirmer_morceau_bail(uuid)
  to authenticated;
grant execute on function public.confirmer_bail(uuid) to serveur;
grant execute on function
  public.lire_bail_remis(uuid),
  public.baux_de_l_acte(uuid),
  public.journaliser_ouverture_bail(uuid)
  to authenticated, porteur_lien;
grant execute on function public.acces_morceau_bail(text, boolean) to archive_signature;
