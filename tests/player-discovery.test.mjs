import { loadPlayer } from './helpers/load-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { groups,groupedFormats }=await loadPlayer('player-formats');
const { inlineSettings,attributeSettings }=await loadPlayer('player-literals');
const origin='https://publisher.example.org',base=origin+'/watch/selected';
const cdn='https://media.example.org/',low=cdn+'low.mp4',high=cdn+'high.mp4';
const hls=cdn+'master.m3u8',dash=cdn+'manifest.mpd',poster=cdn+'poster.jpg?frame=1';
const blob='blob:'+origin+'/selected';
const evidence={ src:low,base,single:false,manifests:[] };
const urls=items=>items.map(item=>item.url);
const from=config=>urls(groups(config,evidence));

test('literal JW settings preserve escaped URLs and keep adjacent playlist entries separate',()=>{
    const code="jwplayer('v').setup({/* embed */ playlist:["+
        "{title:'Owner\\'s clip',sources:[{file:'https:\\/\\/media.example.org/low.mp4',label:'360p'},"+
        "{file:'"+high+"?issue=1\\u0026value=\\x32',label:'720p60',},],},"+
        "{sources:[{file:'"+cdn+"other.mp4'}]},],});";
    const objects=[...inlineSettings(code)];
    assert.equal(objects.length,1);
    const found=groups(objects[0],evidence);
    assert.deepEqual(urls(found),[low,high+'?issue=1&value=2']);
    assert.deepEqual(found.map(s=>s.height),[360,720]);
});

test('only literal data is accepted, including for percent-encoded player attributes',()=>{
    const raw=JSON.stringify({ sources:[low,high] });
    assert.deepEqual(from(attributeSettings(encodeURIComponent(raw))),[low,high]);
    assert.deepEqual(from(attributeSettings("{sources:['"+low+"','"+high+"',],}")),[low,high]);
    const examples=[
        'window.__PRELOADED_STATE__ = '+raw+';',
        "window.playerConfig=JSON.parse('"+raw+"');",
        'videojs("p",'+raw+');',
        "flowplayer('#p',"+raw+');',
        'const videoSources = '+JSON.stringify([low,high])+';'
    ];
    for(const value of examples)assert.deepEqual(from([...inlineSettings(value)][0]),[low,high]);
    for(const value of [
        '/* player.setup('+raw+'); */', '// player.setup('+raw+');',
        "'player.setup("+raw+");'",'player.setup({sources:getUrls()});',
        'player.setup({sources:window.video.files});','player.setup({get sources(){return []}});',
        'player.setup({sources:[],[compute()]:1});','player.setup({sources:[],drm:!0});',
        'player.setup({sources:[],__proto__:{}});','player.setup({sources:[]}.sources);',
        'player.setup({sources:[]});'.padEnd(2097153)
    ])assert.deepEqual([...inlineSettings(value)],[],value.slice(0,100));
    for(const value of ['%7B%GG',raw+'();','{x:window.value}',raw.padEnd(131073)])
        assert.equal(attributeSettings(value),undefined);
});

test('common rich media lists use issued addresses and the active file as evidence',()=>{
    const shapes=[
        { streams:[{ url:low },{ url:high,stream_type:'mp4' }] },
        { playbacks:[low,high].map(url=>({ url })) },
        { playbackURLs:[low,high].map(url=>({ url })) },
        { videoLegacyEncodings:[low,high].map(url=>({ url })) },
        { videoAssets:[{ publicUrl:low },{ publicUrl:high }] },
        { files:[{ fileUri:low },{ fileUri:high }] },
        { files:[{ fileUrl:low },{ fileUrl:high,resolution:{ label:'720p' } }] },
        { videoQualities:[{ sourceURL:low },{ sourceURL:high }] },
        { lowQualityVideoUrl:low,highQualityVideoUrl:high },
        { url360:low,url720:high },
        { playerUrls:[{ source_url:low },{ source_url:high }] },
        { sources:{ standard:{ 360:low,720:high } } },
        { resources:{ h264:[{ file:low },{ file:high }] } },
        { variants:[low,high].map(url=>({ url,content_type:'video/mp4' })) },
        { Streams:[{ VideoUrls:[low,high].map(Url=>({ Url,MimeType:'video/mp4' })) }] }
    ];
    for(const data of shapes) {
        assert.deepEqual(from(data),[low,high],JSON.stringify(data));
        assert.deepEqual(groups(data,{ ...evidence,src:low+'?changed' }),[]);
    }
});

