import type { Request, Response } from 'express';

export const CLOUDFLARE_AI_GATEWAY_ID = 'roasttid-way';

export async function forwardCloudflarePost(
  req: Request,
  res: Response,
  endpointForAccount: (accountId: string) => string
): Promise<void> {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? '';
  const authToken = process.env.CLOUDFLARE_AUTH_TOKEN?.trim() ?? '';

  const missing: string[] = [];
  if (!accountId) missing.push('CLOUDFLARE_ACCOUNT_ID');
  if (!authToken) missing.push('CLOUDFLARE_AUTH_TOKEN');

  if (missing.length > 0) {
    res.status(500).json({
      error: `Missing required environment variable(s): ${missing.join(', ')}.`,
      missing,
      httpStatus: null,
      curlExitCode: null,
      curlStderr: null,
      durationMs: 0,
      rawBody: null,
      parsedBody: null,
    });
    return;
  }

  const body = req.body as { payload?: unknown } | undefined;
  const payload = body?.payload ?? req.body;
  const serializedPayload = JSON.stringify(payload);

  const endpoint = endpointForAccount(accountId);
  const abortController = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  const startedAt = performance.now();
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken}`,
        'Content-Type': 'application/json',
        'cf-aig-gateway-id': CLOUDFLARE_AI_GATEWAY_ID,
      },
      body: serializedPayload,
      signal: abortController.signal,
    });

    const rawBody = await response.text();
    const durationMs = Math.round(performance.now() - startedAt);
    const sizeDownload = Buffer.byteLength(rawBody, 'utf8');
    const contentType = response.headers.get('content-type');

    let parsedBody: unknown = null;
    if (rawBody.trim().length > 0) {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = null;
      }
    }

    const statusOut = response.status >= 100 && response.status < 600 ? response.status : 502;
    res.status(statusOut).json({
      error: null,
      httpStatus: response.status,
      curlExitCode: null,
      curlStderr: null,
      durationMs,
      sizeDownload,
      contentType,
      rawBody,
      parsedBody,
    });
  } catch (err) {
    if (abortController.signal.aborted) {
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : 'POST request to Cloudflare failed.',
      httpStatus: null,
      curlExitCode: null,
      curlStderr: null,
      durationMs: Math.round(performance.now() - startedAt),
      rawBody: null,
      parsedBody: null,
    });
  }
}
