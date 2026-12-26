import axios, { AxiosInstance } from 'axios';
import { OpenAI } from 'openai';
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
    return url;
  }
};

export class OllamaEngine implements AiEngine {
  config: OllamaConfig;
  client: AxiosInstance;
  private baseUrl: string;

  constructor(config) {
    this.config = config;

    this.baseUrl = config.baseURL || DEFAULT_OLLAMA_URL;
    const timeoutSeconds =
      config.ollamaTimeout ?? DEFAULT_OLLAMA_TIMEOUT_SECONDS;

    // Custom headers take precedence over the base headers and the API key.
    const headers = {
      'Content-Type': 'application/json',
      ...(config.apiKey && { Authorization: `Bearer ${config.apiKey}` }),
      ...config.customHeaders
    };

    this.client = axios.create({
      headers,
      timeout: timeoutSeconds * 1000,
      timeoutErrorMessage: `no reply within ${timeoutSeconds} seconds, increase OCO_OLLAMA_TIMEOUT if the model needs more time`,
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
    try {
      const response = await this.client.post(
        `${this.baseUrl}${OLLAMA_CHAT_PATH}`,
        params
      );

      const { message } = response.data;
      const content = removeContentTags(message?.content, 'think');
      return content && unwrapJsonReply(content);
    } catch (error) {
      if (axios.isAxiosError(error) && !error.response) {
        throw new Error(
          `Could not get a reply from Ollama at ${getPrintableUrl(this.baseUrl)} (${error.message || error.code}). Check that the server is running and that OCO_API_URL is correct.`
        );
      }
      throw normalizeEngineError(error, 'ollama', this.config.model);
    }
  }
}
