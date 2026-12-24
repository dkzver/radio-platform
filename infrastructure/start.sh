#!/bin/sh
set -eu
: "${ICECAST_SOURCE_PASSWORD:=local-source-password}"
: "${ICECAST_ADMIN_PASSWORD:=local-admin-password}"
: "${ICECAST_RELAY_PASSWORD:=local-relay-password}"
: "${MUSIC_DIR:=/tmp/radio-music}"
export ICECAST_SOURCE_PASSWORD MUSIC_DIR
mkdir -p "$MUSIC_DIR" /run/icecast2 /var/log/icecast2
chown -R nobody:nogroup /run/icecast2 /var/log/icecast2
sed -e "s|@SOURCE_PASSWORD@|${ICECAST_SOURCE_PASSWORD}|g" -e "s|@ADMIN_PASSWORD@|${ICECAST_ADMIN_PASSWORD}|g" -e "s|@RELAY_PASSWORD@|${ICECAST_RELAY_PASSWORD}|g" /etc/icecast2/icecast.xml.template > /etc/icecast2/icecast.xml
exec /usr/bin/supervisord -c /etc/supervisor/conf.d/radio.conf