import {build} from 'esbuild';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const bundle=await build({stdin:{contents:"export {prepareOptions} from './src/background/web-video/options';export {assemble} from './src/stream/assemble';",resolveDir:process.cwd()},
    format:'esm',bundle:true,write:false});
const {prepareOptions,assemble}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const root='https://stream.example/master.m3u8';
const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=112000,RESOLUTION=160x120\nmain.m3u8?choice=1\n#EXT-X-STREAM-INF:BANDWIDTH=110000,RESOLUTION=160x90\nother.m3u8';
const manifest='#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n#EXTINF:1.000,\npart.ts\n#EXT-X-ENDLIST\n';
function fixture(t,options={}) {
    const calls=[];
    t.mock.method(globalThis,'fetch',async (url,params)=>{
        const path=new URL(url).pathname;
        assert.equal(params.credentials,'omit');
        assert.equal(params.redirect,'error');
        const body=url===root?(calls.length?master.replace('choice=1','choice=2'):options.initial??master):
            path==='/main.m3u8'?options.child??manifest:path==='/part.ts'?fs.readFileSync('tests/web/main0.mpegts'):null;
        calls.push(url);
        assert.ok(body);
        return Object.defineProperty(new Response(body), 'url',{value:url});
    });
    return calls;
}
const signal=new AbortController().signal;
const choices=()=>prepareOptions({title:'Clip',sources:[root],details:{duration:1}},signal);
test('a rotating master is shared by the alternatives and read only once for a confirmed download',async t=>{
    const calls=fixture(t);
    const [a,b]=await choices();
    assert.ok(a.value.master);
    assert.equal(a.value.master,b.value.master);
    const file=await assemble(a.value,signal,()=>{});
    assert.ok(file.size>1024);
    assert.equal(file.type,'video/mp4');
    assert.deepEqual(calls,[root,'https://stream.example/main.m3u8?choice=1','https://stream.example/part.ts']);
});
test('stale or unmatched snapshots require a current master and a fresh quality choice',async t=>{
    const calls=fixture(t);
    const [a]=await choices();
    for(const changes of [{captured:performance.now()-91000},{url:root+'?different'}]) {
        const value={...a.value,master:{...a.value.master,...changes}};
        await assert.rejects(assemble(value,signal,()=>{}),/quality changed/);
    }
    assert.deepEqual(calls,[root,root,root]);
});
test('a snapshot cannot skip child playlist protection checks',async t=>{
    const calls=fixture(t,{child:manifest.replace('#EXTINF','#EXT-X-KEY:METHOD=SAMPLE-AES\n#EXTINF')});
    const [a]=await choices();
    await assert.rejects(assemble(a.value,signal,()=>{}),/Encrypted|supported/i);
    assert.equal(calls.length,2);
});
test('large HLS masters remain subject to their normal fetch and validation',async t=>{
    fixture(t,{initial:master+'\n#'+'X'.repeat(65536)});
    const [a]=await choices();
    assert.equal(a.value.master,undefined);
});
