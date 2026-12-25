#!/usr/bin/env bash
set -euo pipefail
umask 077

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OPEN_DEEP_RESEARCH_DIR="${OPEN_DEEP_RESEARCH_DIR:-$ROOT_DIR/vendor/open_deep_research}"
HOST="${OPEN_DEEP_RESEARCH_HOST:-127.0.0.1}"
PORT="${OPEN_DEEP_RESEARCH_PORT:-2024}"

# LangGraph keeps sizeable transient Python object graphs while a run is active.
# Fewer glibc arenas reduce allocator fragmentation after those objects are released.
export MALLOC_ARENA_MAX="${OPEN_DEEP_RESEARCH_MALLOC_ARENA_MAX:-2}"
export PYTHONMALLOC="${OPEN_DEEP_RESEARCH_PYTHONMALLOC:-malloc}"
# Keep blocking graph work off the shared API event loop so health checks and
# cancellation remain responsive while a long research run is active.
export BG_JOB_ISOLATED_LOOPS="${OPEN_DEEP_RESEARCH_BG_JOB_ISOLATED_LOOPS:-true}"

if [ ! -f "$OPEN_DEEP_RESEARCH_DIR/langgraph.json" ]; then
  echo "Open Deep Research directory is missing: $OPEN_DEEP_RESEARCH_DIR" >&2
  exit 1
fi

UV_BIN="${OPEN_DEEP_RESEARCH_UV_BIN:-}"
if [ -z "$UV_BIN" ]; then
  UV_BIN="$(command -v uv 2>/dev/null || true)"
fi
if [ -z "$UV_BIN" ] && [ -x "${HOME:-}/.local/bin/uv" ]; then
  UV_BIN="${HOME}/.local/bin/uv"
fi
if [ -z "$UV_BIN" ] || [ ! -x "$UV_BIN" ]; then
  echo "uv is required to start Open Deep Research. Install uv first: https://docs.astral.sh/uv/" >&2
  exit 1
fi

cd "$OPEN_DEEP_RESEARCH_DIR"
if [ ! -f .env ] && [ -f .env.enterprise.example ]; then
  cp .env.enterprise.example .env
fi

# The development runtime persists graph checkpoints in this directory.
# Preserve it across normal restarts so Enterprise Wiki can resume the saved
# thread/run. An operator may explicitly archive the state when recovery is
# known to be unsafe; the default must never discard every active checkpoint.
if [ "${OPEN_DEEP_RESEARCH_RESET_STATE_ON_START:-0}" = "1" ] && [ -d .langgraph_api ]; then
  STALE_STATE_ROOT="${OPEN_DEEP_RESEARCH_STALE_STATE_DIR:-/tmp/enterprise-wiki-open-deep-research-stale}"
  mkdir -p "$STALE_STATE_ROOT"
  chmod 700 "$STALE_STATE_ROOT"
  STALE_STATE_TARGET="$STALE_STATE_ROOT/state-$(date '+%Y%m%d-%H%M%S')-$$"
  mv .langgraph_api "$STALE_STATE_TARGET"
  echo "Archived stale Open Deep Research state: $STALE_STATE_TARGET"
fi

validate_runtime() {
  "$UV_BIN" run --locked --python 3.11 python - <<'PY' || return $?
from importlib import metadata
from pathlib import Path

required_files = {
    "langgraph-api": "langgraph_api/utils/stream_codec.py",
    "langgraph-runtime-inmem": "langgraph_runtime_inmem/ops.py",
}
failures = []
for distribution_name, relative_path in required_files.items():
    try:
        distribution = metadata.distribution(distribution_name)
    except metadata.PackageNotFoundError:
        failures.append(f"missing distribution: {distribution_name}")
        continue
    target = Path(distribution.locate_file(relative_path))
    if not target.is_file() or target.stat().st_size == 0:
        failures.append(f"missing runtime file: {relative_path}")
    for installed_file in distribution.files or ():
        installed_path = Path(distribution.locate_file(installed_file))
        if not installed_path.exists():
            failures.append(f"incomplete distribution {distribution_name}: {installed_file}")
            break
if failures:
    raise SystemExit("; ".join(failures))
PY
  "$UV_BIN" pip check >/dev/null || return $?
}

# uv can regard a partially written environment as synchronized when its lock
# marker survived an interrupted install. Verify files used by the background
# worker before accepting traffic; quarantine and rebuild the environment once
# from uv.lock when validation fails.
if ! validate_runtime; then
  if [ -d .venv ]; then
    BROKEN_VENV_ROOT="${OPEN_DEEP_RESEARCH_BROKEN_VENV_DIR:-/tmp/enterprise-wiki-open-deep-research-broken-venv}"
    mkdir -p "$BROKEN_VENV_ROOT"
    chmod 700 "$BROKEN_VENV_ROOT"
    BROKEN_VENV_TARGET="$BROKEN_VENV_ROOT/venv-$(date '+%Y%m%d-%H%M%S')-$$"
    mv .venv "$BROKEN_VENV_TARGET"
    echo "Archived invalid Open Deep Research environment: $BROKEN_VENV_TARGET" >&2
  fi
  echo "Rebuilding Open Deep Research environment from uv.lock." >&2
  validate_runtime
fi

exec "$UV_BIN" run --locked --python 3.11 \
  python3 "$ROOT_DIR/vendor/open_deep_research/wiki_checkpoint_sync.py" langgraph dev --allow-blocking --no-browser --no-reload --host "$HOST" --port "$PORT"