test('dimensions and byte counts come from rendition metadata, including extensionless assets',()=>{
    const file=cdn+'delivery.bin?token=issued';
    const data={ assets:[{ url:low },{ url:file,type:'hd_mp4_video',container:'mp4',displayName:'HD',
        frameHeight:720,frameWidth:1280,file_size:{ value:43210 },bitRate:1000000 }] };
    assert.deepEqual(groups(data,evidence)[1],{ url:file,mime:'video/mp4',height:720,width:1280,bytes:43210,
        qualityName:'HD',bitrate:1000000 });
    const entry=groups({ files:[{ fileUrl:low },{ fileUrl:high,resolution:{ label:'720p' } }] },evidence)[1];
    assert.equal(entry.height,720);
});

test('typed extensionless playlists and complete files can coexist in a selected catalog',()=>{
    const path=cdn+'collection?id=546',mpd=cdn+'short?id=552';
    const data={ source:{ hls:path,dash:mpd,progressive:[{ url:low }] } };
    assert.deepEqual(urls(groups(data,evidence)),[path,mpd,low]);
    const typed=groups({ adaptiveVideoHLSUrl:path,adaptiveVideoDashUrl:mpd,highQualityVideoUrl:high },
        { ...evidence,src:blob,single:true,manifests:[path] });
    assert.deepEqual(typed.map(s=>s.mime),['application/vnd.apple.mpegurl','application/dash+xml','video/mp4']);
    assert.deepEqual(from({ files:[{ fileUrl:low }],streamingPlaylists:[{ playlistUrl:hls }] }),[low,hls]);
});

test('unsafe addresses, partial tracks, restricted branches and mixed post lists stay out',()=>{
    const bad=['http://media.example.org/download.mp4','https://127.0.0.1/download.mp4','https://device.local/a.mp4',
        'https://user:password@media.example.org/a.mp4','https://media.example.org:3000/a.mp4',
        'https://another.example.org/file.mp4',cdn+'fragment01.mp4',cdn+'init.mp4',cdn+'audio.m4a',
        high+'?bytestart=10',cdn+'file.m4s',cdn+'image.png',cdn+'page.html'];
    const list=[low,...bad.map(url=>({ url,type:'video/mp4' })),{ url:high,hasAudio:false },
        { url:high,type:'audio/mp4' },{ url:high,is_drm:true },{ url:high,isPreview:true },
        { url:high,licenseUrl:'test' },{ url:high,label:'preview' },{ url:high,video_only:true }];
    assert.deepEqual(from({ sources:list }),[low]);
    for(const flag of ['encrypted','hasDrm','key_systems','isAd','isLive','requiresSubscription']) {
        assert.deepEqual(from({ [flag]:true,child:{ sources:[low,high] } }),[],flag);
    }
    assert.deepEqual(from({ streams:[{ url:low,videoId:1 },{ url:high,videoId:2 }] }),[]);
    assert.deepEqual(from({ playlist:[{ file:low },{ file:high }] }),[]);
    assert.deepEqual(from({ videoList:[{ url:low },{ url:high }] }),[]);
});

test('the active file remains visible when a quality catalog exceeds the result limit',()=>{
    const result=from({ sources:[...Array.from({ length:25 },(_,i)=>cdn+i+'.mp4'),low] });
    assert.equal(result.length,16);
    assert.ok(result.includes(low));
});

// A small DOM double supplies just the declarations touched on a user click.
function page(t) {
    function element(attrs={}) {
        return { attrs,parentElement:null,getAttribute:key=>attrs[key] ?? null,getAttributeNames:()=>Object.keys(attrs),
            matches:()=>false,closest:()=>null,querySelectorAll:()=>[video] };
    }
    const wrapper=element(),video=Object.assign(element(),{ currentSrc:blob,duration:61,poster,parentElement:wrapper });
    const players=[video],scripts=[],head=[];
    for(const [key,value] of Object.entries({
        location:{ origin,protocol:'https:' },
        document:{ baseURI:base,querySelectorAll:s=>s==='video'?players:s.startsWith('script')?scripts:head }
    })) {
        const old=Object.getOwnPropertyDescriptor(globalThis,key);
        Object.defineProperty(globalThis,key,{ configurable:true,value });
        t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
    }
    return { video,wrapper,players,scripts,head,read:(seen=[])=>urls(groupedFormats(video,seen)),
        json:(data,type='application/ld+json')=>scripts.push({ textContent:JSON.stringify(data),getAttribute:()=>type }),
        meta:(key,content)=>head.push({ getAttribute:()=>key,content }) };
}

