import unittest

from open_deep_research.tool_compatibility import (
    resolve_tool_metadata_name,
    resolve_tool_name,
)


class ToolWithNoMetadata:
    name = "wiki_search"
    metadata = None


class ToolCompatibilityTest(unittest.TestCase):
    def test_accepts_langchain_tool_with_none_metadata(self):
        tool = ToolWithNoMetadata()

        self.assertEqual(resolve_tool_name(tool), "wiki_search")
        self.assertEqual(resolve_tool_metadata_name(tool), "")

    def test_accepts_mapping_backed_tool(self):
        tool = {"name": "web_search"}

        self.assertEqual(resolve_tool_name(tool), "web_search")
        self.assertEqual(resolve_tool_metadata_name(tool), "web_search")


if __name__ == "__main__":
    unittest.main()
