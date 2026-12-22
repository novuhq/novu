import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';
import { HOST_IDS } from './src/lib/host-ids';
import { noindexPaths, SITE_ORIGIN } from './src/lib/seo';

// With pnpm's global virtual store, packages live outside the repo, where Turbopack doesn't look by default.
const REPO_ROOT = path.resolve(process.cwd(), '../..');
const NEXT_DIR = realpathSync(path.join(process.cwd(), 'node_modules/next'));
const GLOBAL_STORE = NEXT_DIR.startsWith(REPO_ROOT + path.sep)
  ? undefined
  : NEXT_DIR.slice(0, NEXT_DIR.lastIndexOf(`${path.sep}links${path.sep}`) + `${path.sep}links`.length);
const novuApiUrl = (process.env.NEXT_PUBLIC_NOVU_API_URL || 'https://api.novu.co').replace(/\/$/, '');

/** Where language models find what this site has for them (`/llms.txt`). */
const LLMS_LINK = `<${SITE_ORIGIN}/llms.txt>; rel="describedby"`;

/** Where an AI client finds this domain's agentic resources (`/.well-known/ard.json`). */
const ARD_LINK = `<${SITE_ORIGIN}/.well-known/ard.json>; rel="ard"; type="application/json"`;

/** Each host's public page (`/claude-code`), and its Markdown for agents (`/claude-code.md`). */
const HOST_PAGE = `/:host(${HOST_IDS.join('|')})`;
const HOST_MARKDOWN = `${HOST_PAGE}\\.md`;

/**
 * The website pages and their text versions. Search engines leave them out while `SITE_INDEXED` is off. A
 * host's Markdown also answers at its own address (`/claude-code/index.md`), behind the rewrite.
 * `noindexPaths` widens this to every route on staging (`SITE_NOINDEX`), preview, and development.
 */
const WEBSITE_PATHS = [
  '/',
  '/sapien',
  '/use-cases',
  '/index.md',
  '/llms.txt',
  HOST_PAGE,
  HOST_MARKDOWN,
  `${HOST_PAGE}/index.md`,
];
const NOINDEX_SCOPE = noindexPaths();

const NOINDEX = { key: 'X-Robots-Tag', value: 'noindex, nofollow' };

/** What the share image reads from disk (`src/lib/share-image.tsx`): its fonts and the design's drawings. */
const SHARE_IMAGE_FILES = [
  './assets/fonts/*.ttf',
  './public/illustrations/texture-glow.svg',
  './public/illustrations/dither-callout.svg',
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  experimental: {
    // Turbopack's build cache, which Vercel restores from the last deployment, kept serving the old stylesheet
    // after `globals.css` changed (Next 16.3.8): the people page shipped without its colours and faces. Builds
    // start cold instead.
    turbopackFileSystemCacheForBuild: false,
    ...(GLOBAL_STORE && { turbopackAdditionalRoots: { pnpmStore: { path: GLOBAL_STORE } } }),
  },
  // The website's old addresses, from when it was gethuman.md.
  async redirects() {
    return [
      { source: '/sapien.html', destination: '/sapien', permanent: true },
      { source: '/human.md', destination: '/index.md', permanent: true },
    ];
  },
  async headers() {
    return [
      // The robots page says where its Markdown is, and both website pages where `/llms.txt` is.
      {
        source: '/',
        headers: [
          {
            key: 'Link',
            value: `<${SITE_ORIGIN}/index.md>; rel="alternate"; type="text/markdown", ${LLMS_LINK}, ${ARD_LINK}`,
          },
        ],
      },
      { source: '/sapien', headers: [{ key: 'Link', value: `${LLMS_LINK}, ${ARD_LINK}` }] },
      // A host's page says where its Markdown is, as the robots page does.
      {
        source: HOST_PAGE,
        headers: [
          {
            key: 'Link',
            value: `<${SITE_ORIGIN}/:host.md>; rel="alternate"; type="text/markdown", ${LLMS_LINK}, ${ARD_LINK}`,
          },
        ],
      },
      // While `SITE_INDEXED` is off: also the Markdown and text, which carry no `<meta name="robots">`.
      ...(NOINDEX_SCOPE === 'website' ? WEBSITE_PATHS.map((source) => ({ source, headers: [NOINDEX] })) : []),
      // Staging (`SITE_NOINDEX`), preview, and development stay out of search results on every route.
      // `/` is named on its own: `/:path*` does not match a URL with no path segment.
      ...(NOINDEX_SCOPE === 'all' ? ['/', '/:path*'].map((source) => ({ source, headers: [NOINDEX] })) : []),
    ];
  },
  async rewrites() {
    return [
      // A host's Markdown lives next to its page, as `/claude-code/index.md`; agents ask for `/claude-code.md`.
      { source: HOST_MARKDOWN, destination: '/:host/index.md' },
      {
        source: '/v1/agents/email/actions/preview',
        destination: `${novuApiUrl}/v1/agents/email/actions/preview`,
      },
      {
        source: '/v1/agents/email/actions/execute',
        destination: `${novuApiUrl}/v1/agents/email/actions/execute`,
      },
      // The confirmation page of an agent's email, and the answer it posts back to the same address.
      { source: '/email-action', destination: `${novuApiUrl}/v1/human/email-actions` },
    ];
  },
  // The routes that draw a share image read these files, which the build can't tell from their code.
  outputFileTracingIncludes: {
    '/configure/share-image': SHARE_IMAGE_FILES,
    '/p/**': SHARE_IMAGE_FILES,
  },
};

export default nextConfig;
