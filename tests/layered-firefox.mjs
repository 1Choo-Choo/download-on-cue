// Local HTTPS fixtures only. The test proxy routes every host to loopback.
// Model a processed picture above an invisible video and a separate UI layer.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {Input,BufferSource,MP4} from 'mediabunny';

export const feedbackHosts=['anime.nexus','player.example.org','media.example.net'];
const cdn='https://media.example.net/';
const requests=[];
export function feedbackResponse(url,send) {
    if(url.hostname==='media.example.net') {
        const name=url.pathname.slice(1);
        requests.push(name);
        if(name==='episode.mkv.m3u8')return send('application/vnd.apple.mpegurl',
            '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000,RESOLUTION=160x120\nepisode.mkv_0.m3u8\n'+
            '#EXT-X-STREAM-INF:BANDWIDTH=248000,RESOLUTION=320x240\nepisode.mkv_1.m3u8\n');
        if(/^episode\.mkv_[01]\.m3u8$/.test(name)) {
            const index=name.includes('_0.')?0:1;
            return send('application/vnd.apple.mpegurl','#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:2\n'+
                '#EXT-X-MAP:URI="episode.mkv_init-'+index+'.mp4"\n#EXTINF:1.023203,\nepisode.mkv_'+index+'_0-0.m4s\n#EXT-X-ENDLIST\n');
        }
        const initOrPart=/^episode\.mkv_(?:init-([01])\.mp4|([01])_0-0\.m4s)$/.exec(name);
        if(initOrPart){
            const higher=(initOrPart[1]??initOrPart[2])==='1';
            const bytes=fs.readFileSync(higher?'web/feed240.m4s':'web/feed120.m4s');
            return send('video/mp4',initOrPart[1]?bytes.subarray(0,1373):bytes.subarray(1373,higher?11724:11688));
        }
        if(name==='main.mpd')return send('application/dash+xml',fs.readFileSync('web/main.mpd','utf8')
            .replace('</Representation>','</Representation><Representation id="higher" mimeType="video/mp4" height="240" width="320" bandwidth="20000"><BaseURL>large240-video.mp4</BaseURL></Representation>'));
        if(/^(?:(?:init|chunk)-stream[01](?:-0000[12])?\.m4s|large240-video\.mp4)$/.test(name))
            return send('application/octet-stream',fs.readFileSync('web/'+name));
        if(name==='master.m3u8')return send('application/vnd.apple.mpegurl',
            '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000,RESOLUTION=160x120\nlow.m3u8\n'+
            '#EXT-X-STREAM-INF:BANDWIDTH=248000,RESOLUTION=320x240\nhigh.m3u8\n');
        if(name==='protected.m3u8')return send('application/vnd.apple.mpegurl',
            '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:1,\nlow.ts\n#EXT-X-ENDLIST\n');
        if(name==='high.m3u8' || name==='low.m3u8')return send('application/vnd.apple.mpegurl',
            '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n'+name.replace('.m3u8','.ts')+'\n#EXT-X-ENDLIST\n');
        if(name==='high.ts' || name==='low.ts')return send('video/mp2t',
            fs.readFileSync(name==='high.ts'?'web/large240.mpegts':'web/main0.mpegts'));
        if(name==='clip.mp4')return send('video/mp4',fs.readFileSync('web/large240.mp4'));
        return send('text/plain','No fixture',404);
    }
    const mode=url.pathname.split('/').at(-1);
    const canvasOnly=['canvas','dash','fragmented','lower','protected','changed','multiple'].includes(mode);
    const master=mode==='protected'?'protected.m3u8':mode==='dash'?'main.mpd':
        mode==='fragmented'||mode==='lower'?'episode.mkv.m3u8':'master.m3u8';
    const box='<div class="videojs-player"><div class="video-processing-container"><canvas width="320" height="180"></canvas></div>'+
        (canvasOnly?'':'<video muted playsinline></video>')+
        '<div class="controls" data-media-controls><div class="hit"></div></div></div>';
    return send('text/html','<!doctype html><title>Pending</title><style>'+
        'body{margin:0}.videojs-player{position:relative;width:320px;height:180px}'+
        '.controls,.hit,video,canvas{position:absolute;inset:0;width:100%;height:100%}'+
        'video,canvas{pointer-events:none}video{opacity:0}'+
        (mode==='direct'?'.videojs-player{display:contents}.controls,.hit,canvas{width:320px;height:180px}':'')+
        '</style><body>'+box+(mode==='multiple'?box:'')+'<p>Unrelated text</p><script>'+
        'window.addEventListener("contextmenu",e=>{if(e.target.closest(".hit")){window.intercepted=true;e.preventDefault();}},true);'+
        '(async()=>{const v=document.querySelector("video");'+
        (mode==='direct'?'v.src="'+cdn+'clip.mp4";await new Promise(r=>v.onloadedmetadata=r);':
            'await (await fetch("'+cdn+master+'")).text();'+
            (master==='episode.mkv.m3u8'?'await (await fetch("'+cdn+'episode.mkv_0.m3u8")).text();':'')+
            (master==='master.m3u8'?'await (await fetch("'+cdn+'low.m3u8")).text();':'')+
            (canvasOnly?'':'const ms=new MediaSource();v.src=URL.createObjectURL(ms);await new Promise(r=>ms.onsourceopen=r);'+
            'ms.duration=1;'))+
        'document.title="Ready";})();</script>');
}