test('local blob settings support one source, including a nested HLS or DASH source',t=>{
    const { wrapper,read,video }=page(t);
    for(const [key,url] of [['hls',hls],['dash',dash],['progressive',low]]) {
        wrapper.attrs['data-player-config']=JSON.stringify({ source:{ [key]:url } });
        assert.deepEqual(read(),[url]);
    }
    delete wrapper.attrs['data-player-config'];
    wrapper.attrs['data-playlist']=JSON.stringify([{ file:low },{ file:high }]);
    assert.deepEqual(read(),[]);
    wrapper.attrs['data-playlist']=JSON.stringify([{ file:low }]);
    assert.deepEqual(read(),[low]);
    video.mediaKeys={};
    assert.deepEqual(read(),[]);
});

test('a multi-player blob can use its own exact source to identify a separate quality list',t=>{
    const { video,players,json,read }=page(t);
    players.push({});
    const other=cdn+'other.mp4';
    json({ playlist:[{ sources:[low,high] },{ sources:[hls,other] }] },'application/json');
    assert.deepEqual(read([hls]),[]);
    video.attrs['data-src']=low;
    assert.deepEqual(read([hls]),[low,high]);
    video.attrs['data-src']=low+'?new';
    assert.deepEqual(read([hls]),[low+'?new']);
});

test('flat data attributes are confined to the clicked video or its one-video component',t=>{
    const { video,wrapper,read }=page(t);
    wrapper.attrs['data-src']=low;
    assert.deepEqual(read(),[]);
    video.attrs['data-src-360']=low;
    video.attrs['data-src-720']=high;
    video.attrs['data-src-1080']='https://unrelated.example.org/other.mp4';
    assert.deepEqual(read(),[low,high]);
    delete video.attrs['data-src-360'];
    delete video.attrs['data-src-720'];
    delete video.attrs['data-src-1080'];
    delete wrapper.attrs['data-src'];
    const host={ ...wrapper,shadowRoot:{} };
    host.attrs['data-hls']=hls;
    wrapper.getRootNode=()=>({ host,mode:'open',querySelectorAll:()=>[video] });
    assert.deepEqual(read(),[hls]);
});

const object={ '@type':'VideoObject',thumbnailUrl:poster,contentUrl:low,duration:'PT1M1S',height:360 };
test('linked JSON-LD video metadata selects the exact poster and compatible duration',t=>{
    const { json,video,players,read }=page(t);
    json({ '@graph':[{ ...object,thumbnailUrl:poster+'0',contentUrl:cdn+'different.mp4' },
        { ...object,thumbnailUrl:[poster],encoding:[{ contentUrl:high,height:{ value:720 } }] }] });
    assert.deepEqual(read(),[low,high]);
    assert.deepEqual(read([hls]),[]);
    video.duration=75;
    assert.deepEqual(read(),[]);
    video.duration=61;
    video.poster=poster+'1';
    assert.deepEqual(read(),[]);
    video.poster=poster;
    players.push({});
    assert.deepEqual(read(),[]);
});

test('page metadata does not guess from an embed, a placeholder, conflicting posts or an unknown origin',t=>{
    const { json,video,read,scripts }=page(t);
    for(const changed of [{ contentUrl:undefined,embedUrl:low },{ contentUrl:'https://unknown.example.org/file.mp4' },
        { isAccessibleForFree:false },{ publication:{ isLiveBroadcast:true } },{ drm:true },
        { contentUrl:cdn+'page.html' },{ contentUrl:cdn+'segment-1.mp4' },{ '@type':'AudioObject' }]) {
        scripts.length=0;
        json({ ...object,...changed });
        assert.deepEqual(read(),[],JSON.stringify(changed));
    }
    scripts.length=0;
    json(object);
    json({ ...object,contentUrl:high });
    assert.deepEqual(read(),[]);
    scripts.length=0;
    video.poster=cdn+'placeholder.jpg';
    json({ ...object,thumbnailUrl:video.poster });
    assert.deepEqual(read(),[]);
});

test('Open Graph accepts only a complete video with the same exact image and rejects conflicting JSON-LD',t=>{
    const { meta,read,json,video }=page(t);
    meta('og:image',poster);
    meta('og:video:secure_url',high);
    meta('og:video:type','video/mp4');
    meta('og:video:height','720');
    meta('video:duration','61');
    assert.deepEqual(read(),[high]);
    video.poster=cdn+'other.jpg';
    assert.deepEqual(read(),[]);
    video.poster=poster;
    json(object);
    assert.deepEqual(read(),[]);
});
