# Lots de déploiement manuels (0033 à 0056)

Ce dossier est une archive : il ne reçoit plus de fichier.

Chaque fichier est le lot qui a appliqué à la main, en production, la migration
du même numéro. Un lot reprend le corps de la migration dans une seule
transaction et l'encadre de deux contrôles : `empreinte_schema()` doit rendre
l'empreinte attendue avant, puis l'empreinte prévue après, sinon tout est
annulé. La série commence à 0033 parce que `empreinte_schema()` naît avec la
migration 0032.

## Pourquoi la série s'arrête à 0056

Les migrations suivantes n'ont pas de lot ici, et il n'y a pas lieu d'en
écrire après coup : un lot ne vaut que par les empreintes relevées sur la
production au moment de l'application.

Depuis le 22 novembre 2026, le workflow `Migrations`
(`.github/workflows/migrations.yml`, `scripts/appliquer-migrations.sh`)
applique à la fusion dans `main` chaque migration de `supabase/migrations/`
qui n'est pas encore inscrite au registre
`supabase_migrations.schema_migrations`, une transaction par migration. Les
migrations appliquées à la main avant cette date s'y inscrivent sans être
rejouées (opération `reference`).

Pour savoir ce qui est appliqué, lancer le workflow à la main avec
l'opération `verifier` : elle liste ce qui reste en attente et n'écrit rien.
La dérive du schéma est surveillée à part, par `/api/schema` et le workflow
`Supervision`.

## Numéros absents de `supabase/migrations/`

Deux numéros manquent dans `main`. Ce ne sont pas des migrations retirées, et
la production ne les attend pas.

- **0062** : pris par le brouillon de récupération MFA par codes à usage
  unique (PR 181, `0062_sessions_recuperation.sql`), jamais fusionné. La série
  passe de 0061 à 0063.
- **0098** : sauté le 24 novembre 2026, quand trois branches menées en
  parallèle ont pris 0096, 0097 et 0099. Aucun fichier ne l'a jamais porté.

Une nouvelle migration prend le numéro qui suit le plus grand de `main`, pas
un numéro sauté. Si la PR 181 est reprise, sa migration est à renuméroter de
la même façon.
