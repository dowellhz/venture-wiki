import json
import unittest
from unittest.mock import patch

from open_deep_research.enterprise_wiki_search import search_enterprise_wiki


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def read(self):
        return json.dumps(self.payload).encode("utf-8")


class EnterpriseWikiSearchTests(unittest.TestCase):
    @patch("urllib.request.urlopen")
    def test_posts_odr_contract_and_formats_wiki_and_web_results(self, urlopen):
        urlopen.return_value = FakeResponse({
            "ok": True,
            "results": [
                {
                    "title": "内部公司档案",
                    "url": "wiki://entry/e1",
                    "snippet": "本地知识库摘要",
                    "sourceType": "wiki",
                    "confidence": 0.2,
                },
                {
                    "title": "Funding news",
                    "url": "https://example.com/news",
                    "snippet": "Public source",
                    "sourceType": "web",
                    "confidence": 0.8,
                },
            ],
        })

        output = search_enterprise_wiki(
            queries=["Example AI", "example ai"],
            max_results=4,
            max_result_chars=100,
            endpoint="http://127.0.0.1:1234/api/odr/search",
            auth_token="secret",
            scope="mixed",
        )

        self.assertEqual(urlopen.call_count, 1)
        request = urlopen.call_args.args[0]
        self.assertEqual(request.headers["Authorization"], "Bearer secret")
        self.assertEqual(json.loads(request.data)["scope"], "mixed")
        self.assertIn("wiki://entry/e1", output)
        self.assertIn("https://example.com/news", output)

    @patch("urllib.request.urlopen")
    def test_keeps_successful_results_when_one_query_fails(self, urlopen):
        urlopen.side_effect = [
            RuntimeError("temporary failure"),
            FakeResponse({
                "ok": True,
                "results": [{
                    "title": "Kept",
                    "url": "wiki://entry/e2",
                    "snippet": "result",
                    "sourceType": "wiki",
                }],
            }),
        ]

        output = search_enterprise_wiki(
            queries=["first", "second"],
            max_results=2,
            max_result_chars=100,
            endpoint="http://127.0.0.1:1234/api/odr/search",
        )

        self.assertIn("Kept", output)
        self.assertIn("Partial search failures", output)


if __name__ == "__main__":
    unittest.main()
