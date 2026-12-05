import type { Express } from 'express';
import { forwardCloudflarePost } from '../cloudflare';

export function registerOpenAIDecisionsRoute(app: Express): void {
  app.post('/api/openai-decisions', (req, res) => {
    void forwardCloudflarePost(
      req,
      res,
      (accountId) => `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run`
    );
  });
}
