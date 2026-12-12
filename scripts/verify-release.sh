#!/usr/bin/env bash
set -Eeuo pipefail

archive="$(realpath "${1:?Usage: verify-release.sh ARCHIVE}")"
work="$(mktemp -d)"
server_pid=""
cleanup() {
  if [[ -n "${server_pid}" ]]; then
    kill "${server_pid}" 2>/dev/null || true
    wait "${server_pid}" 2>/dev/null || true
  fi
  rm -rf -- "${work}"
}
trap cleanup EXIT
tar -xzf "${archive}" -C "${work}" --no-same-owner
cd "${work}/vps-control-release"
sha256sum -c release.sha256 >"${work}/checksums.log"
if [[ -n "${WORKSPACE_RELEASE_TOOLS:-}" ]]; then
  python3 "${WORKSPACE_RELEASE_TOOLS}/web_bundle.py" verify-release
fi
grep -Fxq 'edition=light' .prebuilt-release
grep -Eq '^channel=(production|test)$' .prebuilt-release
grep -Eq '^branch=(light|test-light)$' .prebuilt-release
grep -Fxq 'platform=linux' .prebuilt-release
if [[ -n "${BUILD_COMMIT:-}" ]]; then
  grep -Fxq "commit=${BUILD_COMMIT}" .prebuilt-release
fi
case "$(uname -m)" in
  x86_64|amd64) grep -Fxq 'architecture=amd64' .prebuilt-release ;;
  aarch64|arm64) grep -Fxq 'architecture=arm64' .prebuilt-release ;;
  *) exit 1 ;;
esac
port="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')"
export WRANGLER_LOG_PATH="${work}/wrangler.log"
node node_modules/vinext/dist/cli.js start --hostname 127.0.0.1 --port "${port}" >"${work}/web.log" 2>&1 &
server_pid=$!
ready=no
for attempt in $(seq 1 60); do
  if curl --fail --silent "http://127.0.0.1:${port}/" >"${work}/page.html"; then
    ready=yes
    break
  fi
  kill -0 "${server_pid}" 2>/dev/null || break
  sleep 1
done
if [[ "${ready}" != yes ]]; then
  cat "${work}/web.log" >&2
  exit 1
fi
grep -qi '<html' "${work}/page.html"
python3 - "${work}/page.html" "http://127.0.0.1:${port}" <<'PY_ASSETS'
from pathlib import Path
import re
import sys
import urllib.request
html = Path(sys.argv[1]).read_text()
assets = set(re.findall(r'(?:src|href)="(/[^\"]+\.(?:css|js))"', html))
if not assets:
    raise ValueError('The packaged page has no client assets')
for path in assets:
    with urllib.request.urlopen(sys.argv[2]+path, timeout=10) as response:
        expected = 'text/css' if path.endswith('.css') else 'javascript'
        if response.status != 200 or expected not in response.headers.get('Content-Type', '') or not response.read(64):
            raise ValueError('A packaged client asset is unavailable: '+path)
print('Verified packaged CSS and JavaScript assets:', len(assets))
PY_ASSETS
printf 'Verified Light archive checksums, identity and HTTP startup: %s\n' "${archive}"
