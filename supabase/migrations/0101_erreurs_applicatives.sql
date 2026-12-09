-- Compter les erreurs serveur que personne ne voyait.
--
-- Une erreur non rattrapee partait dans les journaux de l'hebergeur, sans
-- compteur ni alerte : il fallait deja chercher pour l'apprendre.
-- `instrumentation.ts` appelle desormais `noter_erreur_applicative` a chaque
-- erreur que Next capture, et la supervision horaire lit le total recent.
--
-- Le registre est anonyme par construction. Il ne garde que trois choses :
--   tranche   le debut de la tranche de dix minutes ou l'erreur est survenue ;
--   origine   ou Next l'a capturee : page, route, action ou proxy ;
--   nombre    combien de fois.
-- Ni chemin (un lien de capacite y figure), ni message, ni en-tete, ni
-- identifiant de dossier ou de personne : la fonction n'accepte rien d'autre
-- que l'origine, et la refuse hors de ces quatre valeurs.
--
-- Trente jours d'historique suffisent a voir une tendance ; l'ecriture purge
-- le reste au passage. Le compteur d'une tranche est plafonne : une tempete
-- d'erreurs ne peut pas le faire deborder.

create table public.erreurs_applicatives (
 tranche timestamptz not null,
 origine text not null check(origine in ('page','route','action','proxy')),
 nombre integer not null check(nombre between 1 and 1000000),
 primary key(tranche,origine)
);
comment on table public.erreurs_applicatives is
 'Nombre d''erreurs serveur par tranche de dix minutes et par origine. Aucune donnee de requete, de dossier ou de personne.';
alter table public.erreurs_applicatives enable row level security;
revoke all on public.erreurs_applicatives
 from public,anon,authenticated,porteur_lien,serveur,depot_piece,archive_signature,service_role;

create function public.noter_erreur_applicative(l_origine text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if l_origine is null or l_origine not in ('page','route','action','proxy') then
  raise exception 'Origine invalide';
 end if;
 delete from public.erreurs_applicatives where tranche<now()-interval '30 days';
 insert into public.erreurs_applicatives as e(tranche,origine,nombre)
 values(date_bin(interval '10 minutes',now(),timestamptz '2000-01-01 00:00:00+00'),l_origine,1)
 on conflict(tranche,origine) do update set nombre=least(e.nombre+1,1000000);
end;$$;

-- Le total de l'heure ecoulee. Soixante-dix minutes, parce qu'une tranche est
-- datee de son debut : la supervision passe toutes les heures, et une erreur
-- survenue juste apres son passage doit encore etre la au suivant.
create function public.erreurs_applicatives_recentes()
returns integer language sql stable security definer set search_path='' as $$
 select least(coalesce(sum(nombre),0),2147483647)::integer
 from public.erreurs_applicatives
 where tranche>now()-interval '70 minutes' and tranche<=now();
$$;

revoke all on function public.noter_erreur_applicative(text),public.erreurs_applicatives_recentes()
 from public,anon,authenticated,porteur_lien,serveur,depot_piece,archive_signature,service_role;
grant execute on function public.noter_erreur_applicative(text),public.erreurs_applicatives_recentes()
 to serveur;
notify pgrst,'reload schema';
