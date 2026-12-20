import { load, loadPlayer, loadProvider } from './helpers/load-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const {biliTracks,bbcLists,jsonValue,metadataText,biliAddress}=await load('shared/player-data');
const {chineseVideo,versions}=await loadProvider('regional');
const {sizedTracks,regionalOptions,requestUrl}=await load('background/web-video/regional');
const {postUrl,tikItems,hydration,componentItem,fetchPost}=await loadProvider('tiktok-post');
const {groups}=await loadPlayer('player-formats');
const {fetchTrack,playlistHeaders}=await load('background/web-video/playlist');
const {selectHls,hlsVariants}=await load('stream/hls');
const {prepareOptions}=await load('background/web-video/options');

const tv='https://upos-bstar1-mirrorakam.akamaized.net/';
const mainland='https://media.bilivideo.com/';
const audio={codecs:'mp4a.40.2',mime_type:'audio/mp4',bandwidth:120000,size:1700000,url:tv+'sound.m4s'};
const video=(height=720,options={})=>({height,width:height*16/9,mime_type:'video/mp4',codecs:'avc1.64001F',
    size:8000000,bandwidth:2300000,url:tv+height+'.m4s',...options});
const intl=(videoList,audioList=[audio])=>({playurl:{duration:108200,video:videoList.map(video_resource=>({video_resource})),
    audio_resource:audioList}});
const cn={dash:{duration:108.2,video:[video(480,{url:mainland+'480.m4s'}),video(360)],
    audio:[audio,{...audio,bandwidth:2000,url:tv+'silent.m4s'}]}};

