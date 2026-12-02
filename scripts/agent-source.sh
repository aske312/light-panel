#!/usr/bin/env bash
set -Eeuo pipefail
action="${1:-}"
[[ "${action}" == install || "${action}" == standalone ]] || { echo 'Unknown Agent installation mode' >&2; exit 2; }
shift
[[ ${EUID} -eq 0 ]] || { echo 'Agent installation requires root' >&2; exit 1; }
export DEBIAN_FRONTEND=noninteractive
for binary in git ssh openssl curl tar python3; do
  if ! command -v "${binary}" >/dev/null; then
    apt-get -o DPkg::Lock::Timeout=300 update
    apt-get -o DPkg::Lock::Timeout=300 install -y git openssh-client openssl ca-certificates curl tar python3 util-linux
    break
  fi
done
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec python3 "${source_dir}/agent-release-source.py" "${action}" "$@"
