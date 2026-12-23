-- Inviter mon agence : le locataire invite une agence absente de Cloison.
--
-- Un dossier ouvert par son locataire ne rejoint qu'une agence deja verifiee
-- (0022, 0106). Quand l'agence du locataire n'est pas inscrite, ou pas encore
-- verifiee, le formulaire repondait « cette operation n'a pas abouti », et le
-- dossier restait sans personne pour le lire.
--
-- Cette migration transforme l'impasse en invitation :
--
--   1. le locataire designe son agence comme il le fait deja, par son domaine
--      ou par son adresse entiere chez un fournisseur grand public, et donne
--      son accord pour que le dossier lui soit rattache des qu'elle sera
--      verifiee. L'invitation est liee a cette designation, jamais a un lien :
--      seule une agence verifiee qui tient ce domaine, ou cette adresse,
--      recevra le dossier. C'est la regle de `rattacher_mon_dossier`, differee ;
--   2. Cloison ecrit a l'agence une seule fois, si le locataire le demande. Le
--      courriel entre en file dans la transaction qui le compte : une
--      invitation n'en fait pas partir deux. La base ne voit jamais l'adresse
--      a laquelle il part, seulement deux empreintes calculees par
--      l'application, gardees trente jours pour ne pas ecrire deux fois a la
--      meme adresse, ni plus de trois fois a un meme domaine ;
--   3. le destinataire peut refuser toute nouvelle invitation. Son refus est
--      une empreinte de son adresse, et rien d'autre ;
--   4. des que l'agence est verifiee, les dossiers qui l'attendaient lui sont
--      rattaches, dans la transaction qui la verifie. Le locataire est prevenu
--      par la file des notifications (0027), l'agence aussi, comme pour tout
--      rattachement (0071) ;
--   5. la console d'exploitation voit qui est invite, par combien de dossiers,
--      et ou en est son inscription. Elle ne voit pas l'adresse d'une agence
--      independante qui n'a pas encore de compte ;
--   6. la mesure du parcours (0109) compte trois faits de plus, toujours sans
--      donnee de dossier : une agence invitee, un rattachement venu d'une
--      invitation, et un lien d'invitation ouvert par un bailleur particulier.
--
-- Rien du dossier n'est lisible par l'agence avant sa verification : jusque
-- la, le dossier n'a pas d'agence. Aucun role ne lit les nouvelles tables.
-- Tout passe par des fonctions.

-- ---------------------------------------------------------------------------
-- 1. Les tables
-- ---------------------------------------------------------------------------

-- Une invitation en cours par dossier. Elle part avec le dossier, et s'efface
-- des qu'il rejoint une agence ou qu'il n'est plus ouvert (section 5).
create table public.invitations_agence (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  -- Ce qui designe l'agence, comme pour `rattacher_mon_dossier` (0106) : un
  -- domaine propre, ou l'adresse entiere chez un fournisseur grand public.
  cle text not null check (cle = lower(btrim(cle)) and char_length(cle) between 4 and 180
                           and cle ~ '^([a-z0-9._%+-]+@)?[a-z0-9.-]+\.[a-z]{2,}$'),
  -- Le code du lien que le locataire transmet, et que porte le courriel. Il
  -- ouvre une page qui ne montre rien du dossier, et ne rattache rien.
  code uuid not null unique default gen_random_uuid(),
  creee_le timestamptz not null default clock_timestamp(),
  -- Le seul courriel de Cloison a l'agence pour cette invitation, s'il est parti.
  courriel_le timestamptz
);
create index invitations_agence_cle on public.invitations_agence (cle);

-- Ce que Cloison a ecrit, pour ne pas le refaire : l'empreinte de l'adresse,
-- et celle de son domaine quand il est propre a l'agence. Trente jours, puis
-- la ligne part (section 9). Le dossier n'est garde que pour son plafond.
create table public.courriels_invitation (
  id bigint generated always as identity primary key,
  dossier_id uuid references public.dossiers(id) on delete set null,
  adresse text not null check (adresse ~ '^[0-9a-f]{64}$'),
  domaine text check (domaine is null or domaine ~ '^[0-9a-f]{64}$'),
  envoye_le timestamptz not null default clock_timestamp()
);
create index courriels_invitation_adresse on public.courriels_invitation (adresse);
create index courriels_invitation_domaine on public.courriels_invitation (domaine)
  where domaine is not null;
