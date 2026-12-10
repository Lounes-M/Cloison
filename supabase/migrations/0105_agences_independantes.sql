-- Les agences independantes : s'inscrire avec une adresse grand public.
--
-- Jusqu'ici, une adresse `gmail.com` ou `orange.fr` ne creait ni ne rejoignait
-- aucune agence (0002, 0064). Une agence independante qui travaille avec une
-- telle adresse ne pouvait donc pas s'inscrire du tout.
--
-- La regle de l'ADR 0002 ne change pas : l'inscription est libre, c'est le
-- droit d'envoyer un lien a un vrai garant qui est controle. Ce qui change,
-- c'est ce qui tient lieu de domaine quand il n'y en a pas :
--
--   1. une adresse grand public cree SON agence, et seulement la sienne. Le
--      domaine n'y relie personne : deux adresses Gmail donnent deux agences,
--      jamais une agence commune. Le mode de defaillance que la 0002 redoutait
--      (tout Gmail dans un meme espace) reste impossible par construction ;
--   2. l'agence est liee a cette adresse exacte. La ou une agence a domaine
--      perd l'acces en quittant son domaine, celle-ci le perd en changeant
--      d'adresse ;
--   3. le domaine ne prouvant plus rien, l'operateur ne peut la verifier
--      qu'apres un controle renforce, que la base exige et date ;
--   4. un locataire la retrouve par son adresse, puisque son domaine est
--      celui de milliers d'autres.
--
-- Une agence independante n'a qu'un compte pour l'instant : rejoindre une
-- agence existante reste reserve aux domaines propres (0064).

-- ---------------------------------------------------------------------------
-- 1. L'adresse qui tient lieu de domaine
-- ---------------------------------------------------------------------------

alter table public.agences
  add column adresse_independante text null
    check (
      adresse_independante is null
      or (
        adresse_independante = lower(btrim(adresse_independante))
        and char_length(adresse_independante) between 6 and 320
        and position('@' in adresse_independante) > 1
      )
    ),
  add column controle_renforce_le timestamptz null;

comment on column public.agences.adresse_independante is
  'Adresse grand public qui a cree l''agence, quand elle n''a pas de domaine propre. Nulle pour une agence a domaine.';
comment on column public.agences.controle_renforce_le is
  'Date du controle renforce fait par l''operateur. Obligatoire pour verifier une agence independante.';

-- `domaine` reste rempli : c'est le fournisseur de l'adresse. Les fonctions
-- qui comparent le domaine d'un membre a celui de son agence continuent donc
-- de repondre juste sans etre reecrites.
alter table public.agences
  add constraint agence_independante_coherente check (
    adresse_independante is null
    or domaine = split_part(adresse_independante, '@', 2)
  );

-- Le domaine n'est plus unique que la ou il designe une agence : entre agences
-- a domaine propre. L'adresse, elle, l'est toujours.
alter table public.agences drop constraint agences_domaine_key;
create unique index agences_domaine_propre_key
  on public.agences (domaine) where adresse_independante is null;
create unique index agences_adresse_independante_key
  on public.agences (adresse_independante) where adresse_independante is not null;

-- La verification d'une agence independante porte la date de son controle
-- renforce. Comme `agence_verifiee_est_documentee`, c'est la base qui refuse,
-- pas la discipline de qui colle la ligne SQL.
alter table public.agences
  add constraint agence_independante_controlee check (
    statut <> 'verifiee'
    or adresse_independante is null
    or controle_renforce_le is not null
  );

-- Redeclarer SIREN ou carte annule aussi le controle renforce : il portait
-- sur ces valeurs-la.
create or replace function public.agence_reinitialise_verification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.siren is distinct from old.siren or new.carte_pro is distinct from old.carte_pro then
    new.statut               := 'decouverte';
    new.verifiee_le          := null;
    new.controle_renforce_le := null;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- 2. L'acces suit l'adresse
-- ---------------------------------------------------------------------------
--
-- Meme fonction qu'en 0020, une condition de plus. Sans elle, le compte d'une
-- agence independante pourrait passer a n'importe quelle autre adresse du
-- meme fournisseur et garder ses dossiers.

