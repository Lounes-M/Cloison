-- La console d'exploitation : les demandes de droits et les decisions de paiement.
--
-- Les deux registres (0046, 0053) n'etaient atteints que par une connexion
-- PostgreSQL administrative et des scripts locaux. L'operateur y etait un
-- UUID declare par le lanceur : rien ne le rattachait a une personne.
--
-- Cette migration n'ouvre aucun droit de table. Les registres restent fermes
-- a tous les roles de l'API, `serveur` et `service_role` compris, et leurs
-- declencheurs restent seuls juges des transitions, des dates et de
-- l'immuabilite. Ce qui change : des fonctions reservees a l'exploitant en
-- session aal2 (0102) y lisent et y inscrivent, l'operateur devient le compte
-- authentifie, et chaque inscription laisse sa ligne au journal
-- d'exploitation dans la meme transaction.
--
-- Les scripts administratifs continuent de fonctionner tels quels.

-- 1. Le suivi des demandes de droits ----------------------------------------------

-- La derniere etape de chaque demande non echue : la lecture de
-- scripts/examiner-suivi-droits.mjs, bornee a deux cents demandes.
create function public.exploitation_droits(le_filtre text default 'ouverts')
returns table (
  demande uuid, operation uuid, nature text, etat text, recu_le timestamptz,
  repondre_avant timestamptz, effacer_le timestamptz, en_retard boolean
) language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.exiger_exploitant();
  if le_filtre is null or le_filtre not in ('ouverts', 'tous') then
    raise exception 'Filtre inconnu.' using errcode = '22023';
  end if;
  return query
    select s.demande, s.operation, s.nature, s.etat, s.recu_le, s.repondre_avant, s.effacer_le,
           (s.repondre_avant < clock_timestamp() and s.etat not in ('repondu', 'clos'))
      from public.suivi_demandes_droits s
     where s.effacer_le > clock_timestamp()
       and not exists (
         select 1 from public.suivi_demandes_droits n where n.precedente = s.operation)
       and (le_filtre = 'tous' or s.etat <> 'clos')
     order by s.repondre_avant, s.demande
     limit 200;
end
$$;
revoke all on function public.exploitation_droits(text)
  from public, anon, authenticated, service_role, porteur_lien, serveur, depot_piece;
grant execute on function public.exploitation_droits(text) to authenticated;

