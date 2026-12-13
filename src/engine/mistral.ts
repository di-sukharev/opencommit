import { OpenAiConfig, OpenAiEngine } from './openAi';

export interface MistralConfig extends OpenAiConfig {}

const DEFAULT_MISTRAL_URL = 'https://api.mistral.ai';

export class MistralEngine extends OpenAiEngine {
  constructor(config: MistralConfig) {
    // For Mistral, OCO_API_URL does not include the API version.
    const url = (config.baseURL || DEFAULT_MISTRAL_URL).replace(/\/+$/, '');
    super({ ...config, baseURL: `${url}/v1` }, 'mistral');
  }

  protected getOutputParams() {
    return { max_tokens: this.config.maxTokensOutput, top_p: 0.1 };
  }
}
