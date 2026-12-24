import unittest

from open_deep_research.final_report_retry import (
    invoke_with_transient_retry,
    is_transient_model_error,
    model_error_status,
    retry_delay_seconds,
)


class HttpError(Exception):
    def __init__(self, status_code: int):
        super().__init__(f"HTTP {status_code}")
        self.status_code = status_code


class FinalReportRetryTest(unittest.IsolatedAsyncioTestCase):
    def test_classifies_transient_model_errors(self):
        self.assertEqual(model_error_status(HttpError(503)), 503)
        self.assertEqual(model_error_status(Exception("Error code: 429")), 429)
        self.assertTrue(is_transient_model_error(HttpError(503)))
        self.assertTrue(is_transient_model_error(Exception("Service is too busy")))
        self.assertFalse(is_transient_model_error(HttpError(400)))
        self.assertFalse(is_transient_model_error(Exception("invalid prompt")))

    def test_applies_bounded_jitter_to_the_retry_schedule(self):
        self.assertEqual(retry_delay_seconds(0, random_value=0), 4.0)
        self.assertEqual(retry_delay_seconds(1, random_value=0.5), 15.0)
        self.assertAlmostEqual(retry_delay_seconds(2, random_value=1), 54.0)

    async def test_retries_503_with_long_backoff_and_returns_success(self):
        attempts = 0
        delays = []

        async def operation():
            nonlocal attempts
            attempts += 1
            if attempts < 4:
                raise HttpError(503)
            return "report"

        async def sleep(delay):
            delays.append(delay)

        result = await invoke_with_transient_retry(
            operation,
            sleep=sleep,
            random_fn=lambda: 0.5,
        )

        self.assertEqual(result, "report")
        self.assertEqual(attempts, 4)
        self.assertEqual(delays, [5.0, 15.0, 45.0])

    async def test_does_not_retry_permanent_or_exhausted_failures(self):
        permanent_attempts = 0

        async def permanent_operation():
            nonlocal permanent_attempts
            permanent_attempts += 1
            raise HttpError(400)

        with self.assertRaises(HttpError):
            await invoke_with_transient_retry(permanent_operation, sleep=self._no_sleep)
        self.assertEqual(permanent_attempts, 1)

        transient_attempts = 0

        async def transient_operation():
            nonlocal transient_attempts
            transient_attempts += 1
            raise HttpError(503)

        with self.assertRaises(HttpError):
            await invoke_with_transient_retry(
                transient_operation,
                delays=(0, 0),
                sleep=self._no_sleep,
                random_fn=lambda: 0.5,
            )
        self.assertEqual(transient_attempts, 3)

    async def _no_sleep(self, _delay):
        return None


if __name__ == "__main__":
    unittest.main()
