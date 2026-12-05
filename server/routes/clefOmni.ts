import type { Express } from 'express';
import { forwardCloudflarePost } from '../cloudflare';

export function registerClefOmniRoute(app: Express): void {
  app.post('/api/clef-omni', (req, res) => {
    void forwardCloudflarePost(
      req,
      res,
      (accountId) =>
        `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/cloudflare/clef-omni`
    );
  });
}
