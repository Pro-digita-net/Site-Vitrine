# Lien local ↔ VPS (développement uniquement, jamais déployé sur Coolify).
# Tunnel SSH vers PostgreSQL (aucun port public sur le VPS) + synchronisation additive des médias.
FROM alpine:3.22
RUN apk add --no-cache openssh-client rsync
COPY vps-link.sh /usr/local/bin/vps-link.sh
RUN chmod 755 /usr/local/bin/vps-link.sh
HEALTHCHECK --interval=5s --timeout=3s --start-period=20s --retries=3 CMD nc -z 127.0.0.1 5432 || exit 1
ENTRYPOINT ["/usr/local/bin/vps-link.sh"]
