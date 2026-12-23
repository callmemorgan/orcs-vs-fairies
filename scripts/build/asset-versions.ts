import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { parseAst, type Plugin } from 'vite';

/**
 * Gives every file in public/assets a content-hashed name in production builds:
 * `/assets/orc-0.webp` is emitted as `/assets/orc-0.1a2b3c4d.webp`.
 *
 * Source code keeps writing plain `/assets/...` URLs, which is what the dev
 * server serves. The build rewrites them in TypeScript, CSS and the manifest.
 * Because the manifest names the hashed image and JSON of each atlas, and the
 * script names the hashed manifest, one page load can never mix two repacks.
 */
const MANIFEST = '/assets/manifest.json';
const RUNTIME = 'virtual:asset-versions';
const COMPLETE_URL = /\/assets\/[\w./-]+\.[a-z0-9]+/g;
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg']);
const MIN_COMPRESS_BYTES = 1024;

/** A hashed name is immutable. The server and nginx use the same pattern. */
export const HASHED_FILE = /^\/assets\/.+\.[0-9a-f]{8}\.[a-z0-9]+$/;

export interface AssetVersions {
  /** Source URL to hashed URL, for every file below public/assets. */
  urls: Map<string, string>;
  /** Manifest JSON whose URLs are already hashed. */
  manifest: string;
  /** Assets the manifest does not name. The client looks these up at run time. */
  lookup: Record<string, string>;
}

const contentHash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex').slice(0, 8);
const withHash = (url: string, hash: string) => url.slice(0, -extname(url).length) + '.' + hash + extname(url);

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)).sort();
}

export async function readAssetVersions(publicDir: string): Promise<AssetVersions> {
  const urls = new Map<string, string>(), lookup: Record<string, string> = {};
  for (const file of await listFiles(join(publicDir, 'assets'))) {
    const url = '/' + relative(publicDir, file).split(sep).join('/');
    if (url !== MANIFEST) urls.set(url, withHash(url, contentHash(await readFile(file))));
  }
  const named = new Set<string>();
  const manifest = JSON.stringify(JSON.parse(await readFile(join(publicDir, MANIFEST), 'utf8')), (_key, value) => {
    if (typeof value !== 'string' || !value.startsWith('/assets/')) return value;
    const url = urls.get(value);
    if (!url) throw new Error(`The asset manifest names a missing file: ${value}`);
    named.add(value);
    return url;
  });
  for (const [url, hashed] of urls) {
    // The HUD builds portrait URLs itself even though the manifest lists them.
    if (!named.has(url) || url.startsWith('/assets/portrait-')) lookup[url.slice('/assets/'.length)] = hashed.split('.').at(-2)!;
  }
  urls.set(MANIFEST, withHash(MANIFEST, contentHash(manifest)));
  return { urls, manifest, lookup };
}

interface Node { type: string; start: number; end: number; [key: string]: unknown }

/**
 * Rewrites the asset URLs in one JavaScript module. A complete URL becomes its
 * hashed name. A URL with an expression in it is wrapped in a call to the run-time lookup.
 */
export function rewriteAssetUrls(code: string, urls: Map<string, string>): string | null {
  if (!code.includes('/assets/')) return null;
  const edits: { start: number; end: number; text: string }[] = [];
  let needsLookup = false;

  const rewriteText = (start: number, end: number) => {
    const text = code.slice(start, end);
    for (const match of text.matchAll(COMPLETE_URL)) {
      const hashed = urls.get(match[0]);
      if (!hashed) throw new Error(`No such file in public: ${match[0]}`);
      edits.push({ start: start + match.index, end: start + match.index + match[0].length, text: hashed });
    }
    if (text.replace(COMPLETE_URL, '').includes('/assets/')) {
      throw new Error(`Write the asset URL as one string or template literal so the build can version it: ${text.slice(0, 120)}`);
    }
  };

  const rewriteTemplate = (quasis: Node[]) => {
    let from = quasis[0].start;
    quasis.forEach((quasi, index) => {
      const open = /\/assets\/[\w./-]*$/.exec(code.slice(from, quasi.end));
      const next = quasis[index + 1];
      if (!open || !next) {
        rewriteText(from, quasi.end);
        from = next?.start ?? quasi.end;
        return;
      }
      const close = /^[\w./-]*\.[a-z0-9]+/.exec(code.slice(next.start, next.end));
      if (!close) throw new Error(`An asset URL can contain one expression, before its extension: ${open[0]}`);
      const start = from + open.index;
      rewriteText(from, start);
      from = next.start + close[0].length;
      edits.push({ start, end: start, text: '${__assetUrl(`' }, { start: from, end: from, text: '`)}' });
      needsLookup = true;
    });
  };

  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    const node = value as Node;
    if (node.type === 'Literal' && typeof node.value === 'string') rewriteText(node.start, node.end);
    else if (node.type === 'TemplateLiteral') rewriteTemplate(node.quasis as Node[]);
    for (const child of Object.values(node)) if (child && typeof child === 'object') visit(child);
  };
  visit(parseAst(code));

  if (!edits.length) return null;
  let output = '', position = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    output += code.slice(position, edit.start) + edit.text;
    position = edit.end;
  }
  output += code.slice(position);
  return needsLookup ? `import { assetUrl as __assetUrl } from '${RUNTIME}';\n${output}` : output;
}

