-- Codes de recuperation du second facteur, tenus par Cloison.
--
-- Les codes natifs de Supabase Auth restent fermes aux projets heberges
-- (mfa_recovery_codes_enroll_not_enabled, supabase/auth#2979). Le numero 0062
-- leur etait reserve : il porte a la place nos propres codes.
--
-- Dix codes a usage unique par personne. La base ne recoit et ne garde que
-- leur empreinte SHA-256 : le serveur Next tire les codes, les montre une
-- seule fois, et n'envoie ici que les empreintes. Un code tire au hasard sur
-- pres de 80 bits ne se retrouve pas a partir de son empreinte, un hachage
-- lent n'ajouterait rien.
--
-- Un code ne donne pas l'aal2. Presente apres le lien de connexion habituel
-- (aal1), il retire les applications verifiees et ferme les autres sessions :
-- la personne enregistre aussitot une nouvelle application, et c'est elle qui
-- ouvre l'espace. Les deux preuves restent donc la boite aux lettres et le
-- code, comme pour la reinitialisation par un administrateur (0065).
--
-- La migration ne depend d'aucun objet posterieur a 0061 : elle passe a son
-- rang sur une base neuve comme apres 0100 sur la base de production.

create table public.codes_recuperation_mfa (
 id uuid primary key default gen_random_uuid(),
 utilisateur_id uuid not null references auth.users(id) on delete cascade,
 hachage text not null check (hachage ~ '^[0-9a-f]{64}$'),
 cree_le timestamptz not null default now(),
 utilise_le timestamptz,
 unique (utilisateur_id, hachage)
);
alter table public.codes_recuperation_mfa enable row level security;
revoke all on public.codes_recuperation_mfa from public,anon,authenticated,porteur_lien,serveur,depot_piece,archive_signature,service_role;

-- Les essais manques, pour borner la recherche d'un code : cinq par quart
-- d'heure et par personne.
create table public.tentatives_recuperation_mfa (
 utilisateur_id uuid primary key references auth.users(id) on delete cascade,
 echecs integer not null default 0 check (echecs >= 0),
 fenetre_depuis timestamptz not null default now()
);
alter table public.tentatives_recuperation_mfa enable row level security;
revoke all on public.tentatives_recuperation_mfa from public,anon,authenticated,porteur_lien,serveur,depot_piece,archive_signature,service_role;

-- Combien de codes restent. Reserve a une session aal2 : une session aal1 n'a
-- pas a apprendre si un jeu existe.
create function public.etat_codes_recuperation()
returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 moi uuid:=auth.uid();
 claims jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
begin
 if moi is null or claims->>'aal' is distinct from 'aal2' then return null; end if;
 return (select jsonb_build_object(
   'total',count(*)::int,
   'restant',(count(*) filter (where c.utilise_le is null))::int,
   'cree_le',min(c.cree_le))
  from public.codes_recuperation_mfa c where c.utilisateur_id=moi);
end;
$$;
revoke all on function public.etat_codes_recuperation() from public,anon,porteur_lien,serveur,depot_piece,archive_signature,service_role;
grant execute on function public.etat_codes_recuperation() to authenticated;

-- Pose un nouveau jeu et efface l'ancien dans la meme transaction. Exige
-- l'aal2 et une application verifiee : on ne prepare pas la perte d'un
-- facteur que l'on n'a pas.
create function public.remplacer_codes_recuperation(empreintes text[])
returns boolean
language plpgsql security definer set search_path='' as $$
declare
 moi uuid:=auth.uid();
 claims jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
begin
 if moi is null or claims->>'aal' is distinct from 'aal2' then return false; end if;
 if not exists(select 1 from auth.mfa_factors f where f.user_id=moi and f.status::text='verified') then
  return false;
 end if;
 if empreintes is null or array_ndims(empreintes) is distinct from 1 or cardinality(empreintes)<>10 then
  return false;
 end if;
 if exists(select 1 from unnest(empreintes) e where e is null or e !~ '^[0-9a-f]{64}$')
  or (select count(distinct e) from unnest(empreintes) e)<>10 then
  return false;
 end if;
 -- Deux remplacements simultanes se suivent au lieu de laisser vingt codes.
 perform pg_advisory_xact_lock(hashtextextended('codes_recuperation_mfa:'||moi::text,0));
 delete from public.codes_recuperation_mfa c where c.utilisateur_id=moi;
 insert into public.codes_recuperation_mfa(utilisateur_id,hachage)
  select moi,e from unnest(empreintes) e;
 delete from public.tentatives_recuperation_mfa t where t.utilisateur_id=moi;
 return true;
end;
$$;
revoke all on function public.remplacer_codes_recuperation(text[]) from public,anon,porteur_lien,serveur,depot_piece,archive_signature,service_role;
grant execute on function public.remplacer_codes_recuperation(text[]) to authenticated;

-- Consomme un code. Rend 'ok', 'refuse' ou 'verrouille', jamais d'exception
-- pour un code faux : l'essai manque doit rester ecrit.
create function public.utiliser_code_recuperation(empreinte text)
returns text
language plpgsql security definer set search_path='' as $$
declare
 moi uuid:=auth.uid();
 claims jsonb:=nullif(current_setting('request.jwt.claims',true),'')::jsonb;
 essais public.tentatives_recuperation_mfa;
 courante uuid;
begin
 -- Seule une session aal1 recupere : en aal2 l'application est la, et sans
 -- session il n'y a personne a reconnaitre.
 if moi is null or claims->>'aal' is distinct from 'aal1' then return 'refuse'; end if;
 if empreinte is null or empreinte !~ '^[0-9a-f]{64}$' then return 'refuse'; end if;

 insert into public.tentatives_recuperation_mfa(utilisateur_id) values(moi)
  on conflict(utilisateur_id) do nothing;
 -- Le verrou de ligne ordonne les essais simultanes : le compteur ne se
 -- contourne pas en parallele.
 select * into essais from public.tentatives_recuperation_mfa t
  where t.utilisateur_id=moi for update;
 if essais.fenetre_depuis<=now()-interval '15 minutes' then
  update public.tentatives_recuperation_mfa t set echecs=0,fenetre_depuis=now()
   where t.utilisateur_id=moi;
  essais.echecs:=0;
 end if;
 if essais.echecs>=5 then return 'verrouille'; end if;

 update public.codes_recuperation_mfa c set utilise_le=now()
  where c.utilisateur_id=moi and c.hachage=empreinte and c.utilise_le is null;
 if not found then
  update public.tentatives_recuperation_mfa t set echecs=t.echecs+1
   where t.utilisateur_id=moi;
  return 'refuse';
 end if;

 begin
  courante:=(claims->>'session_id')::uuid;
 exception when invalid_text_representation then
  courante:=null;
 end;
 delete from auth.mfa_factors f where f.user_id=moi;
 -- Les autres sessions gardent leur jeton jusqu'a son expiration : les
 -- supprimer empeche tout rafraichissement, comme en 0065.
 delete from auth.sessions s where s.user_id=moi and s.id is distinct from courante;
 delete from public.tentatives_recuperation_mfa t where t.utilisateur_id=moi;
 return 'ok';
end;
$$;
revoke all on function public.utiliser_code_recuperation(text) from public,anon,porteur_lien,serveur,depot_piece,archive_signature,service_role;
grant execute on function public.utiliser_code_recuperation(text) to authenticated;
