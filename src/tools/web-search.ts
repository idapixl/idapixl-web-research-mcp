import * as cheerio from 'cheerio';
import { log } from 'apify';

export interface SearchResult {
    title: string;
    url: string;
    snippet: string;
}

export interface WebSearchOptions {
    query: string;
    maxResults?: number;
    proxyUrl?: string;
}

/**
 * Search the web using DuckDuckGo HTML interface and return structured results.
 * Falls back to direct fetch if proxy is unavailable.
 */
export async function webSearch(options: WebSearchOptions): Promise<SearchResult[]> {
    const { query, maxResults = 5, proxyUrl } = options;

    const encoded = encodeURIComponent(query);
    const url = `https://html.duckduckgo.com/html/?q=${encoded}`;

    const headers: Record<string, string> = {
        'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
    };

    let html: string;

    try {
        const fetchOptions: RequestInit = { headers };

        // Use proxy if provided
        if (proxyUrl) {
            const { default: fetchWithProxy } = await import('node-fetch');
            const { HttpsProxyAgent } = await import('https-proxy-agent');
            const agent = new HttpsProxyAgent(proxyUrl);
            const res = await fetchWithProxy(url, { ...fetchOptions, agent } as Parameters<typeof fetchWithProxy>[1]);
            if (!res.ok) throw new Error(`Search request failed: ${res.status} ${res.statusText}`);
            html = await res.text();
        } else {
            const res = await fetch(url, fetchOptions);
            if (!res.ok) throw new Error(`Search request failed: ${res.status} ${res.statusText}`);
            html = await res.text();
        }
    } catch (err) {
        log.error('webSearch fetch failed', { error: String(err) });
        throw new Error(`Failed to perform search: ${String(err)}`);
    }

    const $ = cheerio.load(html);
    const results: SearchResult[] = [];

    // DuckDuckGo HTML result structure
    $('.result__body').each((_, el) => {
        if (results.length >= maxResults) return false;

        const titleEl = $(el).find('.result__a');
        const snippetEl = $(el).find('.result__snippet');

        const title = titleEl.text().trim();
        const rawUrl = titleEl.attr('href') ?? '';
        const snippet = snippetEl.text().trim();

        // DuckDuckGo wraps redirect URLs — extract the actual URL
        const cleanUrl = extractDdgUrl(rawUrl);

        if (title && cleanUrl) {
            results.push({ title, url: cleanUrl, snippet });
        }

        return undefined;
    });

    log.info(`webSearch: found ${results.length} results for "${query}"`);
    return results;
}

/**
 * DuckDuckGo's HTML results use redirect URLs like /l/?uddg=<encoded>.
 * This extracts the real destination URL.
 */
function extractDdgUrl(href: string): string {
    if (!href) return '';

    // Already a real URL
    if (href.startsWith('http://') || href.startsWith('https://')) {
        return href;
    }

    // DDG redirect format: /l/?uddg=<url-encoded-url>&...
    try {
        const base = 'https://duckduckgo.com';
        const parsed = new URL(href, base);
        const uddg = parsed.searchParams.get('uddg');
        if (uddg) return decodeURIComponent(uddg);
    } catch {
        // ignore parse errors
    }

    return href;
}
