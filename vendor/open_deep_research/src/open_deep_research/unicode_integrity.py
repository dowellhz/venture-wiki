"""Unicode integrity checks for generated research text."""

REPLACEMENT_CHARACTER = "\ufffd"


def replacement_character_count(value: object) -> int:
    """Count irreversible Unicode replacement characters in generated text."""
    return str(value or "").count(REPLACEMENT_CHARACTER)


def should_retry_corrupted_text(
    value: object,
    retry_count: int,
    max_retries: int = 2,
) -> bool:
    """Return whether corrupted model output should be generated again."""
    return replacement_character_count(value) > 0 and retry_count < max_retries
