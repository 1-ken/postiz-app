import { ServiceUnavailableException } from '@nestjs/common';

export function requireAi() {
  if (process.env.DISABLE_AI === 'true') {
    throw new ServiceUnavailableException('AI features are disabled');
  }
}

export function requireCopilot() {
  requireAi();
  if (!process.env.OPENAI_API_KEY?.trim()) {
    throw new ServiceUnavailableException('Chat is not configured');
  }
}
