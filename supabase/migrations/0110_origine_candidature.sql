-- L'origine d'une candidature : le QR code du logement.
--
-- Le lien de candidature d'un logement (0070) se remet desormais aussi par un
-- QR code : sur la fiche de visite, sur l'image que l'agence pose sur ses
-- propres affiches, ou a l'ecran. Ce code porte le meme lien, suivi d'une
-- marque (`?via=fiche`), et la mesure du parcours (0109) sait deja compter a
-- part les dossiers arrives par la : son declencheur lit un reglage local a
-- la transaction, `cloison.origine_candidature`, que personne ne posait
-- encore.
--
-- Cette migration le fait poser par les deux fonctions de candidature, qui
-- recoivent pour cela un second argument, facultatif :
--
--   1. la marque ne sert qu'a ce comptage. Elle n'ouvre aucun droit et ne
--      change rien au rattachement, qui reste celui de la 0070 ;
--   2. une valeur inconnue, vide ou absente ne compte pas : la candidature
--      aboutit, et le journal la range avec celles du lien ;
--   3. le reglage est rendu vide sitot le rattachement fait. Il ne deborde ni
--      sur une autre instruction de la transaction, ni sur une autre
--      candidature.
--
-- L'argument a une valeur par defaut : un appel sans lui, celui de
-- l'application d'avant, trouve toujours sa fonction. Les anciennes
-- signatures sont retirees, sans quoi le meme appel hesiterait entre deux
-- fonctions.

drop function public.candidater_au_logement(text);
drop function public.candidater_dossier_neuf(uuid, text);

-- Le locataire, depuis son espace, avec le code de l'annonce.
create function public.candidater_au_logement(le_code text, l_origine text default null)
returns text
language plpgsql security definer set search_path='' as $$
declare nom text;
begin
  if public.partie_courante() is distinct from 'locataire' then
    raise exception 'Acces refuse.' using errcode='42501';
  end if;
  perform set_config('cloison.origine_candidature',
    case when l_origine = 'fiche' then 'fiche' else '' end, true);
  nom := public.rattacher_au_logement_par_code(public.dossier_courant(), le_code);
  perform set_config('cloison.origine_candidature', '', true);
  return nom;
end;
$$;

-- Le serveur, juste apres avoir ouvert un dossier depuis le lien : le
-- dossier vient d'etre cree et n'a encore aucune agence.
create function public.candidater_dossier_neuf(
  le_dossier uuid, le_code text, l_origine text default null
)
returns text
language plpgsql security definer set search_path='' as $$
declare nom text;
begin
  if not exists(select 1 from public.dossiers d
                 where d.id = le_dossier and d.agence_id is null
                   and d.cree_le > now() - interval '15 minutes') then
    raise exception 'Candidature indisponible.' using errcode='42501';
  end if;
  perform set_config('cloison.origine_candidature',
    case when l_origine = 'fiche' then 'fiche' else '' end, true);
  nom := public.rattacher_au_logement_par_code(le_dossier, le_code);
  perform set_config('cloison.origine_candidature', '', true);
  return nom;
end;
$$;

-- Les droits, explicites, comme dans la 0070 : chaque fonction a sa seule
-- porte.
revoke all on function
  public.candidater_au_logement(text, text),
  public.candidater_dossier_neuf(uuid, text, text)
  from public, anon, authenticated, porteur_lien, serveur, depot_piece, service_role,
       archive_signature, porteur_acte;
grant execute on function public.candidater_au_logement(text, text) to porteur_lien;
grant execute on function public.candidater_dossier_neuf(uuid, text, text) to serveur;

notify pgrst, 'reload schema';
