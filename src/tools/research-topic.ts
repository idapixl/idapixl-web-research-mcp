import { log } from 'apify';
import { webSearch, type SearchResult } from './web-search.js';
import { fetchPage, type FetchPageResult } from './fetch-page.js';

export interface ResearchTopicOptions {
    topic: string;
    maxSources?: number;
    maxResultsPerSource?: number;
    timeoutMs?: number;
    proxyUrl?: string;
}

export interface SourceSummary {
    title: string;
    url: string;
    wordCount: number;
    excerpt: string;
}

export interface ResearchResult {
    topic: string;
    sourcesFound: number;
    sourcesFetched: number;
    sources: SourceSummary[];
    synthesis: string;
    [key: string]: unknown;
}

/**
 * Multi-step research: search the web for a topic, fetch the top N results,
 * and return a structured synthesis with source excerpts.
 *
 * This is the highest-value tool — it replaces 3-4 manual steps for the agent.
 */
export async function researchTopic(options: ResearchTopicOptions): Promise<ResearchResult> {
    const {
        topic,
        maxSources = 3,
        maxResultsPerSource = 300, // words to excerpt per source
        timeoutMs = 30_000,
        proxyUrl,
    } = options;

    // Step 1: Search
    log.info(`researchTopic: searching for "${topic}"`);
    let searchResults: SearchResult[];
    try {
        searchResults = await webSearch({ query: topic, maxResults: maxSources + 2, proxyUrl });
    } catch (err) {
        throw new Error(`Research failed at search step: ${String(err)}`);
    }

    if (searchResults.length === 0) {
        return {
            topic,
            sourcesFound: 0,
            sourcesFetched: 0,
            sources: [],
            synthesis: `No search results found for topic: "${topic}". The search returned zero results — try rephrasing the query.`,
        };
    }

    // Step 2: Fetch top N pages concurrently (with individual error handling)
    const toFetch = searchResults.slice(0, maxSources);
    const fetchPromises = toFetch.map(async (result): Promise<FetchPageResult | null> => {
        try {
            return await fetchPage({ url: result.url, timeoutMs, proxyUrl });
        } catch (err) {
            log.warning(`researchTopic: failed to fetch ${result.url}`, { error: String(err) });
            return null;
        }
    });

    const fetchedPages = (await Promise.all(fetchPromises)).filter((p): p is FetchPageResult => p !== null);

    // Step 3: Build source summaries
    const sources: SourceSummary[] = fetchedPages.map((page) => {
        const words = page.content.split(/\s+/).filter(Boolean);
        const excerpt = words.slice(0, maxResultsPerSource).join(' ') + (words.length > maxResultsPerSource ? '...' : '');
        return {
            title: page.title,
            url: page.url,
            wordCount: page.wordCount,
            excerpt,
        };
    });

    // Step 4: Synthesize — structured summary the calling agent can use directly
    const synthesis = buildSynthesis(topic, sources, searchResults);

    log.info(`researchTopic: researched "${topic}" — ${sources.length}/${toFetch.length} sources fetched`);

    return {
        topic,
        sourcesFound: searchResults.length,
        sourcesFetched: sources.length,
        sources,
        synthesis,
    };
}

/**
 * Build a structured text synthesis from source excerpts.
 * This is intentionally simple and factual — no hallucination risk,
 * no LLM dependency. The calling agent can do its own reasoning on top.
 */
function buildSynthesis(topic: string, sources: SourceSummary[], searchResults: SearchResult[]): string {
    if (sources.length === 0) {
        // At least surface search snippets if pages couldn't be fetched
        const snippetBlock = searchResults
            .slice(0, 5)
            .map((r, i) => `${i + 1}. **${r.title}** (${r.url})\n   ${r.snippet}`)
            .join('\n\n');

        return [
            `## Research: ${topic}`,
            '',
            'Pages could not be fetched. Search result snippets:',
            '',
            snippetBlock,
        ].join('\n');
    }

    const sourceBlocks = sources.map((s, i) => {
        return [
            `### Source ${i + 1}: ${s.title}`,
            `**URL:** ${s.url}`,
            `**Length:** ${s.wordCount} words`,
            '',
            s.excerpt,
        ].join('\n');
    });

    return [
        `## Research: ${topic}`,
        '',
        `Fetched ${sources.length} source${sources.length !== 1 ? 's' : ''}. Content excerpts below.`,
        '',
        ...sourceBlocks,
    ].join('\n\n');
}
