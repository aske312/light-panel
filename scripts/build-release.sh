#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
OUTPUT="${1:-${ROOT_DIR}/outputs/vps-control-release.tar.gz}"
WORK_DIR="$(mktemp -d)"
STAGE="${WORK_DIR}/vps-control-release"
trap 'rm -rf -- "${WORK_DIR}"' EXIT

for command_name in node npm rsync sha256sum tar; do
  command -v "${command_name}" >/dev/null 2>&1 || { echo "Missing command: ${command_name}" >&2; exit 1; }
done
[[ "$(uname -s)" == "Linux" ]] || { echo "Release must be built on Linux." >&2; exit 1; }

mkdir -p "${STAGE}" "$(dirname -- "${OUTPUT}")"
rsync -a --delete \
  --exclude '.git/' --exclude '.idea/' --exclude '.runtime/' --exclude '.vinext/' \
  --exclude '.wrangler/' --exclude 'node_modules/' --exclude 'dist/' --exclude 'outputs/' \
  --exclude '.env*' --exclude 'venv/' \
  --exclude '.servers/' --exclude 'docs/audit/' --exclude 'docs/backlog/' \
  --exclude 'docs/.audit/' --exclude 'docs/.backlog/' \
  --exclude 'AGENTS.md' --exclude 'tmp/' --exclude 'output/' --exclude 'work/' \
  "${ROOT_DIR}/" "${STAGE}/"

RELEASE_EDITION="${RELEASE_EDITION:-light}"
RELEASE_CHANNEL="${RELEASE_CHANNEL:-production}"
RELEASE_BRANCH="${RELEASE_BRANCH:-$([[ "${RELEASE_CHANNEL}" == "test" ]] && printf test-light || printf light)}"
[[ "${RELEASE_EDITION}" == "light" ]] || { echo "Invalid release edition: ${RELEASE_EDITION}" >&2; exit 1; }
[[ "${RELEASE_CHANNEL}" == "production" || "${RELEASE_CHANNEL}" == "test" ]] \
  || { echo "Invalid release channel: ${RELEASE_CHANNEL}" >&2; exit 1; }
[[ "${RELEASE_BRANCH}" == "light" || "${RELEASE_BRANCH}" == "test-light" ]] \
  || { echo "Invalid release branch: ${RELEASE_BRANCH}" >&2; exit 1; }
commit="${BUILD_COMMIT:-$(git -C "${ROOT_DIR}" rev-parse HEAD 2>/dev/null || printf manual)}"
[[ "${commit}" =~ ^[0-9a-f]{40}$ ]] || { echo "Release requires a full git commit SHA: ${commit}" >&2; exit 1; }
app_version="${RELEASE_VERSION:-$(node -e 'const p=require(process.argv[1]); const v=String(p.version||"1.0.0").split("."); process.stdout.write("v"+[v[0]||"1",v[1]||"0",v[2]||"0"].join("."))' "${ROOT_DIR}/package.json")}"
[[ "${app_version}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Invalid release version: ${app_version}" >&2; exit 1; }
case "$(uname -m)" in
  x86_64|amd64) release_architecture="amd64" ;;
  aarch64|arm64) release_architecture="arm64" ;;
  *) echo "Unsupported release architecture: $(uname -m)" >&2; exit 1 ;;
esac

(
  cd "${ROOT_DIR}"
  export NEXT_PUBLIC_APP_VERSION="${app_version}"
  export NEXT_PUBLIC_BUILD_COMMIT="${commit}"
  export NEXT_PUBLIC_RELEASE_BRANCH="${RELEASE_BRANCH}"
  if [[ -n "${WORKSPACE_WEB_EXCHANGE:-}" && "${release_architecture}" == arm64 ]]; then
    python3 "${WORKSPACE_RELEASE_TOOLS}/web_bundle.py" restore
  else
    if [[ -n "${WORKSPACE_RELEASE_TOOLS:-}" && -n "${WORKSPACE_BUILD_CACHE:-}" ]]; then
      python3 "${WORKSPACE_RELEASE_TOOLS}/build_cache.py" prepare-node --workspace "${ROOT_DIR}"
    else
      npm ci --include=dev --include=optional --ignore-scripts
    fi
    npm run build
    if [[ -n "${WORKSPACE_WEB_EXCHANGE:-}" ]]; then
      python3 "${WORKSPACE_RELEASE_TOOLS}/web_bundle.py" save
    fi
  fi
)
cp -a "${ROOT_DIR}/dist" "${STAGE}/dist"

# Install only packages needed by `vinext start` into the prepared Linux release.
node "${ROOT_DIR}/scripts/runtime-manifest.mjs"
cp -- "${ROOT_DIR}/scripts/runtime/package.json" "${ROOT_DIR}/scripts/runtime/package-lock.json" "${STAGE}/"
if [[ -n "${WORKSPACE_RELEASE_TOOLS:-}" && -n "${WORKSPACE_BUILD_CACHE:-}" ]]; then
  python3 "${WORKSPACE_RELEASE_TOOLS}/build_cache.py" prepare-node --workspace "${STAGE}" \
    --cache "${WORKSPACE_BUILD_CACHE}/runtime-packed" --runtime
else
  ( cd "${STAGE}"; npm ci --include=optional --ignore-scripts )
fi
(
  cd "${STAGE}"
  # The runtime stack uses platform-specific native packages (Rolldown, Sharp,
  # Lightning CSS). Omitting optional dependencies produces a release that
  # builds successfully but cannot start on the target Linux host.
  npm audit --omit=dev --audit-level=low
  node --input-type=module -e "await import('rolldown')"
)

printf 'schema=1\nedition=%s\nchannel=%s\nbranch=%s\nversion=%s\ncommit=%s\nbuilt_at=%s\nplatform=linux\narchitecture=%s\n' \
  "${RELEASE_EDITION}" "${RELEASE_CHANNEL}" "${RELEASE_BRANCH}" "${app_version}" "${commit}" \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${release_architecture}" >"${STAGE}/.prebuilt-release"
(
  cd "${STAGE}"
  find . -type f ! -name release.sha256 -print0 | sort -z | xargs -0 sha256sum >release.sha256
)
if command -v pigz >/dev/null 2>&1; then
  echo "Compressing release with parallel gzip"
  tar -C "${WORK_DIR}" -cf - vps-control-release | pigz >"${OUTPUT}"
else
  tar -C "${WORK_DIR}" -czf "${OUTPUT}" vps-control-release
fi
echo "Prepared release: ${OUTPUT}"
