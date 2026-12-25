"""Keep LangGraph's normal flush interval and on-disk format, skipping identical snapshots."""

import hashlib
import logging
import os
import sys
import threading
from functools import wraps
from importlib.metadata import version
from pathlib import Path

logger = logging.getLogger("wiki.checkpoints")


class SnapshotDigest:
    """A write-only pickle destination. Never hold a second snapshot in memory."""

    def __init__(self):
        self.digest = hashlib.sha256()

    def write(self, block):
        self.digest.update(block)
        return len(block)


def file_revision(path):
    info = path.stat()
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def disk_digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").digest()


def install_snapshot_guard(store_class, revision=file_revision, read_digest=disk_digest):
    original = store_class.sync
    if getattr(original, "_wiki_guard", False):
        return
    lock = threading.RLock()

    @wraps(original)
    def sync(store):
        path = Path(store.filename)
        if (store.flag != "c" or store.format != "pickle" or store.mode is not None
                or path.parent != Path(".langgraph_api") or not path.name.endswith(".pckl")):
            return original(store)
        with lock:
            try:
                before = revision(path)
                cached = getattr(store, "_wiki_disk_digest", None)
                saved = cached[1] if cached and cached[0] == before else read_digest(path)
                current = SnapshotDigest()
                store.dump(current)
                if saved == current.digest.digest() and revision(path) == before:
                    if cached is None:
                        logger.info("Skipping identical research snapshot %s", path.name)
                    store._wiki_disk_digest = (before, saved)
                    return
            except FileNotFoundError:
                pass  # First save or file removed. Recreate via the native atomic writer.
            except Exception:
                logger.warning("Snapshot comparison unavailable, using native persistence", exc_info=True)

            # A concurrent mutation can change the native dump. Never mark our preview
            # as committed, even after success. Verify the resulting file on next sync.
            store._wiki_disk_digest = None
            return original(store)

    sync._wiki_guard = True
    store_class.sync = sync


def main():
    from langgraph_cli.cli import cli

    # Only the pinned in-process CLI is adapted. An upgrade keeps native durability.
    if version("langgraph-runtime-inmem") == "0.25.0" and version("langgraph-checkpoint") == "4.0.0":
        from langgraph.checkpoint.memory import PersistentDict

        install_snapshot_guard(PersistentDict)
        print("Research checkpoint comparison enabled", flush=True)
    else:
        logger.warning("Untested LangGraph runtime, keeping native checkpoint writes")
    sys.argv = sys.argv[1:]
    return cli()


if __name__ == "__main__":
    sys.exit(main())
