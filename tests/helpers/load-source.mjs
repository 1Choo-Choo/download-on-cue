import { build } from 'esbuild';
import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';

// Load a TypeScript entry point in memory. Resolving from this file means
// focused tests can run outside the package's working directory too.
export async function load(name) {
    const source = fileURLToPath(new URL('../../src/'+name+'.ts',import.meta.url));
    const { outputFiles } = await build({ entryPoints:[source],bundle:true,write:false,format:'esm' });
    return import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
}

export const loadPlayer = name => load('content/web-video/'+name);
export const loadProvider = name => loadPlayer('providers/'+name);
