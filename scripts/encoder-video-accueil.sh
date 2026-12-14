#!/usr/bin/env bash
# Encode les versions ordinateur de la video de fond de l'accueil.
#
#   bash scripts/encoder-video-accueil.sh chemin/vers/master-1920.mp4
#
# Le master est la video 1920 x 1080 deja montee (logos de marque et ecran du
# telephone floutes), pas le rush d'origine. Deux fichiers sortent dans
# `public/accueil/` :
#
# - `hero-1920.av1.mp4` : AV1, servi en premier. Environ 300 Ko pour 18 s, contre
#   950 Ko en H.264.
# - `hero-1920.h264.mp4` : H.264, pour les navigateurs qui ne lisent pas l'AV1
#   (Safari sur un appareil sans decodage materiel).
#
# La video est affichee a 45 % d'opacite sur fond noir : c'est sur cette image
# assombrie que les reglages ont ete choisis (SSIM de 0,994 pour l'AV1 et de
# 0,993 pour le H.264 face au master, contre 0,985 pour la version 960 px).
# Un fichier qui change de contenu change de nom, et `SOURCES_VIDEO` dans
# `components/sections/Hero.tsx` suit. `npm run check:perf` verifie le poids.
#
# Demande ffmpeg avec libsvtav1 et libx264. L'encodage AV1 prend quelques
# minutes : le preset 3 est lent, et c'est lui qui donne ce poids.
set -euo pipefail

master="${1:?Chemin du master 1920 x 1080 attendu}"
sortie="$(dirname "$0")/../public/accueil"

ffmpeg -hide_banner -loglevel error -y -i "$master" -map 0:v -an -map_metadata -1 \
  -c:v libsvtav1 -preset 3 -crf 50 -g 250 -pix_fmt yuv420p -svtav1-params tune=0 \
  -movflags +faststart "$sortie/hero-1920.av1.mp4"

ffmpeg -hide_banner -loglevel error -y -i "$master" -map 0:v -an -map_metadata -1 \
  -c:v libx264 -preset veryslow -refs 4 -level:v 4.1 -crf 30 -pix_fmt yuv420p \
  -movflags +faststart "$sortie/hero-1920.h264.mp4"

ls -l "$sortie"/hero-1920.*.mp4
