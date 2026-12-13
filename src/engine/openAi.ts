import { type ClientOptions, OpenAI } from 'openai';
import { parseCustomHeaders } from '../utils/customHeaders';
import { normalizeEngineError } from '../utils/engineErrorHandler';
import { GenerateCommitMessageErrorEnum } from '../utils/generateCommitMessageErrors';
import { createProxyFetch } from '../utils/proxy';
import { canDisableReasoning, isReasoningModel } from '../utils/reasoningModel';
import { removeContentTags } from '../utils/removeContentTags';
import { tokenCount } from '../utils/tokenCount';
import { AiEngine, AiEngineConfig } from './Engine';

export interface OpenAiConfig extends AiEngineConfig {}

/** The SDK client, adapted to OpenAI-compatible APIs of other providers. */
class OpenAiClient extends OpenAI {
  constructor(options: ClientOptions) {
    super(options);
    // The SDK adds the headers of OPENAI_CUSTOM_HEADERS to the requests of
    // every client, and no option turns this off.
    this._options.defaultHeaders = options.defaultHeaders;
  }

  // The SDK reads the details of an error only from the `error` field. Some
  // APIs, such as Mistral, send them at the top level of the body.
  protected makeStatusError(
    status: number,
    body: { error?: unknown } | undefined,
    message: string | undefined,
    headers: Headers
  ) {
    const errorBody = body?.error ? body : { error: body };
    return super.makeStatusError(status, errorBody, message, headers);
  }
}

export class OpenAiEngine implements AiEngine {
  config: OpenAiConfig;
  client: OpenAI;

  /**
   * Provider name used for error normalization. Every subclass for another
   * OpenAI-compatible API must pass its name to the constructor: then the
   * engine does not send the SDK's OPENAI_* env defaults to that provider.
   */
  protected providerName = 'openai';
  protected useSamplingParameters = true;

  constructor(config: OpenAiConfig, compatibleProvider?: string) {
    this.config = config;

    const clientOptions: ClientOptions = {
      apiKey: config.apiKey
    };

    if (compatibleProvider) {
      this.providerName = compatibleProvider;
      // Avoid the SDK's OpenAI environment defaults for this provider.
      clientOptions.organization = null;
      clientOptions.project = null;
    }

    if (config.baseURL) {
      clientOptions.baseURL = config.baseURL;
    }

    if (config.customHeaders) {
      const headers = parseCustomHeaders(config.customHeaders);
      if (Object.keys(headers).length > 0) {
        clientOptions.defaultHeaders = headers;
      }
    }

    clientOptions.fetch = createProxyFetch(config.proxy);

    this.client = new OpenAiClient(clientOptions);
  }

  public generateCommitMessage = async (
    messages: Array<OpenAI.Chat.Completions.ChatCompletionMessageParam>
  ): Promise<string | null> => {
    const isReasoning = isReasoningModel(
      this.config.model,
      this.config.isReasoning
    );

    const reasoningTokens = this.config.tokensMaxReasoning || 1000;

    const params = {
      model: this.config.model,
      messages,
      ...this.getOutputParams(isReasoning, reasoningTokens)
    };

    try {
      const REQUEST_TOKENS = messages
        .map((msg) => tokenCount(msg.content as string) + 4)
        .reduce((a, b) => a + b, 0);

      const maxInputLimit = this.config.maxTokensInput;

      const maxOutPutLimit = isReasoning
        ? reasoningTokens
        : this.config.maxTokensOutput;

      if (REQUEST_TOKENS > maxInputLimit - maxOutPutLimit)
        throw new Error(GenerateCommitMessageErrorEnum.tooMuchTokens);

      const completion = await this.client.chat.completions.create(
        params as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming
      );

      const message = completion.choices[0].message;
      let content = message?.content;
      return removeContentTags(content, 'think');
    } catch (error) {
      throw normalizeEngineError(error, this.providerName, this.config.model);
    }
  };

  protected getOutputParams(isReasoning: boolean, reasoningTokens: number) {
    if (isReasoning) return { max_completion_tokens: reasoningTokens };

    const { model, maxTokensOutput } = this.config;
    if (canDisableReasoning(model)) {
      return {
        max_completion_tokens: maxTokensOutput,
        reasoning_effort: 'none'
      };
    }

    return {
      max_tokens: maxTokensOutput,
      ...(this.useSamplingParameters ? { temperature: 0, top_p: 0.1 } : {})
    };
  }
}