create or replace function public.agence_courante()
returns uuid language sql stable security definer
set search_path = public, pg_temp as $$
  select m.agence_id from public.membres_agence m
    join public.agences a on a.id = m.agence_id
    join auth.users u on u.id = m.utilisateur_id
   where m.utilisateur_id = auth.uid() and a.statut <> 'suspendue'
     and nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'aal'='aal2'
     and u.email_confirmed_at is not null
     and lower(split_part(u.email, '@', 2)) = a.domaine
     and (a.adresse_independante is null or lower(btrim(u.email)) = a.adresse_independante)
$$;

-- ---------------------------------------------------------------------------
-- 3. Creer son agence, avec ou sans domaine propre
-- ---------------------------------------------------------------------------
--
-- Le chemin des domaines propres est celui de la 0064, a une precision pres :
-- il ne cherche plus que parmi les agences a domaine. Le chemin des adresses
-- grand public est nouveau, et ne regarde jamais le domaine.
--
-- Le nom manquant garde son code (22023) mais change de message, pour que
-- l'ecran sache dire a la personne qu'elle cree un espace a elle seule.

create or replace function public.rejoindre_ou_creer_agence(nom_souhaite text default null)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  courriel    text;
  adresse     text;
  domaine_pro text;
  cible       uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentification requise.' using errcode = '42501';
  end if;

  select agence_id into cible from public.membres_agence where utilisateur_id = auth.uid();
  if found then
    return cible;
  end if;

  select email into courriel
    from auth.users
   where id = auth.uid() and email_confirmed_at is not null;
  if not found then
    raise exception 'Adresse e-mail non confirmee.' using errcode = '42501';
  end if;

  adresse     := lower(btrim(courriel));
  domaine_pro := lower(btrim(split_part(courriel, '@', 2)));

  if exists (select 1 from public.domaines_grand_public d where d.domaine = domaine_pro) then
    -- Une agence existe deja pour cette adresse sans que ce compte en soit
    -- membre : le compte d'origine a ete supprime. Prouver qu'on lit la boite
    -- ne suffit pas a reprendre ses dossiers ; l'operateur tranche.
    if exists (select 1 from public.agences a where a.adresse_independante = adresse) then
      raise exception 'Rattachement refuse.' using errcode = '42501';
    end if;

    if nom_souhaite is null or char_length(btrim(nom_souhaite)) < 2 then
      raise exception 'Le nom de l''agence independante est requis.' using errcode = '22023';
    end if;

    insert into public.agences (nom, domaine, adresse_independante)
      values (btrim(nom_souhaite), domaine_pro, adresse)
      returning id into cible;

    insert into public.membres_agence (agence_id, utilisateur_id, role)
      values (cible, auth.uid(), 'admin');

    return cible;
  end if;

  select id into cible from public.agences a
   where a.domaine = domaine_pro and a.adresse_independante is null;

  if not found then
    if nom_souhaite is null or char_length(btrim(nom_souhaite)) < 2 then
      raise exception 'Le nom de l''agence est requis.' using errcode = '22023';
    end if;

    insert into public.agences (nom, domaine)
      values (btrim(nom_souhaite), domaine_pro)
      returning id into cible;

    insert into public.membres_agence (agence_id, utilisateur_id, role)
      values (cible, auth.uid(), 'admin');

    return cible;
  end if;

  -- Une personne exclue, ou une agence suspendue, ne peut pas meme deposer de
  -- demande : le refus est le meme que celui du declencheur de 0020.
  if exists (select 1 from public.exclusions_agence e
              where e.agence_id = cible and e.utilisateur_id = auth.uid())
     or exists (select 1 from public.agences a where a.id = cible and a.statut = 'suspendue') then
    raise exception 'Rattachement refuse.' using errcode = '42501';
  end if;

  -- Une demande vers une autre agence (adresse changee de domaine) repart de
  -- zero : une acceptation ne se transporte pas d'une agence a l'autre.
  insert into public.demandes_rattachement (utilisateur_id, agence_id)
    values (auth.uid(), cible)
  on conflict (utilisateur_id) do update
    set agence_id = excluded.agence_id, demandee_le = clock_timestamp(),
        approuvee_le = null, approuvee_par = null
    where public.demandes_rattachement.agence_id <> excluded.agence_id;

  if exists (select 1 from public.demandes_rattachement d
              where d.utilisateur_id = auth.uid() and d.agence_id = cible
                and d.approuvee_le is not null) then
    delete from public.demandes_rattachement where utilisateur_id = auth.uid();
    insert into public.membres_agence (agence_id, utilisateur_id, role)
      values (cible, auth.uid(), 'membre');
    return cible;
  end if;

  -- En attente d'un administrateur.
  return null;
