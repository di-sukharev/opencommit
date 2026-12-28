import axios, { AxiosInstance } from 'axios';
import { OpenAI } from 'openai';
import { OLLAMA_TIMEOUT_RANGE, parseOllamaTimeout } from '../commands/config';
import { normalizeEngineError } from '../utils/engineErrorHandler';
import { getAxiosProxyOptions } from '../utils/proxy';
import { removeContentTags } from '../utils/removeContentTags';
import { AiEngine, AiEngineConfig } from './Engine';

interface OllamaConfig extends AiEngineConfig {
  ollamaThink?: boolean;
  /** The limit for one request, in seconds. */
  ollamaTimeout?: number;
}

const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
const OLLAMA_CHAT_PATH = '/api/chat';
// Ollama replies only after the model finishes, which is slow on a CPU.
const DEFAULT_OLLAMA_TIMEOUT_SECONDS = 600;

// Some models wrap the whole reply in fenced JSON, such as
// {"response": "<message>"}. Any other reply stays as it is.
const unwrapJsonReply = (reply: string): string => {
  const json = reply.match(/^```(?:json)?\s*(\{[\s\S]*\})\s*```$/i)?.[1];
  if (!json) return reply;

  try {
    const { response, content } = JSON.parse(json);
    const message = [response, content].find(
      (value) => typeof value === 'string'
    );
    return message?.trim() ?? reply;
  } catch {
    return reply;
  }
};

// Leaves out the credentials that a URL can contain.
const getPrintableUrl = (url: string): string => {
  try {
    const { origin, pathname } = new URL(url);
    return `${origin}${pathname.replace(/\/$/, '')}`;
  } catch {
    return 'the configured URL';
  }
};

export class OllamaEngine implements AiEngine {
  config: OllamaConfig & { ollamaTimeout: number };
  client: AxiosInstance;
  private baseUrl: string;

  constructor(config: OllamaConfig) {
    const { ollamaTimeout = DEFAULT_OLLAMA_TIMEOUT_SECONDS } = config;
    const seconds = parseOllamaTimeout(ollamaTimeout);
    if (seconds === undefined) {
      throw new Error(`OCO_OLLAMA_TIMEOUT must be ${OLLAMA_TIMEOUT_RANGE}.`);
    }
    this.config = { ...config, ollamaTimeout: seconds };
    this.baseUrl = config.baseURL || DEFAULT_OLLAMA_URL;

    // Custom headers take precedence over the base headers and the API key.
    const headers = {
      'Content-Type': 'application/json',
      ...(config.apiKey && { Authorization: `Bearer ${config.apiKey}` }),
      ...config.customHeaders
    };

    this.client = axios.create({
      headers,
      ...getAxiosProxyOptions(config.proxy)
    });
  }

  async generateCommitMessage(
    messages: Array<OpenAI.Chat.Completions.ChatCompletionMessageParam>
  ): Promise<string | undefined> {
    const params: Record<string, any> = {
      model: this.config.model ?? 'mistral',
      messages,
      options: { temperature: 0, top_p: 0.1 },
      stream: false
    };
    if (typeof this.config.ollamaThink === 'boolean') {
      params.think = this.config.ollamaThink;
    }
    // A socket timeout resets on each chunk. Bound the entire request instead.
    const seconds = this.config.ollamaTimeout;
    const signal = AbortSignal.timeout(seconds * 1000);
    try {
      const response = await this.client.post(
        `${this.baseUrl}${OLLAMA_CHAT_PATH}`,
        params,
        { signal }
      );

      const { message } = response.data;
      const content = removeContentTags(message?.content, 'think');
      return content && unwrapJsonReply(content);
    } catch (error) {
      if (signal.aborted) {
        throw new Error(
          `Ollama at ${getPrintableUrl(this.baseUrl)} did not finish within ${seconds}s. Increase OCO_OLLAMA_TIMEOUT if the model needs more time.`
        );
      }
      if (axios.isAxiosError(error) && !error.response) {
        throw new Error(
          `Could not get a reply from Ollama at ${getPrintableUrl(this.baseUrl)} (${error.message || error.code}). Check that the server is running and that OCO_API_URL is correct.`
        );
      }
      throw normalizeEngineError(error, 'ollama', this.config.model);
    }
  }
}
