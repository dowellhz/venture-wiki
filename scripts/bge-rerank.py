import argparse
import json
import sys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--serve", action="store_true")
    args = parser.parse_args()
    if args.serve:
        serve(args.model)
        return

    payload = json.loads(sys.stdin.read() or "{}")
    query = payload.get("query") or ""
    documents = payload.get("documents") or []
    if not query or not documents:
        print(json.dumps({"scores": []}, ensure_ascii=False))
        return

    try:
        from FlagEmbedding import FlagReranker
    except Exception as exc:
        raise RuntimeError("FlagEmbedding is not installed. Run: pip install FlagEmbedding") from exc

    reranker = FlagReranker(args.model, use_fp16=True)
    print_scores(reranker, payload)


def serve(model):
    try:
        from FlagEmbedding import FlagReranker
    except Exception as exc:
        raise RuntimeError("FlagEmbedding is not installed. Run: pip install FlagEmbedding") from exc

    reranker = FlagReranker(model, use_fp16=True)
    for line in sys.stdin:
        request_id = ""
        try:
            payload = json.loads(line or "{}")
            request_id = payload.get("id") or ""
            result = compute_scores(reranker, payload)
            print(json.dumps({"id": request_id, "scores": result}, ensure_ascii=False), flush=True)
        except Exception as exc:
            print(json.dumps({
                "id": request_id,
                "error": str(exc) or exc.__class__.__name__
            }, ensure_ascii=False), flush=True)


def print_scores(reranker, payload):
    print(json.dumps({"scores": compute_scores(reranker, payload)}, ensure_ascii=False))


def compute_scores(reranker, payload):
    query = payload.get("query") or ""
    documents = payload.get("documents") or []
    if not query or not documents:
        return []
    pairs = [[query, str(document or "")] for document in documents]
    scores = reranker.compute_score(pairs, normalize=True)
    if not isinstance(scores, list):
        scores = [scores]
    return [float(score) for score in scores]


if __name__ == "__main__":
    main()
