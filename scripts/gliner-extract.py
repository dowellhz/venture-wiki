import argparse
import json
import sys


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    args = parser.parse_args()
    payload = json.loads(sys.stdin.read() or "{}")
    text = payload.get("text") or ""
    labels = payload.get("labels") or []
    threshold = float(payload.get("threshold") or 0.45)
    if not text.strip() or not labels:
        print(json.dumps({"entities": []}, ensure_ascii=False))
        return

    try:
        from gliner import GLiNER
    except Exception as exc:
        raise RuntimeError("GLiNER is not installed. Run: pip install gliner") from exc

    model = GLiNER.from_pretrained(args.model)
    entities = model.predict_entities(text, labels, threshold=threshold)
    print(json.dumps({"entities": entities}, ensure_ascii=False))


if __name__ == "__main__":
    main()
