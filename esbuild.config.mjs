import { argv } from 'node:process';
import { cp, readFile, writeFile, rm } from 'node:fs/promises';

import pkg from './package.json' with { type: 'json' };
import * as esbuild from 'esbuild';
import { sassPlugin } from 'esbuild-sass-plugin';

// Keep the private Node package on SemVer. Firefox treats x.y and x.y.0
// as equivalent, and the distributed extension uses the shorter label.
const version = pkg.version.replace(/^(\d+\.\d+)\.0$/, '$1');
const platform = argv[2];
if (!['chrome', 'firefox'].includes(platform)) throw new Error('Expected firefox or chrome');

await rm(`dist/${platform}`, { recursive: true, force: true });

const entryPoints = ['src/content/index.ts', 'src/content/loader.ts', 'src/popup/index.tsx', 'src/mute-lock.ts'];

if (platform === 'chrome') {
   entryPoints.push('src/background/chrome.ts', 'src/xhr.ts', 'src/inject.ts');
}
if (platform === 'firefox') {
   entryPoints.push('src/background/firefox.ts', 'src/content/feed-events.ts', 'src/content/web-events.ts', 'src/stream/index.ts');
}

const ctx = await esbuild.context({
   entryPoints,
   outdir: `dist/${platform}`,
   bundle: true,
   format: 'esm',
   splitting: true,
   alias: {
      'react': 'preact/compat',
      'react-dom/test-utils': 'preact/test-utils',
      'react-dom': 'preact/compat',
      'react/jsx-runtime': 'preact/jsx-runtime',
   },
   plugins: [
      sassPlugin({
         embedded: true
      }),
      {
         name: 'copy-manifest',
         setup(build) {
            build.onEnd(async () => {
               await cp('public', `dist/${platform}`, { recursive: true });
               // Keep the disclosure available offline from the existing credits link.
               if (platform === 'firefox') {
                  const notice = await readFile('public/NOTICE.txt', 'utf8');
                  const privacy = await readFile('docs/release/privacy.md', 'utf8');
                  const [heading, ...credits] = notice.split('\n');
                  await writeFile('dist/firefox/NOTICE.txt', [heading, '', privacy.trim(), '', 'License and credits', ...credits].join('\n'));
               }
               const contents = await readFile(`./src/manifest.${platform}.json`, { encoding: 'utf8' });
               const replacedContents = contents.replace(/__MSG_extVersion__/g, version);
               await writeFile(`dist/${platform}/manifest.json`, replacedContents, { encoding: 'utf8' });
               console.log(`[${Date()}] manifest copied and replaced successfully`);
            });
         },
      },
   ],
});

// Manifest content scripts are classic scripts. Bundle the player helpers
// into one isolated file so no ESM imports or globals leak into the page.
const contexts = [ctx];
if (platform === 'firefox') {
   contexts.push(await esbuild.context({
      entryPoints: ['src/content/web-transfer.ts'],
      outfile: 'dist/firefox/content/web-transfer.js',
      bundle: true,
      format: 'iife',
   }));
}
if (argv.includes('--watch')) {
   await Promise.all(contexts.map(c => c.watch()));
} else {
   try { await Promise.all(contexts.map(c => c.rebuild())); }
   finally { await Promise.all(contexts.map(c => c.dispose())); }
}
