"""Compatibility helpers for LangChain tools from different providers."""

from collections.abc import Mapping


def resolve_tool_name(tool, fallback: str = "web_search") -> str:
    """Return a stable tool name for object-backed and mapping-backed tools."""
    value = getattr(tool, "name", None)
    if not value and isinstance(tool, Mapping):
        value = tool.get("name")
    return str(value or fallback)


def resolve_tool_metadata_name(tool) -> str:
    """Return an optional metadata alias without assuming metadata is a mapping."""
    metadata = getattr(tool, "metadata", None)
    if isinstance(metadata, Mapping):
        return str(metadata.get("name") or "")
    if isinstance(tool, Mapping):
        return str(tool.get("name") or "")
    return ""
