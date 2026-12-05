import type { Express } from 'express';
import { forwardCloudflarePost } from '../cloudflare';

export function registerGeminiDecision1Route(app: Express): void {
  app.post('/api/gemini-decision-1', (req, res) => {
    void forwardCloudflarePost(
      req,
      res,
      (accountId) => `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run`
    );
  });
}
