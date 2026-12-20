import { load, loadProvider } from './helpers/load-source.mjs';
import {build} from 'esbuild';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const {webUrl,videoName,fileExtension,isPlaylist} = await load('shared/web-video');
const {webCommand,tabItem,webItem,downloadWebVideo} = await load('background/web-video/menu');
const {reader,resolvePath} = await load('stream/network');
const {validateHls} = await load('stream/assemble');
const tab = {id:8,title:'Clip',url:'https://example.org/watch'};
const info = {pageUrl:tab.url,srcUrl:'https://cdn.example.org/movie.webm?signature=example',mediaType:'video',menuItemId:webItem};

test('general menu is the only cross-site script and excludes dedicated site integrations',()=>{
    const m = JSON.parse(fs.readFileSync('src/manifest.firefox.json','utf8'));
    assert.deepEqual(m.host_permissions,['https://www.instagram.com/*']);
    assert.deepEqual(m.optional_host_permissions,['https://www.threads.com/*']);
    assert.equal(m.incognito,'not_allowed');
    const [menu,...siteScripts] = m.content_scripts;
    assert.deepEqual(menu.matches,['http://*/*','https://*/*']);
    assert.deepEqual(menu.exclude_matches,['*://www.instagram.com/*','*://www.threads.com/*']);
    assert.deepEqual(menu.js,['content/web-events.js','content/web-transfer.js']);
    assert.equal(menu.run_at,'document_start');
    assert.equal(menu.all_frames,true);
    assert.deepEqual([...new Set(siteScripts.flatMap(s=>s.matches))],[...m.host_permissions,...m.optional_host_permissions]);
    assert.ok(!m.permissions.includes('nativeMessaging'));
});
test('only video and tab contexts outside reserved sites',()=>{
    const video = {contexts:['video']};
    assert.equal(webCommand(video,{id:8}),webItem);
    assert.equal(webCommand({contexts:['tab']},tab),tabItem);
    for(const c of ['link','image','page','audio','editable','selection']) assert.equal(webCommand({contexts:[c]},tab),undefined);
    for(const host of ['www.instagram.com','www.threads.com']) {
        const url = 'https://'+host+'/';
        assert.equal(webCommand(video,{id:8,url}),undefined);
        assert.equal(webCommand({...video,frameUrl:url},tab),undefined);
    }
    assert.equal(webCommand(video,{...tab,incognito:true}),undefined);
});
test('source addresses cannot point to credentials, files or scripts',()=>{
    for(const s of ['file:///video','javascript:alert(1)','https://user:p@example.org','data:video/mp4,abc','blob:null/x','about:config']) {
        assert.equal(webUrl(s),undefined);
        assert.throws(()=>resolvePath(s,tab.url));
    }
    assert.throws(()=>resolvePath('http://cdn.example.org/x',tab.url));
    assert.equal(resolvePath('media/2.ts',tab.url),'https://example.org/media/2.ts');
    assert.equal(webUrl(info.srcUrl+'#t=1').href,info.srcUrl);
});
test('safe basenames and container selection',()=>{
    assert.equal(videoName('NUL','mp4'),'_NUL.mp4');
    assert.equal(videoName(' clip: / name?.webm','webm'),'clip name.webm');
    assert.equal(videoName('...\u202e','mp4'),'Video.mp4');
    assert.ok(Buffer.byteLength(videoName('🎬'.repeat(120),'mp4'))<230);
    assert.ok(isPlaylist(webUrl('https://example.org/A.M3U8?t=2')));
    assert.ok(isPlaylist(webUrl('https://example.org/a.mpd')));
    assert.equal(fileExtension(webUrl('https://example.org/clip.exe?name=.mp4')),undefined);
});
test('right-click queues a single choice, keeps URLs private and waits for confirmation',async t=>{
    const {outputFiles}=await build({stdin:{contents:"export {downloadWebVideo} from './src/background/web-video/menu'; export {connectStream} from './src/background/web-video/jobs';",resolveDir:process.cwd()},bundle:true,format:'esm',write:false});
    const api=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
    const calls = [];
    let handle, cards;
    const url='moz-extension://test/stream/index.html';
    globalThis.browser = {runtime:{id:'test',getURL:()=>url},downloads:{download:async d=>calls.push(d)}};
    let heads=0;
    t.mock.method(globalThis,'fetch',async(raw,opts)=>{
        heads++;
        assert.equal(raw,info.srcUrl);
        assert.equal(opts.method,'HEAD');
        assert.equal(opts.credentials,'omit');
        return new Response(null,{headers:{'Content-Length':'2048'}});
    });
    api.connectStream({name:'video-panel',sender:{id:'test',url},postMessage:m=>{cards=structuredClone(m);},
        onDisconnect:{addListener(){}},onMessage:{addListener:fn=>{handle=fn;}}});
    handle({type:'scan',automatic:true});
    assert.deepEqual(cards,[]);
    await Promise.all([api.downloadWebVideo(info,tab),api.downloadWebVideo(info,tab)]);
    assert.equal(heads,1);
    assert.equal(cards.length,1);
    assert.deepEqual(calls,[]);
    assert.match(cards[0].options[0],/WEBM · 2 KiB/);
    assert.doesNotMatch(JSON.stringify(cards),/signature|cdn\.example/);
    handle({id:cards[0].id,type:'start',title:'Clip',index:0});
    await new Promise(r=>setTimeout(r,10));
    assert.deepEqual(calls,[{url:info.srcUrl,filename:'Clip.webm',conflictAction:'uniquify'}]);
    await api.downloadWebVideo({...info,srcUrl:'https://cdn.example.org/z.mp4'},{...tab,incognito:true});
    await api.downloadWebVideo({...info,srcUrl:'https://cdn.example.org/y.mp4',mediaType:'image'},tab);
    assert.equal(heads,1);
    assert.equal(calls.length,1);
});
test('live and encrypted HLS playlists are declined',()=>{
    const vod = '#EXTM3U\n#EXTINF:5,\nmovie.ts\n#EXT-X-ENDLIST';
    validateHls(vod);
    validateHls('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nmain.m3u8');
    assert.throws(()=>validateHls('#EXTM3U\n#EXTINF:5,\nmovie.ts'),/Live/);
    for (const tag of ['KEY','SESSION-KEY']) assert.throws(()=>validateHls(vod+'\n#EXT-X-'+tag+':METHOD=AES-128'),/Encrypted/);
    assert.throws(()=>validateHls('<html>'),/HLS/);
});
test('stream reads reject privileged domains and respect cancellation before fetch', async()=>{
    const stop = new AbortController();
    const get = reader(tab.url,stop.signal,()=>{});
    await assert.rejects(get('https://www.instagram.com/page'),/dedicated/);
    stop.abort();
    await assert.rejects(get('file.ts'),{name:'AbortError'});
});

