import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import { log } from 'apify';

export interface FetchPageOptions {
    url: string;
    timeoutMs?: number;
    proxyUrl?: string;
}

export interface FetchPageResult {
    url: string;
    title: string;
    content: string;
    wordCount: number;
}

const turndown = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
});

// Remove elements that are pure noise before converting to markdown
const NOISE_SELECTORS = [
    'script',
    'style',
    'noscript',
    'nav',
    'header',
    'footer',
    'aside',
    '[role="navigation"]',
    '[role="banner"]',
    '[role="complementary"]',
    '.cookie-banner',
    '.ad',
    '.ads',
    '.advertisement',
    '.social-share',
    '.sidebar',
    '#sidebar',
    '.related-posts',
    '.comments',
    '#comments',
].join(', ');

/**
 * Fetch a URL and return clean markdown of the main content.
 * Strips navigation, ads, scripts, and boilerplate.
 */
export async function fetchPage(options: FetchPageOptions): Promise<FetchPageResult> {
    const { url, timeoutMs = 30_000, proxyUrl } = options;

    let html: string;

    const headers: Record<string, string> = {
        'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        if (proxyUrl) {
            const { default: fetchWithProxy } = await import('node-fetch');
            const { HttpsProxyAgent } = await import('https-proxy-agent');
            const agent = new HttpsProxyAgent(proxyUrl);
            const res = await fetchWithProxy(url, {
                headers,
                signal: controller.signal as Parameters<typeof fetchWithProxy>[1] extends { signal?: infer S } ? S : never,
                agent,
            } as Parameters<typeof fetchWithProxy>[1]);
            if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
            const contentType = res.headers.get('content-type') ?? '';
            if (!contentType.includes('text/html')) {
                throw new Error(`Unsupported content type: ${contentType}. Only HTML pages are supported.`);
            }
            html = await res.text();
        } else {
            const res = await fetch(url, { headers, signal: controller.signal });
            if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
            const contentType = res.headers.get('content-type') ?? '';
            if (!contentType.includes('text/html')) {
                throw new Error(`Unsupported content type: ${contentType}. Only HTML pages are supported.`);
            }
            html = await res.text();
        }
    } catch (err) {
        log.error('fetchPage failed', { url, error: String(err) });
        throw new Error(`Failed to fetch page: ${String(err)}`);
    } finally {
        clearTimeout(timer);
    }

    const $ = cheerio.load(html);
    const title = $('title').first().text().trim() || $('h1').first().text().trim() || url;

    // Remove noise elements
    $(NOISE_SELECTORS).remove();

    // Try to find main content area, fall back to body
    const contentEl =
        $('article').first().length > 0
            ? $('article').first()
            : $('[role="main"]').first().length > 0
              ? $('[role="main"]').first()
              : $('main').first().length > 0
                ? $('main').first()
                : $('body');

    const rawHtml = contentEl.html() ?? '';
    const markdown = turndown.turndown(rawHtml);

    // Clean up excessive blank lines
    const content = markdown
        .replace(/\n{3,}/g, '\n\n')
        .trim();

    const wordCount = content.split(/\s+/).filter(Boolean).length;

    log.info(`fetchPage: fetched "${title}" (${wordCount} words) from ${url}`);

    return { url, title, content, wordCount };
}
