#!/usr/bin/env bash
# Re-apply the Hatch VM proxy patch to the local 1688-cli install.
# The patch lives in node_modules, so it is lost on reinstall — run this
# after any `npm install 1688-cli`. See INSTALL_LOG.md (2026-12-10) for why.
set -euo pipefail
cd "$(dirname "$0")"
python3 - <<'EOF'
old = """const LAUNCH_OPTS = {
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
};"""
new = """const LAUNCH_OPTS = {
    viewport: { width: 1440, height: 900 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    // Hatch VM fix 2026-12-10: Chromium's own sockets get 403 policy_denied
    // from the egress proxy (see INSTALL_LOG.md). Route via the local forward
    // proxy (local-proxy.py on 127.0.0.1:18081) and ignore the egress proxy's
    // MITM certificate, which Chromium does not trust.
    proxy: { server: 'http://127.0.0.1:18081' },
    ignoreHTTPSErrors: true,
};"""
for f in ['node_modules/1688-cli/dist/session/context.js', 'node_modules/1688-cli/dist/session/shared.js']:
    s = open(f).read()
    if new in s:
        print('already patched', f)
        continue
    assert old in s, f
    open(f, 'w').write(s.replace(old, new))
    print('patched', f)
EOF