export async function reviewDownloads({cmd,run,context,folder,files,choose,panel,state}){
    const q=await panel('#sidebar');
    const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:q.context},awaitPromise:true})).result?.value;
    for(const mode of ['fragmented','lower','processed','canvas','dash','direct','protected','changed','multiple']){
        const host=['direct','dash'].includes(mode)?'player.example.org':'anime.nexus';
        const old=files();
        const before=await act('document.querySelector("article")?.id');
        await cmd('browsingContext.navigate',{url:'https://'+host+'/watch/fixture/'+mode,context,wait:'complete'});
        for(let i=0;i<45 && await run('document.title')!=='Ready';i++)await sleep(100);
        assert.equal(await run('document.title'),'Ready');
        await sleep(210);
        console.log('Testing',mode);
        if(mode==='processed')await choose(90,205,false);
        if(['canvas','dash'].includes(mode))await run('performance.clearResourceTimings()');
        if(mode==='changed')await run('history.pushState({},"","/watch/second-episode")');
        if(mode==='multiple' || mode==='changed') {
            await run('document.querySelectorAll(".hit").forEach(el=>el.classList.replace("hit","test-layer"))');
            await choose(75,55,false);
            assert.equal(await act('document.querySelector("article")?.id'),before);
            continue;
        }
        await choose(75,55);
        assert.equal(await run('!!window.intercepted'),false);
        for(let i=0;i<80;i++){
            if(await act('document.querySelector("article")?.id')!==before &&
                await act('document.querySelector("article")?.dataset.state!=="checking"'))break;
            await sleep(100);
        }
        assert.notEqual(await act('document.querySelector("article")?.id'),before);
        assert.deepEqual(files(),old);
        if(mode==='protected') {
            const text=await act('document.querySelector("article").innerText');
            assert.match(text,/Encrypted|protected/);
            assert.doesNotMatch(text,/Record playback/);
            assert.equal(requests.includes('key'),false);
            continue;
        }
        const labels=JSON.parse(await act('JSON.stringify([...document.querySelectorAll("article:first-child option")].map(o=>o.text))'));
        assert.deepEqual(labels.map(s=>parseInt(s)),mode==='direct'?[240]:[240,120],(await state(q.context)).slice(0,230));
        if(mode==='lower')await act('document.querySelector("article select").selectedIndex=1');
        if(mode==='canvas')await cmd('browsingContext.navigate',{context,url:'about:blank',wait:'complete'});
        await act('document.querySelector("article .primary").click()');
        for(let i=0;i<80 && !files().some(f=>!old.includes(f));i++)await sleep(100);
        const file=files().find(f=>!old.includes(f));
        assert.ok(file,(await state(q.context)).slice(0,250));
        const input=new Input({formats:[MP4],source:new BufferSource(fs.readFileSync(path.join(folder,file)))});
        try {
            assert.equal(await (await input.getPrimaryVideoTrack()).getDisplayHeight(),mode==='lower'?120:240);
            assert.ok(await input.getPrimaryAudioTrack());
            assert.ok(Math.abs(await input.computeDuration()-1)<0.3);
        }finally{input.dispose();}
    }
    console.log('Layered player downloads, audio, navigation and protected media checks passed');
}
