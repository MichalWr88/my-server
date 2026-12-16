import { EMBEDDING_DIMENSIONS } from "../../entity/RaindropBookmark";
import { RaindropError } from "../raindrop/raindropErrors";

// Long enough for Ollama to load the model on the first query.
const TIMEOUT_MS = 30_000;

const isEmbedding = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length === EMBEDDING_DIMENSIONS &&
  value.every(Number.isFinite);

// Separate from n8nProvider.ts, which throws on import when its own variables are missing.
export const getEmbedding = async (
  text: string,
  fetchFn: typeof fetch = fetch
): Promise<number[]> => {
  const { N8N_HOST, N8N_WEBHOOK_EMBEDDING } = process.env;
  if (!N8N_HOST || !N8N_WEBHOOK_EMBEDDING) {
    throw new RaindropError(
      503,
      "Embedding webhook is not configured: set N8N_HOST and N8N_WEBHOOK_EMBEDDING"
    );
  }

  let response: Response;
  let embedding: unknown;
  try {
    response = await fetchFn(N8N_HOST + N8N_WEBHOOK_EMBEDDING, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) {
      embedding = ((await response.json()) as { embedding?: unknown })
        ?.embedding;
    }
  } catch (error) {
    console.error("Embedding webhook failed", error);
    throw new RaindropError(502, "Embedding webhook is unavailable");
  }
  if (!response.ok) {
    throw new RaindropError(
      502,
      `Embedding webhook failed with status ${response.status}`
    );
  }
  if (!isEmbedding(embedding)) {
    const got = Array.isArray(embedding) ? embedding.length : typeof embedding;
    throw new RaindropError(
      502,
      `Embedding webhook returned an invalid vector: expected ${EMBEDDING_DIMENSIONS} numbers, got ${got}`
    );
  }
  return embedding;
};
