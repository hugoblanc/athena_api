import { BadRequestException } from '@nestjs/common';
import { isGeminiCreditsExhaustedError } from '../providers/gemini-credits';
import { PodcastService } from './podcast.service';

// Message réel observé en prod (logs du 28/11/2026).
const DEPLETED_MESSAGE =
  '{"error":{"message":"{\\n  \\"error\\": {\\n    \\"code\\": 402,\\n    \\"message\\": \\"Your prepayment credits are depleted.\\",' +
  '\\n    \\"status\\": \\"RESOURCE_EXHAUSTED\\"\\n  }\\n}\\n","code":402,"status":"Payment Required"}}';

describe('isGeminiCreditsExhaustedError', () => {
  it('reconnaît le 402 par le status ou par le message', () => {
    expect(isGeminiCreditsExhaustedError({ status: 402 })).toBe(true);
    expect(isGeminiCreditsExhaustedError(new Error(DEPLETED_MESSAGE))).toBe(true);
  });

  it('ignore les autres erreurs', () => {
    expect(isGeminiCreditsExhaustedError(new Error('Content plainText is too short'))).toBe(false);
    expect(isGeminiCreditsExhaustedError({ status: 429 })).toBe(false);
    expect(isGeminiCreditsExhaustedError(null)).toBe(false);
  });
});

describe('PodcastService', () => {
  it('arrête le lot au premier 402', async () => {
    const execute = jest
      .fn()
      .mockRejectedValueOnce(new BadRequestException('too short'))
      .mockRejectedValueOnce(new Error(DEPLETED_MESSAGE))
      .mockResolvedValue({});
    const service = new PodcastService({ execute } as any);

    await service.handlePostCreated({ ids: [1, 2, 3, 4] });

    expect(execute).toHaveBeenCalledTimes(2);
  });
});
