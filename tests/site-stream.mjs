// Isolated profile only. The test proxy refuses all non-fixture hosts and
// tunnels the named test hosts exclusively to the in-process loopback server.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {Input,BufferSource,MP4} from 'mediabunny';

const feedback=process.argv.includes('--layered') ? await import('./layered-firefox.mjs') :
    process.argv.includes('--retests') ? await import('./retests-firefox.mjs') : process.argv.includes('--feedback') ? await import('./feedback-firefox.mjs'):null;
const expanded=process.argv.includes('--expanded');
const social=process.argv.includes('--social');
const shared=process.argv.includes('--shared');
const grouped=process.argv.includes('--grouped');
const combined=process.argv.includes('--combined');
const english=combined || process.argv.includes('--english');
const extended=expanded || social || shared || english || grouped;
const popular=extended || process.argv.includes('--popular');
const redCatalog=process.argv.includes('--catalog-rt');
const phLayout=process.argv.find(arg=>arg.startsWith('--ph-'))?.slice(5);
const catalog=redCatalog || !!phLayout || process.argv.includes('--catalog-ph');
const origin=redCatalog?'https://www.redtube.com.br':phLayout==='remote'?'https://www.pornhub.org':'https://www.pornhub.com';
const mediaHost=redCatalog?'fixtures.rdtcdn.com':'fixtures.phncdn.com';
const ladder=phLayout==='ladder';
const separateIds=ladder || ['mapped','signed','tile','indefinite'].includes(phLayout);
const prefix=ladder || phLayout==='signed'?'/fixture-opaque_token=,1700000000':'';
const cdn='https://'+mediaHost+(separateIds?prefix+'/hls/ab123/videos/202612/20/973/low.mp4/':
    catalog?'/hls/973/low.mp4/':'/hls/example.mp4/');
const upper=cdn.replace('/low.mp4/','/high.mp4/');
const levels=ladder?[1080,720,480,240]:[240,120];
const playlistAt=height=>height===levels.at(-1)?cdn:height===levels[0]?upper:cdn.replace('low.mp4',height+'p.mp4');
const hostnames=new Set(['www.pornhub.com:443','fixtures.phncdn.com:443','www.youtube.com:443','fixtures.googlevideo.com:443']);
if(process.argv.includes('--feed') || process.argv.includes('--range-feed') || process.argv.includes('--explore')){
    hostnames.add('www.redgifs.com:443');
    hostnames.add('api.redgifs.com:443');
    hostnames.add('media.redgifs.com:443');
}
if(feedback) for(const name of feedback.feedbackHosts)hostnames.add(name+':443');
const platforms=grouped?[
    ['players.example.org','/jw-literal','media.example.net'],
    ['players.example.org','/local-poster','media.example.net'],
    ['players.example.org','/local-hls','media.example.net'],
    ['players.example.org','/local-dash','media.example.net']
]:english?[
    ['www.bilibili.com','/en/video/BV12AbCdEf99/','media.bilivideo.com']
]:expanded?[
    ['www.bbc.com','/news/videos/test','vod-fixture.akamaized.net'],
    ['www.bbc.co.uk','/iplayer/episode/test','vod-fixture.akamaized.net'],
    ['www.bilibili.com','/video/BV12AbCdEf99','media.bilivideo.com'],
    ['www.bilibili.tv','/en/video/987654','media.bstarstatic.com']
]:social?[
    ['www.tiktok.com','/feed','fixtures.tiktokcdn.com'],
    ['www.tiktok.com','/search','fixtures.tiktokcdn.com'],
    ['www.tiktok.com','/@old/video/11111','fixtures.tiktokcdn.com']
]:shared?[
    ['www.linkedin.com','/posts/video','media.example.net'],
    ['www.pinterest.com','/pin/selected','media.example.net'],
    ['www.example.org','/json-ld','media.example.net'],
    ['www.example.net','/jw','media.example.net'],
    ['www.example.com','/templates','media.example.net'],
    ['players.brightcove.net','/videojs','media.example.net'],
    ['www.example.org','/adaptive','media.example.net']
]:[
    ['www.redtube.com','/12345','fixtures.rdtcdn.com'],
    ['player.vimeo.com','/video/12345','fixtures.vimeocdn.com'],
    ['geo.dailymotion.com','/player.html?video=x12345','fixtures.dmcdn.net'],
    ['www.tiktok.com','/@example/video/12345','fixtures.tiktokcdn.com'],
    ['www.facebook.com','/watch?v=12345','fixtures.fbcdn.net'],
    ['x.com','/example/status/99999','video.twimg.com']
];
if(extended) for(const host of ['open.live.bbc.co.uk','api.bilibili.com','api.bilibili.tv','media.example.net'])hostnames.add(host+':443');
if(popular) for(const host of [...platforms.flatMap(([host,,cdn])=>[host,cdn]),'www.dailymotion.com','pbs.twimg.com'])hostnames.add(host+':443');
if(phLayout)hostnames.add(new URL(origin).host+':443');
if(redCatalog) for(const host of ['www.redtube.com.br',mediaHost]) hostnames.add(host+':443');
if(process.argv.includes('--reddit')) for(const host of ['www.reddit.com','v.redd.it','packaged-media.redd.it']) hostnames.add(host+':443');
const get=name=>fs.readFileSync('web/'+name);
const routes=[];
const watch='https://www.youtube.com/watch?v=abcdefghijk';
const stream='https://fixtures.googlevideo.com/videoplayback?id=fixture&sabr=1';
const film=[
    {file:'track1080.mp4',itag:137,height:1080,mimeType:'video/mp4; codecs="avc1.640028"',qualityLabel:'1080p'},
    {file:'track.m4a',itag:140,mimeType:'audio/mp4; codecs="mp4a.40.2"',audioQuality:'AUDIO_QUALITY_MEDIUM'}
].map(t=>({...t,lastModified:'1000',approxDurationMs:'5000',bitrate:80000,contentLength:String(get(t.file).length)}));
const address=f=>'https://fixtures.googlevideo.com/videoplayback?id=fixture&lmt=1000&itag='+f.itag+'&clen='+f.contentLength;
function page(){
    const meta={playabilityStatus:{status:'OK'},videoDetails:{videoId:'abcdefghijk',lengthSeconds:5},
        playerConfig:{mediaCommonConfig:{mediaUstreamerRequestConfig:{videoPlaybackUstreamerConfig:'AQID'}}}};
    const low={...film[0],height:360,qualityLabel:'360p',itag:134,contentLength:undefined};
    const current={...meta,streamingData:{serverAbrStreamingUrl:stream,adaptiveFormats:[low,film[1]]}};
    const initial={...meta,streamingData:{serverAbrStreamingUrl:stream,adaptiveFormats:film}};
    return '<!doctype html><title>Mixed choices</title><body style="margin:0"><div id="movie_player"><video width="240" height="160" muted controls></video></div><script>document.querySelector("#movie_player").getPlayerResponse=()=>('+JSON.stringify(current)+');window.ytInitialPlayerResponse='+JSON.stringify(initial)+'</script>';
}
let streamRequests=0;
function youtube(req,res,url,send){
    if (url.hostname==='www.youtube.com') {
        if (url.pathname==='/youtubei/v1/player')return send('application/json','{"playabilityStatus":{"status":"LOGIN_REQUIRED"}}');
        return send('text/html',page());
    }
    if (url.searchParams.has('sabr')){
        if (++streamRequests===1)return send('application/vnd.yt-ump','fixture');
        return send('application/vnd.yt-ump','',403);
    }
    const track=film.find(f=>f.itag===Number(url.searchParams.get('itag')));
    if(!track)return send('text/plain','Unknown',404);
    const bytes=get(track.file);
    const mime=track.mimeType.split(';')[0];
    if(!req.headers.range)return send(mime,bytes);
    const [,a,b]=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range);
    const start=Number(a),end=Math.min(+b,start+8191);
    routes.push({start,afterClose:closeSource,itag:track.itag});
    waitForClose.then(()=>{
        res.writeHead(206,{'content-type':mime,'content-range':'bytes '+start+'-'+end+'/'+bytes.length,
            'access-control-expose-headers':'Content-Range','access-control-allow-origin':'*'});
        res.end(bytes.subarray(start,end+1));
    });
}