test('Bilibili pairs advertised tracks, suppresses missing upper tiers and prefers AVC per quality',()=>{
    const data=intl([video(1080,{url:''}),video(480),video(720,{codecs:'hev1.1.6.L120',url:tv+'hevc.m4s'}),
        video(720),video(240,{duration:100})]);
    const {pairs,duration}=biliTracks(data,true);
    assert.equal(duration,108.2);
    assert.deepEqual(pairs.map(p=>p.height),[720,720,480]);
    assert.deepEqual(pairs.map(p=>p.encoding),['H.264','HEVC','H.264']);
    assert.equal(pairs[0].video.url,tv+'720.m4s');
    assert.equal(pairs[0].audio.url,audio.url);
    assert.equal(biliTracks(cn).pairs[0].height,480);
    assert.equal(biliTracks(cn).pairs[0].audio.bytes,1700000);
    assert.ok(!biliTracks(intl([video()],[]),true).pairs);
    assert.ok(!biliTracks(intl([video(720,{drm:true})]),true).pairs.length);
    for(const changed of [{is_preview:true},{need_login:true},{is_live:true},{need_vip:true}])
        assert.equal(biliTracks({...cn,...changed}).blocked,true);
});
test('only whole Bilibili CDN tracks are accepted',()=>{
    for(const raw of [mainland+'a.m4s',tv+'b.m4s?session=example',mainland+'video.mp4'])assert.equal(biliAddress(raw),raw);
    for(const raw of [tv+'a.ts',tv+'a.m4s?range=0-99',tv+'a.m4s#segment',tv.replace('https:','http:')+'a.m4s',
        'https://notbili.akamaized.net/x.m4s','https://media.bilivideo.com.invalid/x.m4s',
        'https://user:pass@media.bilivideo.com/x.m4s','https://media.bilivideo.com:9999/x.m4s'])assert.equal(biliAddress(raw),undefined);
});
test('Chinese multipart videos use the active CID, validate the post and ignore empty error objects',()=>{
    const id='BV12AbCdEf99',url=new URL('https://www.bilibili.com/video/'+id);
    const state={error:{},videoData:{bvid:id,cid:11111,pages:[{cid:11111,duration:108},{cid:22222,duration:51}]}};
    const play={code:0,data:cn};
    assert.equal(chineseVideo(url,state,play,108).pairs.length,2);
    url.search='?p=2';
    assert.deepEqual(chineseVideo(url,state,play,51).request,{site:'bili',id,cid:'22222'});
    assert.deepEqual(chineseVideo(url,state,play,108),{});
    assert.deepEqual(chineseVideo(url,{videoData:{bvid:'wrong'}},play,0),{});
    assert.equal(chineseVideo(url,{...state,error:{code:404}},play,51).blocked,true);
    url.search='?p=3';
    assert.deepEqual(chineseVideo(url,state,play,0),{});
});
test('one-byte probes validate the full length and share a single audio request',async t=>{
    const calls=[];
    t.mock.method(globalThis,'fetch',async (url,options)=>{
        calls.push(url);
        assert.equal(options.headers.Range,'bytes=0-0');
        assert.equal(options.method,'GET');
        assert.equal(options.credentials,'omit');
        if(url===mainland+'480.m4s')return new Response(null,{status:403});
        return new Response(null,{status:206,headers:{'content-range':'bytes 0-0/77777','content-type':'video/mp4'}});
    });
    const pairs=biliTracks(cn).pairs;
    for(const p of pairs){p.audio.bytes=0;p.video.bytes=0;}
    const out=await sizedTracks(pairs,AbortSignal.timeout(1500),'https://www.bilibili.com');
    assert.equal(calls.length,3);
    assert.deepEqual(out.map(p=>p.height),[360]);
    assert.equal(out[0].audio.bytes,77777);
});
test('the request context belongs only to the issued Bilibili track and clears on error',async t=>{
    const original=globalThis.browser;
    globalThis.browser={runtime:{getURL:path=>'moz-extension://test/'+path}};
    t.after(()=>{globalThis.browser=original;});
    const req={url:audio.url,requestHeaders:[],tabId:-1,method:'GET',originUrl:'moz-extension://test/_generated_background_page.html'};
    const origin='https://www.bilibili.tv';
    let accepted=true;
    t.mock.method(globalThis,'fetch',async()=>{
        const headers=playlistHeaders(req);
        if(accepted)assert.deepEqual(headers.requestHeaders,[{name:'Origin',value:origin},{name:'Referer',value:origin+'/'}]);
        else assert.equal(headers,undefined);
        for(const change of [{tabId:19},{method:'POST'},{incognito:true},{url:tv+'other.m4s'},{originUrl:'moz-extension://other/background.html'}])
            assert.equal(playlistHeaders({...req,...change}),undefined);
        throw Error('network error');
    });
    const opts={credentials:'omit',redirect:'error'};
    await assert.rejects(fetchTrack(req.url,origin,opts),/network error/);
    assert.equal(playlistHeaders(req),undefined);
    accepted=false;
    await assert.rejects(fetchTrack(req.url,origin+'.example.com',opts),/network error/);
    await assert.rejects(fetchTrack(req.url,origin,{credentials:'include',redirect:'error'}),/network error/);
});
const bbc='https://vod-hls-ww-live.akamaized.net/a/master.m3u8?test=1';
const dash='https://vod-dash-ww.live.cf.md.bbci.co.uk/a/master.mpd';
const connections=[{transferFormat:'hls',href:bbc},{transferFormat:'hls',href:bbc+'2'},{transferFormat:'dash',href:dash}];
const index={media:[{kind:'thumbnails',connection:connections},{kind:'video',connection:connections}]};
test('BBC keeps both playlist formats without exposing fallback mirrors, thumbnails or protected streams',()=>{
    assert.deepEqual(bbcLists(index),[bbc,dash]);
    assert.deepEqual(bbcLists({...index,drm:true}),[]);
    assert.deepEqual(bbcLists({media:[{kind:'video',connection:[
        {transferFormat:'hls',href:bbc,protection:'encrypted'},{transferFormat:'hls',href:bbc.replace('akamaized.net','example.com')},
        {transferFormat:'hls',href:bbc.replace('https:','http:')},{transferFormat:'dash',href:bbc}]}]}),[]);
    assert.deepEqual(versions('{"id":"p1111111","versions":[{"versionId":"p1234567"}],"vpid":"junk"}'),['p1234567']);
});
test('regional requests have fixed HTTPS endpoints and validated host, version and part identifiers',()=>{
    const b={site:'bbc',id:'p1234567'};
    assert.equal(requestUrl('www.bbc.com',b),'https://open.live.bbc.co.uk/mediaselector/6/select/version/2.0/mediaset/pc/vpid/p1234567/format/json');
    assert.equal(requestUrl('www.bbc.co.uk.evil.com',b),undefined);
    assert.equal(requestUrl('www.bbc.com',{...b,id:'p1234567/other'}),undefined);
    assert.equal(requestUrl('www.bilibili.tv',{site:'bili-tv',id:'123456',episode:true}),'https://api.bilibili.tv/intl/gateway/web/playurl?platform=web&ep_id=123456');
    assert.equal(requestUrl('www.bilibili.com',{site:'bili',id:'av123456',cid:'x&param'}),undefined);
});
test('a BBC selector error retains already observed sources and an abort stops further work',async t=>{
    const job={host:'www.bbc.com',request:{site:'bbc',id:'p1234567'},sources:[bbc]};
    const controller=new AbortController();
    t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:403}));
    await regionalOptions(job,controller.signal);
    assert.deepEqual(job.sources,[bbc]);
    controller.abort();
    await assert.rejects(regionalOptions(job,controller.signal),/aborted/);
});

