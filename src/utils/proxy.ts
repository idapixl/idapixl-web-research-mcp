export interface ProxyConfig {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    proxyUrls?: string[];
}

/**
 * Resolve a proxy URL from actor input proxy configuration.
 * Single source of truth — all tools must use this function.
 */
export function resolveProxyUrl(config: ProxyConfig | undefined): string | undefined {
    if (!config) return undefined;

    if (config.proxyUrls && config.proxyUrls.length > 0) {
        return config.proxyUrls[0];
    }

    if (config.useApifyProxy) {
        const password = process.env['APIFY_PROXY_PASSWORD'];
        const host = process.env['APIFY_PROXY_HOSTNAME'] ?? 'proxy.apify.com';
        const port = process.env['APIFY_PROXY_PORT'] ?? '8000';
        if (password) {
            const groups = config.apifyProxyGroups?.join('+') ?? 'RESIDENTIAL';
            return `http://groups-${groups}:${password}@${host}:${port}`;
        }
    }

    return undefined;
}
