// Fetch the rendition table after the page opens. The selected video has
// two neighbors and no inline list. All names resolve to the loopback server.
import fs from 'node:fs';
import {feedbackResponse,reviewDownloads} from './feedback-firefox.mjs';

const clip='abcdef0123456789abcdef01',long=clip+'abcd1234';
const tests=[
    ['www.bild.de','/news/test-story','hds.ak.token.bild.de'],
    ['www.tiktok.com','/explore?modal_id=8888888','qa.tiktokcdn.com'],
    ['www.bbc.com','/news/articles/a12345678','vod-qa.akamaized.net'],
    ['www.bbc.co.uk','/news/articles/a12345678','vod-qa.akamaized.net'],
    ['weibo.com','/home','media.weibocdn.com','https://weibo.com/ajax/statuses/show?id=328987', '328987'],
    ['www.rednote.com','/explore','qa.xhscdn.com','https://edith.rednote.com/api/sns/web/v1/feed',clip],
    ['vk.com','/feed','qa.vkuser.net','https://vk.com/al_video.php', '901234'],
    ['vk.ru','/feed','qa.vkuser.net','https://api.vk.ru/method/video.getById', '901234'],
    ['vkvideo.ru','/feed','qa.vkuser.net','https://vkvideo.ru/al_video.php','901234'],
    ['dzen.ru','/video','media.dzeninfra.ru','https://dzen.ru/video/api/v1/player/clipdemo1','clipdemo1'],
    ['v.qq.com','/channel','qa.qq.com','https://vd.l.qq.video.qq.com/proxyhttp','qqclip00001'],
    ['rutube.ru','/feed','qa.rutube.ru','https://rutube.ru/api/play/options/'+long+'/',long],
];
export const feedbackHosts=new Set(['open.live.bbc.co.uk','bild.cdn.content-discovery.video',...tests.flatMap(([host,,cdn,api])=>[host,cdn,api && new URL(api).hostname].filter(Boolean))]);
function data(host,server,id) {
    const base='https://'+server+'/';
    const films=[120,240].map(height=>({height,url:base+height+'p.mp4'}));
    switch(host) {
        case 'weibo.com':return {idstr:id,page_info:{media_info:{playback_list:films.map(play_info=>({play_info}))}}};
        case 'www.rednote.com':return {note_id:id,video:{media:{stream:{h264:films.map(f=>({height:f.height,master_url:f.url}))}}}};
        case 'dzen.ru':return {stream_id:id,video_streams:[{url:base+'master.m3u8'}]};
        case 'v.qq.com':return {vinfo:JSON.stringify({vl:{vi:[{vid:id,ul:{ui:[{url:base,hls:{pt:'master.m3u8'}}]}}]}})};
        case 'rutube.ru':return {video_id:id,video_balancer:{m3u8:base+'master.m3u8'}};
        default:return {id,files:{mp4_120:films[0].url,mp4_240:films[1].url}};
    }
}
function markup(host,api,id) {
    const head='<!doctype html><title>Second clip</title><body style="margin:0">';
    if(host==='www.bild.de' || host==='www.tiktok.com'){
        const item=host==='www.bild.de'?{id:clip,duration:1,sourceConfig:{progressive:[{type:'video/mp4',
            url:'https://hds.ak.token.bild.de/'+clip+',delivery=pmd'}]}}:
            {aweme_id:'8888888',video:{play_addr:{url_list:['https://qa.tiktokcdn.com/video.mp4']}}};
        return head+'<article role="dialog"><video id="selected" width="240" height="160" controls muted></video></article>'+
            '<script id="SIGI_STATE" type="application/json">'+JSON.stringify(item)+'</script>'+
            '<script>const m=new MediaSource();m.addEventListener("sourceopen",()=>{m.duration=1});document.querySelector("video").src=URL.createObjectURL(m)</script>';
    }
    if(!api) {
        const model={format:'video',subType:'clip',versions:[{types:['Editorial'],versionId:'p1234567',duration:1}]};
        const page={props:{pageProps:{page:{'@"news","articles","a12345678",':{contents:[{type:'video',model:{
            blocks:[{type:'media',model}]}}]}}}}};
        return head+'<div data-component="video-block"><button style="width:240px;height:160px">Play</button></div>'+
            '<script type="application/json" id="__NEXT_DATA__">'+JSON.stringify(page)+'</script>';
    }
    return head+'<video hidden></video><article data-video-id="'+id+'"><video muted controls id="selected" width="240" height="160"></video></article><video hidden></video>'+
        '<script>for(const v of document.querySelectorAll("video")){const m=new MediaSource();m.addEventListener("sourceopen",()=>{m.duration=1});v.src=URL.createObjectURL(m)}'+
        'fetch('+JSON.stringify(api)+').then(r=>r.text()).then(t=>{document.title=t.includes("marker")?"Loaded":"Failed"})</script>';
}
function respond(url,send,res,req) {
    if(url.hostname==='hds.ak.token.bild.de' && url.pathname.endsWith('delivery=pmd')){
        res.writeHead(302,{location:'https://bild.cdn.content-discovery.video/test/file-v240p.mp4','access-control-allow-origin':'*'});
        return res.end();
    }
    if(url.hostname==='bild.cdn.content-discovery.video' || url.hostname==='qa.tiktokcdn.com'){
        const file=Buffer.concat([fs.readFileSync(new URL('./web/large240.mp4',import.meta.url)),Buffer.alloc(65536)]);
        if(req.headers.range==='bytes=0-65535'){
            res.setHeader('Content-Range','bytes 0-65535/'+file.length);
            return send('video/mp4',file.subarray(0,65536),206);
        }
        res.setHeader('Content-Length',file.length);
        return send('video/mp4',file);
    }
    for(const [host,route,server,api,id] of tests){
        if(url.href==='https://'+host+route)return send('text/html',markup(host,api,id));
        if(api===url.href){
            const body={marker:true,items:[data(host,server,'wrong'),data(host,server,id)]};
            const packet=JSON.stringify(body).replace('120p.mp4','neighbor.mp4').replace('240p.mp4','neighbor.mp4')
                .replace('master.m3u8','neighbor.m3u8');
            return send('application/json',host==='vk.com'?'<!--'+packet:packet);
        }
    }
    return feedbackResponse(url,send,res);
}
export {respond as feedbackResponse};
export const reviewDownloadsForRetest=options=>reviewDownloads({...options,retest:tests});
