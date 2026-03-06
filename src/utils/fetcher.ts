import { HttpsProxyAgent } from 'https-proxy-agent';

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