let closeSource=false,release;
const waitForClose=new Promise(resolve=>{release=resolve;});
let proxy,server;

export async function localSite(profile){
    const binary=process.env.OPENSSL_BIN || (process.platform==='win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe':'openssl');
    const key=path.join(profile,'test.key'),cert=path.join(profile,'test.crt');
    execFileSync(binary,['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout',key,'-out',cert,'-subj','/CN=localhost'],{stdio:'ignore',windowsHide:true});
    server=https.createServer({key:fs.readFileSync(key),cert:fs.readFileSync(cert)},async(req,res)=>{
        const url=new URL(req.url,'https://'+req.headers.host);
        const send=(type,body,code=200)=>{
            const length=url.hostname==='media.redgifs.com' && !url.pathname.includes('FirstSample') ?
                {'content-length':Buffer.byteLength(body)} : {};
            res.writeHead(code,{'access-control-allow-origin':'*','content-type':type,'cache-control':'no-store',...length});
            res.end(body);
        };
        if(feedback)return feedback.feedbackResponse(url,send,res,req);
        if(popular){
            const host=url.hostname;
            if(grouped && host==='media.example.net') {
                const name=url.pathname;
                const manifest=/\.(?:m3u8|mpd)$/.test(name);
                const segment=/\.(?:ts|m4s)$/.test(name);
                routes.push({manifest,segment,ok:!name.includes('other') && !req.headers.cookie});
                if(name==='/clip.jpg')return send('image/jpeg',fs.readFileSync('fixture.jpg'));
            }
            if(extended) {
                const audio=Buffer.concat([get('init-stream1.m4s'),get('chunk-stream1-00001.m4s'),get('chunk-stream1-00002.m4s')]);
                const lowData=Buffer.concat([get('init-stream0.m4s'),get('chunk-stream0-00001.m4s')]);
                const highData=get('large240-video.mp4');
                const base='https://'+(host==='api.bilibili.tv'?'media.bstarstatic.com':'media.bilivideo.com')+'/';
                const mb=(h,data)=>({height:h,width:h===120?160:320,codecs:'avc1.64001F',mime_type:'video/mp4',url:base+h+'.m4s',size:data.length});
                const tracks=[mb(120,lowData),mb(240,highData)];
                const sound={codecs:'mp4a.40.2',mime_type:'audio/mp4',url:base+'sound.m4s',size:audio.length};
                if(host==='api.bilibili.tv') {
                    routes.push({list:'www.bilibili.tv',ok:!req.headers.cookie && url.searchParams.get('aid')==='987654'});
                    return send('application/json',JSON.stringify({code:0,data:{playurl:{duration:1000,video:[
                        {video_resource:{...tracks[1],height:720,url:''}},...tracks.map(video_resource=>({video_resource}))],
                        audio_resource:[sound]}}}));
                }
                if(host==='api.bilibili.com') {
                    if(english && url.pathname==='/x/player/wbi/playurl'){
                        const choice=tracks.flatMap(v=>[v,{...v,url:v.url+'?hevc=1',codecs:'hev1.1.6.L120'}]);
                        return send('application/json',JSON.stringify({code:0,data:{cid:119999,dash:{duration:1,video:choice,audio:[sound]}}}));
                    }
                    if(combined && url.searchParams.has('qn'))return send('application/json',JSON.stringify({
                        code:0,data:{cid:119999,format:'mp4720',quality:64,durl:[
                            {url:base+'combined.mp4',size:get('bili720.mp4').length,length:1000}]}}));
                    if(url.searchParams.has('qn'))return send('application/json',JSON.stringify({code:0,data:{durl:[]}}));
                    routes.push({list:'www.bilibili.com',ok:!req.headers.cookie && url.searchParams.get('cid')==='119999' &&
                        url.searchParams.get('bvid')==='BV12AbCdEf99'});
                    const asMain=({url,size,...v})=>({...v,baseUrl:url});
                    return send('application/json',JSON.stringify({code:0,data:{dash:{duration:1,video:tracks.map(asMain),
                        audio:[asMain(sound)]}}}));
                }
                if(host==='open.live.bbc.co.uk'){
                    const id=url.pathname.split('/').at(-3);
                    routes.push({list:id==='p1234567'?'www.bbc.com':'www.bbc.co.uk',ok:/^p[12]234567$/.test(id) && !req.headers.cookie});
                    return send('application/json',JSON.stringify({media:[{kind:'video',connection:[
                        {transferFormat:'hls',href:'https://vod-fixture.akamaized.net/low-master.m3u8'},
                        {transferFormat:'dash',href:'https://vod-fixture.akamaized.net/news.mpd'}]}]}));
                }
                if(host==='vod-fixture.akamaized.net' && url.pathname==='/low-master.m3u8')
                    return send('application/vnd.apple.mpegurl','#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=150000,RESOLUTION=160x120\nlow.m3u8\n');
                if(url.pathname==='/news.mpd')return send('application/dash+xml','<MPD mediaPresentationDuration="PT1S"><Period>'+
                    '<AdaptationSet contentType="video" codecs="avc1.64001F">'+
                    [120,240].map(h=>'<Representation id="v'+h+'" height="'+h+'" bandwidth="'+h*1000+'"><BaseURL>'+h+'.m4s</BaseURL></Representation>').join('')+
                    '</AdaptationSet><AdaptationSet contentType="audio" codecs="mp4a.40.2"><Representation id="audio" bandwidth="48000"><BaseURL>sound.m4s</BaseURL></Representation></AdaptationSet></Period></MPD>');
                if(url.pathname==='/template.mpd')return send('application/dash+xml','<MPD type="static" mediaPresentationDuration="PT1S"><Period>'+
                    '<AdaptationSet mimeType="video/mp4"><SegmentTemplate timescale="10" initialization="$RepresentationID$-init.m4s" media="$RepresentationID$-$Time$.m4s">'+
                    '<SegmentTimeline><S d="10" r="-1"/></SegmentTimeline></SegmentTemplate>'+
                    [120,240].map(h=>'<Representation id="v'+h+'" height="'+h+'" bandwidth="'+h*1000+'"><SegmentTemplate startNumber="1"/></Representation>').join('')+
                    '</AdaptationSet><AdaptationSet mimeType="audio/mp4"><Representation id="audio" bandwidth="48000"><BaseURL>sound.m4s</BaseURL></Representation></AdaptationSet></Period></MPD>');
                if(url.pathname.endsWith('.m4s') || url.pathname==='/combined.mp4') {
                    let data=url.pathname==='/combined.mp4'?get('bili720.mp4'):url.pathname.includes('sound')?audio:url.pathname.includes('240')?highData:lowData;
                    if(url.pathname.startsWith('/v'))data=url.pathname.endsWith('init.m4s')?data.subarray(0,64):data.subarray(64);
                    if(host==='media.bstarstatic.com' || host==='media.bilivideo.com'){
                        const page=host==='media.bstarstatic.com'?'https://www.bilibili.tv':'https://www.bilibili.com';
                        const range=req.headers.range?.match(/^bytes=(\d+)-(\d+)$/);
                        const ok=!!range && !req.headers.cookie && req.headers.origin===page && req.headers.referer===page+'/';
                        routes.push({data:true,ok});
                        if(!ok)return send('text/plain','Bad context',403);
                        const a=Number(range[1]),b=Number(range[2]);
                        res.writeHead(206,{'content-type':'video/mp4','content-range':'bytes '+a+'-'+b+'/'+data.length,
                            'access-control-expose-headers':'Content-Range','access-control-allow-origin':'*'});
                        return res.end(data.subarray(a,b+1));
                    }
                    return send('video/mp4',data);
                }
                const media='https://media.example.net/';
                const low=media+'160x120.mp4',high=media+'320x240.mp4';
                const tiktok={id:'99999',video:{duration:1,bitrateInfo:[120,240].map(h=>({PlayAddr:{Width:h===120?160:320,
                    Height:h,DataSize:h===120?fs.readFileSync('fixture.mp4').length:get('large240.mp4').length,
                    UrlList:['https://fixtures.tiktokcdn.com/'+(h===120?'160x120':'320x240')+'.mp4']}}))}};
                if(host==='www.tiktok.com' && url.pathname==='/@owner/video/99999'){
                    routes.push({list:'selected post',ok:!url.search && !req.headers.cookie});
                    return send('text/html','<script type="application/json" id="__UNIVERSAL_DATA_FOR_REHYDRATION__">'+
                        JSON.stringify({__DEFAULT_SCOPE__:{'webapp.video-detail':{itemInfo:{itemStruct:tiktok}}}})+'</script>');
                }
                if(platforms.some(([h,p])=>host===h && p===url.pathname)){
                    const json=(data,id='')=>'<script type="application/json" id="'+id+'">'+JSON.stringify(data)+'</script>';
                    let cls='',html='',after='',source=low;
                    if(host==='www.bbc.com')html=json({versions:[{versionId:'p1234567'}]},'__NEXT_DATA__');
                    if(host==='www.bbc.co.uk')cls=' data-media-vpid="p2234567"';
                    if(host==='www.bilibili.com')html='<script>window.__INITIAL_STATE__='+JSON.stringify({
                        error:{},videoData:{bvid:'BV12AbCdEf99',cid:119999,duration:1}})+';</script>';
                    if(english)after='<script>fetch("https://api.bilibili.com/x/player/wbi/playurl?cid=119999&bvid=BV12AbCdEf99").then(r=>r.json()).then(d=>document.body.dataset.choices=d.data.dash.video.length)</script>';
                    if(host==='www.tiktok.com'){
                        const earlier={...tiktok,id:'11111',video:{playAddr:'https://fixtures.tiktokcdn.com/other.mp4'}};
                        const mode=url.pathname;
                        const link=mode==='/search'?'<a href="/@owner/video/99999?ignored=1"></a>':'';
                        const article=mode==='/feed'?' data-item-id="99999"':'';
                        const state=mode==='/feed'?[earlier,tiktok]:[earlier];
                        return send('text/html','<!doctype html><title>Feed '+mode+'</title><body style="margin:0">'+
                            '<article style="position:fixed;left:320px"><video muted width="200" height="150"></video></article>'+
                            '<article'+article+'>'+link+'<video id="selected" width="240" height="160" controls muted></video></article>'+
                            json({list:state},'SIGI_STATE')+'<script>for(const v of document.querySelectorAll("video"))v.src=URL.createObjectURL(new MediaSource());'+
                            (mode.includes("11111")?'document.getElementById("selected")["__reactFiber$demo"]={return:{memoizedProps:{item:'+JSON.stringify(tiktok)+'}}};':'')+
                            '</script>');
                    }
                    if(host==='www.linkedin.com')html=json({progressiveStreams:[low,high].map((url,i)=>({
                        streamingLocations:[{url}],frameSize:{height:i?240:120},bitrateBps:300000}))});
                    if(host==='www.pinterest.com')html=json({pins:[{video_list:{V_720P:{url:media+'other.mp4'}}},
                        {video_list:{V_120P:{url:low},V_240P:{url:high}}}]});
                    if(url.pathname==='/json-ld')html='<script type="application/ld+json">'+JSON.stringify({'@type':'VideoObject',
                        contentUrl:low,encoding:[{contentUrl:high,encodingFormat:'video/mp4',height:240}]})+'</script>';
                    if(url.pathname==='/jw')html='<script type="text/plain">player.setup('+JSON.stringify({playlist:[
                        {sources:[{file:low,label:'120p'},{file:high,label:'240p'}]}]})+');</script>';
                    if(url.pathname==='/jw-literal'){
                        cls=' id="p"';
                        // Executing this declaration would be an error. The second playlist entry is unrelated.
                        html=`<script type="text/plain">jwplayer('p').setup({
                            playlist: [
                                {sources:[{file:'${low}', label:'120p'}, {file:'${high}', label:'240p'}]},
                                {sources:[{file:'${media}other.mp4', label:'720p'}]},
                            ],
                        });</script>`;
                    }
                    if(url.pathname==='/local-poster'){
                        const poster=media+'clip.jpg';
                        const graph=[
                            {'@type':'VideoObject',thumbnailUrl:media+'other.jpg',contentUrl:media+'other.mp4',height:720},
                            {'@type':'VideoObject',thumbnailUrl:poster,contentUrl:high,height:240,width:320,duration:'PT1S',
                                encoding:[{contentUrl:low,encodingFormat:'video/mp4',height:120,width:160}]}
                        ];
                        return send('text/html',`<!doctype html><title>Article video</title><body style="margin:0">
                            <script type="application/ld+json">${JSON.stringify({'@graph':graph})}</script>
                            <video muted width="240" height="160" controls poster="${poster}"></video>
                            <script>document.querySelector('video').src=URL.createObjectURL(new MediaSource());</script>`);
                    }
                    if(url.pathname==='/local-hls' || url.pathname==='/local-dash'){
                        const source=url.pathname.endsWith('hls')?{hls:media+'master.m3u8'}:{dash:media+'template.mpd'};
                        const config=JSON.stringify({source});
                        return send('text/html',`<!doctype html><title>Local player</title><body style="margin:0">
                            <div data-player-config='${config}'><video muted width="240" height="160" controls></video></div>
                            <script>document.querySelector('video').src=URL.createObjectURL(new MediaSource());</script>`);
                    }
                    if(url.pathname==='/videojs'){
                        cls=' class="video-js" data-video-id="333"';
                        after='<script>document.querySelector(".video-js").player={mediainfo:{id:"333",sources:'+
                            JSON.stringify([{src:low,type:"video/mp4",height:120},{src:high,type:"video/mp4",height:240},
                                {src:media+"other.mp4",type:"video/mp4",key_systems:{protected:true}}])+'}};</script>';
                    }
                    if(url.pathname==='/adaptive') {
                        return send('text/html','<!doctype html><title>Extensionless playlist</title><body style="margin:0">'+
                            '<video muted width="240" height="160" controls></video><script>document.querySelector("video").src=URL.createObjectURL(new MediaSource());'+
                            'fetch("'+media+'manifest?id=22").then(r=>r.text()).then(()=>performance.clearResourceTimings());</script>');
                    }
                    if(url.pathname==='/templates')cls=' data-dash-url="'+media+'template.mpd"';
                    return send('text/html','<!doctype html><title>'+host+'</title><body style="margin:0">'+html+
                        '<div'+cls+'><video controls muted width="240" height="160" src="'+source+'"></video></div>'+after);
                }
            }
            if(host==='www.redtube.com' && url.pathname==='/media/mp4') {
                routes.push({list:host,ok:!req.headers.cookie});
                return send('application/json',JSON.stringify([120,240].map(h=>({format:'mp4',quality:String(h),
                    videoUrl:'https://fixtures.rdtcdn.com/videos/sample_'+h+'P_'+(h===120?500:1000)+'K_test.mp4'}))));
            }
            if(host==='www.dailymotion.com') {
                routes.push({list:host,ok:!req.headers.cookie && url.pathname==='/player/metadata/video/x12345'});
                return send('application/json',JSON.stringify({id:'x12345',duration:1,qualities:{auto:[
                    {type:'application/x-mpegURL',url:'https://fixtures.dmcdn.net/master.m3u8'}]}}));
            }
            const page=platforms.find(([name])=>name===host);
            if(page){
                const base='https://'+page[2]+'/';
                const low=base+'160x120.mp4', high=base+'320x240.mp4';
                let html='',id='',poster='',src=low;
                const json=(row,id='')=>'<script type="application/json" id="'+id+'">'+JSON.stringify(row)+'</script>';
                if(host==='www.redtube.com') {
                    id=' id="redtube-player" data-video-id="12345"';
                    html=json({mediaDefinition:[{format:'mp4',remote:true,videoUrl:'/media/mp4?fixture=1'}]});
                } else if(host==='player.vimeo.com'){
                    html='<script>window.playerConfig = '+JSON.stringify({video:{id:12345,duration:1},request:{files:{
                        hls:{default_cdn:'main',cdns:{main:{url:base+'master.m3u8'}}}}}})+';</script>';
                } else if(host==='www.tiktok.com') {
                    const bitrateInfo=[low,high].map((src,i)=>({Bitrate:100000,PlayAddr:{Width:i?320:160,Height:i?240:120,
                        UrlList:[src,src+'?backup'],DataSize:(i?get('large240.mp4'):fs.readFileSync('fixture.mp4')).length}}));
                    html=json({__DEFAULT_SCOPE__:{'webapp.video-detail':{itemInfo:{itemStruct:{id:'12345',video:{duration:1,bitrateInfo}}}}}},'__UNIVERSAL_DATA_FOR_REHYDRATION__');
                } else if(host==='www.facebook.com') {
                    html=json({data:[{id:'12345',browser_native_sd_url:low,browser_native_hd_url:high},
                        {id:'19876',playable_url:base+'other.mp4'}]});
                } else if(host==='x.com'){
                    poster=' poster="https://pbs.twimg.com/ext_tw_video_thumb/12345/cover.jpg"';
                    const tweet=key=>({video_info:{duration_millis:1000,variants:['160x120','320x240'].map(size=>({
                        url:base+'ext_tw_video/'+key+'/pu/vid/'+size+'/clip.mp4',content_type:'video/mp4'}))}});
                    html=json([tweet('12345'),tweet('19876')]);
                    src=tweet('12345').video_info.variants[0].url;
                }
                return send('text/html','<!doctype html><title>Quality '+host+'</title><body style="margin:0"><div'+id+'>'+
                    html+'<video muted controls width="240" height="160" src="'+src+'"'+poster+'></video></div>');
            }
            if(host==='pbs.twimg.com')return send('image/jpeg',fs.readFileSync('fixture.jpg'));
            if(url.pathname.endsWith('/master.m3u8') || url.pathname==='/manifest')return send('application/vnd.apple.mpegurl',
                '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=128000,RESOLUTION=160x120\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=240000,RESOLUTION=320x240\nhigh.m3u8\n');
            if(url.pathname.endsWith('.m3u8'))return send('application/vnd.apple.mpegurl',
                '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\n'+(url.pathname.includes('high')?'high':'low')+'.ts\n#EXT-X-ENDLIST\n');
            if(url.pathname.endsWith('.ts'))return send('video/mp2t',get(url.pathname.includes('high')?'large240.mpegts':'main0.mpegts'));
            const test=/other|19876/.test(url.pathname);
            routes.push({data:true,ok:!test});
            if(test)return send('text/plain','Wrong post',404);
            if(host==='fixtures.rdtcdn.com' && req.method==='HEAD')return send('text/html','No size',410);
            const data=/320x240|_240P/.test(url.pathname)?get('large240.mp4'):fs.readFileSync('fixture.mp4');
            res.writeHead(200,{'content-type':'video/mp4','content-length':data.length,'access-control-allow-origin':'*'});
            return res.end(data);
        }
        if(catalog){
            const versions=[{format:'hls',quality:'120',height:120,videoUrl:cdn+'master.m3u8?h=fixture'},
                {format:'hls',quality:'240',height:120,videoUrl:upper+'master.m3u8?h=alt'},
                {format:'hls',quality:'720',videoUrl:cdn.replace('low','unavailable')+'master.m3u8'},
                {format:'hls',quality:'1080',isVault:true,videoUrl:cdn.replace('low','private')+'master.m3u8'}];
            const remote=['hls','mp4'].map(format=>({format,remote:true,videoUrl:'/media/'+format+'?example=1'}));
            if(url.origin===origin) {
                if(phLayout) {
                    const link='/video/get_media?s=fixture%2B1%3D&v=2';
                    if(url.pathname==='/video/get_media') {
                        routes.push({list:url.pathname,valid:phLayout==='remote' && url.href===origin+link &&
                            !req.headers.cookie && !req.headers.referer});
                        return send('application/json',JSON.stringify([versions[1],versions[3],{
                            ...versions[0],videoUrl:cdn.replace('973','1973')+'master.m3u8'
                        }]));
                    }
                    const other={video_id:'1973',mediaDefinitions:[{...versions[1],videoUrl:cdn.replace('973','1973')+'master.m3u8'}]};
                    const key='test';
                    const list=ladder?levels.map(quality=>({quality:String(quality),format:'hls',
                        videoUrl:playlistAt(quality)+'master.m3u8?h='+(quality===1080?'alt':'fixture')})):phLayout==='remote'?[{format:'mp4',remote:true,videoUrl:link}]:
                        separateIds?versions:versions.slice(1);
                    const data=JSON.stringify({video_id:'973',video_key:key,mediaDefinitions:list}).replaceAll('/','\\/');
                    if(separateIds) {
                        const player=JSON.stringify({tracking:{video_id:'492625451'},mediaDefinitions:list}).replaceAll('/','\\/');
                        const watch='<script>var flashvars_89='+JSON.stringify(other)+';</script>'+
                            '<script>var flashvars_77='+player+';</script>'+
                            '<div data-video-id="492625451"><div id="playerDiv_77">'+
                            '<video muted width="240" height="160" class="mgp_videoElement"></video></div></div>';
                        const preview='<a data-video-id="492625451" href="/view_video.php?viewkey=test&amp;tracking=unused">'+
                            '<video muted width="240" height="160"></video></a>';
                        if(phLayout==='tile' && url.pathname==='/view_video.php') {
                            routes.push({list:'watch',valid:url.search==='?viewkey=test' && !req.headers.cookie && !req.headers.referer});
                        }
                        return send('text/html','<!doctype html><title>Storage paths</title><body style="margin:0">'+
                            (url.pathname==='/browse'?preview:watch)+'<div data-video-id="1973"><video width="90" height="90"></video></div>');
                    }
                    const late=phLayout==='runtime';
                    const script=late?'window.flashvars_77='+data+'; document.currentScript.remove()':'var flashvars_77='+data+';';
                    const current=JSON.stringify({mediaDefinitions:[versions[0]]});
                    return send('text/html','<!doctype html><title>Alternate layout</title>'+
                        '<script>var flashvars_78='+JSON.stringify(other)+';</script><script>'+script+'</script>'+
                        '<body style="margin:0"><div '+(late?'class="video-wrapper"':'id="player" data-video-id="973"')+'>'+
                        '<script type="application/json">'+current+'</script><div id="playerDiv_77">'+
                        '<video muted width="240" height="160" class="mgp_videoElement"></video>'+
                        '<div style="position:absolute;inset:0;width:240px;height:160px"></div></div></div>'+
                        '<a data-video-id="1973" href="/other"><video width="90" height="90"></video></a>');
                }
                if(url.pathname.startsWith('/media/')){
                    routes.push({list:url.pathname,valid:redCatalog&&url.search==='?example=1'&&!req.headers.cookie});
                    const direct=[{format:'mp4',quality:120,videoUrl:'https://'+mediaHost+'/videos/test.mp4'}];
                    return send('application/json',JSON.stringify(url.pathname==='/media/hls'?versions:direct));
                }
                const other=JSON.stringify({mediaDefinitions:[{format:'hls',quality:480,videoUrl:cdn.replace('low','other')+'master.m3u8'}]});
                const config=JSON.stringify(redCatalog?{mediaDefinition:remote}:{mediaDefinitions:versions}).replaceAll('/','\\/');
                return send('text/html','<!doctype html><title>Player test</title><body style="margin:0">'+
                    '<script type="application/json">'+other+'</script><div id="'+(redCatalog?'redtube-player':'player')+'" data-video-id="973">'+
                    '<script>var flashvars_77='+config+';</script><div id="playerDiv_77"><video muted width="240" height="160" class="mgp_videoElement"></video>'+
                    '<div style="position:absolute;left:0;top:0;width:240px;height:160px"></div></div></div><a href="/other"><video width="90" height="90"></video></a>');
            }
            const high=url.href.startsWith(upper);
            const name=url.pathname.split('/').at(-1);
            const quality=levels.find(height=>url.href.startsWith(playlistAt(height)));
            const known=!!quality || url.pathname.includes('unavailable');
            const ok=known && url.hostname===mediaHost && !req.headers.cookie &&
                (redCatalog || (req.headers.origin===origin && req.headers.referer===origin+'/'));
            routes.push({name,high,valid:ok,afterClose:closeSource});
            if(!ok || url.pathname.includes('unavailable'))return send('text/plain','Unavailable',403);
            if(ladder && name==='master.m3u8' && url.search===(high?'?h=alt':'?h=fixture')) {
                const width={240:320,480:854,720:1280,1080:1920}[quality];
                return send('application/vnd.apple.mpegurl','#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH='+(quality*1100)+
                    ',RESOLUTION='+width+'x'+quality+'\nindex-v1-a1.m3u8?h=fixture\n');
            }
            if(name==='master.m3u8' && url.search===(high?'?h=alt':'?h=fixture'))return send('application/vnd.apple.mpegurl',
                '#EXTM3U\n#EXT-X-STREAM-INF:'+(high?'BANDWIDTH=248000':'BANDWIDTH=128000,RESOLUTION=160x120')+'\nindex-v1-a1.m3u8?h=fixture\n');
            if(name==='index-v1-a1.m3u8')return send('application/vnd.apple.mpegurl',
                '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nmovie.ts\n#EXT-X-ENDLIST\n');
            if(name==='movie.ts'){
                if(high)await waitForClose;
                return send('video/mp2t',get(high?(ladder?'ph-1080.mpegts':'large240.mpegts'):'main0.mpegts'));
            }
            return send('text/plain','Unexpected address',404);
        }
        if(process.argv.includes('--reddit')) {
            if(url.hostname==='www.reddit.com') {
                const page=['alpha123','bravo456'].map(id=>{
                    const source=(height,owner=id)=>({source:{url:'https://packaged-media.redd.it/'+owner+'/pb/m2-res_'+height+'p.mp4?local=1',
                        dimensions:{width:height*4/3,height},bitrateBps:300000}});
                    const json=JSON.stringify({playbackMp4s:{duration:1,permutations:[source(120),source(240),source(360,'different')] }});
                    return '<shreddit-post content-href="https://v.redd.it/'+id+'"><shreddit-player src="https://v.redd.it/'+id+'/HLSPlaylist.m3u8" packaged-media-json=\''+json+'\'></shreddit-player></shreddit-post>';
                }).join('');
                return send('text/html','<!doctype html><title>Two posts</title><style>body{margin:0}shreddit-player{display:inline-block;position:relative;width:240px;height:160px}</style>'+page+
                  '<script>for (const el of document.querySelectorAll("shreddit-player")){const id=el.parentElement.getAttribute("content-href").split("/").pop();el.attachShadow({mode:"open"}).innerHTML=\'<video autoplay muted loop width=240 height=160 src="https://packaged-media.redd.it/\'+id+\'/pb/m2-res_120p.mp4?local=1"></video><div style="position:absolute;inset:0"></div>\';}</script>');
            }
            if(url.hostname==='v.redd.it')return send('text/plain','Unavailable',403);
            if(url.hostname==='packaged-media.redd.it'){
                const bytes=url.pathname.includes('240p')?get('large240.mp4'):fs.readFileSync('fixture.mp4');
                routes.push({path:url.pathname,method:req.method});
                res.writeHead(200,{'content-length':bytes.length,'content-type':'video/mp4','access-control-allow-origin':'*'});
                return res.end(bytes);
            }
        }
        if(process.argv.includes('--range-feed') || process.argv.includes('--explore')) {
            if(process.argv.includes('--explore') && url.hostname==='www.redgifs.com'){
                const html=['firstclip','secondclip','thirdclip','fourthclip'].map((id,i)=>
                   '<div class="tileItem" data-feed-item-id="'+id+'"><img class="thumbnail" src="data:,">'+(i?'':'<video width="140" height="140" muted></video>')+
                   '<a href="/watch/'+id+'" class="clickArea"></a></div>').join('');
                return send('text/html','<!doctype html><title>Explore sample</title><style>body{margin:0}.tileItem{display:inline-block;width:140px;height:140px;position:relative}.clickArea,.thumbnail,video{position:absolute;inset:0;width:140px;height:140px}.tileItem:nth-child(3) a{pointer-events:none}</style>'+html+'<img id="avatar" style="width:60px;height:100px" src="data:,">');
            }
            if(url.hostname==='www.redgifs.com')return send('text/html','<!doctype html><title>Feed test</title><body style="margin:0"><div class="viewport"><div class="TapTracker"><div class="Player"><div class="Player-Video"><video width="240" height="160" muted></video></div><div style="position:absolute;left:0;top:0;width:240px;height:160px"></div></div></div></div>');
            const hls=url.pathname.match(/^\/v2\/gifs\/(firstclip|secondclip|thirdclip|fourthclip)\/(hd|sd)\.m3u8$/);
            if(url.hostname==='api.redgifs.com' && hls) {
                if(hls[1]==='thirdclip' && hls[2]==='hd')return send('text/html','Unavailable',404);
                const quality=hls[1]!=='firstclip' && hls[2]==='hd' ? 240:120;
                const base='https://media.redgifs.com/'+hls[1]+'-'+hls[2]+'.m4s?fixture=only';
                return send('application/vnd.apple.mpegurl',get('feed'+quality+'.m3u8').toString().replaceAll('feed'+quality+'.m4s',base));
            }
            if(url.hostname==='media.redgifs.com' && url.pathname.endsWith('.m4s')) {
                if(url.search!=='?fixture=only')return send('text/plain','Missing query',403);
                const high=url.pathname==='/secondclip-hd.m4s'||url.pathname==='/fourthclip-hd.m4s';
                if(req.headers.range) {
                    const end=Number(req.headers.range.split('-')[1]);
                    const data=get(high?'feed240.m4s':'feed120.m4s');
                    assert.ok(end<1800);
                    res.writeHead(206,{'content-range':'bytes 0-'+end+'/'+data.length,
                        'access-control-expose-headers':'Content-Range','access-control-allow-origin':'*'});
                    res.end(data.subarray(0,end+1));
                    return;
                }
                routes.push({id:url.pathname,afterClose:closeSource});
                return send('video/iso.segment',get(high?'feed240.m4s':'feed120.m4s'));
            }
        }
        if(url.hostname==='www.redgifs.com')return send('text/html',
            '<!doctype html><title>Test feed</title><body style="margin:0"><article style="height:100vh"><video width="240" height="160" muted controls src="https://media.redgifs.com/FirstSample-mobile.mp4"></video></article>'+
            '<article style="height:100vh;position:relative"><video width="240" height="160" muted controls src="https://media.redgifs.com/SecondSample.mp4"></video><div style="position:absolute;left:0;top:0;height:160px;width:240px"></div></article>');
        if(url.hostname==='media.redgifs.com'){
            if(url.pathname.endsWith('.jpg'))return send('image/jpeg',fs.readFileSync('fixture.jpg'));
            return send('video/mp4',url.pathname.startsWith('/FirstSample')?fs.readFileSync('fixture.mp4'):
                url.pathname.startsWith('/SecondSample')?get('large240.mp4'):get('player.mp4'));
        }
        if(url.hostname==='www.youtube.com'||url.hostname==='fixtures.googlevideo.com')return youtube(req,res,url,send);
        if(url.hostname==='www.pornhub.com')return send('text/html','<!doctype html><meta charset="UTF-8"><title>Detached site</title><body style="margin:0"><video width="240" height="160" controls muted></video>');
        if(url.hostname!=='fixtures.phncdn.com')return send('text/plain','No fixture',404);
        const name=url.pathname.split('/').pop();
        const valid=req.headers.origin===origin && req.headers.referer===origin+'/' && !req.headers.cookie;
        routes.push({name,valid,afterClose:closeSource});
        console.log('Local media',name,valid,closeSource?'closed':'open');
        if(!valid)return send('text/plain','Unexpected source context',403);
        if(name==='master.m3u8'){
            if(routes.filter(x=>x.name===name).length>2 && process.argv.includes('--early-close'))await waitForClose;
            return send('application/vnd.apple.mpegurl','#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=240000,RESOLUTION=160x120\nindex-v1-a1.m3u8?h=fixture\n');
        }
        if(name==='index-v1-a1.m3u8')return send('application/vnd.apple.mpegurl',get('sequence.m3u8'));
        if(/^sequence[012]\.mpegts$/.test(name)){
            if(name==='sequence0.mpegts'&&!process.argv.includes('--early-close'))await waitForClose;
            return send('video/mp2t',get(name));
        }
        return send('text/plain','Unknown media',404);
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    proxy=http.createServer((req,res)=>{res.writeHead(404);res.end();});
    proxy.on('connect',(req,socket,head)=>{
        if(!hostnames.has(req.url))return socket.destroy();
        const local=net.connect(server.address().port,'127.0.0.1',()=>{
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if(head.length)local.write(head);
            local.pipe(socket);socket.pipe(local);
        });
        socket.on('error',()=>local.destroy());local.on('error',()=>socket.destroy());
    });
    proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
    return {'network.proxy.type':1,'network.proxy.ssl':'127.0.0.1','network.proxy.ssl_port':proxy.address().port,
        'network.proxy.http':'127.0.0.1','network.proxy.http_port':proxy.address().port,'network.proxy.failover_direct':false,
        'media.volume_scale':'0.0'};
}
export function stopSite(){release();proxy?.close();server?.close();server?.closeAllConnections();}

export async function testSite({cmd,run,context,folder,files,choose,tree,state,panel,ui}){
    if(feedback)return (feedback.reviewDownloadsForRetest || feedback.reviewDownloads)({cmd,run,context,folder,files,choose,panel,state});
    if(popular) {
        const panelTab=await panel('#sidebar');
        const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:panelTab.context},awaitPromise:true})).result?.value;
        for(const [host,page] of platforms) {
            const old=files();
            const before=routes.length;
            await cmd('browsingContext.navigate',{context,url:'https://'+host+page,wait:'complete'});
            await sleep(550);
            if(social)assert.equal(await run('[...document.querySelectorAll("video")].filter(v=>v.currentSrc.startsWith("blob:")).length'),2);
            else if(grouped && page.startsWith('/local-'))assert.equal(await run('document.querySelector("video").currentSrc.startsWith("blob:")'),true);
            else if(page!=='/adaptive')assert.equal(await run('document.querySelector("video").videoHeight'),120);
            if(grouped)assert.ok(!routes.slice(before).some(r=>r.manifest || r.segment),'Unexpected stream request before selection');
            assert.ok(!routes.some(r=>r.list===host),'Catalog requested before command');
            if(english)assert.equal(await run('document.body.dataset.choices'),'4');
            await choose(90,65);
            await sleep(550);
            for(let i=0;i<55 && await act('document.querySelector("article")?.dataset.state==="checking"');i++)await sleep(120);
            const opts=JSON.parse(await act('JSON.stringify([...document.querySelectorAll("article:first-child option")].map(o=>o.text))'));
            console.log(host,opts);
            const choices=page==='/templates'?opts.filter(o=>o.includes('DASH')):opts;
            assert.deepEqual(choices.map(o=>parseInt(o)),combined?[720,240,240,120,120]:english?[240,240,120,120]:[240,120],await state(panelTab.context));
            if(english) {
                assert.ok(opts[combined?1:0].includes('H.264') && opts[combined?2:1].includes('HEVC'));
                assert.ok(!routes.some(r=>r.list),'Did not need the smaller public list');
            }
            if(host.startsWith('www.bbc.'))assert.ok(opts[0].includes('DASH') && opts[1].includes('HLS'));
            if(grouped) {
                const type=page==='/local-dash'?'DASH':page==='/local-hls'?'HLS':'MP4';
                assert.ok(opts.every(o=>o.includes(type)));
                assert.ok(!routes.slice(before).some(r=>r.segment),'Unexpected segment before download');
            }
            assert.ok(choices.every(o=>!o.includes('unknown')));
            if(host==='www.redtube.com')assert.ok(opts.every(o=>o.includes('MP4 · ≈')));
            assert.deepEqual(files(),old);
            await act('document.querySelector("article .primary").click()');
            for(let i=0;i<75&&!files().some(f=>!old.includes(f));i++)await sleep(120);
            const saved=files().find(f=>!old.includes(f));
            assert.ok(saved,await state(panelTab.context));
            const input=new Input({source:new BufferSource(fs.readFileSync(path.join(folder,saved))),formats:[MP4]});
            assert.equal(await (await input.getPrimaryVideoTrack()).getDisplayHeight(),combined?720:240);
            assert.ok(await input.getPrimaryAudioTrack());
            input.dispose();
            if(grouped){
                assert.ok(routes.slice(before).every(r=>r.ok),'An unrelated source was requested');
                if(page==='/jw-literal' || page==='/local-poster')assert.deepEqual(fs.readFileSync(path.join(folder,saved)),get('large240.mp4'));
                console.log('QAJSON',JSON.stringify({version:await act('browser.runtime.getManifest().version'),
                    firefox:await act('browser.runtime.getBrowserInfo().then(v=>v.version)'),
                    domain:'example.org',type:'synthetic-firefox',outcome:'passed',fixture:page.slice(1),
                    note:'Loopback HTTPS only. Offered 240p and 120p. Saved unplayed 240p with audio.'}));
            }
        }
        assert.ok(routes.every(r=>r.ok),'Unexpected post or catalog request');
        console.log(platforms.length,'selected players saved the unplayed quality with audio.');
        return;
    }
    if(process.argv.includes('--explore') || process.argv.includes('--reddit')){
        const reddit=process.argv.includes('--reddit');
        const url=reddit?'https://www.reddit.com/r/fixture/':'https://www.redgifs.com/explore/gifs';
        await cmd('browsingContext.navigate',{url,context,wait:'complete'});
        const t=await panel('#sidebar');
        const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:t.context},awaitPromise:true})).result?.value;
        if(!reddit) {
            await choose(585,65,false);
            assert.equal(routes.length,0);
        }
        const tests=reddit?[[355,'bravo456',240],[90,'alpha123',120]]:
            [[210,'secondclip',240],[350,'thirdclip',120],[490,'fourthclip',120],[70,'firstclip',120]];
        for(const [x,slug,height] of tests) {
            const old=files();
            if(!reddit && slug==='secondclip')await run('document.querySelectorAll(".tileItem")[1].prepend(document.querySelector("video"))');
            await choose(x,65);
            await sleep(700);
            for(let i=0;i<45 && await act('document.querySelector("article")?.dataset.state==="checking"');i++)await sleep(100);
            const opts=JSON.parse(await act('JSON.stringify([...document.querySelectorAll("article:first-child select option")].map(x=>x.text))'));
            const expected=['thirdclip','firstclip'].includes(slug)?[120]:[240,120];
            console.log('Tile',slug,opts);
            assert.deepEqual(opts.map(o=>parseInt(o)),expected,await state(t.context));
            if(!reddit)assert.equal(await act('document.querySelector("article h2").textContent'),'RedGIFs - '+slug);
            if(slug==='thirdclip')assert.match(opts[0],/SD/);
            assert.deepEqual(files(),old);
            const index=expected.indexOf(height);
            await act('document.querySelector("article select").selectedIndex='+index+';document.querySelector("article .primary").click()');
            for(let i=0;i<75&&!files().some(f=>!old.includes(f));i++)await sleep(100);
            const saved=files().find(f=>!old.includes(f));
            assert.ok(saved,await state(t.context));
            if(!reddit) {
                assert.equal(routes.at(-1).id,'/'+slug+'-'+(index===1 || slug==='thirdclip'?'sd':'hd')+'.m4s');
            } else {
                assert.ok(routes.filter(r=>r.method==='GET').at(-1).path.includes('/'+slug+'/'));
                assert.ok(!routes.some(r=>r.path.includes('different')));
            }
            const input=new Input({formats:[MP4],source:new BufferSource(fs.readFileSync(path.join(folder,saved)))});
            assert.equal(await (await input.getPrimaryVideoTrack()).getDisplayHeight(),height);
            assert.ok(await input.getPrimaryAudioTrack());
            input.dispose();
        }
        console.log('Every selected file matched the requested post and resolution, including audio.');
        return;
    }
    if(process.argv.includes('--range-feed')) {
        const tab=await panel('#sidebar');
        const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:tab.context},awaitPromise:true})).result?.value;
        async function play(data,clip,feed){
            const card=document.querySelector('.viewport');
            if (feed) {
                card.className='viewport GifPreview GifPreview_isActive';
                card.dataset.feedItemId=clip;
            }
            const v=document.querySelector('video');
            const root='https://api.redgifs.com/v2/gifs/';
            const ms=new MediaSource();
            v.src=URL.createObjectURL(ms);
            await new Promise(r=>ms.addEventListener('sourceopen',r,{once:true}));
            const sb=ms.addSourceBuffer('video/mp4; codecs="avc1.64000b,mp4a.40.2"');
            sb.appendBuffer(Uint8Array.from(atob(data),c=>c.charCodeAt(0)));
            await new Promise(r=>sb.addEventListener('updateend',r,{once:true}));
            ms.endOfStream();URL.revokeObjectURL(v.src);
            await v.play();
            if (!feed)await (await fetch(root+clip+'/sd.m3u8')).text();
            await (await fetch(root+clip+'/hd.m3u8')).text();
            if(clip==='secondclip') await (await fetch(root+'firstclip/hd.m3u8')).text();
            await new Promise(r=>setTimeout(r,300));
            v.pause();performance.clearResourceTimings();
            return v.videoHeight;
        }
        for(const [slug,height,feed] of [['firstclip',120,true],['secondclip',240,true],['secondclip',240,false]]) {
            if(slug==='firstclip'||!feed)await cmd('browsingContext.navigate',{context,url:'https://www.redgifs.com/'+(feed?'':'watch/'+slug),wait:'complete'});
            const saved=files();
            const previous=routes.length;
            const player=await run('('+play.toString()+')("'+get('feed'+height+'.m4s').toString('base64')+'","'+slug+'",'+feed+')');
            assert.equal(player,height);
            await choose(100,80);
            await sleep(680);
            const opts=JSON.parse(await act('JSON.stringify([...document.querySelectorAll("article:first-child select option")].map(x=>x.text))'));
            console.log('RedGIFs',feed?'feed':'watch',slug,opts);
            assert.equal(opts.length,slug==='firstclip'?1:2,await state(tab.context));
            assert.deepEqual(opts.map(v=>v.split(' ')[0]),slug==='firstclip'?[height+'p']:['240p','120p']);
            const size=Number((get('feed'+height+'.m4s').length/1024).toFixed(1))+' KiB';
            const match=opts.findIndex(o=>o.includes(size) && !o.includes('≈'));
            assert.ok(match>=0);
            assert.equal(routes.length,previous);
            assert.deepEqual(saved,files());
            await act('document.querySelector("article select").selectedIndex='+match+';document.querySelector("article .primary").click()');
            for(let i=0;i<60&&!files().some(n=>!saved.includes(n));i++)await sleep(125);
            const f=files().find(n=>!saved.includes(n));
            assert.ok(f,await state(tab.context));
            assert.equal(routes.length,previous+1);
            assert.equal(routes.at(-1).id,'/'+slug+'-hd.m4s');
            const input=new Input({formats:[MP4],source:new BufferSource(fs.readFileSync(path.join(folder,f)))});
            assert.equal(await (await input.getPrimaryVideoTrack()).getDisplayHeight(),height);
            assert.ok(await input.getPrimaryAudioTrack());
            const length=await input.computeDuration();
            assert.ok(length>2.95 && length<3.3);
            input.dispose();
        }
        console.log('Both feed items and standalone watch page saved the correct complete video and audio.');
        return;
    }
    if(process.argv.includes('--feed')){
        await cmd('browsingContext.navigate',{context,url:'https://www.redgifs.com/',wait:'complete'});
        const t=await panel('#sidebar');
        const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:t.context},awaitPromise:true})).result?.value;
        const first='FirstSample',second='SecondSample',third='ThirdSample';
        const queue=async (slug,count)=>{
            await choose(100,80);
            await sleep(700);
            const summary=await act('document.querySelector("article h2")?.textContent');
            const option=await act('document.querySelector("article select")?.value');
            console.log('Selected',summary,option);
            if(count===1)assert.match(option,/120p · MP4 · Size unknown/);
            else assert.match(option,/^\d+p · MP4 · [0-9.]+ KiB/);
            assert.equal(summary,'RedGIFs - '+slug,await state(t.context));
            assert.equal(await act('document.querySelectorAll("article").length'),count);
            assert.deepEqual(files(),[]);
        };
        await sleep(600);
        assert.match(await state(t.context),/No videos selected/);
        await queue(first,1);
        await run('document.querySelectorAll("article")[1].scrollIntoView()');
        await sleep(450);
        await queue(second,2);
        // Recycle the second player, then preload the first video again.
        // A document-wide newest or oldest match would both be incorrect.
        const recycle=async encoded=>{
            const v=document.querySelectorAll('video')[1];
            const base='https://media.redgifs.com/';
            v.poster=base+'ThirdSample.jpg';
            await (await fetch(base+'ThirdSample.mp4')).arrayBuffer();
            await (await fetch(base+'FirstSample-mobile.mp4')).arrayBuffer();
            const ms=new MediaSource();
            v.src=URL.createObjectURL(ms);
            await new Promise(r=>ms.addEventListener('sourceopen',r,{once:true}));
            const sb=ms.addSourceBuffer('video/mp4; codecs="avc1.64000b,mp4a.40.2"');
            sb.appendBuffer(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)));
            await new Promise(r=>sb.addEventListener('updateend',r,{once:true}));
            ms.endOfStream();URL.revokeObjectURL(v.src);
            await v.play();await new Promise(r=>setTimeout(r,300));v.pause();
            return v.videoWidth;
        };
        assert.ok(await run('('+recycle.toString()+')("'+get('player.mp4').toString('base64')+'")'));
        await queue(third,3);
        await run('scrollTo(0,0)');
        for(const [index,slug,file] of [[1,third,get('player.mp4')],[2,second,get('large240.mp4')],[3,first,fs.readFileSync('fixture.mp4')]]) {
            await act('document.querySelector("article:nth-child('+index+') .primary").click()');
            for(let i=0;i<60&&!files().some(n=>n.includes(slug));i++)await sleep(125);
            const filename=files().find(n=>n.includes(slug));
            assert.ok(filename,await state(t.context));
            assert.deepEqual(fs.readFileSync(path.join(folder,filename)),file);
        }
        console.log('Scrolling, overlay, recycled player and all three media files passed.');
        return;
    }
    const mixed=process.argv.includes('--mixed');
    await cmd('browsingContext.navigate',{context,url:mixed?watch:redCatalog?origin+'/973':phLayout==='tile'?origin+'/browse':
        phLayout==='indefinite'?origin+'/embed/test':origin+'/view_video.php?viewkey=test',wait:'complete'});
    async function setup(encoded,base,mixed,media,files){
        const video=document.querySelector('video');
        if(!video)return document.title;
        if(mixed){
            await (await fetch(media,{method:'POST',body:'fixture'})).text();
            for(const file of files) await (await fetch(file)).arrayBuffer();
        } else for(const n of ['master.m3u8','index-v1-a1.m3u8']) {
            const r=await fetch(base+n+'?h=fixture');
            if (!r.ok) return r.status;
            await r.text();
        }
        const ms=new MediaSource();
        video.src=URL.createObjectURL(ms);
        await new Promise(resolve=>ms.addEventListener('sourceopen',resolve,{once:true}));
        const sb=ms.addSourceBuffer('video/mp4; codecs="avc1.64000b,mp4a.40.2"');
        sb.appendBuffer(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)));
        await new Promise(resolve=>sb.addEventListener('updateend',resolve,{once:true}));
        if(location.pathname==='/embed/test')ms.duration=Infinity;
        else ms.endOfStream();
        URL.revokeObjectURL(video.src);
        await video.play();await new Promise(r=>setTimeout(r,400));video.pause();
        performance.clearResourceTimings();
        return video.videoWidth;
    }
    const start=get(ladder?'ph-player240.mp4':'player.mp4').toString('base64');
    assert.equal(await run('('+setup.toString()+')("'+start+'","'+cdn+'",'+mixed+',"'+stream+'",'+JSON.stringify(film.map(address))+')'),ladder?320:160);
    if(phLayout)assert.equal(await run('document.querySelector("video").videoHeight'),levels.at(-1));
    if(phLayout==='indefinite')assert.equal(await run('document.querySelector("video").duration===Infinity'),true);
    if(catalog) assert.ok(!routes.some(r=>r.high || r.list),'Only the selected low quality should have loaded');
    await choose(100,80);
    await sleep(500);
    const t=await panel();
    const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:t.context},awaitPromise:true})).result?.value;
    if(catalog) {
        for(let i=0;i<50 && await act('document.querySelector("article")?.dataset.state==="checking"');i++)await sleep(100);
        const list=JSON.parse(await act('JSON.stringify([...document.querySelectorAll("article:first-child option")].map(o=>o.text))'));
        console.log('Separate quality playlists',list);
        assert.deepEqual(list.map(o=>parseInt(o)),levels,await state(t.context));
        assert.ok(list.every(o=>o.includes('HLS') && o.includes('≈')));
        assert.equal(routes.filter(r=>r.list).length,redCatalog?2:['remote','tile'].includes(phLayout)?1:0);
        assert.ok(routes.every(r=>r.valid),'A different player, restricted stream or unexpected origin was requested');
        assert.ok(!routes.some(r=>r.name==='movie.ts'));
        assert.equal(files().length,0);
        await act('document.querySelector("article .primary").click()');
        for(let i=0;i<50&&!routes.some(r=>r.name==='movie.ts');i++)await sleep(100);
        assert.ok(routes.some(r=>r.name==='movie.ts'&&r.high));
        await cmd('browsingContext.create',{type:'tab',background:true});
        await ui('SidebarController.hide();return true;');
        await cmd('browsingContext.close',{context:t.context});
        await cmd('browsingContext.close',{context});
        closeSource=true;release();
        for(let i=0;i<75&&!files().length;i++)await sleep(120);
        assert.equal(files().length,1);
        const input=new Input({source:new BufferSource(fs.readFileSync(path.join(folder,files()[0]))),formats:[MP4]});
        const saved=await input.getPrimaryVideoTrack();
        assert.equal(await saved.getDisplayHeight(),levels[0]);
        if(ladder)assert.equal(await saved.getDisplayWidth(),1920);
        assert.ok(await input.getPrimaryAudioTrack());
        if(phLayout)console.log('Saved',await saved.getDisplayHeight(),'with audio');
        assert.ok(routes.every(r=>r.valid));
        input.dispose();
        console.log('Selected the unplayed resolution and saved it with audio after closing the tab and panel.');
        return;
    }
    if (mixed) {
        const values='[...document.querySelectorAll("article:first-child option")].map(o=>o.text)';
        const initial=await act('JSON.stringify('+values+')');
        console.log('Offered',initial);
        assert.match(initial,/1080p · MP4 · Direct/);
        assert.match(initial,/360p · MP4 · Stream/);
        await act('const s=document.querySelector("select");s.selectedIndex=[...s.options].findIndex(o=>o.text.startsWith("360p"));document.querySelector(".primary").click()');
        for(let i=0;i<80;i++){
            if ((await act('document.querySelector("article").dataset.state'))==='failed')break;
            await sleep(125);
        }
        console.log('After refusal',await state(t.context));
        assert.match(await state(t.context),/YouTube declined/);
        assert.equal(files().length,0);
        assert.doesNotMatch(await act('JSON.stringify('+values+')'),/Stream/);
        assert.match(await act('document.querySelector("article select")?.value'),/1080p · MP4 · Direct/);
    } else assert.match(await act('document.querySelector("article select")?.value'),/120p · HLS · ≈/);
    await act('document.querySelector(".primary").click()');
    const early=process.argv.includes('--early-close');
    for(let i=0;i<50;i++){
        if(mixed?routes.length>0:early?routes.filter(r=>r.name==='master.m3u8').length>=3:routes.some(r=>r.name==='sequence0.mpegts'))break;
        await sleep(100);
    }
    console.log('Before close',await act('document.querySelector("[role=status]").textContent'));
    await cmd('browsingContext.create',{type:'tab',background:true});
    await ui('SidebarController.hide();return true;');
    await cmd('browsingContext.close',{context:t.context});
    await cmd('browsingContext.close',{context});
    closeSource=true;release();
    assert.equal(await ui('return SidebarController.isOpen;'),false);
    assert.ok(!(await tree()).some(t=>t.url.includes('/stream/index.html')));
    for(let i=0;i<64&&!files().length;i++)await sleep(125);
    const again=await panel();
    console.log('After close',await state(again.context));
    if (mixed) {
        assert.ok(routes.some(r=>r.afterClose && r.itag===140 && r.start>0));
    } else {
        assert.ok(routes.every(r=>r.valid));
        assert.ok(routes.some(r=>r.afterClose && r.name.startsWith('sequence')));
    }
    const [file]=files();
    assert.ok(file);
    const input=new Input({source:new BufferSource(fs.readFileSync(path.join(folder,file))),formats:[MP4]});
    assert.ok(await input.getPrimaryVideoTrack()&&await input.getPrimaryAudioTrack());
    const length=await input.computeDuration();
    if(mixed) {
        assert.equal(await (await input.getPrimaryVideoTrack()).getDisplayHeight(),1080);
        assert.ok(length>4.8 && length<5.5);
    } else assert.ok(length>2.9 && length<3.3);
    input.dispose();
    console.log('Completed media with audio and video',length);
}
