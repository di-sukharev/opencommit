import { getConfig, OCO_AI_PROVIDER_ENUM } from '../commands/config';
import { AnthropicEngine } from '../engine/anthropic';
import { AzureEngine } from '../engine/azure';
import { AiEngine } from '../engine/Engine';
import { FlowiseEngine } from '../engine/flowise';
import { GeminiEngine } from '../engine/gemini';
import { LlamaCppEngine } from '../engine/llamacpp';
import { OllamaEngine } from '../engine/ollama';
import { OpenAiEngine } from '../engine/openAi';
import { MistralEngine } from '../engine/mistral';
import { TestAi, TestMockType } from '../engine/testAi';
import { GroqEngine } from '../engine/groq';
import { MLXEngine } from '../engine/mlx';
import { DeepseekEngine } from '../engine/deepseek';
import { MiniMaxEngine } from '../engine/minimax';
import { OpenRouterEngine } from '../engine/openrouter';
import { parseCustomHeaders } from './customHeaders';
import { ApiKeyMissingError } from './errors';
import { getProviderConfigRequirement, getProviderError } from './provider';
import { resolveProxy } from './proxy';

export function getEngine(config = getConfig()): AiEngine {
  const provider = config.OCO_AI_PROVIDER || OCO_AI_PROVIDER_ENUM.OPENAI;

  // Without this check the OpenAI fallback below would send the diff and the
  // key of another service to api.openai.com.
  const providerError = getProviderError(provider);
  if (providerError) throw new Error(providerError);

  // Without a key, the provider SDKs send a key from their own environment
  // variables, also to a custom OCO_API_URL.
  if (
    getProviderConfigRequirement(provider) === 'apiKey' &&
    !String(config.OCO_API_KEY ?? '').trim()
  ) {
    throw new ApiKeyMissingError(provider);
  }

  const customHeaders = parseCustomHeaders(config.OCO_API_CUSTOM_HEADERS);
  const resolvedProxy = resolveProxy(config.OCO_PROXY);

  const DEFAULT_CONFIG = {
    model: config.OCO_MODEL!,
    maxTokensOutput: config.OCO_TOKENS_MAX_OUTPUT!,
    maxTokensInput: config.OCO_TOKENS_MAX_INPUT!,
    baseURL: config.OCO_API_URL!,
    proxy: resolvedProxy,
    apiKey: config.OCO_API_KEY!,
    isReasoning: config.OCO_REASONING,
    tokensMaxReasoning: config.OCO_REASONING_MAX_TOKENS,
    customHeaders
  };

  switch (provider) {
    case OCO_AI_PROVIDER_ENUM.OLLAMA:
      return new OllamaEngine({
        ...DEFAULT_CONFIG,
        ollamaThink: config.OCO_OLLAMA_THINK,
        ollamaTimeout: config.OCO_OLLAMA_TIMEOUT
      });

    case OCO_AI_PROVIDER_ENUM.LLAMACPP:
      return new LlamaCppEngine(DEFAULT_CONFIG);

    case OCO_AI_PROVIDER_ENUM.ANTHROPIC:
      return new AnthropicEngine(DEFAULT_CONFIG);

    case OCO_AI_PROVIDER_ENUM.TEST:
      return new TestAi(config.OCO_TEST_MOCK_TYPE as TestMockType);

    case OCO_AI_PROVIDER_ENUM.GEMINI:
      return new GeminiEngine(DEFAULT_CONFIG);

    case OCO_AI_PROVIDER_ENUM.AZURE:
      return new AzureEngine(DEFAULT_CONFIG);

    case OCO_AI_PROVIDER_ENUM.FLOWISE:
      return new FlowiseEngine(DEFAULT_CONFIG);

    case OCO_AI_PROVIDER_ENUM.GROQ:
      return new GroqEngine(DEFAULT_CONFIG);

    case OCO_AI_PROVIDER_ENUM.MISTRAL:
      return new MistralEngine(DEFAULT_CONFIG);

    case OCO_AI_PROVIDER_ENUM.MLX:
      return new MLXEngine(DEFAULT_CONFIG);

    case OCO_AI_PROVIDER_ENUM.DEEPSEEK:
      return new DeepseekEngine(DEFAULT_CONFIG);

    case OCO_AI_PROVIDER_ENUM.MINIMAX:
      return new MiniMaxEngine(DEFAULT_CONFIG);

    case OCO_AI_PROVIDER_ENUM.OPENROUTER:
      return new OpenRouterEngine(DEFAULT_CONFIG);

    default:
      return new OpenAiEngine(DEFAULT_CONFIG);
  }
}