test('an overlay must have an exact event in the selected frame',async()=>{
    const {webOverlay} = await load('background/web-video/menu');
    const calls = [];
    globalThis.browser={tabs:{sendMessage:async (...args)=>{calls.push(args);return true;}}};
    const click = {frameId:5,frameUrl:'https://player.example.org/embed',pageUrl:tab.url,targetElementId:123};
    assert.equal(await webOverlay(click,tab),true);
    assert.equal(await webOverlay({...click,targetElementId:undefined},tab),false);
    assert.equal(await webOverlay({...click,pageUrl:'https://www.instagram.com/'},tab),false);
    assert.equal(await webOverlay(click,{...tab,incognito:true}),false);
    assert.deepEqual(calls,[[8,{type:'web-player-probe',targetId:123},{frameId:5}]]);
});
test('native menu protection respects Alt, Shift, untrusted clicks and site boundaries',async()=>{
    const {runInNewContext}=await import('node:vm');
    const {outputFiles}=await build({entryPoints:['src/content/web-events.ts'],bundle:true,write:false});
    for (const hostname of ['www.example.org','www.instagram.com','www.threads.com']) {
        const listeners={};
        const window={addEventListener(k,f){listeners[k]=f;},setTimeout(){return 1;}};
        class HTMLVideoElement { currentSrc='https://cdn.example.org/a.mp4'; }
        let stops=0;
        const browser={runtime:{onMessage:{addListener(){}}}};
        runInNewContext(outputFiles[0].text,{window,HTMLVideoElement,browser,location:{hostname,origin:'https://'+hostname},
            navigator:{userAgent:'Firefox/162.0'},clearTimeout(){}});
        if (hostname!=='www.example.org') {
            assert.equal(listeners.contextmenu,undefined);
            continue;
        }
        const video=new HTMLVideoElement();
        const event={isTrusted:true,target:video,composedPath:()=>[video],stopImmediatePropagation(){stops++;}};
        for(const change of [{isTrusted:false},{altKey:true},{shiftKey:true},{defaultPrevented:true}]) {
            listeners.contextmenu({...event,...change});
        }
        assert.equal(stops,0);
        listeners.contextmenu(event);
        assert.equal(stops,1);
        assert.equal(video.currentSrc,'https://cdn.example.org/a.mp4');
        listeners.pagehide();
    }
});

const {matchTracks,unavailable}=await load('stream/youtube');
const {readTrack}=await load('stream/network');
const id='abcdefghijk';
const track=(type,n=1024)=>({url:'https://fixtures.googlevideo.com/videoplayback?clen='+n+'&dur=30',
    mimeType:type,contentLength:String(n),height:1080});
const player=(...formats)=>({videoDetails:{videoId:id,lengthSeconds:'30'},playabilityStatus:{status:'OK'},
    streamingData:{adaptiveFormats:formats}});
test('YouTube matches compatible formats, default audio and the exact current video',()=>{
    const video=track('video/mp4; codecs="avc1.42"');
    const audio=track('audio/mp4');
    const web=track('video/webm');
    const data=player(web,{...video,height:720},video,audio,track('audio/webm'),{...track('audio/mp4',2048),bitrate:999,audioTrack:{audioIsDefault:false}});
    const {pairs}=matchTracks(data,id,30);
    assert.deepEqual(pairs.map(x=>[x.height,x.container,x.audio.bytes]),[[1080,'mp4',1024],[1080,'webm',1024],[720,'mp4',1024]]);
    assert.equal(matchTracks(data,'other-video').pairs.length,0);
    assert.equal(matchTracks(data,id,100).pairs.length,0);
    assert.equal(matchTracks(player(video,track('audio/webm')),id).pairs.length,0);
    const both=player();
    both.streamingData.formats=[video];
    assert.equal(matchTracks(both,id).pairs[0].audio,undefined);
});
test('YouTube skips blocked, live, encrypted, indirect, partial and mismatched tracks',()=>{
    const video=track('video/mp4'),audio=track('audio/mp4');
    for(const change of [{url:undefined,signatureCipher:'ignored'},{url:video.url+'&range=0-99'},{url:video.url+'&sq=1'},
        {url:video.url.replace('.com/','.com.invalid/')},{url:video.url.replace('https:','http:')},{url:video.url+'&mime=audio/webm'},
        {drmFamilies:['test']},{approxDurationMs:90000},{contentLength:'0'},{licenseInfos:[{}]}]) {
        assert.equal(matchTracks(player({...video,...change},audio),id).pairs.length,0);
    }
    for(const change of [{playabilityStatus:{status:'LOGIN_REQUIRED'}},{videoDetails:{videoId:id,isLive:true,lengthSeconds:30}},
        {streamingData:{licenseInfos:['test'],adaptiveFormats:[video,audio]}}]){
        const data={...player(video,audio),...change};
        assert.ok(unavailable(data));
        assert.equal(matchTracks(data,id).pairs.length,0);
    }
});
test('large direct transfers request contiguous chunks and write incrementally past 256 MiB',async()=>{
    const raw=globalThis.fetch;
    const bytes=527468583;
    let written=0,closed=false,total=0;
    const block=new Uint8Array(4*1024**2);
    const writer={write:async value=>{written+=value.length;},close:async()=>{closed=true;}};
    globalThis.fetch=async (url,init)=>{
        assert.equal(init.credentials,'omit');
        const end=Math.min(bytes,written+block.length)-1;
        assert.equal(init.headers.Range,'bytes='+written+'-'+end);
        const from=written;
        const body=new ReadableStream({start(c){c.enqueue(block.subarray(0,end-from+1));c.close();}});
        return new Response(body,{status:206,headers:{'Content-Range':'bytes '+from+'-'+end+'/'+bytes}});
    };
    try {
        const blob=await readTrack({url:'https://test.invalid/',bytes},new AbortController().signal,writer,n=>{total+=n;});
        assert.ok(closed);
        assert.equal(written,bytes);
        assert.equal(total,bytes);
        assert.equal(blob.size,0);
    } finally { globalThis.fetch=raw; }
});
test('direct transfers reject truncated, oversized, denied and discontinuous data',async()=>{
    const raw=globalThis.fetch;
    const read=()=>readTrack({url:'https://test.invalid/',bytes:4},new AbortController().signal,undefined,()=>{});
    try {
        globalThis.fetch=async()=>new Response('test');
        assert.equal(await (await read()).text(),'test');
        for(const response of [new Response('tes'),new Response('tests'),new Response('',{status:403}),
            new Response('test',{status:206,headers:{'Content-Range':'bytes 1-4/5'}})]) {
            globalThis.fetch=async()=>response;
            await assert.rejects(read(),/range|incomplete|length/);
        }
    } finally {globalThis.fetch=raw;}
});

