export enum OCO_AI_PROVIDER_ENUM {
  OLLAMA = 'ollama',
  LLAMACPP = 'llamacpp',
  OPENAI = 'openai',
  ANTHROPIC = 'anthropic',
  GEMINI = 'gemini',
  AZURE = 'azure',
  TEST = 'test',
  FLOWISE = 'flowise',
  GROQ = 'groq',
  MISTRAL = 'mistral',
  MLX = 'mlx',
  DEEPSEEK = 'deepseek',
  MINIMAX = 'minimax',
  OPENROUTER = 'openrouter'
}

export type ProviderConfigRequirement = 'apiKey' | 'model' | 'none';

const PROVIDER_CONFIG_REQUIREMENTS: Record<
  OCO_AI_PROVIDER_ENUM,
  ProviderConfigRequirement
> = {
  [OCO_AI_PROVIDER_ENUM.OPENAI]: 'apiKey',
  [OCO_AI_PROVIDER_ENUM.ANTHROPIC]: 'apiKey',
  [OCO_AI_PROVIDER_ENUM.OLLAMA]: 'model',
  [OCO_AI_PROVIDER_ENUM.LLAMACPP]: 'model',
  [OCO_AI_PROVIDER_ENUM.GEMINI]: 'apiKey',
  [OCO_AI_PROVIDER_ENUM.GROQ]: 'apiKey',
  [OCO_AI_PROVIDER_ENUM.MISTRAL]: 'apiKey',
  [OCO_AI_PROVIDER_ENUM.DEEPSEEK]: 'apiKey',
  [OCO_AI_PROVIDER_ENUM.MINIMAX]: 'apiKey',
  [OCO_AI_PROVIDER_ENUM.OPENROUTER]: 'apiKey',
  [OCO_AI_PROVIDER_ENUM.AZURE]: 'apiKey',
  [OCO_AI_PROVIDER_ENUM.MLX]: 'model',
  [OCO_AI_PROVIDER_ENUM.FLOWISE]: 'apiKey',
  [OCO_AI_PROVIDER_ENUM.TEST]: 'none'
};

export const getProviderConfigRequirement = (
  provider: string = OCO_AI_PROVIDER_ENUM.OPENAI
): ProviderConfigRequirement =>
  Object.hasOwn(PROVIDER_CONFIG_REQUIREMENTS, provider)
    ? PROVIDER_CONFIG_REQUIREMENTS[provider as OCO_AI_PROVIDER_ENUM]
    : 'apiKey';

// The groq and openrouter engines have a fixed URL. The llamacpp and mlx
// engines send no key.
const PROVIDERS_WITHOUT_KEY_AT_API_URL: string[] = [
  OCO_AI_PROVIDER_ENUM.GROQ,
  OCO_AI_PROVIDER_ENUM.OPENROUTER,
  OCO_AI_PROVIDER_ENUM.LLAMACPP,
  OCO_AI_PROVIDER_ENUM.MLX
];

/** Returns whether the provider sends OCO_API_KEY to OCO_API_URL. */
export const sendsApiKeyToApiUrl = (
  provider: string = OCO_AI_PROVIDER_ENUM.OPENAI
): boolean => !PROVIDERS_WITHOUT_KEY_AT_API_URL.includes(provider);

interface RemovedProvider {
  apiUrl: string;
  /** The model that the provider used without OCO_MODEL. */
  defaultModel: string;
}

// Former named providers that were only OpenAI-compatible gateways. The openai
// provider reaches each of them through its base URL in OCO_API_URL.
const REMOVED_PROVIDERS = new Map<string, RemovedProvider>([
  [
    'aimlapi',
    { apiUrl: 'https://api.aimlapi.com/v1', defaultModel: 'openai/gpt-4o' }
  ],
  [
    'orcarouter',
    { apiUrl: 'https://api.orcarouter.ai/v1', defaultModel: 'orcarouter/auto' }
  ],
  [
    'cheaperinference',
    {
      apiUrl: 'https://api.cheaperinference.com/v1',
      defaultModel: 'gpt-5.4-mini'
    }
  ],
  [
    'requesty',
    {
      apiUrl: 'https://router.requesty.ai/v1',
      defaultModel: 'openai/gpt-4o-mini'
    }
  ],
  [
    'atlascloud',
    {
      apiUrl: 'https://api.atlascloud.ai/v1',
      defaultModel: 'qwen/qwen3.5-397b-a17b'
    }
  ],
  [
    'uberllm',
    {
      apiUrl: 'https://api.uberllm.dev/v1',
      defaultModel: 'deepseek/deepseek-v3.2'
    }
  ],
  [
    'trustedrouter',
    {
      apiUrl: 'https://api.trustedrouter.com/v1',
      defaultModel: 'deepseek/deepseek-v4-flash'
    }
  ],
  [
    'aigrow',
    { apiUrl: 'https://aigrow.gg/v1', defaultModel: 'claude-haiku-5.5' }
  ]
]);

/** Returns the settings that replace a removed provider. */
export const getRemovedProvider = (
  provider: string | undefined
): RemovedProvider | undefined => REMOVED_PROVIDERS.get(provider ?? '');

/** Returns how to replace a removed provider, or undefined for other values. */
export const getRemovedProviderMessage = (
  provider: string | undefined
): string | undefined => {
  const removedProvider = getRemovedProvider(provider);
  return (
    removedProvider &&
    `${provider} was removed. Set OCO_AI_PROVIDER=openai and OCO_API_URL=${removedProvider.apiUrl} to use its OpenAI-compatible API. If OCO_MODEL is not set, also set OCO_MODEL=${removedProvider.defaultModel} to keep its default model`
  );
};

/** Returns why the provider cannot be used, or undefined. */
export const getProviderError = (
  provider: string = OCO_AI_PROVIDER_ENUM.OPENAI
): string | undefined => {
  const supportedProviders: string[] = Object.values(OCO_AI_PROVIDER_ENUM);
  if (supportedProviders.includes(provider)) return undefined;

  return (
    getRemovedProviderMessage(provider) ??
    `OCO_AI_PROVIDER "${provider}" is not supported. Supported providers: ${supportedProviders.join(', ')}.`
  );
};
