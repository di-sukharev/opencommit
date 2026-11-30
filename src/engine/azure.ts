import {
  AzureKeyCredential,
  OpenAIClient as AzureOpenAIClient,
  OpenAIClientOptions
} from '@azure/openai';
import { OpenAI } from 'openai';
import { normalizeEngineError } from '../utils/engineErrorHandler';
import { GenerateCommitMessageErrorEnum } from '../utils/generateCommitMessageErrors';
import { createProxyAgent, ResolvedProxy } from '../utils/proxy';
import { removeContentTags } from '../utils/removeContentTags';
import { tokenCount } from '../utils/tokenCount';
import { AiEngine, AiEngineConfig } from './Engine';

interface AzureAiEngineConfig extends AiEngineConfig {
  baseURL: string;
  apiKey: string;
}

// The SDK reads HTTPS_PROXY and HTTP_PROXY itself, and it also applies NO_PROXY
// to a configured proxy. This policy runs after the proxy policy of the SDK and
// replaces its agent. Without an agent, the SDK connects directly.
const getProxyOptions = (proxy: ResolvedProxy): OpenAIClientOptions => {
  if (proxy === undefined) return {};

  const agent = createProxyAgent(proxy);
  return {
    // The policy below replaces these settings. They only stop the SDK from
    // reading the environment, where it fails on a value that is not a URL.
    proxyOptions: { host: 'http://localhost', port: 80 },
    additionalPolicies: [
      {
        position: 'perCall',
        policy: {
          name: 'opencommitProxyPolicy',
          sendRequest: (request, next) => {
            request.agent = agent;
            return next(request);
          }
        }
      }
    ]
  };
};

export class AzureEngine implements AiEngine {
  config: AzureAiEngineConfig;
  client: AzureOpenAIClient;

  constructor(config: AzureAiEngineConfig) {
    this.config = config;
    this.client = new AzureOpenAIClient(
      this.config.baseURL,
      new AzureKeyCredential(this.config.apiKey),
      getProxyOptions(this.config.proxy)
    );
  }

  generateCommitMessage = async (
    messages: Array<OpenAI.Chat.Completions.ChatCompletionMessageParam>
  ): Promise<string | undefined> => {
    try {
      const REQUEST_TOKENS = messages
        .map((msg) => tokenCount(msg.content as string) + 4)
        .reduce((a, b) => a + b, 0);

      if (
        REQUEST_TOKENS >
        this.config.maxTokensInput - this.config.maxTokensOutput
      ) {
        throw new Error(GenerateCommitMessageErrorEnum.tooMuchTokens);
      }

      const data = await this.client.getChatCompletions(
        this.config.model,
        messages
      );

      const message = data.choices[0].message;

      if (message?.content === null) {
        return undefined;
      }

      let content = message?.content;
      return removeContentTags(content, 'think');
    } catch (error) {
      throw normalizeEngineError(error, 'azure', this.config.model);
    }
  };
}