const {mediaKind,detected,observeMedia} = await load('background/web-video/detect');
test('response types identify extensionless sources without presenting fragments',()=>{
    const kind=(path,mime,method='GET')=>mediaKind(new URL('https://cdn.example.org/'+path),method,mime);
    assert.equal(kind('session','application/vnd.apple.mpegurl; charset=UTF-8'),'hls');
    assert.equal(kind('id','application/dash+xml'),'dash');
    assert.equal(kind('id','video/webm'),'webm');
    for (const path of ['segment-1.mp4','chunk-3.mp4','part_42.mp4','video.m4s','init.mp4','data?range=0-3'])
        assert.equal(kind(path,'video/mp4'),undefined);
    assert.equal(kind('watch','video/mp4','POST'),undefined);
    assert.equal(kind('master.m3u8','text/html'),undefined);
});
test('network sources expire on navigation and stay within their frame and document',()=>{
    const handlers={};
    const event=key=>({addListener:fn=>{handlers[key]=fn;}});
    const sent=[];
    globalThis.browser={tabs:{onRemoved:event('close'),onUpdated:event('change'),
        sendMessage:async(...args)=>{sent.push(args);}},webRequest:{onBeforeRequest:event('playback'),onResponseStarted:event('response')}};
    observeMedia();
    const page='https://example.org/watch';
    const req={url:'https://cdn.example.org/stream',documentUrl:page,tabId:1,frameId:4,method:'GET',statusCode:200,
        responseHeaders:[{name:'Content-Type',value:'application/dash+xml'}]};
    for(const invalid of [{incognito:true},{statusCode:403},{url:'https://www.instagram.com/media.mpd'}])handlers.response({...req,...invalid});
    assert.equal(detected(1,4,page).length,0);
    for(let i=0;i<24;i++)handlers.response({...req,url:req.url+i});
    assert.equal(detected(1,4,page).length,16);
    assert.equal(sent.length,24);
    assert.deepEqual(sent[0],[1,{type:'frame-playlist',kind:'dash',url:req.url+'0',page},{frameId:4}]);
    assert.equal(detected(1,5,page).length,0);
    assert.equal(detected(2,4,page).length,0);
    assert.equal(detected(1,4,page+'2').length,0);
    handlers.change(1,{status:'loading'});
    assert.equal(detected(1,4,page).length,0);
    handlers.response(req);
    handlers.close(1);
    assert.equal(detected(1,4,page).length,0);
});
const {streamTracks}=await load('stream/youtube');
const sabrUrl='https://fixtures.googlevideo.com/videoplayback?id=example&sabr=1';
const model=player(...['video','audio'].map((type,i)=>({itag:i?140:137,lastModified:'1234',mimeType:type+'/mp4',
    height:i?undefined:1080,bitrate:200000,approxDurationMs:'1000',contentLength:'4000',qualityLabel:i?undefined:'1080p',
    audioQuality:i?'AUDIO_QUALITY_MEDIUM':undefined})));
