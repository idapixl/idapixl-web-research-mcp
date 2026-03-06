import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import { log } from 'apify';
import { fetchWithTimeout } from '../utils/fetcher.js';

export interface FetchPageOptions {
    url: string;
    timeoutMs?: number;
    proxyUrl?: string;
    extractMode?: 'article' | 'full' | 'links';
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
 * Fetch a URL and return clean content using the shared fetcher utility.
 * extractMode controls what is extracted:
 *   article — main article text as markdown (default)
 *   full    — full body as markdown (less filtered)
 *   links   — list of all links on the page
 */
export async function fetchPage(options: FetchPageOptions): Promise<FetchPageResult> {
    const { url, timeoutMs = 30_000, proxyUrl, extractMode = 'article' } = options;

    const res = await fetchWithTimeout(url, { timeoutMs, proxyUrl });
    if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    }

    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html')) {
        throw new Error(`Unsupported content type: ${contentType}. Only HTML pages are supported.`);
    }

    const html = await res.text();
    const $ = cheerio.load(html);
    const title = $('title').first().text().trim() || $('h1').first().text().trim() || url;

    let content: string;

    if (extractMode === 'links') {
        const links: string[] = [];
        $('a[href]').each((_, el) => {
            const href = $(el).attr('href') ?? '';
            const text = $(el).text().trim();
            if (href.startsWith('http') && text) {
                links.push(`- [${text}](${href})`);
            }
        });
        content = links.join('\n');
    } else {
        // Remove noise for article and full modes
        $(NOISE_SELECTORS).remove();

        let contentEl: ReturnType<typeof $>;
        if (extractMode === 'article') {
            contentEl =
                $('article').first().length > 0
                    ? $('article').first()
                    : $('[role="main"]').first().length > 0
                      ? $('[role="main"]').first()
                      : $('main').first().length > 0
                        ? $('main').first()
                        : $('body');
        } else {
            contentEl = $('body');
        }

        const rawHtml = contentEl.html() ?? '';
        content = turndown.turndown(rawHtml).replace(/\n{3,}/g, '\n\n').trim();
    }

    const wordCount = content.split(/\s+/).filter(Boolean).length;
    log.info(`fetchPage: fetched "${title}" (${wordCount} words, mode=${extractMode}) from ${url}`);

    return { url, title, content, wordCount };
}
