import { Resolver } from 'node:dns/promises';
import { HttpsProxyAgent } from 'https-proxy-agent';

// ─── SSRF Protection ─────────────────────────────────────────────────────────

const BLOCKED_HOSTNAMES = new Set([
    'metadata.google.internal',
    '169.254.169.254',
    'metadata.internal',
    'localhost',
    '127.0.0.1',
    '[::1]',
]);

const BLOCKED_IP_PATTERNS = [
    /^127\./,
    /^10\./,
    /^192\.168\./,
    /^172\.(1[6-9]|2\d|3[01])\./,
    /^169\.254\./,
    /^0\./,
    /^::1$/,
    /^fd/,
    /^fc/,
    /^fe80:/,
    /^::ffff:(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01]))/,
];

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

export async function validateUrl(rawUrl: string): Promise<void> {
    const parsed = new URL(rawUrl);

    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
        throw new Error(`Blocked protocol: ${parsed.protocol}`);
    }

    if (BLOCKED_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
        throw new Error('Blocked: known internal hostname');
    }

    const resolver = new Resolver();
    let addresses: string[] = [];

    const [ipv4Result, ipv6Result] = await Promise.allSettled([
        resolver.resolve4(parsed.hostname),
        resolver.resolve6(parsed.hostname),
    ]);

    if (ipv4Result.status === 'fulfilled') addresses.push(...ipv4Result.value);
    if (ipv6Result.status === 'fulfilled') addresses.push(...ipv6Result.value);

    if (addresses.length === 0) addresses = [parsed.hostname];

    for (const ip of addresses) {
        if (BLOCKED_IP_PATTERNS.some(re => re.test(ip))) {
            throw new Error('Blocked: resolved to private/internal IP');
        }
    }
}

export interface FetchOptions {
    headers?: Record<string, string>;
    timeoutMs?: number;
    proxyUrl?: string;
    signal?: AbortSignal;
}

const DEFAULT_HEADERS: Record<string, string> = {
    'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.5',
};

/**
 * Shared HTTP fetch utility using Node 22 native fetch + HttpsProxyAgent.
 * All tools must use this instead of calling fetch directly.
 */
export async function fetchWithTimeout(url: string, opts: FetchOptions = {}): Promise<Response> {
    await validateUrl(url);

    const { headers = {}, timeoutMs = 30_000, proxyUrl, signal: externalSignal } = opts;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    // Merge external signal if provided
    if (externalSignal) {
        externalSignal.addEventListener('abort', () => controller.abort());
    }

    const mergedHeaders = { ...DEFAULT_HEADERS, ...headers };

    const fetchInit: RequestInit = {
        headers: mergedHeaders,
        signal: controller.signal,
    };

    if (proxyUrl) {
        // Native fetch supports dispatcher in Node 22 via undici
        // https-proxy-agent works with the RequestInit dispatcher interface
        const agent = new HttpsProxyAgent(proxyUrl);
        // Cast needed: native fetch RequestInit doesn't type this but undici accepts it
        (fetchInit as Record<string, unknown>)['agent'] = agent;
        // Also set via dispatcher for Node.js native fetch (undici under the hood)
        (fetchInit as Record<string, unknown>)['dispatcher'] = agent;
    }

    try {
        const res = await fetch(url, fetchInit);
        return res;
    } finally {
        clearTimeout(timer);
    }
}