/** The lookup shipped to the browser: about 150 names instead of all 800 files. */
export function lookupModule(lookup: Record<string, string>): string {
  return `const versions = ${JSON.stringify(lookup)};
export function assetUrl(url) {
  const version = versions[url.slice(${'/assets/'.length})], dot = url.lastIndexOf('.');
  return version ? url.slice(0, dot + 1) + version + url.slice(dot) : url;
}`;
}

/** Writes `.br` and `.gz` siblings so the servers can send maximum compression without paying for it per request. */
export async function precompress(directory: string) {
  const brotli = promisify(brotliCompress), deflate = promisify(gzip);
  await Promise.all((await listFiles(directory)).filter(file => COMPRESSIBLE.has(extname(file))).map(async file => {
    const raw = await readFile(file);
    if (raw.length < MIN_COMPRESS_BYTES) return;
    const { atime, mtime } = await stat(file);
    const params = { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length };
    for (const [extension, bytes] of [['.br', await brotli(raw, { params })], ['.gz', await deflate(raw, { level: 9 })]] as const) {
      await writeFile(file + extension, bytes);
      await utimes(file + extension, atime, mtime);
    }
  }));
}

export function assetVersions(): Plugin {
  let publicDir = 'public', versions: AssetVersions;
  return {
    name: 'asset-versions',
    apply: 'build',
    config: () => ({
      build: { copyPublicDir: false },
      experimental: {
        // CSS url() references to public files pass through here before the stylesheet is hashed.
        renderBuiltUrl: (filename, { type }) => type === 'public' ? versions.urls.get('/' + filename) : undefined,
      },
    }),
    configResolved(config) { publicDir = config.publicDir; },
    async buildStart() { versions = await readAssetVersions(publicDir); },
    resolveId: id => id === RUNTIME ? '\0' + RUNTIME : undefined,
    load: id => id === '\0' + RUNTIME ? lookupModule(versions.lookup) : undefined,
    transform(code, id) {
      if (!/\/src\/.*\.ts$/.test(id)) return;
      const rewritten = rewriteAssetUrls(code, versions.urls);
      return rewritten === null ? undefined : { code: rewritten, map: null };
    },
    async writeBundle({ dir }) {
      const output = resolve(dir!);
      for (const file of await listFiles(publicDir)) {
        const url = '/' + relative(publicDir, file).split(sep).join('/');
        if (url === MANIFEST) continue;
        const target = join(output, versions.urls.get(url) ?? url);
        await mkdir(dirname(target), { recursive: true });
        await cp(file, target);
      }
      // The plain name stays available, with revalidation, for scripts and diagnostics.
      for (const url of [MANIFEST, versions.urls.get(MANIFEST)!]) await writeFile(join(output, url), versions.manifest);
      await precompress(output);
    },
  };
}

/** Lets `vite preview` cache hashed files the way the production servers do. */
export function previewCacheHeaders(): Plugin {
  return {
    name: 'preview-cache-headers',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        if (HASHED_FILE.test((req.url ?? '').split('?')[0])) {
          const writeHead = res.writeHead;
          res.writeHead = function (this: typeof res, ...args: unknown[]) {
            const headers = args.find(value => value && typeof value === 'object') as Record<string, unknown> | undefined;
            if (args[0] === 200 && headers) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
            return (writeHead as (...values: unknown[]) => typeof res).apply(this, args);
          } as typeof res.writeHead;
        }
        next();
      });
    },
  };
}
