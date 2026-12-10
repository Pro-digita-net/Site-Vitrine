#!/bin/sh
# Lien local ↔ VPS Hostinger pour `npm run dev` (jamais utilisé en production).
#
# 1. Tunnel SSH : ce conteneur porte, sur le réseau local `pd-vitrine-db`, le MÊME alias d'hôte que la base
#    Vitrine sur Coolify. La DATABASE_URL de production fonctionne donc telle quelle en local.
#    PostgreSQL n'est jamais exposé publiquement : le tunnel vise l'IP interne du conteneur de la base.
# 2. Médias : synchronisation ADDITIVE dans les deux sens (fichiers adressés par empreinte SHA-256,
#    jamais modifiés) entre le volume local et le volume du backend de production. Aucune suppression.
set -eu

: "${PD_VPS_HOST:?PD_VPS_HOST requis}"
: "${PD_DB_ALIAS:?PD_DB_ALIAS requis}"
PD_VPS_USER="${PD_VPS_USER:-root}"
PD_DB_NETWORK="${PD_DB_NETWORK:-pd-vitrine-db}"
PD_MEDIA_SYNC="${PD_MEDIA_SYNC:-on}"
PD_MEDIA_SYNC_SECONDS="${PD_MEDIA_SYNC_SECONDS:-10}"

log() { echo "[vps-link] $*"; }

mkdir -p /root/.ssh
cp /keys/id /root/.ssh/id && chmod 600 /root/.ssh/id
if [ -f /keys/known_hosts ]; then cp /keys/known_hosts /root/.ssh/known_hosts; fi
OPTS="-i /root/.ssh/id -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o ConnectTimeout=10"
TARGET="$PD_VPS_USER@$PD_VPS_HOST"
remote() { ssh $OPTS "$TARGET" "$@"; }

tunnel() {
  while true; do
    ip="$(remote "docker inspect -f '{{(index .NetworkSettings.Networks \"$PD_DB_NETWORK\").IPAddress}}' '$PD_DB_ALIAS'" 2>/dev/null || true)"
    if [ -n "$ip" ] && [ "$ip" != "<no value>" ]; then
      log "tunnel PostgreSQL : $PD_DB_ALIAS:5432 → $ip:5432 (réseau $PD_DB_NETWORK du VPS)"
      ssh $OPTS -N -o ExitOnForwardFailure=yes -L "0.0.0.0:5432:$ip:5432" "$TARGET" || true
      log "tunnel interrompu, reconnexion dans 3 s"
    else
      log "base $PD_DB_ALIAS introuvable sur le VPS (SSH ou conteneur indisponible), nouvel essai dans 5 s"
      sleep 2
    fi
    sleep 3
  done
}

media() {
  dir="${PD_REMOTE_MEDIA_DIR:-}"
  while [ -z "$dir" ]; do
    # Volume réellement monté sur /data/media par le backend Vitrine de production (nom choisi par Coolify).
    dir="$(remote "c=\$(docker ps --filter name=pd-vitrine-backend- --format '{{.Names}}' | head -n1); [ -n \"\$c\" ] && docker inspect -f '{{range .Mounts}}{{if eq .Destination \"/data/media\"}}{{.Source}}{{end}}{{end}}' \"\$c\"" 2>/dev/null || true)"
    [ -n "$dir" ] || { log "volume médias de production introuvable, nouvel essai dans 30 s"; sleep 30; }
  done
  log "médias : synchronisation additive avec $dir toutes les ${PD_MEDIA_SYNC_SECONDS} s"
  while true; do
    rsync -a --ignore-existing --exclude '*.tmp' -e "ssh $OPTS" "$TARGET:$dir/" /media/ 2>/dev/null || log "médias : récupération impossible pour l'instant"
    rsync -a --ignore-existing --exclude '*.tmp' --chown=1000:1000 -e "ssh $OPTS" /media/ "$TARGET:$dir/" 2>/dev/null || log "médias : envoi impossible pour l'instant"
    chown -R 1000:1000 /media 2>/dev/null || true
    sleep "$PD_MEDIA_SYNC_SECONDS"
  done
}

mkdir -p /media && chown 1000:1000 /media 2>/dev/null || true
if [ "$PD_MEDIA_SYNC" = "on" ]; then media & fi
tunnel
