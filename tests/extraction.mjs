import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {Input,MP4,WEBM,BufferSource} from 'mediabunny';

export async function checkExtraction({cmd,run,context,folder,files,markup,choose,tree,state,panel,ui}) {
    const mp4 = fs.readFileSync('web/player.mp4').toString('base64');
    for(const kind of process.argv.includes('--large')? ['large'] : process.argv.includes('--fallback-only') ? ['playback'] : ['mp4','webm','combined','hls','playback']) {
        const hls = kind==='hls', recording=kind==='playback';
        const url=hls?'https://www.pornhub.com/view_video.php?viewkey=fixture':'https://www.youtube.com/watch?v=abcdefghijk';
        const tracks = ['visual','sound'].map((name,id)=>{
            const size=kind==='mp4'?(id?10299:2337):fs.statSync('web/'+name+'.webm').size;
            return {url:'https://fixtures.googlevideo.com/videoplayback?fmt='+kind+'&track='+name+'&clen='+size,
                mimeType:(id?'audio/':'video/')+kind,height:id?undefined:1080,contentLength:String(size)};
        });
        const meta={playabilityStatus:{status:'OK'},videoDetails:{videoId:'abcdefghijk',lengthSeconds:5},
            streamingData:{adaptiveFormats:recording?[]:tracks}};
        if(kind==='large') meta.streamingData={formats:[{height:360,mimeType:'video/mp4',contentLength:String(257*1024**2),
            url:'https://fixtures.googlevideo.com/videoplayback?fmt=large'}]};
        if(kind==='combined') meta.streamingData={formats:[{height:360, mimeType:'video/mp4',contentLength:String(fs.statSync('fixture.mp4').size),
            url:'https://fixtures.googlevideo.com/videoplayback?fmt=combined'}]};
        markup('<!doctype html><meta charset="utf-8"><title>Fixture '+kind+'</title><body style="margin:0"><div id="movie_player"><video width="240" height="160" muted controls></video></div><script>document.querySelector("#movie_player").getPlayerResponse=()=>('+JSON.stringify(meta)+')</script>');
        await cmd('browsingContext.navigate',{url,context,wait:'complete'});
        async function attach(encoded,hls) {
            if (hls) {
                const root='https://fixtures.phncdn.com/hls/fixture.mp4/';
                await (await fetch(root+'master.m3u8?h=local&e=1&f=2')).text();
                await (await fetch(root+'index-v1-a1.m3u8?h=local&e=1&f=2')).text();
                await new Promise(resolve=>setTimeout(resolve,200));
                performance.clearResourceTimings();
            }
            const ms=new MediaSource();
            const v=document.querySelector('video');
            v.src=URL.createObjectURL(ms);
            await new Promise(resolve=>ms.addEventListener('sourceopen',resolve,{once:true}));
            const sb=ms.addSourceBuffer('video/mp4; codecs="avc1.64000b,mp4a.40.2"');
            sb.appendBuffer(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)));
            await new Promise(resolve=>sb.addEventListener('updateend',resolve,{once:true}));
            ms.endOfStream();
            URL.revokeObjectURL(v.src);
            await v.play();
            await new Promise(resolve=>setTimeout(resolve,400));
            v.pause();
            return v.duration;
        }
        const duration=await run('('+attach.toString()+')("'+mp4+'",'+hls+')');
        console.log('Testing',kind,duration);
        assert.ok(duration>4.8);
        const old=files();
        await choose(100,80);
        await sleep(900);
        assert.ok(!(await tree()).some(t=>t.url.includes('/stream/index.html')));
        console.log('Sidebar',await ui('return window.SidebarController?.isOpen;'));
        const tab=await panel();
        assert.ok(tab);
        const inTab = async expression=>(await cmd('script.evaluate',{expression,target:{context:tab.context},awaitPromise:true})).result?.value;
        const available=await inTab('document.querySelector("article")?.innerText');
        console.log('Choices',await inTab('document.querySelector("article select")?.textContent'));
        console.log('Available',available);
        if (hls) assert.match(await inTab('document.querySelector("article select").value'),/120p · HLS · ≈/);
        if (!recording) assert.doesNotMatch(available,/Record playback/);
        else assert.match(available,/Record playback/);
        console.log('Disk API',await inTab('(async()=>{try {let d=await navigator.storage.getDirectory();return typeof d.entries+" "+typeof FileSystemFileHandle.prototype.createWritable;}catch(e){return e.name;}})()'));
        await inTab('document.querySelector("article '+(recording?'.record':'.primary')+'").click()');
        for(let i=0;i<(kind==='large'?520:60);i++){
            await sleep(250);
            if(['failed','saved'].includes(await inTab('document.querySelector("article")?.dataset.state'))) break;
        }
        const text=await inTab('document.querySelector("article")?.innerText');
        console.log('Result',text);
        assert.match(text,/Video saved/);
        const [name]=files().filter(n=>!old.includes(n));
        const file=fs.readFileSync(path.join(folder,name));
        const input=new Input({source:new BufferSource(file),formats:[MP4,WEBM]});
        const a=await input.getPrimaryAudioTrack(),v=await input.getPrimaryVideoTrack();
        console.log(name,file.length,await v?.getCodec(),await a?.getCodec(),await input.computeDuration());
        assert.ok(v&&a);
        assert.ok(await input.computeDuration()>(recording?4:0.85));
        input.dispose();
        await cmd('browsingContext.close',{context:tab.context});
        await cmd('browsingContext.activate',{context});
    }
}

