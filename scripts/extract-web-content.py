import json
import sys

import trafilatura
from trafilatura.metadata import extract_metadata


def main():
    payload = json.loads(sys.stdin.read() or "{}")
    html = payload.get("html") or ""
    url = payload.get("url") or ""
    if not html.strip():
        print(json.dumps({"ok": False, "error": "empty html"}, ensure_ascii=False))
        return

    metadata = extract_metadata(html, default_url=url)
    markdown = trafilatura.extract(
        html,
        url=url or None,
        output_format="markdown",
        include_comments=False,
        include_tables=True,
        include_links=False,
        include_images=True,
        favor_precision=True,
    )
    text = trafilatura.extract(
        html,
        url=url or None,
        output_format="txt",
        include_comments=False,
        include_tables=True,
        include_links=False,
        include_images=False,
        favor_precision=True,
    )

    print(json.dumps({
        "ok": bool((markdown or text or "").strip()),
        "engine": "trafilatura",
        "title": getattr(metadata, "title", "") or "",
        "author": getattr(metadata, "author", "") or "",
        "date": getattr(metadata, "date", "") or "",
        "sitename": getattr(metadata, "sitename", "") or "",
        "markdown": markdown or text or "",
        "text": text or markdown or "",
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
