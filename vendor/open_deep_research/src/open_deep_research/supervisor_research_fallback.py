"""Deterministic fallback when the supervisor spends its budget without research."""

from uuid import uuid4

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage


def has_usable_delegated_research(messages) -> bool:
    """Return whether at least one ConductResearch result contains usable evidence."""
    for message in messages or []:
        if str(getattr(message, "name", "") or "") != "ConductResearch":
            continue
        content = _message_content(message)
        if content and not _is_failed_research(content):
            return True
    return False


async def run_required_research_fallback(researcher_subgraph, state, config) -> dict:
    """Run one bounded research unit and expose it as a normal tool-call pair."""
    research_topic = str(state.get("research_brief", "") or "").strip()
    call_id = f"fallback_conduct_research_{uuid4().hex}"
    call_message = AIMessage(
        content="",
        tool_calls=[{
            "name": "ConductResearch",
            "args": {"research_topic": research_topic},
            "id": call_id,
            "type": "tool_call",
        }],
    )
    raw_notes = ""
    try:
        observation = await researcher_subgraph.ainvoke({
            "researcher_messages": [HumanMessage(content=research_topic)],
            "research_topic": research_topic,
        }, config)
        content = str(
            observation.get(
                "compressed_research",
                "Error synthesizing research report: Maximum retries exceeded",
            )
            or ""
        )
        raw_notes = "\n".join(observation.get("raw_notes", []) or [])
    except Exception as error:
        content = f"Error executing delegated research: {error}"
    return {
        "messages": [
            call_message,
            ToolMessage(
                content=content,
                name="ConductResearch",
                tool_call_id=call_id,
            ),
        ],
        "raw_notes": raw_notes,
        "ok": bool(content) and not _is_failed_research(content),
    }


def _message_content(message) -> str:
    content = getattr(message, "content", "")
    if isinstance(content, str):
        return content.strip()
    if isinstance(content, list):
        return "\n".join(
            str(item.get("text") or item.get("content") or "")
            if isinstance(item, dict)
            else str(item)
            for item in content
        ).strip()
    return ""


def _is_failed_research(content: str) -> bool:
    normalized = str(content or "").strip().lower()
    return normalized.startswith((
        "error executing delegated research",
        "error synthesizing research report",
        "error executing tool",
        "error: did not run this research",
    ))