end
$$;

comment on function public.rejoindre_ou_creer_agence(text) is
  'Cree l''agence du domaine pour le premier arrive, ou l''agence independante d''une adresse grand public. Sur un domaine deja pris, depose une demande et rend null tant qu''un administrateur ne l''a pas acceptee.';

comment on table public.domaines_grand_public is
  'Fournisseurs e-mail grand public. Une adresse de ces domaines ne rejoint jamais une agence par son domaine : elle cree une agence independante, liee a cette adresse.';

comment on table public.agences is
  'Une agence = un domaine e-mail professionnel, ou une adresse grand public pour une agence independante. Le statut decide du droit de collecter des pieces, pas du droit d''avoir un compte.';

-- ---------------------------------------------------------------------------
-- 4. Le locataire retrouve son agence
-- ---------------------------------------------------------------------------
--
-- Corps de la 0085, recherche exceptee. Un domaine seul ne designe plus qu'une
-- agence a domaine propre : sans cette precision, « gmail.com » rattacherait
-- le dossier a une agence independante prise au hasard. Une agence
-- independante se designe par son adresse entiere. Le nom du parametre reste,
-- l'API l'appelle par ce nom.

create or replace function public.rattacher_mon_dossier(domaine_agence text)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare d public.dossiers; a public.agences; cle text := lower(btrim(domaine_agence));
begin
  if public.partie_courante() is distinct from 'locataire' then
    raise exception 'Acces refuse.' using errcode='42501';
  end if;
  select * into d from public.dossiers where id=public.dossier_courant() for update;
  if not found or d.agence_id is not null or d.statut not in ('ouvert','depot_en_cours','complet','garant_insuffisant') then
    raise exception 'Rattachement indisponible.' using errcode='42501';
  end if;
  if position('@' in cle) > 0 then
    select * into a from public.agences where adresse_independante=cle and statut='verifiee';
  else
    select * into a from public.agences
     where domaine=cle and adresse_independante is null and statut='verifiee';
  end if;
  if not found then raise exception 'Agence verifiee introuvable.' using errcode='42501'; end if;
  update public.dossiers set agence_id=a.id,rattache_par_locataire=true where id=d.id;
  perform public.recalculer_dossier(d.id);
  return a.nom;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Un SIREN deja declare ailleurs
-- ---------------------------------------------------------------------------
--
-- Le risque propre a ce chemin : quelqu'un declare, avec une adresse gratuite,
-- le SIREN d'une agence reelle. Le courriel d'activation dit donc a
-- l'operateur combien d'autres agences portent deja ce numero. Reserve au
-- serveur : accordee aux agences, la fonction dirait a n'importe quel compte
-- si une entreprise donnee est cliente.