model.videoDetails.lengthSeconds='1';
model.config='AQID';
model.streamingData.serverAbrStreamingUrl=sabrUrl;
test('SABR matches the current video and rejects mixed, protected and stale information',()=>{
    const observed=sabrUrl+'&rn=3';
    const [pair]=streamTracks(model,id,1,[sabrUrl.replace('example','other'),observed]);
    assert.equal(pair.sabr.url,observed);
    assert.equal(pair.height,1080);
    assert.equal(streamTracks(model,'differentId',1,[observed]).length,0);
    assert.equal(streamTracks(model,id,91,[observed]).length,0);
    const blocked=structuredClone(model);
    blocked.streamingData.adaptiveFormats[1].drmFamilies=['example'];
    assert.equal(streamTracks(blocked,id,1,[observed]).length,0);
});
test('a complete synthetic UMP response yields both original tracks and no recording',async()=>{
    const {CompositeBuffer,UmpWriter}=await import('googlevideo/ump');
    const {MediaHeader,UMPPartId,FormatInitializationMetadata}=await import('googlevideo/protos');
    const {receive}=await load('stream/sabr');
    const data=new CompositeBuffer(), writer=new UmpWriter(data);
    const files=[];
    for(const [i,format] of model.streamingData.adaptiveFormats.entries()){
        const {itag,lastModified,mimeType}=format;
        const formatId={itag,lastModified,xtags:''};
        writer.write(UMPPartId.FORMAT_INITIALIZATION_METADATA,FormatInitializationMetadata.encode({
            videoId:id,formatId,mimeType,endSegmentNum:'1',endTimeTicks:'1000',endTimeTimescale:'1000'
        }).finish());
        const bytes=Buffer.concat(['init-stream'+i+'.m4s','chunk-stream'+i+'-00001.m4s',...(i?['chunk-stream1-00002.m4s']:[])].map(name=>fs.readFileSync('tests/web/'+name)));
        files.push(bytes);
        writer.write(UMPPartId.MEDIA_HEADER,MediaHeader.encode({itag,lmt:lastModified,formatId,videoId:id,
            headerId:i+1,segmentLengthBytes:String(bytes.length),segmentByteRangeStart:'0',segmentNum:1,
            isInitializationSegment:false,startMs:'0',durationMs:'1000'}).finish());
        writer.write(UMPPartId.MEDIA,new Uint8Array([i+1,...bytes]));
        writer.write(UMPPartId.MEDIA_END,new Uint8Array([i+1]));
    }
    let calls=0;
    const original=globalThis.fetch;
    globalThis.fetch=async (url,init)=>{
        assert.equal(init.credentials,'omit');
        assert.equal(init.method,'POST');
        if (++calls>1) throw Error('unexpected second request');
        return new Response(Buffer.concat(data.chunks),{headers:{'Content-Type':'application/vnd.yt-ump'}});
    };
    try {
        const [pair]=streamTracks(model,id,1,[sabrUrl]);
        const blobs=await receive(pair,AbortSignal.timeout(3500),undefined,()=>{});
        assert.equal(calls,1);
        for(const [i,blob] of blobs.entries())assert.deepEqual(Buffer.from(await blob.arrayBuffer()),files[i]);
    } finally { globalThis.fetch=original; }
});

const {youtubeChoices,combineChoices}=await load('stream/youtube');
const endpoints=[{kind:'sabr',url:sabrUrl}];
const files=[137,140].map(itag=>({kind:'yt-file',url:'https://fixtures.googlevideo.com/videoplayback?id=example&itag='+itag+'&clen=4000&lmt=1234'}));

test('all matching player responses contribute, with direct transfers first and quality preserved',()=>{
    const low=structuredClone(model);
    Object.assign(low.streamingData.adaptiveFormats[0],{itag:134,height:360});
    const {pairs}=youtubeChoices([low,model,model],id,1,[...files,...endpoints]);
    assert.deepEqual(pairs.map(p=>[p.height,!!p.sabr]),[[1080,false],[1080,true],[360,true]]);
    assert.equal(pairs[0].video.url,files[0].url);
    assert.equal(pairs[0].audio.url,files[1].url);
    const other={...pairs[0],height:360};
    const merged=combineChoices({pairs,sources:['a']},{pairs:[other],sources:['b','a']});
    assert.deepEqual(merged.pairs.map(p=>p.height),[1080,360,1080,360]);
    assert.deepEqual(merged.sources,['a','b']);
});
test('YouTube full file matches require the same content, revision, size and complete URL',()=>{
    const url=files[0].url;
    assert.equal(mediaKind(new URL(url),'GET','video/mp4'),'yt-file');
    for(const raw of [url.replace('1234','4321'),url.replace('example','different'),url.replace('4000','9000'),
        url+'&range=0-123',url+'&sq=5',url+'&ump=1',url.replace('137','135'),url.replace('googlevideo.com','invalid.org')]){
        assert.equal(youtubeChoices([model],id,1,[{kind:'yt-file',url:raw},files[1]]).pairs.length,0);
    }
    assert.equal(mediaKind(new URL(url+'&range=400-700'),'GET','video/mp4'),undefined);
    assert.equal(mediaKind(new URL(url),'POST','audio/mp4'),undefined);
    assert.equal(mediaKind(new URL(url),'GET','text/html'),undefined);
});
test('missing streaming size or duration is distinct from invalid metadata',()=>{
    const unknown=structuredClone(model);
    for(const f of unknown.streamingData.adaptiveFormats) {
        delete f.contentLength;
        delete f.approxDurationMs;
    }
    const [choice]=streamTracks(unknown,id,1,[sabrUrl]);
    assert.equal(choice.video.bytes,0);
    assert.equal(choice.audio.bytes,0);
    for(const override of [{contentLength:'-1'},{contentLength:'4294967297'},{approxDurationMs:'98000'}]){
        const invalid=structuredClone(unknown);
        Object.assign(invalid.streamingData.adaptiveFormats[0],override);
        assert.equal(streamTracks(invalid,id,1,[sabrUrl]).length,0);
    }
});
test('a server may cap byte ranges without skipping, repeating or dropping data',async t=>{
    const starts=[];
    t.mock.method(globalThis,'fetch',async (url,opts)=>{
        const start=Number(opts.headers.Range.match(/bytes=(\d+)-7/)[1]);
        starts.push(start);
        const part='abcdefgh'.slice(start,start+3);
        return new Response(part,{status:206,headers:{'Content-Range':'bytes '+start+'-'+(start+part.length-1)+'/8'}});
    });
    const blob=await readTrack({url:'https://fixtures.invalid/media',bytes:8},new AbortController().signal,undefined,()=>{});
    assert.deepEqual(starts,[0,3,6]);
    assert.equal(await blob.text(),'abcdefgh');
});
const {fetchPlaylistPart,playlistHeaders}=await load('background/web-video/playlist');
const root='https://test.phncdn.com/hls/abc/master.m3u8';
const segment=root.replace('master.m3u8','a.ts?x=1');
const origin='https://www.pornhub.com';
const background='moz-extension://test/_generated_background_page.html';
const request={method:'GET',tabId:-1,originUrl:background,url:segment,requestHeaders:[{name:'Accept',value:'*/*'},
    {name:'Referer',value:'https://example.org/'},{name:'ORIGIN',value:'null'}]};