const page=new URL('https://www.tiktok.com/@former/video/11111');
const post={id:'77777',path:'/@author/video/77777'};
const tik={id:'77777',video:{cover:'https://example.org/poster',playAddr:'https://video.tiktok.com/77777.mp4'}};
test('TikTok post URLs stay on the current origin and discard queries',()=>{
    assert.deepEqual(postUrl(post.path+'?unneeded=1#x',page),post);
    for(const raw of ['https://fake.tiktok.com'+post.path,'https://evil.example'+post.path,post.path+'/other','/search?q='+post.id])
        assert.equal(postUrl(raw,page),undefined);
});
test('TikTok requires the clicked post ID or an unambiguous matching poster',()=>{
    const other={id:'11111',video:{cover:'other'}};
    const rows={data:[other,{itemStruct:tik}]};
    assert.deepEqual(tikItems(rows,post,'other'),[tik]);
    assert.deepEqual(tikItems(rows,undefined,tik.video.cover),[tik]);
    assert.deepEqual(tikItems(rows,undefined,''),[]);
    assert.deepEqual(tikItems([tik,{id:'55555',video:tik.video}],undefined,tik.video.cover),[]);
    assert.deepEqual(tikItems({ItemModule:{77777:tik}},post,''),[tik]);
});
test('Only ordinary TikTok component media fields are copied, without getter calls',()=>{
    let getterCalled=false;
    const row={...tik,video:{...tik.video,get size(){getterCalled=true;return 42;}}};
    const mock={matches:()=>false,wrappedJSObject:{__reactFiber$demo:{memoizedProps:{item:row},sibling:{memoizedProps:{item:{id:'22222'}}}}}};
    assert.equal(componentItem(mock,post).video.playAddr,tik.video.playAddr);
    assert.equal(componentItem(mock,{id:'22222'}),undefined);
    assert.equal(getterCalled,false);
});
test('the public TikTok fallback reads only matching inert JSON on the exact post',async t=>{
    const html='<script type="application/json" id="SIGI_STATE">'+JSON.stringify({item:tik})+'</script><script>throw new Error()</script>';
    const requests=[];
    t.mock.method(globalThis,'fetch',async(url,opts)=>{
        requests.push(url);
        assert.equal(opts.credentials,'omit');
        assert.equal(opts.redirect,'error');
        return new Response(html,{headers:{'Content-Type':'text/html; charset=utf-8'}});
    });
    assert.deepEqual(hydration(html),[{item:tik}]);
    assert.deepEqual(await fetchPost(page,post),[tik]);
    assert.deepEqual(await fetchPost(page,{id:'11111',path:post.path}),[]);
    assert.deepEqual(await fetchPost(new URL('https://example.org'),post),[]);
    assert.deepEqual(requests,[page.origin+post.path]);
});
test('metadata readers reject HTML errors, oversized and truncated values',async t=>{
    const list=[new Response('<html>',{headers:{'Content-Type':'text/html'}}),
        new Response('{}',{headers:{'Content-Type':'application/json','Content-Length':'2097153'}}),
        new Response(' '.repeat(2097153),{headers:{'Content-Type':'application/json'}})];
    t.mock.method(globalThis,'fetch',async()=>list.shift());
    while(list.length)assert.equal(await metadataText('https://example.org',AbortSignal.timeout(2000)),undefined);
    assert.equal(jsonValue('{"x":true',0),undefined);
    assert.equal(jsonValue('{"x":doSomething()}',0),undefined);
    assert.deepEqual(jsonValue('x = {"x":"}","y":[1]} ; next()',4),{x:'}',y:[1]});
});
const src='https://cdn.example.net/360p.mp4',high='https://cdn.example.net/720p.mp4';
const evidence={src,base:'https://www.example.org/watch/1',manifests:[],single:false};
test('a nested sources list is associated with the clicked player only',()=>{
    const data={feed:[{sources:[{file:src},{file:high}]},{sources:[{url:'https://cdn.example.net/other.mp4'}]}]};
    assert.deepEqual(groups(data,evidence).map(o=>o.url),[src,high]);
    assert.equal(groups(data,{...evidence,src:src+'?changed=1'}).length,0);
    assert.deepEqual(groups({drm:true,items:[data]},evidence),[]);
    assert.deepEqual(groups({sources:[src,{url:high,encrypted:true},{url:'https://127.0.0.1/test.mp4'},
        {url:'https://unknown.example.com/test.mp4'},{url:high,videoOnly:true}]},evidence).map(o=>o.url),[src]);
});
test('an unbound blob cannot adopt a different feed playlist',()=>{
    const root={sources:[{src:bbc,type:'application/x-mpegURL'},{src:dash,type:'application/dash+xml'}]};
    const blob={...evidence,src:'blob:https://example.org/1',manifests:[bbc,dash]};
    assert.equal(groups(root,blob).length,0);
    assert.equal(groups(root,{...blob,single:true}).length,2);
    assert.equal(groups(root,{...blob,single:true,manifests:[]}).length,0);
});
test('structured source maps read actual quality dimensions, bytes and common progressive encodings',()=>{
    const shapes=[{video_list:{V_360P:{url:src},V_720P:{url:high}}},{qualities:{360:[src],720:[high]}},
        {contentUrl:src,encoding:[{contentUrl:high}]},{progressiveStreams:[src,high].map(url=>({streamingLocations:[{url}]}))},
        {sources:[{src},{src:high,label:'720p',size:1250000,avg_bitrate:2600000}]}];
    for(const shape of shapes)assert.deepEqual(groups(shape,evidence).map(o=>o.url).sort(),[src,high]);
    const pick=groups(shapes.at(-1),evidence)[1];
    assert.equal(pick.height,720);assert.equal(pick.bytes,1250000);assert.equal(pick.bitrate,2600000);
});
test('audio-only HLS variants are not offered as videos and quality selection retains the selected URI',()=>{
    const text='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS="mp4a.40.2"\naudio.m3u8\n';
    assert.throws(()=>hlsVariants(text,bbc),/audio/);
    const both=text+'#EXT-X-STREAM-INF:BANDWIDTH=1000000,CODECS="avc1.64001f,mp4a.40.2",RESOLUTION=640x360\nstandard.m3u8';
    const list=hlsVariants(both,bbc);
    assert.deepEqual(list.map(o=>o.height),[360]);
    assert.ok(!selectHls(both,bbc,list[0].key).includes('audio.m3u8'));
});
test('Bilibili menu sizes include both tracks and keep the submitted order',async()=>{
    const pairs=biliTracks(cn).pairs;
    const picks=await prepareOptions({sources:[],pairs},AbortSignal.timeout(1000));
    assert.deepEqual(picks.map(p=>p.label),['480p · MP4 · Direct · 9.3 MiB','360p · MP4 · Direct · 9.3 MiB']);
    assert.equal(picks[0].value.audio.url,audio.url);
});