create index courriels_invitation_dossier on public.courriels_invitation (dossier_id)
  where dossier_id is not null;
create index courriels_invitation_date on public.courriels_invitation (envoye_le);

-- Les adresses qui ne veulent plus recevoir d'invitation. Une empreinte que
-- l'application calcule sans cle : une rotation de la cle maitresse ne doit
-- pas faire oublier un refus.
create table public.oppositions_invitation (
  empreinte text primary key check (empreinte ~ '^[0-9a-f]{64}$'),
  inscrite_le timestamptz not null default clock_timestamp()
);

alter table public.invitations_agence enable row level security;
alter table public.courriels_invitation enable row level security;
alter table public.oppositions_invitation enable row level security;
revoke all on public.invitations_agence, public.courriels_invitation,
  public.oppositions_invitation
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

comment on table public.invitations_agence is
  'L''invitation qu''un locataire adresse a une agence absente de Cloison, tant que son dossier est ouvert et sans agence. La designation de l''agence, jamais l''adresse a laquelle le courriel part. Aucun role ne lit la table.';
comment on table public.courriels_invitation is
  'Les courriels d''invitation partis depuis trente jours : des empreintes, pour ne pas ecrire deux fois a une meme adresse. Aucun role ne lit la table.';
comment on table public.oppositions_invitation is
  'Les adresses qui ont refuse toute nouvelle invitation : une empreinte par adresse. Aucun role ne lit la table.';

-- ---------------------------------------------------------------------------
-- 2. Ce qui designe une agence, et quand un dossier peut l'inviter
-- ---------------------------------------------------------------------------