test('playlist context is bound to the exact active background request and discarded even on failure',async t=>{
    const prior=globalThis.browser;
    globalThis.browser={runtime:{getURL:path=>'moz-extension://test/'+path}};
    t.after(()=>{globalThis.browser=prior;});
    assert.equal(playlistHeaders(request),undefined);
    t.mock.method(globalThis,'fetch',async (url,opts)=>{
        assert.equal(url,segment);
        assert.equal(opts.credentials,'omit');
        assert.equal(opts.redirect,'error');
        assert.equal(opts.referrerPolicy,'no-referrer');
        assert.deepEqual(playlistHeaders(request).requestHeaders,[{name:'Accept',value:'*/*'},
            {name:'Origin',value:origin},{name:'Referer',value:origin+'/'}]);
        for(const change of [{tabId:3},{incognito:true},{method:'POST'},{url:segment+'2'},{originUrl:'moz-extension://other/bg.html'}])
            assert.equal(playlistHeaders({...request,...change}),undefined);
        throw Error('request failed');
    });
    await assert.rejects(fetchPlaylistPart(segment,root,origin,new AbortController().signal),/request failed/);
    assert.equal(playlistHeaders(request),undefined);
});
test('unrelated sites, lookalikes and private paths cannot set playlist headers',async t=>{
    t.mock.method(globalThis,'fetch',async url=>{
        assert.equal(playlistHeaders({...request,url}),undefined);
        return new Response('');
    });
    for(const args of [[segment,root,origin+'/watch'],[segment,root,origin+'.example.org'],[segment,root,undefined],
        [segment,root.replace('phncdn.com','cdn.example.org'),origin],[segment.replace('phncdn.com','phncdn.com.invalid'),root,origin]])
        await fetchPlaylistPart(...args,new AbortController().signal);
});

const {mediaLabel,readableSize,responseBytes,resolution}=await load('stream/labels');
const {prepareOptions}=await load('background/web-video/options');
const {selectHls,hlsVariants,hlsDuration}=await load('stream/hls');
const {matchesClip,clipPlaylists}=await load('background/web-video/menu');

test('file sizes use the whole response length, never the length of a single chunk',()=>{
    const size=(status,headers)=>responseBytes(status,k=>headers[k]);
    const chunk={'content-length':'512','content-range':'bytes 0-511/3000000'};
    assert.equal(size(206,chunk),3000000);
    assert.equal(size(200,{'content-length':'3000000'}),3000000);
    assert.equal(size(200,chunk),undefined);
    for (const invalid of ['bytes 0-800/800','bytes 900-2/5000','bytes 0-200/*','']) {
        assert.equal(size(206,{...chunk,'content-range':invalid}),undefined);
    }
    assert.equal(size(200,{'content-length':'3096','content-encoding':'gzip'}),undefined);
    assert.equal(size(403,{'content-length':'300'}),undefined);
});
test('quality distinguishes landscape, portrait, unknown, small files and estimates',()=>{
    assert.equal(mediaLabel('MP4',{width:1920,height:1080,bytes:1024**2}),'1080p · MP4 · 1 MiB');
    assert.equal(mediaLabel('HLS',{width:720,height:1280,bitrate:8*1024,duration:45}),'720×1280 · HLS · ≈ 45 KiB');
    assert.equal(mediaLabel('DASH',{}),'Quality unknown · DASH · Size unknown');
    assert.equal(readableSize(150),'150 B');
    assert.equal(readableSize(1.5*1024**3),'1.5 GiB');
    assert.deepEqual(resolution('https://cdn.example.org/b_1080p60.mp4?size=720p'),{height:1080});
    assert.deepEqual(resolution('https://cdn.example.org/b.mp4?size=720p'),{});
});
test('RedGIFs matches only the selected clip and rejects fragments, preloads and lookalike hosts',()=>{
    const cdn='https://media.redgifs.com/';
    assert.ok(matchesClip(cdn+'SecondClip-mobile.mp4?auth=placeholder','secondclip'));
    assert.ok(matchesClip(cdn+'SecondClip.mp4','secondclip'));
    for(const other of [cdn+'FirstClip.mp4',cdn+'SecondClipMore.mp4',cdn+'SecondClip.mp4?range=0-500',
        cdn+'SecondClip.jpg','https://notredgifs.com/SecondClip.mp4','https://redgifs.com.invalid/SecondClip.mp4'])
        assert.equal(matchesClip(other,'secondclip'),false);
    assert.equal(matchesClip(cdn+'FirstClip.mp4',undefined),false);
});
const masterText=['#EXTM3U','#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",URI="voice.m3u8"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="b",URI="other.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,AVERAGE-BANDWIDTH=524288,CODECS="avc1.77,mp4a.40",RESOLUTION=640x360,AUDIO="a"',
    'low.m3u8?name=private','#EXT-X-STREAM-INF:BANDWIDTH=2097152,RESOLUTION=1280x720,AUDIO="b"','high.m3u8'].join('\n');
