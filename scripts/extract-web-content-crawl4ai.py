import asyncio
import contextlib
import io
import json
import sys


def markdown_to_text(markdown):
    value = markdown or ""
    lines = []
    for line in value.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        stripped = stripped.lstrip("#").strip()
        stripped = stripped.replace("**", "").replace("__", "").replace("`", "")
        if stripped:
            lines.append(stripped)
    return "\n".join(lines)


def get_markdown_value(result):
    markdown = getattr(result, "markdown", "") or ""
    if isinstance(markdown, str):
        return markdown
    for attr in ("fit_markdown", "raw_markdown", "markdown"):
        value = getattr(markdown, attr, "")
        if value:
            return value
    return str(markdown or "")


async def crawl(url, timeout_ms):
    from crawl4ai import AsyncWebCrawler, BrowserConfig, CacheMode, CrawlerRunConfig

    browser_config = BrowserConfig(headless=True, verbose=False)
    run_config = CrawlerRunConfig(
        cache_mode=CacheMode.ENABLED,
        page_timeout=timeout_ms,
        word_count_threshold=20,
        exclude_external_links=False,
        remove_overlay_elements=True,
        process_iframes=True,
    )
    async with AsyncWebCrawler(config=browser_config) as crawler:
        return await crawler.arun(url=url, config=run_config)


def main():
    payload = json.loads(sys.stdin.read() or "{}")
    url = (payload.get("url") or "").strip()
    timeout_ms = int(payload.get("timeoutMs") or 20000)
    if not url:
        print(json.dumps({"ok": False, "engine": "crawl4ai", "error": "missing url"}, ensure_ascii=False))
        return

    try:
        captured_stdout = io.StringIO()
        with contextlib.redirect_stdout(captured_stdout):
            result = asyncio.run(crawl(url, timeout_ms))
        logs = captured_stdout.getvalue().strip()
        if logs:
            print(logs, file=sys.stderr)
        markdown = get_markdown_value(result)
        text = markdown_to_text(markdown)
        metadata = getattr(result, "metadata", {}) or {}
        title = ""
        if isinstance(metadata, dict):
            title = metadata.get("title") or metadata.get("og:title") or ""
        print(json.dumps({
            "ok": bool((markdown or text).strip()),
            "engine": "crawl4ai",
            "title": title,
            "markdown": markdown,
            "text": text or markdown,
            "error": getattr(result, "error_message", "") or "",
        }, ensure_ascii=False))
    except Exception as error:
        print(json.dumps({
            "ok": False,
            "engine": "crawl4ai",
            "error": str(error),
        }, ensure_ascii=False))


if __name__ == "__main__":
    main()