-- Toute la chaine d'une demande, dans l'ordre. Une chaine echue n'est plus
-- lisible, meme avant sa destruction physique. La consultation est tracee.
create function public.exploitation_droits_demande(la_demande uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare derniere uuid; etapes jsonb; nombre integer;
begin
  perform public.exiger_exploitant();
  select s.operation into derniere
    from public.suivi_demandes_droits s
   where s.demande = la_demande and s.effacer_le > clock_timestamp()
     and not exists (
       select 1 from public.suivi_demandes_droits n where n.precedente = s.operation);
  if derniere is null then
    raise exception 'Suivi introuvable.' using errcode = 'P0002';
  end if;
  with recursive chaine as (
    select s.*, 0 as profondeur
      from public.suivi_demandes_droits s
     where s.demande = la_demande and s.precedente is null
    union all
    select s.*, c.profondeur + 1
      from public.suivi_demandes_droits s join chaine c on s.precedente = c.operation
     where c.profondeur < 100
  )
  select count(*)::integer,
         jsonb_agg(jsonb_build_object(
           'operation', c.operation, 'precedente', c.precedente, 'operateur', c.operateur,
           'operateur_email', u.email, 'nature', c.nature, 'etat', c.etat,
           'recu_le', c.recu_le, 'repondre_avant', c.repondre_avant,
           'effacer_le', c.effacer_le, 'preuve_sha256', c.preuve_sha256,
           'inscrit_le', c.inscrit_le) order by c.profondeur)
    into nombre, etapes
    from chaine c left join auth.users u on u.id = c.operateur;
  if nombre is null or nombre = 0 or nombre > 100
     or (etapes -> (nombre - 1) ->> 'operation')::uuid <> derniere then
    raise exception 'Historique de suivi incoherent.' using errcode = 'XX001';
  end if;
  perform public.consigner_exploitation('droits_consultes', la_demande::text, '{}'::jsonb);
  return jsonb_build_object('demande', la_demande, 'derniere', derniere, 'etapes', etapes);
end
$$;
revoke all on function public.exploitation_droits_demande(uuid)
  from public, anon, authenticated, service_role, porteur_lien, serveur, depot_piece;
grant execute on function public.exploitation_droits_demande(uuid) to authenticated;

-- Inscrire une etape. L'operateur n'est plus declare : c'est l'exploitant
-- authentifie. Pour une suite, la nature et la reception sont reprises de
-- l'etape precedente (elles sont immuables), et les echeances aussi quand
-- elles ne sont pas corrigees. Le declencheur de la 0053 juge tout le reste.
--
-- Rejouer la meme operation avec les memes valeurs n'inscrit rien de plus et
-- rend `false` ; une divergence echoue. Seule une creation est journalisee.
create function public.exploitation_droits_consigner(
  l_operation uuid, la_demande uuid, la_precedente uuid, la_nature text, l_etat text,
  recu timestamptz, repondre timestamptz, effacer timestamptz, la_preuve_sha256 text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  qui uuid := public.exiger_exploitant();
  avant public.suivi_demandes_droits;
  ligne public.suivi_demandes_droits;
  nombre integer;
  cree boolean;
begin
  if l_operation is null or la_demande is null or l_etat is null
     or la_preuve_sha256 is null or la_preuve_sha256 !~ '^[a-f0-9]{64}$' then
    raise exception 'Etape invalide.' using errcode = '22023';
  end if;
  if la_precedente is not null then
    select * into avant from public.suivi_demandes_droits
     where operation = la_precedente and demande = la_demande;
    if not found then
      raise exception 'Revision administrative obsolete' using errcode = '40001';
    end if;
    la_nature := coalesce(la_nature, avant.nature);
    recu := coalesce(recu, avant.recu_le);
    repondre := coalesce(repondre, avant.repondre_avant);
    effacer := coalesce(effacer, avant.effacer_le);
  end if;
  if la_nature is null or recu is null or repondre is null or effacer is null then
    raise exception 'Etape invalide.' using errcode = '22023';
  end if;
  insert into public.suivi_demandes_droits(
    operation, demande, precedente, operateur, nature, etat,
    recu_le, repondre_avant, effacer_le, preuve_sha256)
  values (l_operation, la_demande, la_precedente, qui, la_nature, l_etat,
          recu, repondre, effacer, la_preuve_sha256)
  on conflict (operation) do nothing;
  get diagnostics nombre = row_count;
  cree := nombre = 1;
  select * into ligne from public.suivi_demandes_droits where operation = l_operation;
  if not found
     or row(ligne.demande, ligne.precedente, ligne.operateur, ligne.nature, ligne.etat,
            ligne.recu_le, ligne.repondre_avant, ligne.effacer_le, ligne.preuve_sha256)
        is distinct from
        row(la_demande, la_precedente, qui, la_nature, l_etat,
            recu, repondre, effacer, la_preuve_sha256) then
    raise exception 'Operation administrative divergente' using errcode = '23505';
  end if;
  if cree then
    perform public.consigner_exploitation(
      'droits_etape', la_demande::text,
      jsonb_build_object('operation', l_operation, 'nature', la_nature, 'etat', l_etat));
  end if;
  return cree;
end
$$;
revoke all on function public.exploitation_droits_consigner(
  uuid, uuid, uuid, text, text, timestamptz, timestamptz, timestamptz, text)
  from public, anon, authenticated, service_role, porteur_lien, serveur, depot_piece;
grant execute on function public.exploitation_droits_consigner(
  uuid, uuid, uuid, text, text, timestamptz, timestamptz, timestamptz, text) to authenticated;

-- 2. Les decisions de paiement ------------------------------------------------------

-- Ce qui demande un regard : les sessions dont le registre ou un evenement
-- porte une anomalie, avec la derniere decision inscrite. Celles qui n'en ont
-- aucune d'abord. Une decision n'acquitte rien : l'anomalie reste listee.
create function public.exploitation_paiements()
returns table (
  reference_session text, montant_cents integer, devise text, recu_le timestamptz,
  derniere_decision text, decidee_le timestamptz, decisions integer
) language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.exiger_exploitant();
  return query
    with anomalies as (
      select r.reference_session as reference from public.registre_paiements r where r.anomalie
      union
      select coalesce(e.reference_session, e.reference_objet)
        from public.evenements_paiements e
       where e.anomalie and coalesce(e.reference_session, e.reference_objet) ~ '^cs_'
    )
    select a.reference, r.montant_cents, r.devise, r.recu_le, d.decision, d.inscrit_le,
           (select count(*)::integer from public.decisions_paiements n
             where n.reference_session = a.reference)
      from anomalies a
      left join public.registre_paiements r on r.reference_session = a.reference
      left join lateral (
        select p.decision, p.inscrit_le from public.decisions_paiements p
         where p.reference_session = a.reference
         order by p.inscrit_le desc, p.operation desc limit 1) d on true
     order by (d.decision is null) desc, coalesce(d.inscrit_le, r.recu_le) desc nulls last,
              a.reference
     limit 200;
end
$$;
revoke all on function public.exploitation_paiements()
  from public, anon, authenticated, service_role, porteur_lien, serveur, depot_piece;
grant execute on function public.exploitation_paiements() to authenticated;

-- Le diagnostic d'une session : les memes lectures et la meme forme que
-- scripts/diagnostic-paiement.mjs. Aucun appel au fournisseur, aucune
-- anomalie acquittee. Cinq cents lignes au plus par categorie, sinon refus.
create function public.exploitation_paiement(la_reference text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  reservation jsonb; registre jsonb; observations jsonb; directs jsonb; decisions jsonb;
  evenements jsonb; associees jsonb; tentatives jsonb; tarifs jsonb;
  intentions text[]; versions text[]; partie jsonb;
begin
  perform public.exiger_exploitant();
  if la_reference is null or la_reference !~ '^cs_[A-Za-z0-9_]{1,196}$' then
    raise exception 'Reference invalide.' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into reservation from (
    select dossier_id, session_ref, cree_le, tarif_version, montant_cents, devise
      from public.sessions_paiement where session_ref = la_reference limit 501) x;
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into registre from (
    select reference_session, reference_paiement, dossier_id, source_dossier, montant_cents,
           devise, tarif_version, marque, anomalie, recu_le, survenu_le, origine, paye_fournisseur
      from public.registre_paiements where reference_session = la_reference limit 501) x;
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into observations from (
    select id, reference_session, reference_paiement, montant_cents, devise, paye, observe_le
      from public.rapprochements_paiements where reference_session = la_reference
     order by observe_le, id limit 501) x;
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into directs from (
    select reference_paiement from public.evenements_paiements
     where reference_session = la_reference or reference_objet = la_reference limit 501) x;
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into decisions from (
    select d.operation, d.operateur, u.email as operateur_email, d.decision, d.rapport_sha256,
           d.rapport_observe_le, d.compte_base, d.inscrit_le
      from public.decisions_paiements d left join auth.users u on u.id = d.operateur
     where d.reference_session = la_reference order by d.inscrit_le, d.operation limit 501) x;
  if reservation = '[]'::jsonb and registre = '[]'::jsonb and observations = '[]'::jsonb
     and directs = '[]'::jsonb and decisions = '[]'::jsonb then
    raise exception 'Session inconnue.' using errcode = 'P0002';
  end if;
  -- Un evenement peut garder une ancienne reference PaymentIntent : on les
  -- reunit avant de lire les suites, pour ne pas perdre un remboursement.
  select coalesce(array_agg(distinct i), '{}'::text[]) into intentions from (
    select e ->> 'reference_paiement' as i
      from jsonb_array_elements(registre || observations || directs) e) t
   where i is not null;
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into evenements from (
    select id, nature, reference_objet, reference_paiement, reference_session, source_dossier,
           montant_cents, devise, tarif_version, etat, survenu_le, recu_le, anomalie
      from public.evenements_paiements
     where reference_session = la_reference or reference_objet = la_reference
        or reference_paiement = any(intentions)
     order by survenu_le, id limit 501) x;
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into associees from (
    select reference_session, reference_paiement, source_dossier, montant_cents, devise,
           tarif_version, marque, anomalie, origine, paye_fournisseur
      from public.registre_paiements
     where reference_session <> la_reference and reference_paiement = any(intentions)
     order by reference_session limit 501) x;
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into tentatives from (
    select reference_session, essaye_le from public.tentatives_rapprochement
     where reference_session = la_reference limit 501) x;
  select coalesce(array_agg(distinct v), '{}'::text[]) into versions from (
    select e ->> 'tarif_version' as v
      from jsonb_array_elements(reservation || registre || evenements || associees) e) t
   where v is not null;
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into tarifs from (
    select version, montant_cents, devise from public.tarifs_paiement
     where version = any(versions) order by version limit 501) x;
  foreach partie in array array[reservation, registre, observations, evenements, associees,
                                tentatives, tarifs, decisions] loop
    if jsonb_array_length(partie) > 500 then
      raise exception 'Historique trop volumineux.' using errcode = '54000';
    end if;
  end loop;
  perform public.consigner_exploitation('paiement_consulte', la_reference, '{}'::jsonb);
  return jsonb_build_object(
    'version', 1, 'observe_le', clock_timestamp(), 'reference_session', la_reference,
    'reservation', reservation, 'registre', registre, 'observations', observations,
    'evenements', evenements, 'sessions_associees', associees, 'tentatives', tentatives,
    'tarifs', tarifs, 'decisions', decisions);
end
$$;
revoke all on function public.exploitation_paiement(text)
  from public, anon, authenticated, service_role, porteur_lien, serveur, depot_piece;
grant execute on function public.exploitation_paiement(text) to authenticated;

-- Inscrire une decision. Meme contrat que scripts/consigner-decision-paiement.mjs :
-- la decision porte l'empreinte et la date du rapport examine, le rejeu
-- identique d'une operation n'inscrit rien de plus, une divergence echoue.
-- L'operateur est l'exploitant authentifie. Une decision ne modifie ni le
-- registre, ni les compteurs, ni un remboursement.
create function public.exploitation_paiement_decider(
  l_operation uuid, la_reference text, la_decision text,
  le_rapport_sha256 text, rapport_observe timestamptz
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  qui uuid := public.exiger_exploitant();
  ligne public.decisions_paiements;
  nombre integer;
  cree boolean;
begin
  if l_operation is null or la_reference is null or la_decision is null
     or le_rapport_sha256 is null or rapport_observe is null then
    raise exception 'Decision invalide.' using errcode = '22023';
  end if;
  insert into public.decisions_paiements(
    operation, operateur, reference_session, decision, rapport_sha256, rapport_observe_le)
  values (l_operation, qui, la_reference, la_decision, le_rapport_sha256, rapport_observe)
  on conflict (operation) do nothing;
  get diagnostics nombre = row_count;
  cree := nombre = 1;
  select * into ligne from public.decisions_paiements where operation = l_operation;
  if not found
     or row(ligne.operateur, ligne.reference_session, ligne.decision, ligne.rapport_sha256,
            ligne.rapport_observe_le)
        is distinct from
        row(qui, la_reference, la_decision, le_rapport_sha256, rapport_observe) then
    raise exception 'Decision administrative divergente' using errcode = '23505';
  end if;
  if cree then
    perform public.consigner_exploitation(
      'paiement_decision', la_reference,
      jsonb_build_object('operation', l_operation, 'decision', la_decision));
  end if;
  return cree;
end
$$;
revoke all on function public.exploitation_paiement_decider(uuid, text, text, text, timestamptz)
  from public, anon, authenticated, service_role, porteur_lien, serveur, depot_piece;
grant execute on function public.exploitation_paiement_decider(uuid, text, text, text, timestamptz)
  to authenticated;

-- 3. La synthese de l'accueil compte aussi ces deux files ---------------------------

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
    'agences_verifiees', (select count(*) from public.agences where statut = 'verifiee'),
    'agences_suspendues', (select count(*) from public.agences where statut = 'suspendue'),
    'droits_ouverts', (select count(*) from public.exploitation_droits('ouverts')),
    'droits_en_retard', (
      select count(*) from public.exploitation_droits('ouverts') d where d.en_retard),
    'paiements_a_examiner', (
      select count(*) from public.exploitation_paiements() p where p.derniere_decision is null));
end
$$;

notify pgrst, 'reload schema';
