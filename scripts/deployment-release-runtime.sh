#!/usr/bin/env bash

prepare_remote_release() {
  remote_bash <<'REMOTE'
set -euo pipefail
validate_release_layout() {
  case "$REMOTE_RELEASE_DIR" in
    "$REMOTE_RELEASES_DIR"/*) ;;
    *) echo "unsafe release directory: $REMOTE_RELEASE_DIR" >&2; exit 1 ;;
  esac
  case "$REMOTE_DEPENDENCY_DIR" in
    "$REMOTE_DEPENDENCIES_DIR"/*) ;;
    *) echo "unsafe dependency directory: $REMOTE_DEPENDENCY_DIR" >&2; exit 1 ;;
  esac
}
move_stale_build_aside() {
  local path="$1"
  if [ ! -e "$path" ]; then return; fi
  local stamp
  stamp="$(date '+%Y%m%d-%H%M%S')"
  mkdir -p "$REMOTE_DIR/backups/deploy"
  mv "$path" "$REMOTE_DIR/backups/deploy/$(basename "$path")-$stamp"
}
link_shared_path() {
  local target="$1"
  local link="$2"
  if [ -e "$link" ] || [ -L "$link" ]; then
    echo "release contains unexpected runtime path: $link" >&2
    exit 1
  fi
  ln -s "$target" "$link"
}
copy_local_dependency_sources() {
  local dependency_build_dir="$1"
  node - "$dependency_build_dir" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");

const releaseDir = process.cwd();
const dependencyBuildDir = path.resolve(process.argv[2]);
const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
const localSources = new Set();
for (const dependency of Object.values(lock.packages || {})) {
  if (!dependency?.link || typeof dependency.resolved !== "string") continue;
  localSources.add(dependency.resolved.replace(/^file:/, ""));
}
for (const relativeSource of localSources) {
  const source = path.resolve(releaseDir, relativeSource);
  const target = path.resolve(dependencyBuildDir, relativeSource);
  if (!source.startsWith(`${releaseDir}${path.sep}`)
      || !target.startsWith(`${dependencyBuildDir}${path.sep}`)) {
    throw new Error(`local dependency escapes release root: ${relativeSource}`);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true, errorOnExist: true });
}
NODE
}
dependency_cache_is_valid() {
  [ -d "$REMOTE_DEPENDENCY_DIR/node_modules" ] \
    && [ "$(cat "$REMOTE_DEPENDENCY_DIR/package-lock.sha256" 2>/dev/null || true)" = "$PACKAGE_LOCK_SHA256" ] \
    || return 1
  ln -s "$REMOTE_DEPENDENCY_DIR/node_modules" node_modules
  if npm ls --omit=dev --depth=0 >/dev/null 2>&1; then
    rm node_modules
    return 0
  fi
  rm node_modules
  echo "Cached production dependencies failed validation; rebuilding them."
  return 1
}
validate_release_layout
mkdir -p "$REMOTE_DIR/data" "$REMOTE_DIR/backups" "$REMOTE_DIR/tmp" \
  "$REMOTE_DIR/outputs" "$REMOTE_DIR/output" "$REMOTE_DEPENDENCIES_DIR"
cd "$REMOTE_RELEASE_DIR"
link_shared_path "$REMOTE_DIR/.env" .env
link_shared_path "$REMOTE_DIR/data" data
link_shared_path "$REMOTE_DIR/backups" backups
link_shared_path "$REMOTE_DIR/tmp" tmp
link_shared_path "$REMOTE_DIR/outputs" outputs
link_shared_path "$REMOTE_DIR/output" output
for runtime_dir in .venv .venv-crawl4ai .venv-search; do
  if [ -d "$REMOTE_DIR/$runtime_dir" ]; then
    link_shared_path "$REMOTE_DIR/$runtime_dir" "$runtime_dir"
  fi
done
mkdir -p "$REMOTE_DIR/vendor/open_deep_research/.langgraph_api"
if [ -d vendor/open_deep_research ]; then
  link_shared_path \
    "$REMOTE_DIR/vendor/open_deep_research/.langgraph_api" \
    vendor/open_deep_research/.langgraph_api
fi

dependency_ready=0
if dependency_cache_is_valid; then
  dependency_ready=1
fi
if [ "$dependency_ready" != "1" ]; then
  dependency_build_dir="$REMOTE_DEPENDENCIES_DIR/.build-$DEPLOY_LOCK_TOKEN"
  move_stale_build_aside "$dependency_build_dir"
  mkdir -p "$dependency_build_dir"
  if [ "$INSTALL_DEPS" = "1" ]; then
    npm ci --omit=dev
    mv node_modules "$dependency_build_dir/node_modules"
  else
    echo "versioned production dependencies are unavailable and install is disabled" >&2
    exit 1
  fi
  copy_local_dependency_sources "$dependency_build_dir"
  printf '%s\n' "$PACKAGE_LOCK_SHA256" > "$dependency_build_dir/package-lock.sha256"
  if [ -e "$REMOTE_DEPENDENCY_DIR" ]; then
    move_stale_build_aside "$REMOTE_DEPENDENCY_DIR"
  fi
  mv "$dependency_build_dir" "$REMOTE_DEPENDENCY_DIR"
fi
link_shared_path "$REMOTE_DEPENDENCY_DIR/node_modules" node_modules
npm ls --omit=dev --depth=0 >/dev/null
npx playwright install chromium --only-shell
node scripts/install-lightpanda-runtime.mjs --install
actual_lock_sha256="$(node -e 'const fs=require("fs");const crypto=require("crypto");process.stdout.write(crypto.createHash("sha256").update(fs.readFileSync("package-lock.json")).digest("hex"))')"
[ "$actual_lock_sha256" = "$PACKAGE_LOCK_SHA256" ] || {
  echo "staged package-lock.json differs from deployed main" >&2
  exit 1
}
node scripts/ensure-postgres-schema.js
REMOTE
}

activate_remote_release() {
  remote_bash <<'REMOTE'
set -euo pipefail
case "$REMOTE_RELEASE_TARGET" in
  releases/*) ;;
  *) echo "unsafe release target: $REMOTE_RELEASE_TARGET" >&2; exit 1 ;;
esac
if [ -e "$REMOTE_CURRENT_LINK" ] && [ ! -L "$REMOTE_CURRENT_LINK" ]; then
  echo "current release path exists but is not a symlink: $REMOTE_CURRENT_LINK" >&2
  exit 1
fi
previous_target="."
if [ -L "$REMOTE_CURRENT_LINK" ]; then
  previous_target="$(readlink "$REMOTE_CURRENT_LINK")"
fi
case "$previous_target" in
  .|releases/*) ;;
  *) echo "unsafe previous release target: $previous_target" >&2; exit 1 ;;
esac
printf '%s\n' "$previous_target" > "$DEPLOY_LOCK_DIR/previous-release"
next_link="$REMOTE_DIR/.current-$DEPLOY_LOCK_TOKEN"
ln -s "$REMOTE_RELEASE_TARGET" "$next_link"
mv -Tf "$next_link" "$REMOTE_CURRENT_LINK"
echo "Activated release target: $REMOTE_RELEASE_TARGET (previous: $previous_target)"
REMOTE
  DEPLOY_RELEASE_ACTIVATED=1
}

rollback_remote_release() {
  if [ "${DEPLOY_RELEASE_ACTIVATED:-0}" != "1" ] || [ "${DEPLOY_RELEASE_COMMITTED:-0}" = "1" ]; then
    return
  fi
  remote_bash <<'REMOTE' || true
set -euo pipefail
current_target="$(readlink "$REMOTE_CURRENT_LINK" 2>/dev/null || true)"
if [ "$current_target" != "$REMOTE_RELEASE_TARGET" ]; then
  echo "Current release changed independently; rollback skipped." >&2
  exit 0
fi
previous_target="$(cat "$DEPLOY_LOCK_DIR/previous-release" 2>/dev/null || true)"
case "$previous_target" in
  .|releases/*) ;;
  *) echo "unsafe rollback target: $previous_target" >&2; exit 1 ;;
esac
rollback_link="$REMOTE_DIR/.rollback-$DEPLOY_LOCK_TOKEN"
ln -s "$previous_target" "$rollback_link"
mv -Tf "$rollback_link" "$REMOTE_CURRENT_LINK"
rm -f "$REMOTE_DIR/data/deploy-worker-maintenance.lock"
sudo systemctl daemon-reload
sudo systemctl restart "$SERVICE_NAME"
if systemctl is-active --quiet open-deep-research.service; then
  sudo systemctl restart open-deep-research.service || true
fi
echo "Rolled back release target to: $previous_target"
REMOTE
  DEPLOY_RELEASE_ACTIVATED=0
}

mark_remote_release_committed() {
  DEPLOY_RELEASE_COMMITTED=1
}
