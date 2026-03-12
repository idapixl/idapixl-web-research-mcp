import { log } from 'apify';
import { webSearch, type SearchResult } from './web-search.js';
import { fetchPage, type FetchPageResult } from './fetch-page.js';

export interface ResearchTopicOptions {
    topic: string;
    maxSources?: number;
    timeoutMs?: number;
    proxyUrl?: string;
    braveApiKey?: string;
    focus?: string;
}

export interface SourceSummary {
    title: string;
    url: string;
    wordCount: number;
    excerpt: string;
    relevanceScore: number;
    keyFacts: string[];
}

export interface ResearchResult {
    topic: string;
    focus?: string;
    sourcesFound: number;
    sourcesFetched: number;
    sources: SourceSummary[];
    synthesis: string;
    [key: string]: unknown;
}

/**
 * Multi-step research: search → fetch → score relevance → deduplicate → extract key facts.
 * Single Actor.charge() at the MCP layer — no re-charging for internal sub-calls.
 */
export async function researchTopic(options: ResearchTopicOptions): Promise<ResearchResult> {
    const {
        topic,
        maxSources = 3,
        timeoutMs = 30_000,
        proxyUrl,
        braveApiKey,
        focus,
    } = options;

    const effectiveQuery = focus ? `${topic} ${focus}` : topic;
    const queryTerms = tokenize(effectiveQuery);

    // Step 1: Search
    log.info(`researchTopic: searching for "${effectiveQuery}"`);
    let searchResults: SearchResult[];
    try {
        searchResults = await webSearch({
            query: effectiveQuery,
            maxResults: maxSources + 2,
            proxyUrl,
            braveApiKey,
        });
    } catch (err) {
        throw new Error(`Research failed at search step: ${String(err)}`);
    }

    if (searchResults.length === 0) {
        return {
            topic,
            focus,
            sourcesFound: 0,
            sourcesFetched: 0,
            sources: [],
            synthesis: `No search results found for topic: "${topic}". Try rephrasing the query.`,
        };
    }

    // Step 2: Fetch top N pages concurrently
    const toFetch = searchResults.slice(0, maxSources + 2);
    const fetchPromises = toFetch.map(async (result): Promise<FetchPageResult | null> => {
        try {
            return await fetchPage({ url: result.url, timeoutMs, proxyUrl });
        } catch (err) {
            log.warning(`researchTopic: failed to fetch ${result.url}`, { error: String(err) });
            return null;
        }
    });

    const rawPages = (await Promise.all(fetchPromises)).filter((p): p is FetchPageResult => p !== null);

    // Step 3: Score relevance, deduplicate, limit to maxSources
    const scoredPages = rawPages
        .map((page) => ({
            page,
            score: scoreRelevance(page.content, queryTerms),
        }))
        .sort((a, b) => b.score - a.score);

    const dedupedPages: Array<{ page: FetchPageResult; score: number }> = [];
    for (const entry of scoredPages) {
        if (dedupedPages.length >= maxSources) break;
        if (!isDuplicate(entry.page, dedupedPages.map((e) => e.page))) {
            dedupedPages.push(entry);
        }
    }

    // Step 4: Build source summaries with keyFacts
    const sources: SourceSummary[] = dedupedPages.map(({ page, score: relevanceScore }) => {
        const excerpt = excerptContent(page.content, 300);
        const keyFacts = extractKeyFacts(page.content, queryTerms, 5);
        return {
            title: page.title,
            url: page.url,
            wordCount: page.wordCount,
            excerpt,
            relevanceScore,
            keyFacts,
        };
    });

    const synthesis = buildSynthesis(topic, focus, sources, searchResults);
    log.info(`researchTopic: done — ${sources.length}/${toFetch.length} sources, topic="${topic}"`);

    return {
        topic,
        focus,
        sourcesFound: searchResults.length,
        sourcesFetched: sources.length,
        sources,
        synthesis,
    };
}

/** Simple TF overlap: count how many query terms appear in content, normalized by term count */
function scoreRelevance(content: string, queryTerms: string[]): number {
    if (queryTerms.length === 0) return 0;
    const lower = content.toLowerCase();
    const matched = queryTerms.filter((t) => lower.includes(t)).length;
    return matched / queryTerms.length;
}

/** Tokenize a string into lowercase, 3+ char words */
function tokenize(text: string): string[] {
    return text
        .toLowerCase()
        .split(/\W+/)
        .filter((w) => w.length >= 3);
}

/** Extract sentences that contain at least one query term */
function extractKeyFacts(content: string, queryTerms: string[], maxFacts: number): string[] {
    const sentences = content
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 20 && s.length < 300);

    const lower = content.toLowerCase();
    const scored = sentences
        .map((s) => ({
            s,
            score: queryTerms.filter((t) => lower.includes(t) && s.toLowerCase().includes(t)).length,
        }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score);

    return scored.slice(0, maxFacts).map((x) => x.s);
}

/** Check if a page is a near-duplicate of any already-selected page (>70% sentence overlap) */
function isDuplicate(candidate: FetchPageResult, selected: FetchPageResult[]): boolean {
    const candidateSentences = new Set(
        candidate.content
            .split(/(?<=[.!?])\s+/)
            .map((s) => s.trim().toLowerCase())
            .filter((s) => s.length > 30),
    );
    if (candidateSentences.size === 0) return false;

    for (const page of selected) {
        const pageSentences = page.content
            .split(/(?<=[.!?])\s+/)
            .map((s) => s.trim().toLowerCase())
            .filter((s) => s.length > 30);

        const overlap = pageSentences.filter((s) => candidateSentences.has(s)).length;
        if (pageSentences.length > 0 && overlap / pageSentences.length > 0.7) {
            return true;
        }
    }
    return false;
}

function excerptContent(content: string, maxWords: number): string {
    const words = content.split(/\s+/).filter(Boolean);
    return words.slice(0, maxWords).join(' ') + (words.length > maxWords ? '...' : '');
}

function buildSynthesis(
    topic: string,
    focus: string | undefined,
    sources: SourceSummary[],
    searchResults: SearchResult[],
): string {
    if (sources.length === 0) {
        const snippetBlock = searchResults
            .slice(0, 5)
            .map((r, i) => `${i + 1}. **${r.title}** (${r.url})\n   ${r.snippet}`)
            .join('\n\n');

        return [
            `## Research: ${topic}`,
            focus ? `**Focus:** ${focus}` : '',
            '',
            'Pages could not be fetched. Search result snippets:',
            '',
            snippetBlock,
        ]
            .filter((l) => l !== '')
            .join('\n');
    }

    const sourceBlocks = sources.map((s, i) => {
        const factsBlock =
            s.keyFacts.length > 0
                ? `\n**Key facts:**\n${s.keyFacts.map((f) => `- ${f}`).join('\n')}\n`
                : '';

        return [
            `### Source ${i + 1}: ${s.title}`,
            `**URL:** ${s.url}`,
            `**Length:** ${s.wordCount} words | **Relevance:** ${(s.relevanceScore * 100).toFixed(0)}%`,
            '',
            factsBlock,
            s.excerpt,
        ]
            .join('\n')
            .trim();
    });

    return [
        `## Research: ${topic}`,
        focus ? `**Focus:** ${focus}` : '',
        '',
        `Fetched ${sources.length} source${sources.length !== 1 ? 's' : ''}.`,
        '',
        ...sourceBlocks,
    ]
        .filter((l) => l !== '')
        .join('\n\n');
}
