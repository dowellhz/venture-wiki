import unittest

from langchain_core.messages import ToolMessage

from open_deep_research.supervisor_research_fallback import (
    has_usable_delegated_research,
    run_required_research_fallback,
)


class FakeResearcherSubgraph:
    def __init__(self, result=None, error=None):
        self.result = result or {}
        self.error = error
        self.calls = []

    async def ainvoke(self, payload, config):
        self.calls.append((payload, config))
        if self.error:
            raise self.error
        return self.result


class SupervisorResearchFallbackTest(unittest.IsolatedAsyncioTestCase):
    async def test_runs_one_bounded_research_unit_and_emits_tool_pair(self):
        researcher = FakeResearcherSubgraph({
            "compressed_research": "已验证研究结论：https://example.com/source",
            "raw_notes": ["原始研究记录"],
        })

        result = await run_required_research_fallback(
            researcher,
            {"research_brief": "研究 Token 效率"},
            {"configurable": {"max_search_queries": 3}},
        )

        self.assertTrue(result["ok"])
        self.assertEqual(len(researcher.calls), 1)
        self.assertEqual(result["messages"][0].tool_calls[0]["name"], "ConductResearch")
        self.assertEqual(result["messages"][1].name, "ConductResearch")
        self.assertEqual(result["raw_notes"], "原始研究记录")
        self.assertTrue(has_usable_delegated_research(result["messages"]))

    async def test_records_failed_fallback_without_reporting_usable_research(self):
        researcher = FakeResearcherSubgraph(error=RuntimeError("search unavailable"))

        result = await run_required_research_fallback(
            researcher,
            {"research_brief": "研究 Token 效率"},
            {},
        )

        self.assertFalse(result["ok"])
        self.assertFalse(has_usable_delegated_research(result["messages"]))

    def test_rejects_error_tool_messages(self):
        message = ToolMessage(
            content="Error executing delegated research: timeout",
            name="ConductResearch",
            tool_call_id="call_failed",
        )

        self.assertFalse(has_usable_delegated_research([message]))


if __name__ == "__main__":
    unittest.main()
