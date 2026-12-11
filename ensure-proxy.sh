#!/usr/bin/env bash
# Start the local CONNECT forward proxy (local-proxy.py) if it is not
# already listening on 127.0.0.1:18081. Chromium must go through it:
# the egress proxy returns 403 policy_denied to Chromium's own sockets,
# but allows the same CONNECT bytes forwarded by this local proxy.
# See INSTALL_LOG.md (2026-12-10). No credentials are stored here.
set -euo pipefail
cd "$(dirname "$0")"
if (exec 3<>/dev/tcp/127.0.0.1/18081) 2>/dev/null; then
  exec 3>&- 3<&-
  exit 0
fi
nohup python3 local-proxy.py > .local-proxy.log 2>&1 &
for _ in $(seq 1 20); do
  if (exec 3<>/dev/tcp/127.0.0.1/18081) 2>/dev/null; then
    exec 3>&- 3<&-
    exit 0
  fi
  sleep 0.5
done
echo "local-proxy did not start (see .local-proxy.log)" >&2
exit 1