-- La designation saisie devient une cle : l'adresse entiere chez un
-- fournisseur grand public, le domaine sinon, meme quand le locataire a saisi
-- une adresse. Un domaine grand public seul ne designe personne (0106).
create function public.cle_d_invitation(la_designation text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare saisie text := lower(btrim(coalesce(la_designation, ''))); le_domaine text;
begin
  if char_length(saisie) not between 4 and 180 then return null; end if;
  if position('@' in saisie) > 0 then
    if saisie !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' then return null; end if;
    le_domaine := split_part(saisie, '@', 2);
    if exists(select 1 from public.domaines_grand_public g where g.domaine = le_domaine) then
      return saisie;
    end if;
    return le_domaine;
  end if;
  if saisie !~ '^[a-z0-9.-]+\.[a-z]{2,}$' then return null; end if;
  if exists(select 1 from public.domaines_grand_public g where g.domaine = saisie) then
    return null;
  end if;
  return saisie;
end;$$;

-- L'agence qu'une cle designe, verifiee ou non. Une au plus : le domaine est
-- unique entre agences a domaine propre, l'adresse entre independantes (0106).
create function public.agence_de_la_cle(la_cle text) returns uuid
language sql stable security definer set search_path = '' as $$
  select a.id from public.agences a
   where case when position('@' in la_cle) > 0 then a.adresse_independante = la_cle
              else a.domaine = la_cle and a.adresse_independante is null end
   order by a.cree_le, a.id limit 1;
$$;

-- Les conditions de `rattacher_mon_dossier`, et l'echeance : un dossier reel,
-- ouvert, sans agence, dans les temps. Le dossier d'un second garant (0067)
-- suit son principal.
create function public.dossier_invitable(le_dossier uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.dossiers d
     where d.id = le_dossier and d.agence_id is null and not d.demonstration
       and d.dossier_principal is null and d.expire_le > now()
       and d.statut in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant'));
$$;

-- Deux transactions sur la meme agence passent l'une apres l'autre : celle
-- qui invite, et celle qui verifie l'agence. Sans ce verrou, une invitation
-- ecrite pendant la verification ne serait vue par personne.
create function public.verrouiller_invitations(la_cle text) returns void
language sql security definer set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('cloison:invitation:' || la_cle, 0));
$$;

-- ---------------------------------------------------------------------------
-- 3. Le locataire
-- ---------------------------------------------------------------------------

-- Inviter, ou rattacher tout de suite si l'agence est deja verifiee : entre
-- l'echec du rattachement et l'invitation, l'operateur a pu l'activer. Une
-- seconde invitation pour une autre agence remplace la premiere, avec un
-- nouveau code ; la meme designation rend l'invitation telle qu'elle est.
-- L'ordre des verrous est le meme partout : la cle, le dossier, l'invitation.
create function public.inviter_mon_agence(la_designation text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d public.dossiers;
  a public.agences;
  v public.invitations_agence;
  la_cle text;
begin
  if public.partie_courante() is distinct from 'locataire' then
    raise exception 'Acces refuse.' using errcode = '42501';
  end if;
  la_cle := public.cle_d_invitation(la_designation);
  if la_cle is null then
    raise exception 'Agence a designer par son domaine ou son adresse.' using errcode = '22023';
  end if;
  perform public.verrouiller_invitations(la_cle);
  select * into d from public.dossiers where id = public.dossier_courant() for update;
  if not found or not public.dossier_invitable(d.id) then
    raise exception 'Invitation indisponible.' using errcode = '42501';
  end if;
  select * into a from public.agences where id = public.agence_de_la_cle(la_cle);
  if found and a.statut = 'verifiee' then
    update public.dossiers set agence_id = a.id, rattache_par_locataire = true where id = d.id;
    perform public.recalculer_dossier(d.id);
    return jsonb_build_object('etat', 'rattache', 'agence', a.nom);
  end if;
  insert into public.invitations_agence(dossier_id, cle) values (d.id, la_cle)
  on conflict (dossier_id) do update
    set cle = excluded.cle, code = gen_random_uuid(),
        creee_le = clock_timestamp(), courriel_le = null
    where public.invitations_agence.cle <> excluded.cle;
  select * into v from public.invitations_agence where dossier_id = d.id;
  return jsonb_build_object('etat', 'invitee', 'cle', v.cle, 'code', v.code,
                            'creee_le', v.creee_le, 'courriel_le', v.courriel_le);
end;$$;

-- Le locataire retire son invitation tant qu'elle n'est pas honoree : le
-- lien ne mene plus nulle part, et l'agence ne recevra pas le dossier.
create function public.retirer_mon_invitation() returns boolean
language plpgsql security definer set search_path = '' as $$
declare le_dossier uuid; nombre integer;
begin
  if public.partie_courante() is distinct from 'locataire' then
    raise exception 'Acces refuse.' using errcode = '42501';
  end if;
  select d.id into le_dossier from public.dossiers d
   where d.id = public.dossier_courant() for update;
  if not found then return false; end if;
  delete from public.invitations_agence where dossier_id = le_dossier;
  get diagnostics nombre = row_count;
  return nombre > 0;
end;$$;

-- Ce que le locataire lit de son invitation : qui, depuis quand, le code de
-- son lien, et si Cloison a ecrit.
create function public.mon_invitation() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('cle', v.cle, 'code', v.code, 'creee_le', v.creee_le,
                            'courriel_le', v.courriel_le)
    from public.invitations_agence v
   where public.partie_courante() = 'locataire' and v.dossier_id = public.dossier_courant()
     and public.dossier_invitable(v.dossier_id);
$$;

-- ---------------------------------------------------------------------------
-- 4. Le serveur : le courriel, la page du lien, le refus
-- ---------------------------------------------------------------------------

-- Le courriel entre en file et l'invitation le note, d'un seul geste : un
-- envoi ne part ni deux fois ni zero, comme pour les liens (0037, 0108).
--
-- Les plafonds vivent ici, avec ce qu'ils comptent, et non dans les empreintes
-- de debit, qui ne durent qu'une heure (0087) : deux courriels par dossier,
-- un par adresse et trois par domaine propre en trente jours, quarante par
-- jour pour tout Cloison. Ils bornent ce qu'un locataire, ou quelqu'un qui en
-- ouvrirait mille, peut faire recevoir a un tiers.
--
-- La base ne recoit pas l'adresse : l'application l'a comparee a la cle de
-- l'invitation avant de calculer ses empreintes. Ce que la base verifie, c'est
-- que la cle n'a pas change depuis, et qu'une agence independante n'a pas
-- d'empreinte de domaine : le sien est celui de milliers d'autres.
create function public.mettre_invitation_en_file(
  identifiant uuid, chiffre text, le_dossier uuid, la_cle text,
  l_adresse text, le_domaine text, l_opposition text
) returns text
language plpgsql security definer set search_path = '' as $$
declare v public.invitations_agence; echeance timestamptz; nombre integer;
begin
  if identifiant is null or chiffre is null or length(chiffre) = 0
     or length(chiffre) > 1048576 then
    raise exception 'Contenu chiffre requis' using errcode = 'check_violation';
  end if;
  if l_adresse is null or l_adresse !~ '^[0-9a-f]{64}$'
     or l_opposition is null or l_opposition !~ '^[0-9a-f]{64}$'
     or (le_domaine is not null and le_domaine !~ '^[0-9a-f]{64}$')
     or la_cle is null or (position('@' in la_cle) > 0) <> (le_domaine is null) then
    raise exception 'Empreintes attendues en sha256 hexadecimal.' using errcode = 'check_violation';
  end if;
  -- Un seul envoi se decide a la fois : aucun plafond ne se contourne par la course.
  perform pg_advisory_xact_lock(hashtextextended('cloison:courriels-invitation', 0));
  delete from public.courriels_invitation
   where envoye_le <= clock_timestamp() - interval '30 days';
  select d.expire_le into echeance from public.dossiers d where d.id = le_dossier for update;
  if not found or not public.dossier_invitable(le_dossier) then return 'absente'; end if;
  select * into v from public.invitations_agence i
   where i.dossier_id = le_dossier and i.cle = la_cle for update;
  if not found then return 'absente'; end if;
  if v.courriel_le is not null then return 'deja'; end if;
  if exists(select 1 from public.oppositions_invitation o where o.empreinte = l_opposition) then
    return 'opposition';
  end if;
  select count(*) into nombre from public.courriels_invitation c where c.dossier_id = le_dossier;
  if nombre >= 2 then return 'plafond'; end if;
  if exists(select 1 from public.courriels_invitation c where c.adresse = l_adresse) then
    return 'plafond';
  end if;
  if le_domaine is not null then
    select count(*) into nombre from public.courriels_invitation c where c.domaine = le_domaine;
    if nombre >= 3 then return 'plafond'; end if;
  end if;
  select count(*) into nombre from public.courriels_invitation c
   where c.envoye_le > clock_timestamp() - interval '1 day';
  if nombre >= 40 then return 'plafond'; end if;
  insert into public.courriels_sortants(id, contenu, expire_le)
  values (identifiant, chiffre, echeance)
  on conflict (id) do nothing;
  insert into public.courriels_invitation(dossier_id, adresse, domaine)
  values (le_dossier, l_adresse, le_domaine);
  update public.invitations_agence set courriel_le = clock_timestamp()
   where dossier_id = le_dossier;
  return 'envoye';
end;$$;

-- La page du lien : a qui l'invitation s'adresse, et rien du dossier. L'adresse
-- d'une agence independante est masquee, la page s'ouvre sans compte. Un code
-- inconnu, retire, honore ou echu ne rend rien, sans dire lequel.
create function public.invitation_par_code(le_code uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
           'cle', case when position('@' in v.cle) > 0
                       then left(v.cle, 1) || '***@' || split_part(v.cle, '@', 2)
                       else v.cle end,
           'independante', position('@' in v.cle) > 0)
    from public.invitations_agence v
   where v.code = le_code and public.dossier_invitable(v.dossier_id);
$$;

-- Qui ouvre le lien peut dire qu'il n'est pas une agence mais un bailleur
-- particulier. Le fait s'ecrit au journal des parcours, une fois par dossier,
-- sans rien qui designe celui qui le dit.
create function public.signaler_bailleur_particulier(le_code uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare le_dossier uuid;
begin
  select v.dossier_id into le_dossier from public.invitations_agence v
   where v.code = le_code and public.dossier_invitable(v.dossier_id);
  if not found then return false; end if;
  perform public.inscrire_etape_parcours(le_dossier, 'bailleur_particulier');
  return true;
end;$$;

-- Le refus d'une adresse : plus aucun courriel d'invitation ne lui est ecrit.
-- L'application n'appelle cette fonction qu'avec une empreinte qu'elle a
-- elle-meme scellee dans le courriel recu a cette adresse.
create function public.opposer_invitation(l_empreinte text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if l_empreinte is null or l_empreinte !~ '^[0-9a-f]{64}$' then return false; end if;
  insert into public.oppositions_invitation(empreinte) values (l_empreinte)
  on conflict (empreinte) do nothing;
  return true;
end;$$;

-- ---------------------------------------------------------------------------
-- 5. L'agence verifiee recoit les dossiers qui l'attendaient
-- ---------------------------------------------------------------------------

-- Les invitations d'une agence qui vient d'etre verifiee, une par une. Le
-- dossier d'abord, l'invitation ensuite : si le locataire l'a retiree entre
-- la lecture et le verrou, elle n'est plus la, et le dossier n'est pas
-- rattache. Le rattachement est celui de `rattacher_mon_dossier` : meme
-- drapeau, meme recalcul, donc meme tarif pour le locataire (0085).
create function public.rattacher_dossiers_invites(l_agence uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare a public.agences; la_cle text; i record; nombre integer := 0; retiree integer;
begin
  select * into a from public.agences where id = l_agence;
  if not found or a.statut <> 'verifiee' then return 0; end if;
  la_cle := coalesce(a.adresse_independante, a.domaine);
  perform public.verrouiller_invitations(la_cle);
  for i in
    select v.dossier_id from public.invitations_agence v
     where v.cle = la_cle order by v.creee_le, v.dossier_id
  loop
    perform 1 from public.dossiers d where d.id = i.dossier_id for update;
    delete from public.invitations_agence
     where dossier_id = i.dossier_id and cle = la_cle;
    get diagnostics retiree = row_count;
    if retiree > 0 and public.dossier_invitable(i.dossier_id) then
      -- La mesure du parcours lit d'ou vient ce rattachement (0109, 0110).
      perform set_config('cloison.origine_candidature', 'invitation', true);
      update public.dossiers set agence_id = a.id, rattache_par_locataire = true
       where id = i.dossier_id;
      perform set_config('cloison.origine_candidature', '', true);
      perform public.recalculer_dossier(i.dossier_id);
      insert into public.notifications_statut(dossier_id, statut)
      values (i.dossier_id, 'agence_rejointe');
      nombre := nombre + 1;
    end if;
  end loop;
  return nombre;
end;$$;

-- La regle est attachee a la donnee, pas a la console : quel que soit le
-- chemin qui verifie une agence (la console, la ligne SQL du courriel
-- d'activation, le retablissement apres une suspension), ses invitations sont
-- honorees dans la meme transaction. Il en va de meme d'une agence verifiee
-- dont l'operateur corrige le domaine ou l'adresse : aucune invitation ne
-- reste en attente d'une agence qui est deja la.
create function public.honorer_invitations() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.rattacher_dossiers_invites(new.id);
  return null;
end;$$;

create trigger invitations_honorees_a_la_creation after insert on public.agences
  for each row when (new.statut = 'verifiee')
  execute function public.honorer_invitations();
create trigger invitations_honorees after update on public.agences
  for each row
  when (new.statut = 'verifiee'
        and (old.statut is distinct from new.statut
             or old.domaine is distinct from new.domaine
             or old.adresse_independante is distinct from new.adresse_independante))
  execute function public.honorer_invitations();

-- Un dossier qui rejoint une agence par un autre chemin, ou qui n'est plus
-- ouvert, n'invite plus personne. Une condition plutot qu'une liste de
-- colonnes : un declencheur anterieur peut changer le statut sans que la
-- requete le nomme.
create function public.nettoyer_invitation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.invitations_agence where dossier_id = new.id;
  return null;
end;$$;

create trigger invitation_nettoyee after update on public.dossiers
  for each row
  when ((old.agence_id is null and new.agence_id is not null)
        or (old.statut is distinct from new.statut
            and new.statut not in ('ouvert', 'depot_en_cours', 'complet', 'garant_insuffisant')))
  execute function public.nettoyer_invitation();

-- ---------------------------------------------------------------------------
-- 6. Le locataire est prevenu
-- ---------------------------------------------------------------------------
--
-- Meme fonction qu'en 0071, un evenement de plus : `agence_rejointe`, que
-- `rattacher_dossiers_invites` programme. Il reste valable tant que le dossier
-- a une agence et n'est ni pris, ni refuse, ni clos, comme `rattache`. Seul le
-- locataire a un courriel pour lui ; l'agence recoit celui de `rattache`.

create or replace function public.notifications_a_livrer(le_dossier uuid default null)
returns table(id uuid,dossier jsonb,contacts text[])
language sql security definer set search_path='' as $$
  with perimees as (
    delete from public.notifications_statut n using public.dossiers d
    where n.dossier_id=d.id and d.expire_le <= now() returning n.id
  )
  select n.id,
    jsonb_build_object('id',d.id,'reference',d.reference,'statut',
      case
       when n.statut in ('rattache','agence_rejointe') then case when d.agence_id is not null
        and d.statut in ('ouvert','depot_en_cours','complet','garant_insuffisant')
        then n.statut else 'obsolete' end
       when n.complement_id is not null then case when exists(
        select 1 from public.complements_documentaires c where c.id=n.complement_id and c.dossier_id=d.id and d.statut in ('ouvert','depot_en_cours','complet','garant_insuffisant')
        and ((n.statut='complement_demande' and c.etat='demande' and n.cree_le>=c.attendu_depuis)
         or (n.statut='complement_fourni' and c.etat='fourni' and n.cree_le>=c.fourni_le))
       ) then n.statut else 'obsolete' end
       when d.statut=n.statut then n.statut else 'obsolete' end,
      'email_locataire',d.email_locataire,'email_garant',d.email_garant,
      'demonstration',d.demonstration,
      'secondaire',d.dossier_principal is not null),
    array(select u.email from public.membres_agence m
      join auth.users u on u.id=m.utilisateur_id
      join public.agences a on a.id=m.agence_id
      left join public.preferences_notifications p on p.utilisateur_id=m.utilisateur_id
      where a.id=d.agence_id and a.statut='verifiee'
      and u.email_confirmed_at is not null
      and split_part(lower(u.email),'@',2)=lower(a.domaine)
      and (coalesce(p.mode,'tous')='tous' or (p.mode='mes' and exists(
        select 1 from public.affectations_dossiers f where f.dossier_id=d.id and f.membre_id=m.utilisateur_id))))
  from public.notifications_statut n join public.dossiers d on d.id=n.dossier_id
  where d.expire_le > now() and (le_dossier is null or n.dossier_id=le_dossier)
  order by n.cree_le,n.id limit 20;
$$;
revoke all on function public.notifications_a_livrer(uuid) from public,anon,authenticated,porteur_lien,depot_piece;
grant execute on function public.notifications_a_livrer(uuid) to serveur;

-- ---------------------------------------------------------------------------
-- 7. La mesure du parcours
-- ---------------------------------------------------------------------------

-- Deux etapes de plus au journal de la 0109, et une origine de plus pour le
-- rattachement. Toujours sans detail qui designe quelqu'un : ni la cle de
-- l'invitation, ni son code.
alter table public.journal_parcours drop constraint journal_parcours_etape_check;
alter table public.journal_parcours add constraint journal_parcours_etape_check
  check (etape in (
    'cree', 'rattache', 'garant_designe', 'paye', 'premier_depot', 'complet',
    'garant_insuffisant', 'complement_demande', 'pris', 'refuse', 'clos',
    'acte_prepare', 'acte_refuse', 'acte_valide', 'acte_signe', 'acte_regle', 'purge',
    'garantie_declaree', 'dossier_locataire_partage',
    'agence_invitee', 'bailleur_particulier'
  ));
alter table public.journal_parcours drop constraint journal_parcours_detail;
alter table public.journal_parcours add constraint journal_parcours_detail
  check (case etape
    when 'cree' then coalesce(detail in ('agence', 'locataire'), false)
    when 'rattache' then
      coalesce(detail in ('candidature', 'fiche', 'domaine', 'invitation'), false)
    else detail is null end);

-- Corps de la 0109, une origine de plus.
create or replace function public.suivre_parcours_dossier() returns trigger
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
    -- Par le domaine de l'agence, par l'invitation que l'agence a honoree en
    -- se faisant verifier (0114), ou par le lien de candidature d'un logement.
    -- Ce lien se lit aussi sur la fiche de visite du logement. La fonction qui
    -- rattache le dit par un reglage local a sa transaction, que personne
    -- d'autre ne pose.
    perform public.inscrire_etape_parcours(new.id, 'rattache',
      case when new.logement_id is null then
             case when current_setting('cloison.origine_candidature', true) = 'invitation'
                  then 'invitation' else 'domaine' end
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

-- L'invitation s'ecrit avec la ligne qui nait. Changer d'agence invitee ne
-- cree pas de ligne, et une etape ne se franchit qu'une fois : un locataire
-- qui retire puis invite de nouveau ne compte pas deux fois.
create function public.suivre_parcours_invitation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.inscrire_etape_parcours(new.dossier_id, 'agence_invitee');
  return new;
end;$$;
create trigger parcours_agence_invitee after insert on public.invitations_agence
  for each row execute function public.suivre_parcours_invitation();

-- Memes regroupements qu'en 0112, trois compteurs de plus, a la suite des
-- compteurs existants. Le type rendu change : la fonction est recreee. Les
-- deux lectures de l'exploitant la lisent par nom de colonne et n'ont pas a
-- changer ; le code deja deploye ignore les colonnes qu'il ne connait pas.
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
  origine_invitation integer, agences_invitees integer, bailleurs_particuliers integer,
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
      min(j.heure) filter (where j.etape = 'dossier_locataire_partage') as dossier_locataire_partage,
      min(j.heure) filter (where j.etape = 'agence_invitee') as agence_invitee,
      min(j.heure) filter (where j.etape = 'bailleur_particulier') as bailleur_particulier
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
    (count(*) filter (where d.ouverture = 'locataire' and d.rattachement = 'invitation'))::integer,
    count(d.agence_invitee)::integer,
    count(d.bailleur_particulier)::integer,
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
-- 8. La console d'exploitation
-- ---------------------------------------------------------------------------

-- Les agences invitees, une ligne par designation : combien de dossiers
-- l'attendent, depuis quand, si Cloison lui a ecrit, et ou en est son compte
-- s'il existe. Celles dont l'activation est demandee d'abord, puis les plus
-- attendues. L'adresse d'une agence independante sans compte est masquee :
-- la console n'a pas a connaitre l'adresse d'un tiers qui n'a rien demande.
-- Une lecture, sans ligne de journal : aucune fiche n'est ouverte.
create function public.exploitation_invitations()
returns table (
  cle text, independante boolean, dossiers integer, premiere_le timestamptz,
  courriels integer, agence_id uuid, agence text, statut text,
  activation_demandee_le timestamptz
) language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.exiger_exploitant();
  return query
    with invitees as (
      select v.cle, count(*)::integer as dossiers, min(v.creee_le) as premiere_le,
             (count(*) filter (where v.courriel_le is not null))::integer as courriels
        from public.invitations_agence v
       where public.dossier_invitable(v.dossier_id)
       group by v.cle
    )
    select case when position('@' in i.cle) > 0 and a.id is null
                then left(i.cle, 1) || '***@' || split_part(i.cle, '@', 2)
                else i.cle end,
           position('@' in i.cle) > 0,
           i.dossiers, i.premiere_le, i.courriels,
           a.id, a.nom, a.statut, a.activation_demandee_le
      from invitees i
      left join public.agences a on a.id = public.agence_de_la_cle(i.cle)
     order by (a.statut = 'decouverte' and a.activation_demandee_le is not null) desc nulls last,
              i.dossiers desc, i.premiere_le, i.cle
     limit 200;
end
$$;

-- Corps de la 0103, un compteur de plus : les agences invitees.
create or replace function public.exploitation_synthese()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.exiger_exploitant();
  return jsonb_build_object(
    'activations_en_attente', (
      select count(*) from public.agences
       where statut = 'decouverte' and activation_demandee_le is not null),
    'plus_ancienne_activation', (
      select min(activation_demandee_le) from public.agences
       where statut = 'decouverte' and activation_demandee_le is not null),
    'demandes_nouvelles', (
      select count(*) from public.demandes_agence where statut = 'nouvelle'),
    'invitations_en_attente', (
      select count(distinct v.cle) from public.invitations_agence v
       where public.dossier_invitable(v.dossier_id)),
    'agences_verifiees', (select count(*) from public.agences where statut = 'verifiee'),
    'agences_suspendues', (select count(*) from public.agences where statut = 'suspendue'),
    'droits_ouverts', (select count(*) from public.exploitation_droits('ouverts')),
    'droits_en_retard', (
      select count(*) from public.exploitation_droits('ouverts') d where d.en_retard),
    'paiements_a_examiner', (
      select count(*) from public.exploitation_paiements() p where p.derniere_decision is null));
end
$$;

-- ---------------------------------------------------------------------------
-- 9. Le debit de la page d'invitation, et la purge des empreintes
-- ---------------------------------------------------------------------------
--
-- Meme fonction qu'en 0108, un sujet de plus : le courriel que le locataire
-- demande pour son invitation et, sur la page du lien, ouverte a qui le tient,
-- le geste de se dire bailleur particulier. Dix par quart d'heure et par
-- adresse IP. Le refus s'en passe : l'application verifie le code de son jeton
-- avant tout appel a la base.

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

    -- L'invitation d'une agence (0114) : le courriel que le locataire demande
    -- et, sur la page du lien, le geste de se dire bailleur particulier.
    when 'invitation_ip' then
      plafond := 10; duree := interval '15 minutes';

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

-- Meme fonction qu'en 0109, un geste de plus : les empreintes des courriels
-- d'invitation partent au bout de trente jours, meme si plus personne n'invite.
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
  delete from public.courriels_invitation where id in (
    select id from public.courriels_invitation where envoye_le < now()-interval '30 days' order by envoye_le limit 5000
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
  'Detruit les cles et met les octets expires en file, deux cents dossiers par passage, detache le parcours de chaque dossier purge, et retire les demandes d''agence de plus de douze mois, les lignes du journal des parcours de plus de vingt-quatre mois et les empreintes des courriels d''invitation de plus de trente jours. Le travailleur doit ensuite appeler Storage.remove et acquitter chaque chemin.';

-- ---------------------------------------------------------------------------
-- 10. Les droits, explicites
-- ---------------------------------------------------------------------------

revoke all on function
  public.cle_d_invitation(text),
  public.agence_de_la_cle(text),
  public.dossier_invitable(uuid),
  public.verrouiller_invitations(text),
  public.inviter_mon_agence(text),
  public.retirer_mon_invitation(),
  public.mon_invitation(),
  public.mettre_invitation_en_file(uuid, text, uuid, text, text, text, text),
  public.invitation_par_code(uuid),
  public.signaler_bailleur_particulier(uuid),
  public.opposer_invitation(text),
  public.rattacher_dossiers_invites(uuid),
  public.honorer_invitations(),
  public.nettoyer_invitation(),
  public.suivre_parcours_invitation(),
  public.pilote_regroupements(integer),
  public.exploitation_invitations()
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;

grant execute on function
  public.inviter_mon_agence(text),
  public.retirer_mon_invitation(),
  public.mon_invitation()
  to porteur_lien;

grant execute on function
  public.mettre_invitation_en_file(uuid, text, uuid, text, text, text, text),
  public.invitation_par_code(uuid),
  public.signaler_bailleur_particulier(uuid),
  public.opposer_invitation(text)
  to serveur;

grant execute on function public.exploitation_invitations() to authenticated;

notify pgrst, 'reload schema';
