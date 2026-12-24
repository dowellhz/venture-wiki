#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

REMOTE="${REMOTE:-origin}"
BRANCH="${BRANCH:-main}"
RUN_SYNTAX=1
RUN_TESTS=0
COMMIT_MESSAGE=""

usage() {
  cat <<EOF
Usage: scripts/sync-github.sh [options]

Options:
  -m, --message TEXT   Commit message. Default: "Sync enterprise wiki updates"
  --remote NAME        Git remote. Default: $REMOTE
  --branch NAME        Git branch. Default: $BRANCH
  --skip-check         Skip npm run check:syntax.
  --full-tests         Run npm test before commit.
  -h, --help           Show this help.

Environment overrides are also supported: REMOTE, BRANCH.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    -m|--message)
      COMMIT_MESSAGE="$2"
      shift 2
      ;;
    --remote)
      REMOTE="$2"
      shift 2
      ;;
    --branch)
      BRANCH="$2"
      shift 2
      ;;
    --skip-check)
      RUN_SYNTAX=0
      shift
      ;;
    --full-tests)
      RUN_TESTS=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

log() {
  printf '\n[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

fail() {
  echo "ERROR: $*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "$1 is required"
}

scan_staged_secrets() {
  local files
  files="$(git diff --cached --name-only --diff-filter=ACMR | grep -Ev '^(data/|node_modules/|tmp/|\.venv|\.venv-|backups/)' || true)"
  [ -n "$files" ] || return 0

  local findings=""
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    [ -f "$file" ] || continue
    case "$file" in
      *.png|*.jpg|*.jpeg|*.gif|*.pdf|*.zip|*.woff|*.woff2|*.ttf)
        continue
        ;;
    esac
    local matches
    matches="$(grep -nE -- '-----BEGIN (RSA |OPENSSH |EC |DSA )?PRIVATE KEY-----|sk-[A-Za-z0-9_-]{32,}|xox[baprs]-[A-Za-z0-9-]{20,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}' "$file" 2>/dev/null || true)"
    if [ -n "$matches" ]; then
      findings="${findings}${file}:${matches}"$'\n'
    fi
  done <<< "$files"

  if [ -n "$findings" ]; then
    echo "$findings" >&2
    fail "Potential secrets found in staged files."
  fi
}

require_command git
require_command node
require_command npm

git rev-parse --is-inside-work-tree >/dev/null 2>&1 || fail "Not inside a git repository: $ROOT_DIR"
git remote get-url "$REMOTE" >/dev/null 2>&1 || fail "Git remote not found: $REMOTE"

log "Fetching $REMOTE/$BRANCH"
git fetch "$REMOTE" "$BRANCH"

current_branch="$(git rev-parse --abbrev-ref HEAD)"
if [ "$current_branch" != "$BRANCH" ]; then
  fail "Current branch is $current_branch, expected $BRANCH. Checkout $BRANCH first."
fi

if ! git merge-base --is-ancestor "$REMOTE/$BRANCH" HEAD; then
  fail "Local $BRANCH is behind or diverged from $REMOTE/$BRANCH. Pull/rebase before syncing."
fi

if [ "$RUN_SYNTAX" = "1" ]; then
  log "Running syntax check"
  npm run check:syntax
fi

if [ "$RUN_TESTS" = "1" ]; then
  log "Running full test suite"
  npm test
fi

log "Staging changes"
git add -A

blocked_paths="$(git diff --cached --name-only | grep -E '^(\.env|data/|node_modules/|tmp/|\.venv|\.venv-|backups/)' || true)"
if [ -n "$blocked_paths" ]; then
  echo "$blocked_paths" >&2
  fail "Blocked runtime or secret paths are staged. Check .gitignore before syncing."
fi

log "Checking staged diff"
git diff --cached --check
scan_staged_secrets

if git diff --cached --quiet; then
  log "No staged changes"
else
  if [ -z "$COMMIT_MESSAGE" ]; then
    COMMIT_MESSAGE="Sync enterprise wiki updates"
  fi
  log "Committing: $COMMIT_MESSAGE"
  git commit -m "$COMMIT_MESSAGE"
fi

log "Pushing to $REMOTE/$BRANCH"
git push "$REMOTE" "$BRANCH"

log "GitHub sync complete"
git log --oneline --decorate --max-count=1