const {observeBili,matchPlayback}=await load('background/web-video/bili-response');
const watch='https://www.bilibili.com/en/video/BV12AbCdEf99/';
const request='https://api.bilibili.com/x/player/wbi/playurl?cid=88888&bvid=BV12AbCdEf99';
test('Bilibili playback responses must match a real watch page, host, part and video',()=>{
    assert.deepEqual(matchPlayback(request,watch),{id:'BV12AbCdEf99',cid:'88888',part:'1',origin:'https://www.bilibili.com'});
    assert.equal(matchPlayback(request,watch+'?p=2').part,'2');
    for(const [r,p] of [[request.replace('88888','bad'),watch],[request,watch.replace('AbCd','9876')],
        [request,watch.replace('.com','.com.example')],[request.replace('playurl','page'),watch],
        [request.replace('api.','other.'),watch],[request,watch.replace('/video/','/space/')]])assert.equal(matchPlayback(r,p),undefined);
});
test('eight encodings share one audio track, survive localized playback and stay in their own part',async t=>{
    const orig=globalThis.browser;
    t.after(()=>{globalThis.browser=orig;});
    const sent=[],parts=[];
    let closed=false,disconnected=false;
    const filter={write(b){parts.push(Buffer.from(b));},close(){closed=true;},disconnect(){disconnected=true;}};
    globalThis.browser={webRequest:{filterResponseData:()=>filter},tabs:{sendMessage:async(...a)=>{sent.push(a);}}};
    const info={url:request,documentUrl:watch,tabId:5,frameId:2,method:'GET'};
    for(const bad of [{incognito:true},{url:'https://www.example.org/'},{method:'POST'},{frameId:-1}])observeBili({...info,...bad});
    assert.equal(filter.ondata,undefined);
    observeBili(info);
    const heights=[1080,720,480,360];
    const renditions=heights.flatMap(h=>['avc1.64002a','hev1.1.6.L120'].map((codecs,i)=>video(h,{
        url:mainland+h+'-'+i+'.m4s',width:h===480?852:h*16/9,codecs,bandwidth:1000000-i*200000})));
    const raw=Buffer.from(JSON.stringify({code:0,extra:'unnecessary-field',data:{cid:88888,dash:{duration:108.2,video:renditions,audio:[audio]}}}));
    filter.ondata({data:raw.slice(0,33)});filter.ondata({data:raw.slice(33)});filter.onstop();
    assert.equal(closed,true);
    assert.deepEqual(Buffer.concat(parts),raw);
    assert.equal(sent.length,1);
    const [tab,report,frame]=sent[0];
    assert.equal(tab,5);assert.deepEqual(frame,{frameId:2});
    assert.equal(JSON.stringify(report).includes('unnecessary-field'),false);
    assert.equal(JSON.stringify(report).includes('playurl?'),false);
    assert.equal(report.pairs.length,8);
    assert.equal(new Set(report.pairs.map(p=>p.audio.url)).size,1);
    const state={videoData:{bvid:'BV12AbCdEf99',cid:88888,pages:[{cid:88888},{cid:99999}]}};
    const stored=key=>key==='BV12AbCdEf99/1/88888'?report:undefined;
    const picked=chineseVideo(new URL(watch),state,undefined,108,stored);
    const opts=await prepareOptions({sources:[],pairs:picked.pairs},AbortSignal.timeout(1000));
    assert.equal(opts.length,8);
    assert.equal(new Set(opts.map(o=>o.label)).size,8);
    for(const [i,option] of opts.entries()) {
        assert.equal(parseInt(option.label),heights[Math.floor(i/2)]);
        assert.ok(option.label.includes(i%2?'HEVC':'H.264'));
    }
    assert.equal(chineseVideo(new URL(watch+'?p=2'),state,undefined,108,stored).request.cid,'99999');
    observeBili(info);
    filter.ondata({data:Buffer.alloc(2097153)});
    assert.equal(disconnected,true);
    assert.equal(sent.length,1);
});

