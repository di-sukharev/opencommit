import { APIError } from 'openai';
import { normalizeEngineError } from '../../src/utils/engineErrorHandler';
import {
  InsufficientCreditsError,
  ModelNotFoundError,
  RateLimitError
} from '../../src/utils/errors';

describe('normalizeEngineError', () => {
  it('does not classify Anthropic temperature/top_p 400 as model not found', () => {
    const error = Object.assign(
      new Error(
        '`temperature` and `top_p` cannot both be specified for this model. Please use only one.'
      ),
      { status: 400 }
    );

    const normalized = normalizeEngineError(
      error,
      'anthropic',
      'claude-sonnet-4-6'
    );

    expect(normalized).not.toBeInstanceOf(ModelNotFoundError);
    expect(normalized.message).toContain('temperature');
  });

  it.each([
    ['insufficient_quota', InsufficientCreditsError],
    ['rate_limit_exceeded', RateLimitError]
  ])('classifies an OpenAI 429 with the code %s', (code, expected) => {
    const error = APIError.generate(
      429,
      { error: { message: 'You exceeded a limit.', type: code, code } },
      undefined,
      new Headers()
    );

    expect(normalizeEngineError(error, 'openai', 'gpt-4o-mini')).toBeInstanceOf(
      expected
    );
  });

  it('classifies genuine model-not-found errors', () => {
    const error = Object.assign(
      new Error('model: claude-sonnet-4-20250514 not found'),
      { status: 404 }
    );

    const normalized = normalizeEngineError(
      error,
      'anthropic',
      'claude-sonnet-4-20250514'
    );

    expect(normalized).toBeInstanceOf(ModelNotFoundError);
  });
});
