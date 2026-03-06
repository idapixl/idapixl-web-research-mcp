import * as cheerio from 'cheerio';
import { log } from 'apify';
import { fetchWithTimeout } from '../utils/fetcher.js';

export interface SearchResult {
    title: string;
    url: string;
    snippet: string;
}

export interface WebSearchOptions {
    query: string;
    maxResults?: number;
    freshness?: 'pd' | 'pw' | 'pm' | 'py';
    proxyUrl?: string;
    braveApiKey?: string;
}

/**
 * Search the web using Brave Search API (preferred) with DDG HTML fallback.
 */
export async function webSearch(options: WebSearchOptions): Promise<SearchResult[]> {
    const { query, maxResults = 5, freshness, proxyUrl, braveApiKey } = options;

    if (braveApiKey) {
        try {
            return await braveSearch(query, maxResults, freshness, proxyUrl, braveApiKey);
        } catch (err) {
            log.warning('webSearch: Brave Search failed, falling back to DDG', { error: String(err) });
        }
    }

    return ddgSearch(query, maxResults, proxyUrl);
}

async function braveSearch(
    query: string,
    maxResults: number,
    freshness: string | undefined,
    proxyUrl: string | undefined,
    apiKey: string,
): Promise<SearchResult[]> {
    const params = new URLSearchParams({
        q: query,
        count: String(Math.min(maxResults, 20)),
    });
    if (freshness) params.set('freshness', freshness);

    const url = `https://api.search.brave.com/res/v1/web/search?${params.toString()}`;

    const res = await fetchWithTimeout(url, {
        headers: {
            'Accept': 'application/json',
            'Accept-Encoding': 'gzip',
            'X-Subscription-Token': apiKey,
        },
        proxyUrl,
        timeoutMs: 15_000,
    });

    if (!res.ok) {
        throw new Error(`Brave Search API error: ${res.status} ${res.statusText}`);
    }

    const data = (await res.json()) as {
        web?: {
            results?: Array<{
                title?: string;
                url?: string;
                description?: string;
            }>;
        };
    };

    const results: SearchResult[] = [];
    for (const item of data.web?.results ?? []) {
        if (results.length >= maxResults) break;
        const title = item.title?.trim() ?? '';
        const itemUrl = item.url?.trim() ?? '';
        const snippet = item.description?.trim() ?? '';
        if (title && itemUrl) {
            results.push({ title, url: itemUrl, snippet });
        }
    }

    log.info(`webSearch (Brave): found ${results.length} results for "${query}"`);
    return results;
}

async function ddgSearch(
    query: string,
    maxResults: number,
    proxyUrl: string | undefined,
): Promise<SearchResult[]> {
    const encoded = encodeURIComponent(query);
    const url = `https://html.duckduckgo.com/html/?q=${encoded}`;

    const res = await fetchWithTimeout(url, { proxyUrl, timeoutMs: 15_000 });
    if (!res.ok) {
        throw new Error(`DDG search failed: ${res.status} ${res.statusText}`);
    }

    const html = await res.text();
    const $ = cheerio.load(html);
    const results: SearchResult[] = [];

    $('.result__body').each((_, el) => {
        if (results.length >= maxResults) return false;

        const titleEl = $(el).find('.result__a');
        const snippetEl = $(el).find('.result__snippet');

        const title = titleEl.text().trim();
        const rawUrl = titleEl.attr('href') ?? '';
        const snippet = snippetEl.text().trim();
        const cleanUrl = extractDdgUrl(rawUrl);

        if (title && cleanUrl) {
            results.push({ title, url: cleanUrl, snippet });
        }

        return undefined;
    });

    log.info(`webSearch (DDG): found ${results.length} results for "${query}"`);
    return results;
}

function extractDdgUrl(href: string): string {
    if (!href) return '';
    if (href.startsWith('http://') || href.startsWith('https://')) return href;

    try {
        const parsed = new URL(href, 'https://duckduckgo.com');
        const uddg = parsed.searchParams.get('uddg');
        if (uddg) return decodeURIComponent(uddg);
    } catch {
        // ignore parse errors
    }

    return href;
}