create function public.autres_agences_du_siren(l_agence uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer
    from public.agences a
    join public.agences b on b.siren = a.siren and b.id <> a.id
   where a.id = l_agence
$$;

revoke all on function public.autres_agences_du_siren(uuid)
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, archive_signature, service_role;
grant execute on function public.autres_agences_du_siren(uuid) to serveur;

-- ---------------------------------------------------------------------------
-- 6. La console d'exploitation
-- ---------------------------------------------------------------------------
--
-- La console (0102) est l'endroit ou l'operateur active une agence. Corps de
-- la 0102, a deux ajouts pres :
--
--   - la fiche dit si l'agence est independante, quand son controle renforce
--     a ete fait, et combien d'autres agences declarent le meme SIREN ;
--   - activer une agence independante exige de decrire le controle renforce.
--     Le motif part au journal de la console avec le geste, et la date du
--     controle est posee dans la meme ecriture. Sans motif, rien n'est ecrit.
--
-- Signatures inchangees, donc droits inchanges.

create or replace function public.exploitation_agence(l_agence uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.agences; resultat jsonb;
begin
  perform public.exiger_exploitant();
  select * into a from public.agences where id = l_agence;
  if not found then
    raise exception 'Agence introuvable.' using errcode = 'P0002';
  end if;
  select jsonb_build_object(
    'id', a.id, 'nom', a.nom, 'domaine', a.domaine, 'statut', a.statut,
    'siren', a.siren, 'carte_pro', a.carte_pro,
    'adresse_independante', a.adresse_independante,
    'controle_renforce_le', a.controle_renforce_le,
    'autres_agences_du_siren', public.autres_agences_du_siren(a.id),
    'activation_demandee_le', a.activation_demandee_le,
    'verifiee_le', a.verifiee_le, 'cree_le', a.cree_le,
    'administrateurs', coalesce((
      select jsonb_agg(u.email order by u.email)
        from public.membres_agence m join auth.users u on u.id = m.utilisateur_id
       where m.agence_id = a.id and m.role = 'admin'), '[]'::jsonb),
    'membres', (select count(*) from public.membres_agence m where m.agence_id = a.id),
    'dossiers_reels', (
      select count(*) from public.dossiers d
       where d.agence_id = a.id and not d.demonstration),
    'essais', (
      select jsonb_build_object(
        'consultations', count(*) filter (where j.action = 'dossier_consulte'),
        'pieces_ouvertes', count(*) filter (where j.action = 'piece_ouverte'),
        'dossiers_pris', count(*) filter (where j.action = 'dossier_transmis'))
        from public.journal_acces j join public.dossiers d on d.id = j.dossier_id
       where d.agence_id = a.id and j.acteur = 'agence')
  ) into resultat;
  perform public.consigner_exploitation('agence_consultee', a.id::text, '{}'::jsonb);
  return resultat;
end
$$;

create or replace function public.exploitation_decider_agence(
  l_agence uuid, le_geste text, statut_attendu text, le_motif text default null
) returns text language plpgsql security definer set search_path = '' as $$
declare a public.agences; nouveau text; motif text := nullif(btrim(coalesce(le_motif, '')), '');
begin
  perform public.exiger_exploitant();
  if le_geste is null or le_geste not in ('verifier', 'suspendre', 'retablir') then
    raise exception 'Geste inconnu.' using errcode = '22023';
  end if;
  if motif is not null and (char_length(motif) > 500 or motif ~ '[\r\n]') then
    raise exception 'Motif invalide.' using errcode = '22023';
  end if;
  select * into a from public.agences where id = l_agence for update;
  if not found then
    raise exception 'Agence introuvable.' using errcode = 'P0002';
  end if;
  if a.statut is distinct from statut_attendu then
    raise exception 'L agence a change depuis sa lecture.' using errcode = '40001';
  end if;
  if le_geste = 'verifier' then
    if a.statut <> 'decouverte' or a.activation_demandee_le is null
       or a.siren is null or a.carte_pro is null then
      raise exception 'Activation impossible dans cet etat.' using errcode = '22023';
    end if;
    if a.adresse_independante is not null then
      -- Le motif dit ce qui a ete controle (numero rappele, source) : il part
      -- au journal avec le geste. Sans lui, pas de verification.
      if motif is null or char_length(motif) < 10 then
        raise exception 'Controle renforce a decrire.' using errcode = '22023';
      end if;
      update public.agences
         set statut = 'verifiee', verifiee_le = now(), controle_renforce_le = now()
       where id = a.id;
    else
      update public.agences set statut = 'verifiee', verifiee_le = now() where id = a.id;
    end if;
    nouveau := 'verifiee';
  elsif le_geste = 'suspendre' then
    if a.statut = 'suspendue' then
      raise exception 'Agence deja suspendue.' using errcode = '22023';
    end if;
    if motif is null then
      raise exception 'Une suspension se motive.' using errcode = '22023';
    end if;
    update public.agences set statut = 'suspendue' where id = a.id;
    nouveau := 'suspendue';
  else
    if a.statut <> 'suspendue' then
      raise exception 'Agence non suspendue.' using errcode = '22023';
    end if;
    nouveau := case when a.verifiee_le is not null and a.siren is not null
                     and a.carte_pro is not null then 'verifiee' else 'decouverte' end;
    update public.agences set statut = nouveau where id = a.id;
  end if;
  perform public.consigner_exploitation(
    'agence_' || case le_geste when 'verifier' then 'verifiee'
                               when 'suspendre' then 'suspendue' else 'retablie' end,
    a.id::text,
    jsonb_strip_nulls(jsonb_build_object('avant', a.statut, 'apres', nouveau, 'motif', motif)));
  return nouveau;
end
$$;
