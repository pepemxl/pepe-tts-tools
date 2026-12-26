#!/bin/sh
# Run the app as the host user so files written to the LOCAL_DATA bind
# mount (profiles, takes, batch output) belong to you, not to root.
#
# Starts as root only to hand ownership of the writable paths to
# APP_UID:APP_GID — this also repairs files left root-owned by older
# versions — then drops privileges. Set APP_UID/APP_GID to `id -u`/`id -g`
# (docker-compose.yml defaults them to 1000).
set -e

if [ "$(id -u)" = "0" ] && [ -n "${APP_UID:-}" ] && [ "${APP_UID}" != "0" ]; then
    APP_GID="${APP_GID:-$APP_UID}"
    mkdir -p "${VOICES_DIR:-/voices}/refs" "${DATA_DIR:-/data}"
    for dir in "${VOICES_DIR:-/voices}" "${DATA_DIR:-/data}" "${TTS_HOME}" "${HF_HOME}"; do
        [ -d "$dir" ] || continue
        # Only touch what isn't already ours: fast on every restart.
        find "$dir" \( ! -user "$APP_UID" -o ! -group "$APP_GID" \) \
            -exec chown -h "$APP_UID:$APP_GID" {} + 2>/dev/null || true
    done
    exec setpriv --reuid="$APP_UID" --regid="$APP_GID" --clear-groups "$@"
fi

exec "$@"