// Firefox BiDi does not route extension background fetches through its page
// interceptor. Install fixture responses in a temporary test copy only.
export async function withTracks(filename,profile) {
    const dest=path.join(profile,'tracks');
    if(fs.statSync(filename).isDirectory())fs.cpSync(filename,dest,{recursive:true});
    else {
        const {ZipReader,Uint8ArrayReader,Uint8ArrayWriter}=await import('@zip.js/zip.js');
        const reader=new ZipReader(new Uint8ArrayReader(fs.readFileSync(filename)));
        for (const e of await reader.getEntries()){
            if (e.directory)continue;
            const file=path.resolve(dest,e.filename);
            assert.ok(file.startsWith(dest+path.sep));
            fs.mkdirSync(path.dirname(file),{recursive:true});
            fs.writeFileSync(file,await e.getData(new Uint8ArrayWriter()));
        }
        await reader.close();
    }
    const samples={combined:fs.readFileSync('fixture.mp4').toString('base64')};
    for(const [id,name] of ['visual','sound'].entries()){
        samples[name+'mp4']=Buffer.concat(['init-stream'+id+'.m4s','chunk-stream'+id+'-00001.m4s',...(id?['chunk-stream1-00002.m4s']:[])].map(f=>fs.readFileSync('web/'+f))).toString('base64');
        samples[name+'webm']=fs.readFileSync('web/'+name+'.webm').toString('base64');
    }
    samples.index=fs.readFileSync('web/main.m3u8').toString('base64');
    samples.part=fs.readFileSync('web/main0.mpegts').toString('base64');
    function intercept(samples) {
        const native=globalThis.fetch;
        globalThis.fetch=async (url,init)=>{
            const u=new URL(url);
            if (u.hostname==='www.youtube.com' && u.pathname==='/youtubei/v1/player') return Response.json({playabilityStatus:{status:'LOGIN_REQUIRED'}});
            if (u.hostname==='fixtures.phncdn.com') {
                // A constructed Response has a blank URL. Match a real
                // background fetch, including the address our reader checks.
                const reply=body=>Object.defineProperty(new Response(body),'url',{value:u.href});
                if(u.pathname.endsWith('master.m3u8')) return reply('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=240000,RESOLUTION=160x120\nindex-v1-a1.m3u8?h=local&e=1&f=2\n');
                return reply(Uint8Array.from(atob(u.pathname.endsWith('.m3u8')?samples.index:samples.part),c=>c.charCodeAt(0)));
            }
            if (u.hostname!=='fixtures.googlevideo.com') return native(url,init);
            const fmt=u.searchParams.get('fmt');
            const data=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
            if(fmt==='large'){
                const [,a,b]=/^bytes=(\d+)-(\d+)$/.exec(init.headers.Range);
                const size=257*1024**2;
                const chunk=new Uint8Array(+b-a+1);
                if(+a===0){
                    const clip=data(samples.combined);
                    chunk.set(clip);
                    new DataView(chunk.buffer).setUint32(clip.length,size-clip.length);
                    chunk.set(new TextEncoder().encode('free'),clip.length+4);
                }
                return new Response(chunk,{status:206,headers:{'Content-Range':'bytes '+a+'-'+b+'/'+size}});
            }
            return new Response(data(samples[fmt==='combined'?fmt:u.searchParams.get('track')+fmt]));
        };
    }
    fs.appendFileSync(path.join(dest,'background/firefox.js'),'\n;('+intercept.toString()+')('+JSON.stringify(samples)+');\n');
    return dest;
}
