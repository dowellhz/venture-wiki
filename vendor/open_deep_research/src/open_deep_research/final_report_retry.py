"""Retry transient final-report model failures without losing research state."""

import asyncio
import random
import re
from collections.abc import Awaitable, Callable, Sequence
from typing import TypeVar


T = TypeVar("T")
DEFAULT_RETRY_DELAYS_SECONDS = (5.0, 15.0, 45.0)
RETRYABLE_STATUS_CODES = {408, 425, 429}


def model_error_status(error: Exception) -> int:
    """Extract an HTTP status from common model-client exception shapes."""
    for candidate in (
        getattr(error, "status_code", None),
        getattr(error, "status", None),
        getattr(getattr(error, "response", None), "status_code", None),
    ):
        try:
            status = int(candidate)
        except (TypeError, ValueError):
            continue
        if status > 0:
            return status
    match = re.search(r"\b(?:HTTP\s*)?([45]\d{2})\b", str(error), re.IGNORECASE)
    return int(match.group(1)) if match else 0


def is_transient_model_error(error: Exception) -> bool:
    """Return whether a model failure is safe to retry."""
    status = model_error_status(error)
    if status:
        return status >= 500 or status in RETRYABLE_STATUS_CODES
    message = str(error).lower()
    return any(marker in message for marker in (
        "service unavailable",
        "service is too busy",
        "temporarily unavailable",
        "timeout",
        "timed out",
        "connection reset",
        "connection refused",
        "rate limit",
    ))


def retry_delay_seconds(
    retry_index: int,
    delays: Sequence[float] = DEFAULT_RETRY_DELAYS_SECONDS,
    jitter_ratio: float = 0.2,
    random_value: float | None = None,
) -> float:
    """Calculate bounded delay with symmetric jitter for one retry."""
    base_delay = float(delays[retry_index])
    sample = random.random() if random_value is None else min(1.0, max(0.0, random_value))
    multiplier = 1 - jitter_ratio + (2 * jitter_ratio * sample)
    return max(0.0, base_delay * multiplier)


async def invoke_with_transient_retry(
    operation: Callable[[], Awaitable[T]],
    delays: Sequence[float] = DEFAULT_RETRY_DELAYS_SECONDS,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    random_fn: Callable[[], float] = random.random,
) -> T:
    """Invoke a model call and retry only transient failures."""
    for retry_index in range(len(delays) + 1):
        try:
            return await operation()
        except Exception as error:
            if retry_index >= len(delays) or not is_transient_model_error(error):
                raise
            await sleep(retry_delay_seconds(
                retry_index,
                delays=delays,
                random_value=random_fn(),
            ))
    raise RuntimeError("unreachable final report retry state")
