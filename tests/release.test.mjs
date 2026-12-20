import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {load} from './helpers/load-source.mjs';

const {webUrl,mediaUrl}=await load('shared/web-video');
const {metadataText}=await load('shared/player-data');
const {fetchTrack,fetchPlaylistPart}=await load('background/web-video/playlist');
const {fileSize,prepareOptions}=await load('background/web-video/options');
const {resolvePath}=await load('stream/network');
const {transfer}=await load('stream/transfer');

test('release identity, desktop consent and privacy do not depend on developer configuration',()=>{
    const m=JSON.parse(fs.readFileSync('src/manifest.firefox.json','utf8'));
    const {gecko,gecko_android}=m.browser_specific_settings;
    assert.equal(m.name,'Download on Cue');
    assert.equal(gecko.id,'{a13a10c5-602e-4672-82d0-56a779e5e012}');
    assert.equal(gecko.strict_min_version,'140.0');
    assert.equal(gecko_android,undefined);
    assert.deepEqual(gecko.data_collection_permissions.required,['browsingActivity','websiteContent']);
    assert.equal(m.incognito,'not_allowed');
    assert.equal(m.update_url,undefined);
    assert.equal(gecko.update_url,undefined);
    assert.ok(!m.permissions.includes('cookies'));
    assert.ok(!m.permissions.includes('nativeMessaging'));
    assert.ok(!m.permissions.includes('history'));
});

test('the add-on homepage and repository point to Download on Cue',()=>{
    const project='https://github.com/1Choo-Choo/download-on-cue';
    const pkg=JSON.parse(fs.readFileSync('package.json','utf8'));
    assert.equal(pkg.homepage,project);
    assert.equal(pkg.repository.url,'git+'+project+'.git');
    for (const platform of ['firefox','chrome']) {
        const manifest=JSON.parse(fs.readFileSync('src/manifest.'+platform+'.json','utf8'));
        assert.equal(manifest.homepage_url,project);
    }
});

test('a page can offer HTTPS media even when the document is not HTTPS',()=>{
    const page='http://news.example/player';
    const resource='https://media.example/stream.m3u8?q=preserve%3D#ignored';
    assert.equal(webUrl(page)?.href,page);
    assert.equal(mediaUrl(resource,page)?.href,resource.split('#')[0]);
    assert.equal(mediaUrl('http://news.example/movie',page),undefined);
    assert.equal(mediaUrl('http://127.0.0.1:4000/movie',page),undefined);
    assert.equal(mediaUrl('https://name@media.example/movie'),undefined);
    assert.equal(mediaUrl('data:,false'),undefined);
    assert.equal(mediaUrl('/clip.mp4','https://media.example/card')?.href,'https://media.example/clip.mp4');
});
test('loopback fixture media is same-origin and secure playlists reject downgrades',()=>{
    for(const host of ['localhost','127.0.0.1','[::1]']) {
        const local='http://'+host+':8100';
        assert.equal(resolvePath('clip.ts',local+'/master.m3u8'),local+'/clip.ts');
        assert.throws(()=>resolvePath('http://'+host+':8099/clip.ts',local+'/main.m3u8'));
        assert.throws(()=>resolvePath(local+'/clip.ts','https://site.example/main.m3u8'));
    }
    for(const host of ['localhost.example','127.0.0.1.example','192.168.0.1','cdn.example'])
        assert.equal(mediaUrl('http://'+host+'/movie'),undefined);
});
test('insecure remote files, metadata, tracks and segments are rejected before any transfer',async t=>{
    const url='http://cdn.example/remote.mp4';
    const signal=AbortSignal.timeout(1500);
    const request=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected request');});
    assert.equal(await metadataText(url,signal),undefined);
    assert.equal(await fileSize(url,signal),undefined);
    await assert.rejects(prepareOptions({sources:[url],kinds:{[url]:'mp4'}},signal),/could not read the video details/);
    await assert.rejects(fetchTrack(url,undefined,{signal}),/Unsupported media transport/);
    await assert.rejects(fetchPlaylistPart(url,url,undefined,signal),/Unsupported media transport/);
    await assert.rejects(transfer({},{direct:url,ext:'mp4'},signal,()=>{},'Example',false),/secure video address/);
    assert.equal(request.mock.calls.length,0);
});
