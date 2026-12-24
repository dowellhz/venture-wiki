#!/usr/bin/env python3

import asyncio
import contextlib
import ipaddress
import io
import json
import socket
import sys
from urllib.parse import urlsplit


BLOCKED_HOSTNAMES = {
    "localhost",
    "localhost.localdomain",
    "instance-data",
    "metadata",
    "metadata.google.internal",
}
BLOCKED_HOSTNAME_SUFFIXES = (".localhost", ".local", ".internal", ".home.arpa")
LOCAL_BROWSER_SCHEMES = {"about", "blob", "data"}


async def validate_public_url(url, resolution_cache=None):
    parsed = urlsplit(str(url or "").strip())
    if parsed.scheme not in ("http", "https"):
        raise ValueError("public URL only supports http/https")
    if parsed.username or parsed.password:
        raise ValueError("public URL must not contain credentials")
    hostname = (parsed.hostname or "").strip().lower()
    if not hostname or hostname in BLOCKED_HOSTNAMES:
        raise ValueError("public URL points to a blocked host")
    if any(hostname.endswith(suffix) for suffix in BLOCKED_HOSTNAME_SUFFIXES):
        raise ValueError("public URL points to a blocked host")

    cache = resolution_cache if isinstance(resolution_cache, dict) else {}
    addresses = cache.get(hostname)
    if addresses is None:
        try:
            literal = ipaddress.ip_address(hostname)
            addresses = [literal]
        except ValueError:
            records = await asyncio.to_thread(
                socket.getaddrinfo,
                hostname,
                parsed.port or (443 if parsed.scheme == "https" else 80),
                0,
                socket.SOCK_STREAM,
            )
            addresses = []
            for record in records:
                address = record[4][0].split("%", 1)[0]
                try:
                    addresses.append(ipaddress.ip_address(address))
                except ValueError:
                    continue
        cache[hostname] = addresses
    if not addresses:
        raise ValueError("public URL hostname did not resolve")
    if any(not address.is_global for address in addresses):
        raise ValueError("public URL points to a private or reserved address")
    return parsed.geturl()


async def install_public_network_guard(page, **_kwargs):
    resolution_cache = {}

    async def guard_route(route):
        request_url = route.request.url
        scheme = urlsplit(request_url).scheme.lower()
        if scheme in LOCAL_BROWSER_SCHEMES:
            await route.continue_()
            return
        try:
            await validate_public_url(request_url, resolution_cache)
        except Exception:
            await route.abort("blockedbyclient")
            return
        await route.continue_()

    await page.route("**/*", guard_route)
    return page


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


def markdown_value(result):
    markdown = getattr(result, "markdown", "") or ""
    if isinstance(markdown, str):
        return markdown
    for attr in ("fit_markdown", "raw_markdown", "markdown"):
        value = getattr(markdown, attr, "")
        if value:
            return value
    return str(markdown or "")


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


async def crawl(crawler, payload):
    from crawl4ai import CacheMode, CrawlerRunConfig

    await validate_public_url(payload["url"])
    cache_mode = CacheMode.BYPASS if payload.get("refresh") else CacheMode.ENABLED
    run_config = CrawlerRunConfig(
        cache_mode=cache_mode,
        page_timeout=int(payload.get("timeoutMs") or 20000),
        word_count_threshold=20,
        exclude_external_links=False,
        remove_overlay_elements=True,
        process_iframes=True,
    )
    captured_stdout = io.StringIO()
    with contextlib.redirect_stdout(captured_stdout):
        result = await crawler.arun(url=payload["url"], config=run_config)
    logs = captured_stdout.getvalue().strip()
    if logs:
        print(logs, file=sys.stderr)
    markdown = markdown_value(result)
    text = markdown_to_text(markdown)
    metadata = getattr(result, "metadata", {}) or {}
    title = ""
    if isinstance(metadata, dict):
        title = metadata.get("title") or metadata.get("og:title") or ""
    final_url = getattr(result, "url", "") or payload["url"]
    await validate_public_url(final_url)
    return {
        "url": final_url,
        "finalUrl": final_url,
        "statusCode": getattr(result, "status_code", None),
        "title": title,
        "markdown": markdown,
        "text": text or markdown,
        "error": getattr(result, "error_message", "") or "",
    }


async def main_async():
    from crawl4ai import AsyncWebCrawler, BrowserConfig

    browser_config = BrowserConfig(headless=True, verbose=False)
    captured_stdout = io.StringIO()
    with contextlib.redirect_stdout(captured_stdout):
        crawler = AsyncWebCrawler(config=browser_config)
        crawler.crawler_strategy.set_hook(
            "on_page_context_created",
            install_public_network_guard,
        )
        await crawler.start()
    logs = captured_stdout.getvalue().strip()
    if logs:
        print(logs, file=sys.stderr)
    try:
        while True:
            line = await asyncio.to_thread(sys.stdin.readline)
            if not line:
                break
            request_id = ""
            try:
                payload = json.loads(line)
                request_id = str(payload.get("id") or "")
                if not request_id or not str(payload.get("url") or "").strip():
                    raise ValueError("id and url are required")
                result = await crawl(crawler, payload)
                emit({"id": request_id, "ok": True, "result": result})
            except Exception as error:
                emit({"id": request_id, "ok": False, "error": str(error)})
    finally:
        with contextlib.suppress(Exception):
            await crawler.close()


def main():
    try:
        asyncio.run(main_async())
    except Exception as error:
        print(str(error), file=sys.stderr)
        raise


if __name__ == "__main__":
    main()
