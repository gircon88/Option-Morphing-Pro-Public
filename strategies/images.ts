/// <reference types="vite/client" />
/**
 * Pictures of the strategy catalog.
 * Vite bundles each file and hands back its URL.
 */
const files = import.meta.glob('./images/*.{png,jpg,gif,emf,bmp}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

const byName: Record<string, string> = {};
for (const [path, url] of Object.entries(files)) byName[path.slice(path.lastIndexOf('/') + 1)] = url;

export const strategyImageUrl = (file: string | undefined): string | undefined => (file ? byName[file] : undefined);
