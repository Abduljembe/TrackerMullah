/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Dedicated lightweight Vercel Serverless Function for /api/gold/options-context.
 * Bypasses loading the full Express/WebSocket/Gemini server bundle so GC, XAU/USD,
 * CBOE GVZ 1Y history, and GLD-scaled options proxy stay fast and reliable on Vercel.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { getGoldOptionsContext } from '../../server/services/goldOptionsDataService.ts';

interface VercelReq extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
}

interface VercelRes extends ServerResponse {
  status?: (code: number) => VercelRes;
  json?: (body: unknown) => VercelRes;
}

function sendJson(res: VercelRes, statusCode: number, body: unknown): void {
  const statusFn = res.status;
  const jsonFn = res.json;
  if (typeof statusFn === 'function' && typeof jsonFn === 'function') {
    const out = statusFn.call(res, statusCode);
    if (out && typeof out.json === 'function') {
      out.json(body);
    } else {
      jsonFn.call(res, body);
    }
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function getQueryParam(req: VercelReq, key: string): string | undefined {
  if (req.query && req.query[key] !== undefined) {
    const val = req.query[key];
    return Array.isArray(val) ? val[0] : val;
  }
  try {
    const parsed = new URL(req.url || '/', 'http://localhost');
    return parsed.searchParams.get(key) ?? undefined;
  } catch {
    return undefined;
  }
}

export default async function handler(req: VercelReq, res: VercelRes) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method && req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    return sendJson(res, 405, { success: false, error: 'Method not allowed.' });
  }
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  try {
    const rawMode = String(getQueryParam(req, 'mode') || 'WEEKLY').toUpperCase();
    const mode: 'WEEKLY' | 'MONTHLY' = rawMode === 'MONTHLY' ? 'MONTHLY' : 'WEEKLY';

    const rawExpiryStr = getQueryParam(req, 'expiry');
    const rawExpiry = rawExpiryStr !== undefined ? Number(rawExpiryStr) : undefined;
    const requestedExpiryUnix =
      rawExpiry !== undefined && Number.isFinite(rawExpiry) && rawExpiry > 1_600_000_000 && rawExpiry < 2_500_000_000
        ? Math.floor(rawExpiry)
        : undefined;

    const rawContract = getQueryParam(req, 'contract');
    const contractSymbol = rawContract ? rawContract.trim().slice(0, 24) : undefined;
    const forceRefresh = getQueryParam(req, 'force') === '1';

    const payload = await getGoldOptionsContext({
      xauSpotPrice: null,
      contractSymbol,
      requestedExpiryUnix,
      mode,
      forceRefresh,
    });

    return sendJson(res, 200, payload);
  } catch (err: unknown) {
    console.error('/api/gold/options-context serverless error:', err instanceof Error ? err.message : err);
    return sendJson(res, 502, {
      success: false,
      error: 'Unable to fetch COMEX GC / CBOE GVZ options context right now.',
    });
  }
}
