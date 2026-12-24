"""Provider-specific model compatibility settings."""

from typing import Any


def build_model_runtime_config(
    model: str,
    max_tokens: int,
    api_key: str | None,
) -> dict[str, Any]:
    """Build runtime settings shared by every Open Deep Research model call."""
    config: dict[str, Any] = {
        "model": model,
        "max_tokens": max_tokens,
        "api_key": api_key,
        "tags": ["langsmith:nostream"],
    }
    if _is_deepseek_v4(model):
        config["extra_body"] = {"thinking": {"type": "disabled"}}
    return config


def _is_deepseek_v4(model: str) -> bool:
    normalized = str(model or "").strip().lower()
    return normalized == "deepseek:deepseek-flash" or normalized.startswith("deepseek:deepseek-v4-")