const masterUrl='https://media.example.org/folder/master.m3u8';
test('a selected HLS version retains its audio, encoded query and origin, even if the server reorders it',()=>{
    const variants=hlsVariants(masterText,masterUrl);
    assert.equal(variants.length,2);
    assert.equal(variants[0].height,360);
    assert.equal(variants[0].bitrate,524288);
    assert.equal(variants[0].url,'https://media.example.org/folder/low.m3u8?name=private');
    const order=masterText.split('\n');
    const selected=selectHls([...order.slice(0,3),...order.slice(-2),...order.slice(3,5)].join('\n'),masterUrl,variants[0].key);
    assert.match(selected,/voice\.m3u8/);
    assert.match(selected,/low\.m3u8\?name=private/);
    assert.doesNotMatch(selected,/other|high|720/);
    assert.throws(()=>selectHls(masterText.replace('640x360','480x270'),masterUrl,variants[0].key),/quality changed/);
    assert.equal(hlsDuration('#EXTINF:2.25,\nabc\n#EXTINF:3.75,\ndef\n#EXT-X-ENDLIST'),6);
});
test('master list uses duration, deduplicates child responses, never probes the video body and hides media paths',async t=>{
    const visited=[];
    t.mock.method(globalThis,'fetch',async (url,opts)=>{
        visited.push(url);
        assert.equal(opts.credentials,'omit');
        return new Response(masterText);
    });
    const sources=[masterUrl,'https://media.example.org/folder/low.m3u8?name=private'];
    const choices=await prepareOptions({sources,title:'test',details:{duration:16}},new AbortController().signal);
    assert.deepEqual(visited,[masterUrl]);
    assert.deepEqual(choices.map(c=>c.label),['720p · HLS · ≈ 4 MiB','360p · HLS · ≈ 1 MiB']);
    assert.notEqual(choices[0].value.variant,choices[1].value.variant);
});
test('HTTP header lookup is optional, and existing sizes avoid additional requests',async t=>{
    const sources=['https://cdn.example.org/watch-720p.mp4','https://cdn.example.org/low.mp4'];
    const calls=[];
    t.mock.method(globalThis,'fetch',async(url,opts)=>{
        calls.push([url,opts.method,opts.credentials]);
        return new Response('',{status:405});
    });
    const choices=await prepareOptions({sources,title:'movie',kinds:Object.fromEntries(sources.map(s=>[s,'mp4'])),
        metadata:{[sources[0]]:{bytes:1024},[sources[1]]:{height:240}}},AbortSignal.timeout(2000));
    assert.deepEqual(calls,[[sources[1],'HEAD','omit'],[sources[1],'GET','omit']]);
    assert.deepEqual(choices.map(c=>c.label),['720p · MP4 · 1 KiB','240p · MP4 · Size unknown']);
});
test('combined video plus audio counts both byte lengths and omits partly known totals',async()=>{
    const [pair]=streamTracks(model,id,1,[sabrUrl]);
    const choose=async p=>(await prepareOptions({sources:[],title:'clip',pairs:[p]},AbortSignal.timeout(1000)))[0].label;
    assert.match(await choose(pair),/7.8 KiB/);
    assert.match(await choose({...pair,video:{...pair.video,bytes:0}}),/≈ 48.8 KiB/);
});

const {rangeLayout}=await load('stream/hls');
const {fileSize}=await load('background/web-video/options');
const {initDimensions}=await load('stream/assemble');

