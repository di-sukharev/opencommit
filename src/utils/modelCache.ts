import { existsSync, readFileSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { join as pathJoin } from 'path';
import { MODEL_LIST, OCO_AI_PROVIDER_ENUM } from '../commands/config';

const MODEL_CACHE_PATH = pathJoin(homedir(), '.opencommit-models.json');
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// Version 2 separates the lists by base URL. Files of other versions, such as
// the empty object of an interrupted refresh, count as no cache.
const CACHE_VERSION = 2;

/** Model lists by provider, then by base URL ('' is the default URL). */
type CachedModels = Record<string, Record<string, string[]>>;

interface ModelCache {
  version: typeof CACHE_VERSION;
  timestamp: number;
  models: CachedModels;
}

function readCache(): ModelCache | null {
  try {
    if (!existsSync(MODEL_CACHE_PATH)) {
      return null;
    }
    const cache = JSON.parse(readFileSync(MODEL_CACHE_PATH, 'utf8'));
    return cache?.version === CACHE_VERSION ? cache : null;
  } catch {
    return null;
  }
}

function writeCache(models: CachedModels): void {
  try {
    const cache: ModelCache = {
      version: CACHE_VERSION,
      timestamp: Date.now(),
      models
    };
    writeFileSync(MODEL_CACHE_PATH, JSON.stringify(cache, null, 2), 'utf8');
  } catch {
    // Silently fail if we can't write cache
  }
}

function isCacheValid(cache: ModelCache | null): boolean {
  if (!cache) return false;
  return Date.now() - cache.timestamp < CACHE_TTL_MS;
}

interface ModelListItem {
  id: string;
}

interface ModelListResponse {
  data?: ModelListItem[];
}

interface OllamaModelListResponse {
  models?: Array<{ name: string }>;
}

interface OpenRouterModelListResponse {
  data?: Array<ModelListItem & { context_length?: number }>;
}

interface FetchModelListOptions {
  url: string;
  headers?: Record<string, string>;
  fallback: string[];
  mapModels: (data: unknown) => string[] | undefined;
}

async function fetchModelList({
  url,
  headers,
  fallback,
  mapModels
}: FetchModelListOptions): Promise<string[]> {
  try {
    const response = headers ? await fetch(url, { headers }) : await fetch(url);

    if (!response.ok) {
      return fallback;
    }

    const models = mapModels(await response.json());
    return models && models.length > 0 ? models : fallback;
  } catch {
    return fallback;
  }
}

const OPENAI_API_URL = 'https://api.openai.com/v1';

// The key goes to the same URL as in requests for a message.
const resolveBaseUrl = (baseUrl: string | undefined, defaultUrl: string) =>
  baseUrl?.replace(/\/+$/, '') || defaultUrl;

const isOpenAIChatModel = (id: string) =>
  id.startsWith('gpt-') ||
  id.startsWith('o1') ||
  id.startsWith('o3') ||
  id.startsWith('o4');

/**
 * Lists the models of the OpenAI API, or of the OpenAI-compatible API at
 * `baseUrl`. Only the OpenAI catalog is filtered to chat models, because
 * other APIs use their own model IDs.
 */
export async function fetchOpenAIModels(
  apiKey: string,
  baseUrl?: string
): Promise<string[]> {
  const apiUrl = resolveBaseUrl(baseUrl, OPENAI_API_URL);
  return fetchModelList({
    url: `${apiUrl}/models`,
    headers: { Authorization: `Bearer ${apiKey}` },
    fallback: MODEL_LIST.openai,
    mapModels: (data) => {
      const ids = (data as ModelListResponse).data?.map((model) => model.id);
      return (
        apiUrl === OPENAI_API_URL ? ids?.filter(isOpenAIChatModel) : ids
      )?.sort();
    }
  });
}

export async function fetchOllamaModels(
  baseUrl: string = 'http://localhost:11434'
): Promise<string[]> {
  return fetchModelList({
    url: `${baseUrl}/api/tags`,
    fallback: [],
    mapModels: (data) =>
      (data as OllamaModelListResponse).models?.map((model) => model.name)
  });
}

export async function fetchLlamaCppModels(
  baseUrl: string = 'http://localhost:8080'
): Promise<string[]> {
  return fetchModelList({
    url: `${baseUrl}/v1/models`,
    fallback: [],
    mapModels: (data) =>
      (data as ModelListResponse).data?.map((model) => model.id)
  });
}

export async function fetchAnthropicModels(
  apiKey: string,
  baseUrl?: string
): Promise<string[]> {
  return fetchModelList({
    url: `${resolveBaseUrl(baseUrl, 'https://api.anthropic.com')}/v1/models`,
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    fallback: MODEL_LIST.anthropic,
    mapModels: (data) =>
      (data as ModelListResponse).data
        ?.map((model) => model.id)
        .filter((id) => id.startsWith('claude-'))
        .sort()
  });
}

export async function fetchMistralModels(
  apiKey: string,
  baseUrl?: string
): Promise<string[]> {
  return fetchModelList({
    url: `${resolveBaseUrl(baseUrl, 'https://api.mistral.ai')}/v1/models`,
    headers: { Authorization: `Bearer ${apiKey}` },
    fallback: MODEL_LIST.mistral,
    mapModels: (data) =>
      (data as ModelListResponse).data?.map((model) => model.id).sort()
  });
}

export async function fetchGroqModels(apiKey: string): Promise<string[]> {
  return fetchModelList({
    url: 'https://api.groq.com/openai/v1/models',
    headers: { Authorization: `Bearer ${apiKey}` },
    fallback: MODEL_LIST.groq,
    mapModels: (data) =>
      (data as ModelListResponse).data?.map((model) => model.id).sort()
  });
}

export async function fetchOpenRouterModels(apiKey: string): Promise<string[]> {
  return fetchModelList({
    url: 'https://openrouter.ai/api/v1/models',
    headers: { Authorization: `Bearer ${apiKey}` },
    fallback: MODEL_LIST.openrouter,
    mapModels: (data) =>
      (data as OpenRouterModelListResponse).data
        // Keep only text-capable models (exclude image/audio models).
        ?.filter((model) => model.context_length && model.context_length > 0)
        .map((model) => model.id)
        .sort()
  });
}

export async function fetchDeepSeekModels(
  apiKey: string,
  baseUrl?: string
): Promise<string[]> {
  return fetchModelList({
    url: `${resolveBaseUrl(baseUrl, 'https://api.deepseek.com/v1')}/models`,
    headers: { Authorization: `Bearer ${apiKey}` },
    fallback: MODEL_LIST.deepseek,
    mapModels: (data) =>
      (data as ModelListResponse).data?.map((model) => model.id).sort()
  });
}

export async function fetchMiniMaxModels(
  apiKey: string,
  baseUrl?: string
): Promise<string[]> {
  return fetchModelList({
    url: `${resolveBaseUrl(baseUrl, 'https://api.minimax.io/v1')}/models`,
    headers: { Authorization: `Bearer ${apiKey}` },
    fallback: MODEL_LIST.minimax,
    mapModels: (data) =>
      (data as ModelListResponse).data?.map((model) => model.id).sort()
  });
}

export async function fetchModelsForProvider(
  provider: string,
  apiKey?: string,
  baseUrl?: string,
  forceRefresh: boolean = false
): Promise<string[]> {
  const cache = readCache();
  const providerCache = cache?.models[provider];
  const cacheKey = baseUrl ?? '';

  // Return cached models if valid (unless force refresh)
  if (!forceRefresh && isCacheValid(cache) && providerCache?.[cacheKey]) {
    return providerCache[cacheKey];
  }

  let models: string[] = [];

  switch (provider.toLowerCase()) {
    case OCO_AI_PROVIDER_ENUM.OPENAI:
      if (apiKey) {
        models = await fetchOpenAIModels(apiKey, baseUrl);
      } else {
        models = MODEL_LIST.openai;
      }
      break;

    case OCO_AI_PROVIDER_ENUM.OLLAMA:
      models = await fetchOllamaModels(baseUrl);
      break;

    case OCO_AI_PROVIDER_ENUM.LLAMACPP:
      models = await fetchLlamaCppModels(baseUrl);
      break;

    case OCO_AI_PROVIDER_ENUM.ANTHROPIC:
      if (apiKey) {
        models = await fetchAnthropicModels(apiKey, baseUrl);
      } else {
        models = MODEL_LIST.anthropic;
      }
      break;

    case OCO_AI_PROVIDER_ENUM.GEMINI:
      // Google's API doesn't easily list generative models, use hardcoded list
      models = MODEL_LIST.gemini;
      break;

    case OCO_AI_PROVIDER_ENUM.GROQ:
      if (apiKey) {
        models = await fetchGroqModels(apiKey);
      } else {
        models = MODEL_LIST.groq;
      }
      break;

    case OCO_AI_PROVIDER_ENUM.MISTRAL:
      if (apiKey) {
        models = await fetchMistralModels(apiKey, baseUrl);
      } else {
        models = MODEL_LIST.mistral;
      }
      break;

    case OCO_AI_PROVIDER_ENUM.DEEPSEEK:
      if (apiKey) {
        models = await fetchDeepSeekModels(apiKey, baseUrl);
      } else {
        models = MODEL_LIST.deepseek;
      }
      break;

    case OCO_AI_PROVIDER_ENUM.MINIMAX:
      if (apiKey) {
        models = await fetchMiniMaxModels(apiKey, baseUrl);
      } else {
        models = MODEL_LIST.minimax;
      }
      break;

    case OCO_AI_PROVIDER_ENUM.OPENROUTER:
      if (apiKey) {
        models = await fetchOpenRouterModels(apiKey);
      } else {
        models = MODEL_LIST.openrouter;
      }
      break;

    default:
      models = MODEL_LIST.openai;
  }

  // Update cache
  writeCache({
    ...cache?.models,
    [provider]: { ...providerCache, [cacheKey]: models }
  });

  return models;
}

export function clearModelCache(): void {
  try {
    if (existsSync(MODEL_CACHE_PATH)) {
      writeFileSync(MODEL_CACHE_PATH, '{}', 'utf8');
    }
  } catch {
    // Silently fail
  }
}

export function getCacheInfo(): {
  timestamp: number | null;
  providers: string[];
} {
  const cache = readCache();
  if (!cache) {
    return { timestamp: null, providers: [] };
  }
  return {
    timestamp: cache.timestamp,
    providers: Object.keys(cache.models)
  };
}

export function getCachedModels(
  provider: string,
  baseUrl?: string
): string[] | null {
  return readCache()?.models[provider]?.[baseUrl ?? ''] ?? null;
}
