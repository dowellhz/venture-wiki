import unittest

from open_deep_research.model_compatibility import build_model_runtime_config


class ModelCompatibilityTest(unittest.TestCase):
    def test_disables_thinking_for_deepseek_v4_tool_calls(self):
        config = build_model_runtime_config(
            "deepseek:deepseek-v4-pro",
            10000,
            "secret",
        )

        self.assertEqual(config["extra_body"], {"thinking": {"type": "disabled"}})

    def test_flash_41_preserves_api_model_and_disables_thinking(self):
        config = build_model_runtime_config("deepseek:deepseek-flash", 1000, "secret")
        self.assertEqual(config["model"], "deepseek:deepseek-flash")
        self.assertEqual(config["extra_body"], {"thinking": {"type": "disabled"}})

    def test_leaves_other_models_unchanged(self):
        config = build_model_runtime_config(
            "openai:gpt-4.1",
            10000,
            "secret",
        )

        self.assertNotIn("extra_body", config)


if __name__ == "__main__":
    unittest.main()