test('RedGIFs resolves the active clip ID in playlist directories without confusing a different feed item',()=>{
    const media='https://api.redgifs.com/v2/gifs/SelectedClip/';
    for(const name of ['hd','sd','720p','master'])assert.ok(matchesClip(media+name+'.m3u8?test=1','selectedclip'));
    for(const wrong of [media+'hd.m3u8?range=1-10',media+'hd.m4s',media+'extra/hd.m3u8',
        media.replace('api.','other.')+'hd.m3u8',media.replace('SelectedClip','SelectedClipMore')+'sd.m3u8'])
        assert.equal(matchesClip(wrong,'selectedclip'),false);
});
test('static single-file HLS counts initialization and all ranges exactly, without reading the movie',async()=>{
    for(const height of [120,240]){
        const root='https://media.example.org/film/main.m3u8';
        const text=fs.readFileSync('tests/web/feed'+height+'.m3u8','utf8');
        const bytes=fs.readFileSync('tests/web/feed'+height+'.m4s');
        const result=rangeLayout(text,root);
        assert.equal(result.bytes,bytes.length);
        assert.equal(result.track.bytes,bytes.length);
        assert.equal(result.track.url,'https://media.example.org/film/feed'+height+'.m4s');
        assert.equal((await initDimensions(new Blob([bytes.subarray(0,result.initBytes)]))).height,height);
        assert.equal(rangeLayout(text.replace(/(BYTERANGE:\d+)@\d+/g,'$1'),root).bytes,bytes.length);
        assert.equal(rangeLayout(text.replace('@0"','@1"'),root).track,undefined);
        assert.equal(rangeLayout(text.replace('#EXTINF:','#EXT-X-DISCONTINUITY\n#EXTINF:'),root).track,undefined);
        assert.equal(rangeLayout(text.replace(/#EXT-X-BYTERANGE:.+\n/,''),root),undefined);
        assert.equal(rangeLayout(text.replace(/BYTERANGE:\d+/,'BYTERANGE:99999999999999999999'),root),undefined);
        assert.throws(()=>rangeLayout(text+'\n#EXT-X-KEY:METHOD=AES-128',root),/Encrypted/);
    }
});
test('a missing HEAD size uses a single byte, drops ignored range bodies and rejects inconsistent totals',async t=>{
    const requests=[];
    let current;
    const mock=t.mock.method(globalThis,'fetch',async(url,opts)=>{
        requests.push([opts.method,opts.headers?.Range,opts.credentials,opts.redirect]);
        if(opts.method==='HEAD') return new Response(null,{status:405});
        return current;
    });
    const probe=()=>fileSize('https://media.example.org/video.mp4',AbortSignal.timeout(800));
    current=new Response(new Uint8Array([1]),{status:206,headers:{'Content-Type':'video/mp4','Content-Range':'bytes 0-0/654321'}});
    assert.equal(await probe(),654321);
    assert.deepEqual(requests,[['HEAD',undefined,'omit','error'],['GET','bytes=0-0','omit','error']]);
    let cancelled=false;
    current=new Response(new ReadableStream({cancel(){cancelled=true;}}),{headers:{'Content-Length':'512000'}});
    assert.equal(await probe(),512000);
    assert.ok(cancelled);
    for(const range of ['bytes 1-1/100','bytes 0-0/*','bytes 0-0/0','']) {
        current=new Response(new Uint8Array([1]),{status:206,headers:{'Content-Type':'video/mp4','Content-Range':range,'Content-Length':'1'}});
        assert.equal(await probe(),undefined);
    }
    mock.mock.restore();
});
test('a denied file, an HTML response and known sizes do not launch a range probe',async t=>{
    for(const [status,type] of [[401,'text/plain'],[403,'text/plain'],[429,'text/plain'],[200,'text/html'],[200,'video/mp4']]) {
        const requests=[];
        const mock=t.mock.method(globalThis,'fetch',async(url,opts)=>{
            requests.push(opts.method);
            return new Response(null,{status,headers:{'Content-Length':'5064','Content-Type':type}});
        });
        assert.equal(await fileSize('https://media.example.org/song.mp4',new AbortController().signal),type==='video/mp4'?5064:undefined);
        assert.deepEqual(requests,['HEAD']);
        mock.mock.restore();
    }
});
test('standard resolution parameters are understood while unrelated query values are ignored',()=>{
    assert.deepEqual(resolution('https://cdn.example.org/v?quality=720p'),{height:720});
    assert.deepEqual(resolution('https://cdn.example.org/v?resolution=1920x1080'),{width:1920,height:1080});
    assert.deepEqual(resolution('https://cdn.example.org/v?signature=1280x720&quality=9&res=84283739842'),{});
});

test('RedGIFs tiers use only the chosen clip, retaining a query only on the original rendition',()=>{
    const root='https://api.redgifs.com/v2/gifs/';
    const sd=root+'SelectedClip/sd.m3u8?auth=placeholder';
    const other=root+'firstclip/hd.m3u8';
    assert.deepEqual(clipPlaylists('SelectedClip',[other,sd]),[root+'selectedclip/hd.m3u8',sd]);
    assert.deepEqual(clipPlaylists('selectedclip/../other',[other]),[]);
    assert.deepEqual(clipPlaylists('selectedclip',[sd+'&range=1-4',other]),
        ['hd','sd'].map(t=>root+'selectedclip/'+t+'.m3u8'));
});
test('related master lists must reference the exact rendition including its query',async t=>{
    const child=new URL('low.m3u8?name=private',masterUrl).href;
    const other=new URL('neighbor.m3u8',masterUrl).href;
    const visited=[];
    t.mock.method(globalThis,'fetch',async(url,opts)=>{
        visited.push(url);
        assert.equal(opts.credentials,'omit');
        return new Response(url===other?masterText.replace('private','different'):masterText);
    });
    const choices=await prepareOptions({sources:[child],kinds:{[child]:'hls'},details:{duration:16},
        parentLists:[other,'https://another.example.org/master.m3u8',masterUrl]},AbortSignal.timeout(3000));
    assert.deepEqual(visited.sort(),[masterUrl,other].sort());
    assert.deepEqual(choices.map(c=>c.label),['720p · HLS · ≈ 4 MiB','360p · HLS · ≈ 1 MiB']);
    assert.ok(choices.every(c=>c.value.playlist===masterUrl && c.value.variant));
});
test('refused or unrelated parent playlists leave the current rendition usable',async t=>{
    const child=new URL('current.m3u8',masterUrl).href;
    const other=new URL('neighbor.m3u8',masterUrl).href;
    const body=fs.readFileSync('tests/web/feed120.m3u8','utf8');
    t.mock.method(globalThis,'fetch',async url=>url===masterUrl?new Response(null,{status:403}):
        new Response(url===child?body:masterText));
    const options=await prepareOptions({sources:[child],details:{height:120},parentLists:[masterUrl,other]},AbortSignal.timeout(2500));
    assert.equal(options.length,1);
    assert.equal(options[0].value.playlist,child);
    assert.match(options[0].label,/^120p · HLS · 33.5 KiB/);
});
test('RedGIFs ignores a misdirected alternate and accepts a bounded init when Content-Range is hidden',async t=>{
    const sources=clipPlaylists('selectedclip',[]);
    const body=fs.readFileSync('tests/web/feed120.m3u8','utf8');
    const init=fs.readFileSync('tests/web/feed120.m4s').subarray(0,1373);
    const requests=[];
    t.mock.method(globalThis,'fetch',async (url,opts)=>{
        if(sources.includes(url))return new Response(body.replaceAll('feed120.m4s',
            'https://media.redgifs.com/'+(url===sources[0]?'otherclip':'selectedclip-mobile')+'.m4s'));
        requests.push([url,opts.headers.Range]);
        return new Response(init,{status:206,headers:{'content-length':String(init.length)}});
    });
    const options=await prepareOptions({sources,redClip:'selectedclip'},AbortSignal.timeout(3000));
    assert.deepEqual(requests,[['https://media.redgifs.com/selectedclip-mobile.m4s','bytes=0-1372']]);
    assert.deepEqual(options.map(o=>o.label),['120p · SD · 33.5 KiB']);
    assert.equal(options[0].value.playlist,sources[1]);
});

const {catalogSources,definitions}=await loadProvider('player-catalog');
const siteMaster='https://cdn.phncdn.com/hls/973/movie.mp4/master.m3u8?key=sample';
const rtMaster='https://cdn.rdtcdn.com/hls/900/movie.mp4/master.m3u8?key=example';
const rtPage=new URL('https://www.redtube.com.br/973');
const medium=(quality,videoUrl=siteMaster)=>({quality,format:'hls',videoUrl});
const wrap=items=>'var playerOptions = '+JSON.stringify({mediaDefinitions:items})+';';
const remoteList={format:'hls',remote:true,videoUrl:'/media/hls?t=given'};

test('catalog parser reads singular and plural declarations, nested arrays and escaped brackets as JSON only',()=>{
    const items=[{...medium('480'),group:[1,2],label:'[ ] " ]\\'},medium('720')];
    const text=wrap(items).replaceAll('/','\\/')+'; const details={mediaDefinition: '+JSON.stringify(items)+'}';
    assert.deepEqual(definitions(text),[items,items]);
    assert.deepEqual(definitions('mediaDefinitions:[{videoUrl:document.title}]'),[]);
    assert.deepEqual(definitions('mediaDefinitions: [broken'),[]);
    assert.deepEqual(definitions(' '.repeat(262144)+text),[]);
});
test('a main player can supply several masters but only for its clip and dedicated HTTPS host',async t=>{
    const page=new URL('https://www.pornhub.com/view_video.php?viewkey=fixture');
    const high=siteMaster.replace('movie','high');
    const calls=[];
    t.mock.method(globalThis,'fetch',async s=>{calls.push(s);return new Response('[]');});
    const items=[medium('480'),medium('720p',high),medium('480'),remoteList,
        {...medium(720,high+'b'),isVault:true},{...medium(720,high+'l'),drm:true},
        medium(360,high.replace('/973/','/1973/')),medium(360,rtMaster),
        medium(360,high.replace('phncdn.com','phncdn.com.invalid')),
        medium(360,high.replace('https:','http:')),medium(360,high.replace('cdn.','a@cdn.'))];
    const options=await catalogSources(page,'973',[wrap(items),wrap(items)]);
    assert.deepEqual(options.map(s=>[s.height,s.url]),[[720,high],[480,siteMaster]]);
    assert.deepEqual(await catalogSources(page,'973/../ref',[wrap(items)]),[]);
    assert.deepEqual(await catalogSources(new URL('https://www.pornhub.com.invalid/'),'973',[wrap(items)]),[]);
    assert.deepEqual(calls,[]);
});
test('RedTube reads one same-origin public list per format and rejects foreign, mismatched or nested catalogs',async t=>{
    const calls=[];
    t.mock.method(globalThis,'fetch',async (url,opts)=>{
        calls.push([url,opts.credentials,opts.referrerPolicy,opts.redirect]);
        return Response.json([{...medium('1080',rtMaster),height:404,width:720},remoteList,
            medium(360,siteMaster),{format:'mp4',videoUrl:'https://cdn.rdtcdn.com/videos/example.mp4'}]);
    });
    const list=wrap([remoteList,remoteList,{...remoteList,videoUrl:'https://third.example.org/media/hls'},
        {...remoteList,videoUrl:'/other'},medium(360,siteMaster)]);
    assert.deepEqual(await catalogSources(rtPage,'974',[list]),[]);
    for(const raw of ['https://www.redtube.com/973',rtPage.href]){
        const page=new URL(raw);
        assert.deepEqual(await catalogSources(page,'973',[list,list]),[
            {height:1080,url:rtMaster,mime:'application/vnd.apple.mpegurl'}]);
        assert.deepEqual(calls.splice(0),[[page.origin+remoteList.videoUrl,'omit','no-referrer','error']]);
    }
    for(const invalid of ['https://foreign.example.org/media/hls','https://user@www.redtube.com.br/media/hls',
        'http://www.redtube.com.br/media/hls','/media/hls/extra','/media/hls2','/profile']){
        await catalogSources(rtPage,'973',[wrap([{...remoteList,videoUrl:invalid}])]);
    }
    assert.deepEqual(calls,[]);
});
test('unavailable, non-JSON and oversized JSON catalogs leave embedded playlists available',async t=>{
    const responses=[new Response(null,{status:403}),new Response('not JSON'),
        new Response(JSON.stringify([medium(720,rtMaster+'a')]),{headers:{'content-type':'text/html'}}),
        Response.json([{...medium(720,rtMaster+'a'),padding:'x'.repeat(270000)}])];
    t.mock.method(globalThis,'fetch',async()=>responses.shift());
    for(let i=0;i<4;i++) {
        const options=await catalogSources(rtPage,'973',[wrap([remoteList,medium(480,rtMaster)])]);
        assert.deepEqual(options.map(s=>s.url),[rtMaster]);
    }
    assert.equal(responses.length,0);
});
test('readable single-quality masters take precedence, a refused quality retains its own MP4 fallback',async t=>{
    const high=rtMaster.replace('movie','high');
    const mp4='https://cdn.rdtcdn.com/videos/';
    const files=[mp4+'low.mp4',mp4+'high.mp4'];
    const metadata={[rtMaster]:{height:480},[high]:{height:720},[files[0]]:{height:480},[files[1]]:{height:720}};
    const calls=[];
    t.mock.method(globalThis,'fetch',async(url,init)=>{
        calls.push([url,init.method || 'GET']);
        if(url===high)return new Response(null,{status:403});
        if(url===rtMaster)return new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=400000\nlow.m3u8');
        return new Response(null,{headers:{'content-type':'video/mp4','content-length':'4194304'}});
    });
    const options=await prepareOptions({catalog:true,metadata,sources:[high,rtMaster,...files],
        kinds:{[rtMaster]:'hls',[high]:'hls',[files[0]]:'mp4',[files[1]]:'mp4'},details:{duration:20,height:240}},AbortSignal.timeout(3000));
    assert.deepEqual(options.map(o=>o.height),[720,480]);
    assert.equal(options[0].value.direct,files[1]);
    assert.equal(options[1].value.playlist,rtMaster);
    assert.match(options[1].label,/^480p · HLS · ≈/);
    assert.deepEqual(calls.filter(([,verb])=>verb==='HEAD'),[[files[1],'HEAD']]);
});
test('a repeated rendition is listed once and actual HLS dimensions override a stale catalog height',async t=>{
    t.mock.method(globalThis,'fetch',async()=>new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720\nsingle.m3u8'));
    const sources=[rtMaster,rtMaster+'&ref=alt'];
    const options=await prepareOptions({catalog:true,sources,metadata:{[rtMaster]:{height:404}},
        details:{duration:18}},AbortSignal.timeout(2000));
    assert.equal(options.length,1);
    assert.match(options[0].label,/^720p · HLS · ≈/);
});
