import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Actor, log } from 'apify';
import type { Request, Response } from 'express';
import * as z from 'zod';
import { webSearch } from './tools/web-search.js';
import { fetchPage } from './tools/fetch-page.js';
import { researchTopic } from './tools/research-topic.js';

export interface ActorInput {
    maxSearchResults?: number;
    fetchTimeoutSecs?: number;
    proxyConfiguration?: {
        useApifyProxy?: boolean;
        apifyProxyGroups?: string[];
        proxyUrls?: string[];
    };
}

/**
 * Resolve the proxy URL from the actor input.
 * Apify provides proxy via environment or explicit config.
 */
function resolveProxyUrl(input: ActorInput): string | undefined {
    const proxyConfig = input.proxyConfiguration;
    if (!proxyConfig) return undefined;

    if (proxyConfig.proxyUrls && proxyConfig.proxyUrls.length > 0) {
        return proxyConfig.proxyUrls[0];
    }

    if (proxyConfig.useApifyProxy) {
        // Apify Proxy URL format when running inside an Actor
        const password = process.env.APIFY_PROXY_PASSWORD;
        const host = process.env.APIFY_PROXY_HOSTNAME ?? 'proxy.apify.com';
        const port = process.env.APIFY_PROXY_PORT ?? '8000';
        if (password) {
            const groups = proxyConfig.apifyProxyGroups?.join('+') ?? 'RESIDENTIAL';
            return `http://groups-${groups}:${password}@${host}:${port}`;
        }
    }

    return undefined;
}

/**
 * Build and return an MCP server instance with all research tools registered.
 * Called fresh per request so each session gets an isolated server instance.
 */
export function buildMcpServer(input: ActorInput): McpServer {
    const maxSearchResults = input.maxSearchResults ?? 5;
    const fetchTimeoutMs = (input.fetchTimeoutSecs ?? 30) * 1000;
    const proxyUrl = resolveProxyUrl(input);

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
            },
        },
        async ({ query, maxResults }) => {
            try {
                await Actor.charge({ eventName: 'web-search' });

                const results = await webSearch({
                    query,
                    maxResults: maxResults ?? maxSearchResults,
                    proxyUrl,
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
                'Fetch a URL and return the main text content as clean markdown. ' +
                'Strips navigation, ads, scripts, and boilerplate. ' +
                'Use this to read the full content of a specific page.',
            inputSchema: {
                url: z.string().url().describe('The URL to fetch'),
                timeoutSecs: z
                    .number()
                    .int()
                    .min(5)
                    .max(120)
                    .optional()
                    .describe('Fetch timeout in seconds (default: 30)'),
            },
        },
        async ({ url, timeoutSecs }) => {
            try {
                await Actor.charge({ eventName: 'fetch-page' });

                const result = await fetchPage({
                    url,
                    timeoutMs: timeoutSecs != null ? timeoutSecs * 1000 : fetchTimeoutMs,
                    proxyUrl,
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
                'Multi-step research tool: searches the web for a topic, fetches the top results, ' +
                'and returns a structured synthesis with source excerpts. ' +
                'Use this when you need a thorough answer backed by multiple sources — ' +
                'it replaces the manual search → read → summarize loop.',
            inputSchema: {
                topic: z.string().min(1).max(500).describe('Research topic or question'),
                maxSources: z
                    .number()
                    .int()
                    .min(1)
                    .max(5)
                    .optional()
                    .describe('Number of sources to fetch and read (default: 3)'),
            },
        },
        async ({ topic, maxSources }) => {
            try {
                await Actor.charge({ eventName: 'research-topic' });

                const result = await researchTopic({
                    topic,
                    maxSources: maxSources ?? 3,
                    timeoutMs: fetchTimeoutMs,
                    proxyUrl,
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
        await transport.handleRequest(req, res, req.body);
        res.on('close', () => {
            transport.close();
            server.close();
        });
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