const {loadedPart,watchState}=await loadProvider('regional');
const {singleFile}=await load('background/web-video/regional');
test('hydrated watch pages match an unambiguous observed ID, part and duration without using getters',()=>{
    const videoData={bvid:'BV12AbCdEf99',cid:88888,get duration(){throw Error('page getter');}};
    const page=new URL(watch);
    const state=watchState({__INITIAL_STATE__:{videoData}},page);
    assert.equal(state.videoData.cid,88888);assert.equal(state.videoData.duration,undefined);
    const stored=key=>key==='BV12AbCdEf99/1/88888'?biliTracks(cn):undefined;
    assert.equal(loadedPart(page,[request],108,stored).pairs.length,2);
    assert.deepEqual(loadedPart(page,[request],98,stored),{});
    assert.deepEqual(loadedPart(page,[request,request.replace('88888','99999')],108,stored),{});
    assert.deepEqual(loadedPart(page,[request.replace('Ef99','Ef88')],108,stored),{});
    assert.deepEqual(loadedPart(new URL(watch+'?p=2'),[request],108,stored),{});
});
const file={url:mainland+'movie.mp4',size:900000,length:108200};
const progressive={format:'mp4720',quality:64,durl:[file]};
test('the single-file path accepts the returned quality only for a complete unprotected MP4',()=>{
    assert.equal(singleFile(progressive,'88888',108).height,720);
    for(const bad of [{cid:77777},{quality:80},{format:'flv'},{is_preview:true},{need_vip:true},{drm:true},
        {durl:[file,file]},{durl:[{...file,url:tv+'part.m4s'}]},{durl:[{...file,length:300}]}])
        assert.equal(singleFile({...progressive,...bad},'88888',108),undefined);
});
test('a verified combined MP4 supplements the player list and downloads without a second audio track',async t=>{
    const calls=[];
    t.mock.method(globalThis,'fetch',async(url,opts)=>{
        calls.push(url);
        if(url.startsWith('https://api.bilibili.com/'))return Response.json({code:0,data:progressive});
        assert.equal(opts.headers.Range,'bytes=0-0');
        return new Response(null,{status:206,headers:{'Content-Range':'bytes 0-0/'+file.size,'Content-Type':'video/mp4'}});
    });
    const job={host:'www.bilibili.com',details:{duration:108},request:{site:'bili',id:'BV12AbCdEf99',cid:'88888'},
        sources:[],pairs:biliTracks(cn).pairs};
    await regionalOptions(job,AbortSignal.timeout(1500));
    assert.deepEqual(job.pairs.map(p=>p.height),[720,480,360]);
    assert.equal(job.pairs[0].audio,undefined);
    assert.equal(calls.length,2);
});
