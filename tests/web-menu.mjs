import http from 'node:http';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {Input, MP4, BufferSource} from 'mediabunny';

export async function checkWeb({cmd,run,context,folder,files,driver,markup}) {
    const {ui,socket} = driver;
    const addonId=JSON.parse(fs.readFileSync('../src/manifest.firefox.json','utf8')).browser_specific_settings.gecko.id;
    const media = fs.readFileSync('fixture.mp4');
    const web = fs.readFileSync('web/sample.webm');
    const paths = new Set(fs.readdirSync('web'));
    const reqs = [];
    const server = http.createServer((req,res) => {
        const name = req.url.slice(1).split('?')[0];
        if(req.method!=='HEAD')reqs.push(name);
        const send = (mime, body) => {
            res.writeHead(200, {'content-type':mime, 'access-control-allow-origin':'*','content-length':body.length});
            res.end(body);
        };
        if (name === 'watchstream') return send('application/vnd.apple.mpegurl','#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:1,\nslow.ts\n#EXT-X-ENDLIST\n');
        if (name === 'slow.ts' && req.method==='HEAD')return send('video/mp2t',fs.readFileSync('web/main0.mpegts'));
        if (name === 'slow.ts') return setTimeout(()=>send('video/mp2t',fs.readFileSync('web/main0.mpegts')),36000);
        if (name==='range-size.mp4') {
            const body=fs.readFileSync('web/large240.mp4');
            if(req.method==='HEAD'){res.writeHead(405);res.end();return;}
            if(req.headers.range==='bytes=0-0'){
                res.writeHead(206,{'content-type':'video/mp4','content-length':1,'content-range':'bytes 0-0/'+body.length,
                    'access-control-expose-headers':'Content-Range','access-control-allow-origin':'*'});
                res.end(body.subarray(0,1));return;
            }
            return send('video/mp4',body);
        }
        if (name === 'clip.mp4') return send('video/mp4',media);
        if (name === 'large240-video.mp4') return send('video/mp4',fs.readFileSync('web/large240-video.mp4'));
        if (name === 'sample.webm') return send('video/webm',web);
        if (name === 'master.m3u8') return send('application/x-mpegURL','#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000,RESOLUTION=160x120\nmain.m3u8\n');
        if (name === 'main0.ts') return send('video/mp2t',fs.readFileSync('web/main0.mpegts'));
        if (name === 'protected.mpd') return send('application/dash+xml','<MPD><Period><AdaptationSet><ContentProtection/></AdaptationSet></Period></MPD>');
        if (name === 'protected.m3u8') return send('application/x-mpegURL','#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:1,\nmain0.ts\n#EXT-X-ENDLIST');
        if (paths.has(name)) return send('application/octet-stream',fs.readFileSync('web/'+name));
        if (name === 'multi.m3u8') return send('application/vnd.apple.mpegurl',
            '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000,RESOLUTION=160x120\nmain.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=248000,AVERAGE-BANDWIDTH=148000,RESOLUTION=320x240\nhigh.m3u8\n');
        if (name === 'high.m3u8') return send('application/vnd.apple.mpegurl','#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhigh.ts\n#EXT-X-ENDLIST\n');
        if (name === 'high.ts') return send('video/mp2t',fs.readFileSync('web/large240.mpegts'));
        if (name === 'multi.mpd')return send('application/dash+xml',fs.readFileSync('web/main.mpd','utf8').replace('</Representation>',
            '</Representation><Representation id="higher" mimeType="video/mp4" height="240" width="320" bandwidth="20000"><BaseURL>large240-video.mp4</BaseURL></Representation>'));
        if (name === 'frame') return send('text/html','<body style="margin:0"><video width="240" height="160" src="/clip.mp4" controls></video>');
        if (name === 'page') return send('text/html','<!doctype html><title>Local test</title><body style="margin:0"><video width="240" height="160" controls muted src="/clip.mp4?token=secret"></video><video width="240" height="160" src="/sample.webm" controls></video><p>Plain text</p>');
        res.writeHead(404);res.end();
    }).listen(0,'127.0.0.1');
    await once(server,'listening');
    const base = 'http://127.0.0.1:'+server.address().port;
    const native = 'const download=[...menu.children].find(el=>el.label==="Download video"&&!el.hidden);';
    const tree = async () => (await cmd('browsingContext.getTree')).contexts;
    async function panel(hash="") {
        const url=await ui('return WebExtensionPolicy.getByID('+JSON.stringify(addonId)+').getURL("stream/index.html");');
        const {context:target}=await cmd('browsingContext.create',{type:'tab',background:true});
        await cmd('browsingContext.navigate',{context:target,url:url+hash,wait:'complete'});
        await sleep(300);
        return {context:target};
    }
    const state = async id => (await cmd('script.evaluate',{expression:'document.body.innerText',target:{context:id},awaitPromise:true})).result?.value;
    async function choose(x,y,expected=true) {
        await cmd('input.performActions',{context,actions:[{type:'pointer',id:'mouse',parameters:{pointerType:'mouse'},
            actions:[{type:'pointerMove',x,y,duration:30},{type:'pointerDown',button:2},{type:'pointerUp',button:2}]}]});
        await sleep(550);
        const labels = await ui(native+'return [menu.state, !!download, !!item, !!download?.menupopup];');
        console.log('External menu',labels);
        if (process.argv.includes('--check-interop')) {
            console.log('Native video menu and URL errors',await ui('return [!!gContextMenu?.onVideo,Services.console.getMessageArray().filter(x=>x.message?.includes("NS_ERROR_MALFORMED_URI") && (x.sourceName||x.message).includes("ext-menus.js")).length];'));
            await ui('menu.hidePopup();return true;');
            await sleep(300);
            return;
        }
        assert.deepEqual(labels,['open',expected,false,false]);
        if(process.argv.includes('--feedback') && expected) {
            await run('if(location.hostname.startsWith("www.bbc."))document.querySelector("#selected")?.remove()');
        }
        if(process.argv.includes('--explore') && expected) {
            await run('(()=>{const preview=document.querySelector("video");preview.remove();const items=document.querySelectorAll(".tileItem");items[0].prepend(preview);document.querySelectorAll("a").forEach(a=>a.replaceWith(a.cloneNode(true)));})()');
        }
        await ui(native+(expected?'menu.activateItem(download);':'menu.hidePopup();')+'return true;');
        await sleep(250);
    }
    async function chooseTab() {
        await ui('const tab=gBrowser.selectedTab;document.getElementById("tabContextMenu").openPopup(tab,"after_start",0,0,true,false);return true;');
        await sleep(700);
        const tabMenu = 'const popup=document.getElementById("tabContextMenu");const save=[...popup.children].find(x=>x.label==="Download video from tab"&&!x.hidden);';
        const status = await ui(tabMenu+'return [popup.state,!!save];');
        console.log('Tab menu',status);
        assert.deepEqual(status,['open',true]);
        await ui(tabMenu+'popup.activateItem(save);return true;');
        await sleep(250);
    }
    async function download(x, bytes, format, picker = false) {
        const old = files();
        if (x === null) await chooseTab();
        else await choose(x,80);
        const tab = await panel();
        const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:tab.context},awaitPromise:true})).result?.value;
        for(let i=0;i<50 && await act('document.querySelector("article")?.dataset.state==="checking"');i++) await sleep(100);
        const status=await state(tab.context);
        const selected=await act('document.querySelector("article select")?.value');
        console.log('Selected',selected);
        assert.ok(selected,status);
        if (picker) assert.match(selected,/120p · HLS/);
        assert.deepEqual(files(),old);
        await act('document.querySelector("article .primary").click()');
        await cmd('browsingContext.close',{context:tab.context});
        for(let i=0;i<65;i++) {
            await sleep(150);
            const next = files().filter(f=>!old.includes(f));
            if (!next.length) continue;
            assert.equal(next.length,1);
            const filename = next[0];
            assert.equal(path.extname(filename),format);
            assert.ok(!filename.includes('secret'));
            const data = fs.readFileSync(path.join(folder,filename));
            if(bytes) assert.deepEqual(data,bytes);
            else {
                const input = new Input({source:new BufferSource(data),formats:[MP4]});
                assert.ok(await input.getPrimaryVideoTrack());
                assert.ok(await input.getPrimaryAudioTrack());
                const duration = await input.computeDuration();
                assert.ok(duration > .9 && duration < 1.2);
                input.dispose();
            }
            console.log('Saved',filename,data.length);
            return;
        }
        for(const tab of await tree()) console.log('Status',await state(tab.context));
        throw Error('Missing external download');
    }
    const go = async () => {
        await cmd('browsingContext.navigate',{url:base+'/page',context,wait:'complete'});
        await sleep(400);
        assert.equal(await run('document.querySelectorAll("[data-downloader]").length'),0);
    };
    async function stream(name) {
        await go();
        const player = async (name,encoded) => {
            const v = document.querySelector('video');
            if(name === 'master.m3u8') await (await fetch('/main.m3u8')).text();
            await (await fetch('/'+name)).text();
            const ms = new MediaSource();
            v.src=URL.createObjectURL(ms);
            await new Promise(r=>ms.addEventListener('sourceopen',r,{once:true}));
            const sb = ms.addSourceBuffer('video/mp4; codecs="avc1.64000b"');
            sb.appendBuffer(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)));
            await new Promise(r=>sb.addEventListener('updateend',r,{once:true}));
            ms.endOfStream();
            URL.revokeObjectURL(v.src);
            return v.videoWidth;
        };
        assert.equal(await run('('+player.toString()+')("'+name+'","'+fs.readFileSync('stream.mp4').toString('base64')+'")'),160);
        await sleep(300);
    }
    try {
        if (process.argv.includes('--settings-flow')) {
            const {checkSettingsFlow}=await import('./settings-flow.mjs');
            return await checkSettingsFlow({cmd,run,context,folder,choose,go,tree,panel,ui});
        }
        if (process.argv.includes('--site-stream')) {
            const {testSite}=await import('./site-stream.mjs');
            return await testSite({cmd,run,context,folder,files,choose,tree,state,panel,ui});
        }
        if (process.argv.includes('--quality')) {
            const t=await panel('#sidebar');
            const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:t.context},awaitPromise:true})).result?.value;
            for(const type of ['multi.m3u8','multi.mpd','direct','catalog','wrapper','definitions','embedded','multi.parent','multi.dashParent']) {
                for(const target of [120,240]) {
                    if(type==='direct'){
                        await go();
                        await run('document.body.innerHTML=\'<video width="240" height="160" controls muted><source src="/clip.mp4" label="120p" type="video/mp4"><source src="/large240.mp4" label="240p" type="video/mp4"></video>\'');
                        await sleep(500);
                    } else if(type==='catalog'){
                        await go();
                        await run('document.querySelector("video").dataset.sources=JSON.stringify([{src:"/clip.mp4?token=secret",quality:"120p"},{file:"/range-size.mp4",label:"240p HD"}])');
                        await sleep(400);
                    } else if(type==='wrapper'){
                        await go();
                        await run('(()=>{const v=document.querySelector("video"),box=document.createElement("section");box.dataset.setup=JSON.stringify({sources:[{src:v.src,label:"120p"},{src:"/large240.mp4",height:240}]});v.replaceWith(box);box.append(v)})()');
                        await sleep(500);
                    } else if(type==='definitions') {
                        await go();
                        await run('(()=>{const v=document.querySelector("video");v.dataset.playerConfig=JSON.stringify({mediaDefinitions:[{videoUrl:v.src,quality:"120"},{videoUrl:"/large240.mp4",quality:"240"},{remote:true,format:"hls",videoUrl:"/multi.m3u8"},{videoUrl:"/sample.webm",drm:true}]})})()');
                        await sleep(400);
                    } else if(type==='embedded'){
                        await go();
                        await run('(()=>{const v=document.querySelector("video"),box=document.createElement("section"),s=document.createElement("script");s.type="application/json";s.textContent=JSON.stringify({sources:[{src:v.src,label:"120p"},{src:"/large240.mp4",height:240}]});v.replaceWith(box);box.append(v,s);const other=s.cloneNode();other.textContent=JSON.stringify({sources:[{src:"/sample.webm",label:"360p"}]});box.prepend(other)})()');
                        await sleep(500);
                    } else if(type==='multi.parent') {
                        await stream('multi.m3u8');
                        await run('(()=>{const s=document.createElement("source");s.src="/main.m3u8";document.querySelector("video").append(s)})()');
                    } else if(type==='multi.dashParent') {
                        await go();
                        await run('(async()=>{await (await fetch("/multi.mpd")).text();document.querySelector("video").src="/large240-video.mp4"})()');
                        await sleep(500);
                    } else await stream(type);
                    const old=files();
                    await choose(105,75);
                    await sleep(600);
                    const opts=JSON.parse(await act('JSON.stringify([...document.querySelectorAll("article:first-child option")].map(o=>o.text))'));
                    console.log(type,target,opts);
                    assert.equal(opts.length,2,await state(t.context));
                    assert.match(opts[0],/^240p/);
                    assert.match(opts[1],/^120p/);
                    assert.ok(opts.every(o=>o.includes('KiB') && o.includes('≈')===(type.startsWith('multi.'))));
                    assert.deepEqual(old,files());
                    await act('document.querySelector("select").selectedIndex='+(target===240?0:1)+';document.querySelector(".primary").click()');
                    for(let i=0;i<70&&!files().some(f=>!old.includes(f));i++)await sleep(100);
                    const file=files().find(f=>!old.includes(f));
                    assert.ok(file,await state(t.context));
                    const input=new Input({source:new BufferSource(fs.readFileSync(path.join(folder,file))),formats:[MP4]});
                    assert.equal(await (await input.getPrimaryVideoTrack()).getDisplayHeight(),target);
                    assert.ok(await input.getPrimaryAudioTrack());
                    input.dispose();
                }
            }
            console.log('All eighteen file and playlist choices saved the selected resolution with sound.');
            return;
        }
        if (process.argv.includes('--popup-media')) {
            await go();
            const t=await panel('#popup');
            const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:t.context},awaitPromise:true})).result?.value;
            const other=await panel('#sidebar');
            await sleep(1150);
            assert.match(await state(t.context),/No videos selected/);
            assert.match(await state(other.context),/No videos selected/);
            assert.equal(await act('!!document.querySelector("#scan")'),false);
            assert.equal(files().length,0);
            await choose(320,80);
            await sleep(650);
            const first=await act('document.querySelector("article select")?.value');
            console.log('Second player',first);
            assert.match(first,/WEBM · [0-9.]+ KiB/);
            assert.equal(await act('document.title'),'Download on Cue');
            assert.equal(await act('document.querySelectorAll("article .tile img.thumbnail").length'),1);
            assert.equal(files().length,0);
            await choose(100,80);
            await sleep(650);
            const second=await act('document.querySelector("article select")?.value');
            console.log('First player',second);
            assert.match(second,/120p · MP4 · [0-9.]+ KiB/);
            assert.equal(await act('document.querySelectorAll("article").length'),2);
            const previews='JSON.stringify([...document.querySelectorAll("article .tile img.thumbnail")].map(img=>[img.naturalWidth,img.naturalHeight,img.hidden,img.src.startsWith("data:image/jpeg;base64,")]))';
            const actual=JSON.parse(await act(previews));
            console.log("Local card thumbnails",actual);
            assert.deepEqual(actual,[[192,108,false,true],[192,108,false,true]]);
            const sidebarPreviews=await cmd('script.evaluate',{expression:previews,target:{context:other.context},awaitPromise:true});
            assert.deepEqual(JSON.parse(sidebarPreviews.result.value),actual);
            assert.equal(files().length,0);
            await act('document.querySelector("article input").value="From popup";document.querySelector("article .primary").click()');
            await sleep(1300);
            assert.equal(await act('document.querySelector("article")?.dataset.state'),'saved');
            assert.deepEqual(fs.readFileSync(path.join(folder,'From popup.mp4')),media);
            assert.match(await state(other.context),/From popup/);
            await act('document.querySelector("article:nth-child(2) .primary").click()');
            await sleep(1300);
            assert.deepEqual(fs.readFileSync(path.join(folder,files().find(x=>x.endsWith('.webm')))),web);
            console.log('Empty popup and sidebar, explicit requests, confirmation, both players and exact saved bytes passed');
            return;
        }
        if (process.argv.includes('--detached')) {
            await stream('watchstream');
            await run('performance.clearResourceTimings()');
            await choose(100,80);
            await sleep(600);
            assert.ok(await ui('return SidebarController.isOpen;'));
            assert.ok(!(await tree()).some(t=>t.url.includes('/stream/index.html')));
            const t=await panel();
            const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:t.context},awaitPromise:true})).result?.value;
            console.log('Media',await act('document.querySelector("article select")?.value'));
            assert.match(await act('document.querySelector("article select")?.value'),/120p · HLS/);
            await act('document.querySelector("article input").value="Detached";document.querySelector(".primary").click()');
            for(let i=0;i<25&&!reqs.includes('slow.ts');i++)await sleep(150);
            assert.ok(reqs.includes('slow.ts'),await state(t.context));
            await cmd('browsingContext.create',{type:'tab',background:true});
            await ui('SidebarController.hide();return true;');
            await cmd('browsingContext.close',{context:t.context});
            await cmd('browsingContext.close',{context});
            assert.equal(await ui('return SidebarController.isOpen;'),false);
            console.log('Source, panel and sidebar closed');
            for (let i=0;i<93 && !files().includes('Detached.mp4');i++)await sleep(500);
            const reopened=await panel();
            console.log('Reopened',await state(reopened.context));
            assert.ok(files().includes('Detached.mp4'));
            const input=new Input({source:new BufferSource(fs.readFileSync(path.join(folder,'Detached.mp4'))),formats:[MP4]});
            assert.ok(await input.getPrimaryVideoTrack() && await input.getPrimaryAudioTrack());
            input.dispose();
            console.log('Detached download passed');
            return;
        }
        if (process.argv.includes('--extraction')) {
            const {checkExtraction} = await import('./extraction.mjs');
            return await checkExtraction({cmd,run,context,folder,files,markup,choose,tree,state,panel,ui});
        }
        if (process.argv.includes('--youtube-menu')) {
            await cmd('browsingContext.navigate',{context,url:'https://www.youtube.com/watch?v=aqz-KE-bpKQ',wait:'interactive'});
            await sleep(5500);
            const info = JSON.parse(await run('JSON.stringify({host:location.hostname,video:!!document.querySelector("video"),error:!!document.querySelector(".ytp-error"),title:document.title.slice(0,80)})'));
            console.log('Public player state',info);
            if (!info.video) throw new Error('No live player present');
            const playerInfo = () => [...document.querySelectorAll('video')].map(v=>{
                const {x,y,width,height}=(v.closest('#movie_player') || v).getBoundingClientRect();
                const cx = Math.round(x+width/2), cy = Math.round(y+height/2);
                return {x,y,width,height,cx,cy,visible:v.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}),
                    src:v.currentSrc.split(':')[0],ready:v.readyState,classes:v.className,
                    above:document.elementsFromPoint(cx,cy).slice(0,5).map(e=>e.localName+' '+String(e.className).slice(0,40))};
            });
            await run('document.querySelector("#movie_player")?.scrollIntoView({block:"center",behavior:"instant"})');
            console.log('Player layout', await run('JSON.stringify([document.querySelector("video"),document.querySelector("#movie_player"),document.querySelector("#player"),...document.elementsFromPoint(340,230).slice(0,6)].map(v=>v&&[v.localName,v.id,v.getBoundingClientRect().y,v.getBoundingClientRect().height,getComputedStyle(v).visibility]))'));
            await sleep(900);
            const candidates = JSON.parse(await run('JSON.stringify(('+playerInfo.toString()+')())'));
            console.log('Player rectangles',candidates);
            const hit = candidates.filter(v=>v.visible && v.cx>0 && v.cy>0 && v.cy<680 && v.width>90).sort((a,b)=>b.width-a.width)[0];
            if(!hit) throw Error('No player visible');
            const {cx:x,cy:y}=hit;
            await cmd('input.performActions',{context,actions:[{type:'pointer',id:'mouse',parameters:{pointerType:'mouse'},
                actions:[{type:'pointerMove',x,y,duration:30},{type:'pointerDown',button:2},{type:'pointerUp',button:2}]}]});
            await sleep(800);
            const result = await ui(native+'return [menu.state, !!download, !!item];');
            console.log('YouTube menu only',result);
            assert.deepEqual(result,['open',true,false]);
            await ui('menu.hidePopup();return true;');
            await sleep(400);
            if(await run('!!document.querySelector("#movie_player .ytp-large-play-button") && !!document.querySelector("video")?.paused')) {
                await run('document.querySelector("#movie_player .ytp-large-play-button").click()');
                await sleep(3000);
                console.log('Playback',await run('JSON.stringify([...document.querySelectorAll("video")].map(v=>[v.paused,v.readyState,v.currentTime,v.getBoundingClientRect().y]))'));
                await cmd('input.performActions',{context,actions:[{type:'pointer',id:'mouse',parameters:{pointerType:'mouse'},
                    actions:[{type:'pointerMove',x:x-60,y,duration:30},{type:'pointerDown',button:2},{type:'pointerUp',button:2}]}]});
                await sleep(800);
                const during = await ui(native+'return [menu.state, !!download, !!item];');
                console.log('Second YouTube menu',during);
                const sources = () => {
                    const entries = performance.getEntriesByType('resource').map(e=>new URL(e.name,location.href)).filter(x=>x.hostname.endsWith('.googlevideo.com'));
                    const describe = r => {
                        const d=r?.streamingData;
                        const formats=[...d?.formats||[],...d?.adaptiveFormats||[]];
                        return {sabr:!!d?.serverAbrStreamingUrl,config:!!r?.playerConfig?.mediaCommonConfig?.mediaUstreamerRequestConfig?.videoPlaybackUstreamerConfig,fmt:formats[0]&&Object.keys(formats[0]),count:formats.length,direct:formats.filter(f=>f.url).length,keys:Object.keys(d||{}),types:[...new Set(formats.map(f=>f.mimeType?.split(';')[0]))]};
                    };
                    return {player:describe(document.querySelector('#movie_player')?.getPlayerResponse?.()),initial:describe(window.ytInitialPlayerResponse),
                        storage:!!navigator.storage?.getDirectory,requests:entries.length,kinds:[...new Set(entries.map(x=>[x.pathname.slice(0,16),x.searchParams.get('mime'),x.searchParams.has('range'), x.searchParams.has('itag'),x.searchParams.has('clen'),x.searchParams.has('dur')].join(',')))].slice(-5)};
                };
                console.log('Formats',await run('JSON.stringify(('+sources.toString()+')())'));
                console.log('Media kinds only',await run('JSON.stringify({players:[...document.querySelectorAll("video")].map(v=>({protocol:v.currentSrc.split(":")[0],taggedSources:v.querySelectorAll("source").length,encrypted:!!v.mediaKeys})),playlists:performance.getEntriesByType("resource").filter(e=>[".m3u8",".mpd"].some(ext=>new URL(e.name,location.href).pathname.endsWith(ext))).length})'));
                assert.deepEqual(during,['open',true,false]);
                if (process.argv.includes('--youtube-extract')) {
                    await ui(native+'menu.activateItem(download);return true;');
                    await sleep(5000);
                    const t=await panel();
                    assert.ok(t);
                    const details=await state(t.context);
                    const formats=(await cmd('script.evaluate',{expression:'document.querySelector("select")?.options.length',target:{context:t.context},awaitPromise:true})).result?.value;
                    console.log('Live options', {qualities:formats, recording:details.includes('Record playback'), status:details.includes('Checking')?'pending':'ready'});
                    assert.ok(formats>0 || /Record playback|playlist|Video saved/.test(details));
                    if (process.argv.includes('--direct-test')) {
                        const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:t.context},awaitPromise:true})).result?.value;
                        assert.ok(await act('!![...document.querySelectorAll("option")].find(b=>b.textContent.startsWith("360p") && b.textContent.includes("MP4"))'));
                        await act('[...document.querySelectorAll("option")].find(b=>b.textContent.startsWith("360p") && b.textContent.includes("MP4")).selected=true;document.querySelector(".primary").click()');
                        for (let i=0;i<50;i++){
                            await sleep(2000);
                            const s=await act('document.querySelector("[role=status]").textContent');
                            console.log('Direct',s);
                            if(!/Downloading|Starting|Saving/.test(s))break;
                        }
                        assert.ok((await state(t.context)).includes('Video saved'));
                    }
                    if (process.argv.includes('--try-cancel') && details.includes('Record playback')) {
                        const trigger=selector=>cmd('script.evaluate',{expression:'document.querySelector('+JSON.stringify(selector)+').click()',target:{context:t.context},awaitPromise:true});
                        await trigger('.record');
                        await sleep(6700);
                        const recording=(await state(t.context)).includes('Recording playback');
                        console.log('Playback active',recording);
                        if (recording) await trigger('.cancel');
                        await sleep(700);
                        assert.ok(recording);
                        assert.match(await state(t.context),/Download cancelled/);
                        assert.equal(files().length,0);
                    }
                } else await ui('menu.hidePopup();return true;');
            }
            return;
        }
        await go();
        if (process.argv.includes('--check-interop')) {
            console.log('Direct');
            await choose(80,80);
            console.log('Overlay');
            await run('document.body.insertAdjacentHTML("beforeend",\'<div style="position:absolute;top:0;left:0;width:240px;height:160px"></div>\')');
            await choose(80,80);
            console.log('MediaSource');
            await stream('main.m3u8');
            await choose(80,80);
            console.log('Tab route');
            await run('document.querySelectorAll("video")[1].remove()');
            await download(null,null,'.mp4');
            return;
        }
        await choose(80,181,false);
        await run('window.addEventListener("contextmenu", e => { if(e.clientY<160){e.preventDefault();window.menuCancelled=true;} },true)');
        await download(320,web,'.webm');
        assert.equal(await run('!!window.menuCancelled'),false);
        await download(100,media,'.mp4');
        await run('document.body.insertAdjacentHTML("beforeend",\'<div id="layer" style="position:absolute;top:0;left:0;width:240px;height:160px"></div>\')');
        await sleep(1000);
        await download(100,media,'.mp4');
        await run('document.querySelector("#layer").remove()');
        await run('document.body.insertAdjacentHTML("afterbegin",\'<div id="wrapper" style="position:relative;width:240px;height:160px;overflow:hidden"><button style="position:absolute;inset:0">Play</button></div>\'); const wrap=document.querySelector("#wrapper"), offscreen=document.createElement("video");offscreen.style="position:absolute;top:-160px;width:240px;height:160px";offscreen.src="/clip.mp4";wrap.append(offscreen)');
        await sleep(1300);
        await download(100,media,'.mp4');
        assert.equal(await run('!!window.menuCancelled'),false);
        await run('document.querySelector("#wrapper").remove()');
        const before = files();
        await chooseTab();
        await sleep(600);
        const ambiguous = await panel();
        assert.ok(ambiguous);
        assert.match(await state(ambiguous.context),/Several videos/);
        assert.deepEqual(files(),before);
        await cmd('browsingContext.close',{context:ambiguous.context});
        await cmd('browsingContext.activate',{context});
        await run('document.querySelectorAll("video")[1].remove()');
        await download(null,media,'.mp4');
        await run('document.body.innerHTML=\'<iframe style="border:0" src="/frame"></iframe>\'');
        await sleep(700);
        await download(100,media,'.mp4');
        await go();
        await run('(async()=>{const v=document.querySelector("video");v.src=URL.createObjectURL(await (await fetch("/clip.mp4")).blob());})()');
        await sleep(500);
        await download(100,media,'.mp4');
        for(const name of ['main.m3u8','main.mpd','master.m3u8','protected.m3u8','protected.mpd']) {
            console.log('Test',name);
            await stream(name);
            await run('window.addEventListener("contextmenu", e => { e.preventDefault(); window.menuCancelled=true; },true)');
            const old = files();
            const byTab = process.argv.includes('--tab-streams');
            if(name==='main.m3u8') {
                await run('performance.clearResourceTimings();const s=document.createElement("source");s.src="/main.m3u8";document.querySelector("video").append(s);');
            }
            if (byTab) await run('document.querySelectorAll("video")[1].remove()');
            if(name.startsWith('protected.')) {
                if (byTab) await chooseTab();
                else await choose(100,80);
            } else await download(byTab ? null : 100,null,'.mp4',name==='master.m3u8');
            await sleep(900);
            const tab = await panel();
            assert.ok(tab);
            const message = (await cmd('script.evaluate',{expression:'document.querySelector("article").innerText',target:{context:tab.context},awaitPromise:true})).result.value;
            console.log('Result',message);
            if(name.startsWith('protected.')) {
                assert.match(message,/Encrypted playlists|DASH layout/);
                assert.doesNotMatch(message,/Record playback/);
                assert.deepEqual(files(),old);
                assert.ok(!reqs.includes('key'));
            } else assert.match(message,/Video saved/);
            await cmd('browsingContext.close',{context:tab.context});
            await cmd('browsingContext.activate',{context});
        }
        console.log('Web video menu and files passed');
    } finally {socket.end();server.close();}
}
