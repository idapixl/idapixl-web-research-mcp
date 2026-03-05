import cors from 'cors';
import express, { type Request, type Response } from 'express';
import { Actor, log } from 'apify';
import { handleMcpRequest, type ActorInput } from './mcp-server.js';

// Initialize Apify Actor runtime
await Actor.init();

// Load actor input
const input = (await Actor.getInput<ActorInput>()) ?? {};
log.info('Actor started with input', {
    maxSearchResults: input.maxSearchResults ?? 5,
    fetchTimeoutSecs: input.fetchTimeoutSecs ?? 30,
    hasProxy: !!input.proxyConfiguration,
});

const app = express();
app.use(express.json());

// CORS — required for browser-based MCP clients
app.use(
    cors({
        origin: '*',
        exposedHeaders: ['Mcp-Session-Id'],
    }),
);

// Readiness probe — Apify checks this before routing traffic
app.get('/', (req: Request, res: Response) => {
    if (req.headers['x-apify-container-server-readiness-probe']) {
        log.info('Readiness probe received');
        res.end('ok\n');
        return;
    }
    res.status(200).json({
        name: 'Idapixl Web Research MCP Server',
        version: '1.0.0',
        description: 'MCP server with web_search, fetch_page, and research_topic tools.',
        mcpEndpoint: '/mcp',
        tools: ['web_search', 'fetch_page', 'research_topic'],
    });
});

// MCP endpoint — POST for tool calls
app.post('/mcp', async (req: Request, res: Response) => {
    await handleMcpRequest(req, res, input);
});

// MCP endpoint — GET/DELETE not supported (stateless server)
app.get('/mcp', (_req: Request, res: Response) => {
    res.status(405).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Use POST /mcp for MCP requests.' },
        id: null,
    });
});

app.delete('/mcp', (_req: Request, res: Response) => {
    res.status(405).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Sessions not supported. Use POST /mcp.' },
        id: null,
    });
});

// Start server
const PORT = process.env.APIFY_CONTAINER_PORT ? parseInt(process.env.APIFY_CONTAINER_PORT, 10) : 3000;

app.listen(PORT, (err?: Error) => {
    if (err) {
        log.error('Failed to start server', { error: String(err) });
        process.exit(1);
    }
    log.info(`MCP Server listening on port ${PORT}`, {
        endpoint: `http://localhost:${PORT}/mcp`,
    });
});

// Graceful shutdown
process.on('SIGINT', async () => {
    log.info('Shutting down...');
    await Actor.exit();
});

process.on('SIGTERM', async () => {
    log.info('SIGTERM received, shutting down...');
    await Actor.exit();
});
