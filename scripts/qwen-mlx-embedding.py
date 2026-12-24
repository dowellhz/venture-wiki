#!/usr/bin/env python3
import argparse
import json
import sys

import mlx.core as mx
import numpy as np
from mlx_lm import load


def main():
    parser = argparse.ArgumentParser(description="Offline Qwen MLX embedding runner")
    parser.add_argument("--model", required=True)
    args = parser.parse_args()

    payload = json.load(sys.stdin)
    texts = payload.get("input") or payload.get("texts") or []
    if isinstance(texts, str):
        texts = [texts]
    if not isinstance(texts, list):
        raise ValueError("input must be a string or list of strings")

    model, tokenizer = load(args.model)
    vectors = [embed_text(model, tokenizer, str(text or "")) for text in texts]
    json.dump({"data": [{"index": index, "embedding": vector} for index, vector in enumerate(vectors)]}, sys.stdout)


def embed_text(model, tokenizer, text):
    token_ids = tokenizer.encode(text[:12000])
    if not token_ids:
        token_ids = [getattr(tokenizer, "eos_token_id", 151643) or 151643]
    input_ids = mx.array([token_ids])
    hidden = model.model(input_ids)
    pooled = mx.mean(hidden, axis=1)
    pooled = pooled / mx.linalg.norm(pooled, axis=1, keepdims=True)
    vector = np.array(pooled.astype(mx.float32))[0]
    norm = np.linalg.norm(vector) or 1.0
    return (vector / norm).astype(float).tolist()


if __name__ == "__main__":
    main()
