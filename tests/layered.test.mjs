import assert from 'node:assert/strict';
import test from 'node:test';
import {load} from './helpers/load-source.mjs';
import {readFileSync} from 'node:fs';

const {listedResource,uniquePlaylist,picturePlaylist}=await load('content/web-video/layered');
const {webOverlay}=await load('background/web-video/menu');
const base='https://media.example.org/vod/ep-6/';
const root=listedResource(base+'master.m3u8?source=fixture');
const low=listedResource(base+'video/low.m3u8');
const high=listedResource(base+'video/high.m3u8');
const dash=listedResource(base+'main.mpd');
test('the selected frame keeps one master across retries and quality switches',()=>{
    assert.equal(uniquePlaylist([high,low,root,root]).url,root.url);
    assert.deepEqual(uniquePlaylist([dash]),dash);
    assert.deepEqual(listedResource(base+'hls/manifest'),{url:base+'hls/manifest',kind:'hls'});
    assert.equal(uniquePlaylist([low,high]),undefined);
    assert.equal(uniquePlaylist([]),undefined);
    assert.equal(uniquePlaylist([{...root,kind:'dash'}]),undefined);
});

test('uniquely named episode playlists keep their issued URLs and match only their own variants',()=>{
    const main=listedResource(base+'film.mkv.m3u8?session=fixture');
    const child=listedResource(base+'film.mkv_2-1.m3u8?source=sample');
    assert.deepEqual(uniquePlaylist([child,main]),main);
    for(const name of ['film.mkv2_2.m3u8','film.mkv_2.mpd','another.mkv_0.m3u8','film.mkv_2-trick.m3u8']) {
        assert.equal(uniquePlaylist([main,listedResource(base+name)]),undefined);
    }
});

test('another player, origin or episode cannot supply a competing playlist',()=>{
    for(const other of [dash,listedResource(base+'other-master.m3u8'),listedResource(base+'../ep-7/master.m3u8'),
        listedResource(base+'../ep-7/low.m3u8'),listedResource('https://other.example.org/vod/ep-6/high.m3u8')]){
        assert.equal(uniquePlaylist([other,root,low]),undefined);
    }
});

test('reject non-media resources, insecure links, embedded credentials and partial files',()=>{
    for(const url of ['http://media.example.org/m.m3u8','blob:https://media.example.org/id','data:text/plain,low.m3u8',
        'https://test@media.example.org/m.m3u8','https://127.0.0.1/master.m3u8','https://intranet/media.m3u8',
        'https://cdn.local/media.m3u8','https://www.instagram.com/master.m3u8','https://www.threads.com/v.mpd',
        ...['init-1.mp4','a.mkv_1_5-2.m4s','media.m3u8?range=1-10','trailer.m3u8','ads/manifest.mpd','audio.m3u8',
            'video.ts','video.mp4?url=master.m3u8','login','index.html','player.js'].map(n=>base+n)])
        assert.equal(listedResource(url),undefined,url);
});

test('player-specific declarations take precedence and invalid or protected controls fail closed',t=>{
    const oldDoc=globalThis.document,oldLocation=globalThis.location;
    t.after(()=>{globalThis.document=oldDoc;globalThis.location=oldLocation;});
    globalThis.location={href:base};
    const doc=globalThis.document={querySelectorAll:()=>[]};
    const box={isConnected:true,getRootNode:()=>doc,closest:()=>null,getAttribute:()=>null,contains:()=>false};
    assert.deepEqual(picturePlaylist(box,[low,root]),root);
    assert.equal(picturePlaylist({...box,isConnected:false},[root]),undefined);
    assert.equal(picturePlaylist({...box,closest:()=>({})},[root]),undefined);
    doc.querySelectorAll=()=>[{currentSrc:'blob:https://media.example.org/other'}];
    assert.equal(picturePlaylist(box,[root]),undefined);
    box.getAttribute=k=>k==='data-dash-url'?'main.mpd':null;
    assert.deepEqual(picturePlaylist(box,[root]),dash);
    doc.querySelectorAll=()=>[];
    box.getAttribute=k=>k==='data-hls-url'?'javascript:bad':null;
    assert.equal(picturePlaylist(box,[root]),undefined);
});

test('a menu with withheld URLs still needs a positive match from the clicked frame',async t=>{
    const calls=[];
    const saved=globalThis.browser;
    t.after(()=>{globalThis.browser=saved;});
    globalThis.browser={tabs:{sendMessage:async(...args)=>{calls.push(args);return args[2].frameId===4;}}};
    const click={targetElementId:54,frameId:4};
    assert.equal(await webOverlay(click,{id:6}),true);
    assert.equal(await webOverlay({...click,frameId:0},{id:6}),false);
    assert.equal(await webOverlay({...click,pageUrl:'about:config'},{id:6}),false);
    assert.equal(await webOverlay(click,{id:6,incognito:true}),false);
    assert.equal(await webOverlay(click,{id:6,url:'https://www.instagram.com/'}),false);
    assert.deepEqual(calls.map(c=>c[2]),[{frameId:4},{frameId:0}]);
});

test('settings components never request a raw HTML renderer',()=>{
    for(const file of ['SettingsBackup','SettingItem','index']){
        assert.doesNotMatch(readFileSync('src/popup/'+file+'.tsx','utf8'),/dangerouslySetInnerHTML|\.innerHTML\s*=/);
    }
});
