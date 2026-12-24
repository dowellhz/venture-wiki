"""Bounded client for Enterprise Wiki's ODR search contract."""

import json
import urllib.error
import urllib.request
from typing import Any, Dict, List


def search_enterprise_wiki(
    *,
    queries: List[str],
    max_results: int,
    max_result_chars: int,
    endpoint: str,
    auth_token: str = "",
    scope: str = "mixed",
) -> str:
    """Search the controlled Wiki API and return compact model-readable text."""
    normalized_queries = _unique_queries(queries)
    if not normalized_queries:
        return "No Enterprise Wiki search queries provided."
    collected: List[Dict[str, Any]] = []
    failures = []
    for query in normalized_queries:
        try:
            response = _post_search(
                endpoint=endpoint,
                auth_token=auth_token,
                payload={
                    "query": query,
                    "subject": query,
                    "scope": scope,
                    "limit": max_results,
                },
            )
            if not response.get("ok", False):
                failures.append(f"{query}: {response.get('error') or 'search rejected'}")
                continue
            for result in response.get("results") or []:
                collected.append({**result, "query": query})
        except Exception as error:
            failures.append(f"{query}: {error}")
    results = _dedupe_results(collected, max_results * len(normalized_queries))
    if not results:
        if failures:
            raise RuntimeError("; ".join(failures))
        return "No Enterprise Wiki search results found."
    return _format_results(results, max_result_chars, failures)


def _post_search(*, endpoint: str, auth_token: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    headers = {"Content-Type": "application/json"}
    if auth_token:
        headers["Authorization"] = f"Bearer {auth_token}"
    request = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")[:500]
        raise RuntimeError(f"HTTP {error.code} {detail}") from error


def _unique_queries(queries: List[str]) -> List[str]:
    seen = set()
    unique = []
    for value in queries:
        query = str(value or "").strip()
        key = query.casefold()
        if query and key not in seen:
            seen.add(key)
            unique.append(query)
    return unique


def _dedupe_results(results: List[Dict[str, Any]], limit: int) -> List[Dict[str, Any]]:
    unique: Dict[str, Dict[str, Any]] = {}
    for result in results:
        title = str(result.get("title") or "").strip()
        url = str(result.get("url") or "").strip()
        key = url or title.casefold()
        if not key:
            continue
        current = unique.get(key)
        if current is None or _confidence(result) > _confidence(current):
            unique[key] = result
    return list(unique.values())[:max(1, limit)]


def _confidence(result: Dict[str, Any]) -> float:
    try:
        return float(result.get("confidence") or 0)
    except (TypeError, ValueError):
        return 0


def _format_results(
    results: List[Dict[str, Any]],
    max_result_chars: int,
    failures: List[str],
) -> str:
    lines = []
    for index, result in enumerate(results, start=1):
        title = result.get("title") or result.get("url") or "Untitled"
        url = result.get("url") or ""
        source_type = result.get("sourceType") or "unknown"
        snippet = str(result.get("snippet") or "")[:max_result_chars]
        lines.append(
            f"{index}. {title}\nSource: {source_type}\nURL: {url}\n"
            f"Query: {result.get('query') or ''}\nContent: {snippet}"
        )
    if failures:
        lines.append("Partial search failures: " + "; ".join(failures))
    return "\n\n".join(lines)
