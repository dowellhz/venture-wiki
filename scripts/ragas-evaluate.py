import json
import os
import sys
import types
import urllib.error
import urllib.request
from pathlib import Path


def install_ragas_langchain_compat():
    """Ragas 0.4.x imports an old LangChain VertexAI path even when unused."""
    module_name = "langchain_community.chat_models.vertexai"
    if module_name in sys.modules:
        return
    shim = types.ModuleType(module_name)

    class ChatVertexAI:  # pragma: no cover - only prevents unused optional import failures.
        def __init__(self, *args, **kwargs):
            raise RuntimeError("VertexAI is not configured for this local Ragas evaluator.")

    shim.ChatVertexAI = ChatVertexAI
    sys.modules[module_name] = shim


def load_env_file():
    env_path = Path(__file__).resolve().parents[1] / ".env"
    if not env_path.exists():
        return
    for line in env_path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        os.environ.setdefault(key, value)


class OpenAICompatibleEmbeddings:
    def __init__(self):
        self.endpoint = (
            os.environ.get("EMBEDDING_ENDPOINT")
            or os.environ.get("SILICONFLOW_EMBEDDING_ENDPOINT")
            or "https://api.siliconflow.cn/v1/embeddings"
        )
        self.api_key = (
            os.environ.get("EMBEDDING_API_KEY")
            or os.environ.get("SILICONFLOW_API_KEY")
            or os.environ.get("QWEN_API_KEY")
            or ""
        )
        self.model = (
            os.environ.get("EMBEDDING_MODEL")
            or os.environ.get("SILICONFLOW_EMBEDDING_MODEL")
            or os.environ.get("QWEN_EMBEDDING_MODEL")
            or "Qwen/Qwen3-Embedding-8B"
        )
        self.encoding_format = os.environ.get("EMBEDDING_ENCODING_FORMAT") or "float"

    def embed_query(self, text):
        return self.embed_documents([text])[0]

    def embed_documents(self, texts):
        if not self.api_key:
            raise RuntimeError("Embedding API key is not configured")
        request = urllib.request.Request(
            self.endpoint,
            data=json.dumps({
                "model": self.model,
                "input": list(texts),
                "encoding_format": self.encoding_format,
            }).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.api_key}",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                payload = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise RuntimeError(f"Embedding HTTP {exc.code}") from exc
        data = sorted(payload.get("data") or [], key=lambda item: int(item.get("index") or 0))
        embeddings = [item.get("embedding") for item in data if isinstance(item.get("embedding"), list)]
        if len(embeddings) != len(texts):
            raise RuntimeError("Embedding response count mismatch")
        return embeddings


def build_ragas_llm():
    api_key = os.environ.get("RAGAS_API_KEY") or os.environ.get("DEEPSEEK_API_KEY") or ""
    if not api_key:
        return None
    base_url = os.environ.get("RAGAS_BASE_URL") or os.environ.get("DEEPSEEK_BASE_URL") or "https://api.deepseek.com"
    model = os.environ.get("RAGAS_MODEL") or os.environ.get("DEEPSEEK_MODEL") or "deepseek-chat"
    from openai import OpenAI
    from ragas.llms import llm_factory

    client = OpenAI(api_key=api_key, base_url=base_url)
    return llm_factory(model, client=client, temperature=0, max_tokens=800)


def main():
    load_env_file()
    payload = json.loads(sys.stdin.read() or "{}")
    question = payload.get("question") or ""
    answer = payload.get("answer") or ""
    contexts = payload.get("contexts") or []
    context_texts = [
        str(item.get("text") if isinstance(item, dict) else item or "")
        for item in contexts
    ]
    if not question or not answer or not context_texts:
        print(json.dumps({"scores": {}}, ensure_ascii=False))
        return

    try:
        install_ragas_langchain_compat()
        from ragas import SingleTurnSample
        from ragas.metrics import Faithfulness, ResponseRelevancy
    except Exception as exc:
        raise RuntimeError("Ragas is not installed. Run: pip install ragas") from exc

    sample = SingleTurnSample(
        user_input=question,
        response=answer,
        retrieved_contexts=context_texts,
    )
    scores = {}
    llm = build_ragas_llm()
    embeddings = OpenAICompatibleEmbeddings()
    metrics = [
        Faithfulness(llm=llm),
        ResponseRelevancy(llm=llm, embeddings=embeddings),
    ]
    for metric in metrics:
        try:
            scores[metric.name] = float(metric.single_turn_score(sample))
        except Exception as exc:
            scores[metric.name] = None
            scores[f"{metric.name}_error"] = str(exc)
    print(json.dumps({"scores": scores}, ensure_ascii=False))


if __name__ == "__main__":
    main()
