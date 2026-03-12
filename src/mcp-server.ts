import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Actor, log } from 'apify';
import type { Request, Response } from 'express';
import * as z from 'zod';
import { webSearch } from './tools/web-search.js';
import { fetchPage } from './tools/fetch-page.js';
import { researchTopic } from './tools/research-topic.js';
import { resolveProxyUrl } from './utils/proxy.js';

export interface ActorInput {
    maxSearchResults?: number;
    fetchTimeoutSecs?: number;
    braveApiKey?: string;
    proxyConfiguration?: {
        useApifyProxy?: boolean;
        apifyProxyGroups?: string[];
        proxyUrls?: string[];
    };
}

/**
 * Build and return an MCP server instance with all research tools registered.
 * Called fresh per POST request — stateless, isolated per invocation.
 */
export function buildMcpServer(input: ActorInput): McpServer {
    const maxSearchResults = input.maxSearchResults ?? 5;
    const fetchTimeoutMs = (input.fetchTimeoutSecs ?? 30) * 1000;
    const proxyUrl = resolveProxyUrl(input.proxyConfiguration);
    const braveApiKey = input.braveApiKey;

    const server = new McpServer(
        { name: 'idapixl-web-research', version: '1.0.0' },
        { capabilities: { logging: {} } },
    );

    // ------------------------------------------------------------------ //
    // Tool: web_search
    // ------------------------------------------------------------------ //
    server.registerTool(
        'web_search',
        {
            description:
                'Search the web and return structured results (title, URL, snippet). ' +
                'Use Brave Search API when configured, falls back to DuckDuckGo. ' +
                'Use this when you need to find pages about a topic before reading them.',
            inputSchema: {
                query: z.string().min(1).max(500).describe('Search query string'),
                maxResults: z
                    .number()
                    .int()
                    .min(1)
                    .max(10)
                    .optional()
                    .describe(`Maximum results to return (default: ${maxSearchResults})`),
                freshness: z
                    .enum(['pd', 'pw', 'pm', 'py'])
                    .optional()
                    .describe('Filter by recency: pd=past day, pw=past week, pm=past month, py=past year (Brave only)'),
            },
        },
        async ({ query, maxResults, freshness }) => {
            try {
                await Actor.charge({ eventName: 'web-search' });

                const results = await webSearch({
                    query,
                    maxResults: maxResults ?? maxSearchResults,
                    freshness,
                    proxyUrl,
                    braveApiKey,
                });

                const text =
                    results.length === 0
                        ? `No results found for: "${query}"`
                        : results
                              .map(
                                  (r, i) =>
                                      `${i + 1}. **${r.title}**\n   URL: ${r.url}\n   ${r.snippet}`,
                              )
                              .join('\n\n');

                return {
                    content: [{ type: 'text', text }],
                    structuredContent: { query, results },
                };
            } catch (err) {
                log.error('web_search tool error', { error: String(err) });
                return {
                    content: [{ type: 'text', text: `Error: ${String(err)}` }],
                    isError: true,
                };
            }
        },
    );

    // ------------------------------------------------------------------ //
    // Tool: fetch_page
    // ------------------------------------------------------------------ //
    server.registerTool(
        'fetch_page',
        {
            description:
                'Fetch a URL and return the main text content. ' +
                'Use extractMode="article" for article text (default), "full" for entire body, "links" for all links. ' +
                'Strips navigation, ads, scripts, and boilerplate.',
            inputSchema: {
                url: z.string().url().refine(
                    (url) => {
                        try {
                            return ['http:', 'https:'].includes(new URL(url).protocol);
                        } catch {
                            return false;
                        }
                    },
                    'Only http and https URLs are allowed',
                ).describe('The URL to fetch'),
                timeoutSecs: z
                    .number()
                    .int()
                    .min(5)
                    .max(120)
                    .optional()
                    .describe('Fetch timeout in seconds (default: 30)'),
                extractMode: z
                    .enum(['article', 'full', 'links'])
                    .optional()
                    .describe('Extraction mode: article=main content (default), full=entire body, links=all links'),
            },
        },
        async ({ url, timeoutSecs, extractMode }) => {
            try {
                await Actor.charge({ eventName: 'fetch-page' });

                const result = await fetchPage({
                    url,
                    timeoutMs: timeoutSecs != null ? timeoutSecs * 1000 : fetchTimeoutMs,
                    proxyUrl,
                    extractMode: extractMode ?? 'article',
                });

                const text = [
                    `# ${result.title}`,
                    `**URL:** ${result.url}`,
                    `**Words:** ${result.wordCount}`,
                    '',
                    result.content,
                ].join('\n');

                return {
                    content: [{ type: 'text', text }],
                    structuredContent: {
                        url: result.url,
                        title: result.title,
                        wordCount: result.wordCount,
                        content: result.content,
                    },
                };
            } catch (err) {
                log.error('fetch_page tool error', { error: String(err) });
                return {
                    content: [{ type: 'text', text: `Error: ${String(err)}` }],
                    isError: true,
                };
            }
        },
    );

    // ------------------------------------------------------------------ //
    // Tool: research_topic
    // ------------------------------------------------------------------ //
    server.registerTool(
        'research_topic',
        {
            description:
                'Multi-step research: search the web, fetch top results, score relevance, deduplicate, ' +
                'and return a synthesis with key facts from each source. ' +
                'Use this to get a thorough answer backed by multiple sources in a single call.',
            inputSchema: {
                topic: z.string().min(1).max(500).describe('Research topic or question'),
                maxSources: z
                    .number()
                    .int()
                    .min(1)
                    .max(5)
                    .optional()
                    .describe('Number of sources to fetch (default: 3)'),
                focus: z
                    .string()
                    .max(200)
                    .optional()
                    .describe('Optional sub-question to focus the research (e.g. "pricing" or "limitations")'),
            },
        },
        async ({ topic, maxSources, focus }) => {
            try {
                await Actor.charge({ eventName: 'research-topic' });

                const result = await researchTopic({
                    topic,
                    maxSources: maxSources ?? 3,
                    timeoutMs: fetchTimeoutMs,
                    proxyUrl,
                    braveApiKey,
                    focus,
                });

                return {
                    content: [{ type: 'text', text: result.synthesis }],
                    structuredContent: result,
                };
            } catch (err) {
                log.error('research_topic tool error', { error: String(err) });
                return {
                    content: [{ type: 'text', text: `Error: ${String(err)}` }],
                    isError: true,
                };
            }
        },
    );

    return server;
}

/**
 * Handle a single POST /mcp request.
 * Each request gets its own McpServer + Transport instance (stateless).
 */
export async function handleMcpRequest(req: Request, res: Response, input: ActorInput): Promise<void> {
    const server = buildMcpServer(input);

    try {
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        await server.connect(transport);
        // Register cleanup before handleRequest — avoids the race where
        // the response closes before the handler is registered.
        res.on('close', () => {
            transport.close();
            server.close();
        });
        await transport.handleRequest(req, res, req.body);
    } catch (err) {
        log.error('MCP request handler error', { error: String(err) });
        if (!res.headersSent) {
            res.status(500).json({
                jsonrpc: '2.0',
                error: { code: -32603, message: 'Internal server error' },
                id: null,
            });
        }
    }
}
