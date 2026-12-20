// The names are mapped to the loopback test server. No traffic is sent
// to these domains. Fixtures demonstrate specific player/data shapes only.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';

const clip='1234567890abcdef12345678',rutube=clip+'abcd1234',kick='12345678-1234-1234-1234-123456781234';
const host='media.example.net',cdn='https://'+host+'/';
export const cases=[
    ['www.bild.de','/news/story','hds.ak.token.bild.de'],
    ['www.bbc.com','/news/test','vod-qa.akamaized.net'],
    ['www.bbc.co.uk','/iplayer/episode/test','vod-qa.akamaized.net'],
    ['www.espn.com','/video/test',host],
    ['www.nationalgeographic.com','/video/test',host],
    ['store.steampowered.com','/app/1234/',host],
    ['www.tiktok.com','/explore?modal_id=8888888','qa.tiktokcdn.com'],
    ['weibo.com','/tv/show/1111:23456','qa.weibocdn.com'],
    ['www.pornhub.org','/view_video.php','qa.phncdn.com'],
    ['www.rednote.com','/explore/'+clip,'qa.xhscdn.com'],
    ['vk.ru','/video-5_222222','qa.vkuser.net'],
    ['vk.com','/video-5_222222','qa.vkuser.net'],
    ['dzen.ru','/video/watch/xyz998877','qa.dzeninfra.ru'],
    ['v.qq.com','/x/page/01abcdefghi.html','qa.qq.com'],
    ['tv.naver.com','/v/1234567','qa.pstatic.net'],
    ['rutube.ru','/video/'+rutube+'/','qa.rutube.ru'],
    ['kick.com','/entry/videos/'+kick,'qa.kick.com'],
    ['tv.sohu.com','/player','qa.sohu.com']
];
export const feedbackHosts=new Set([...cases.flatMap(([h,,c])=>[h,c]),'open.live.bbc.co.uk']);
const file=h=>fs.readFileSync(new URL(h===120?'./fixture.mp4':'./web/large240.mp4',import.meta.url));
export function specimen(h){
    const [,route,server]=cases.find(([key])=>key===h);
    const prefix='https://'+server+'/';
    const files=[120,240].map(height=>({height,url:prefix+height+'p.mp4',size:file(height).length}));
    const master=prefix+'master.m3u8';
    switch(h) {
        case 'www.bild.de':return {id:clip,sourceConfig:{hls:prefix+clip+',delivery=hls',progressive:[
            {type:'video/mp4',url:prefix+clip+',delivery=pmd'}]},isPremium:false,duration:1};
        case 'www.tiktok.com':return {aweme_id:'8888888',video:{bit_rate:files.map(f=>({play_addr:{
            height:f.height,data_size:f.size,url_list:[f.url]}}))}};
        case 'weibo.com':return {id:'1111:23456',page_info:{media_info:{playback_list:files.map(play_info=>({play_info}))}}};
        case 'www.rednote.com':return {noteId:clip,video:{media:{stream:{h264:files.map(f=>({...f,masterUrl:f.url}))}}}};
        case 'vk.ru':case 'vk.com':return {vid:222222,url120:files[0].url,url240:files[1].url};
        case 'dzen.ru':return {id:'xyz998877',streams:{hls:master}};
        case 'v.qq.com':return {vl:{vi:[{vid:'01abcdefghi',ul:{ui:files}}]}};
        case 'tv.naver.com':return {videoId:'1234567',videos:{list:files.map(f=>({...f,source:f.url}))}};
        case 'kick.com':return {id:kick,playback_url:{vod:master}};
        case 'tv.sohu.com':return {duration:1,streams:{hls:prefix+'16p/master.m3u8'}};
        case 'www.pornhub.org':return {mediaDefinitions:[{videoUrl:prefix+'hls/456/master.m3u8',format:'hls'}]};
        default:return {route};
    }
}
function html(key) {
    const media=specimen(key);
    const bbc=key.startsWith('www.bbc.');
    const indefinite=['www.espn.com','www.nationalgeographic.com','store.steampowered.com'].includes(key);
    const attr=bbc?'data-media-vpid="p1234567"':key==='www.tiktok.com'?'role="dialog"':
        key==='www.pornhub.org'?'id="player" data-video-id="456"':indefinite?'data-hls-url="'+cdn+'master.m3u8"':'';
    const extra=['www.bild.de','www.tiktok.com'].includes(key)?'<video hidden></video>':'';
    const data={related:[{id:'other',videoUrl:'https://qa.sohu.com/other.mp4'}],player:media};
    return '<!doctype html><title>Selected player</title><body style="margin:0">'+extra+
        '<article '+attr+'><video id="selected" width="240" height="160" controls muted></video>'+
        '<script type="application/json" id="SIGI_STATE">'+JSON.stringify(data)+'</script></article>'+
        '<script>for(const v of document.querySelectorAll("video")){const m=new MediaSource();'+
        'm.addEventListener("sourceopen",()=>{m.duration='+(indefinite?'Infinity':'1')+'});v.src=URL.createObjectURL(m)}</script>';
}
export function feedbackResponse(url,send,res) {
    const key=url.hostname,name=url.pathname;
    if(cases.some(([k,p])=>k===key && p===name+url.search))return send('text/html',html(key));
    if(key==='rutube.ru' && name==='/api/play/options/'+rutube+'/')
        return send('application/json',JSON.stringify({id:rutube,video_balancer:{m3u8:'https://qa.rutube.ru/master.m3u8'}}));
    if(key==='open.live.bbc.co.uk' && name.includes('/vpid/p1234567/'))
        return send('application/json',JSON.stringify({media:[{kind:'video',connection:[
            {transferFormat:'hls',href:'https://vod-qa.akamaized.net/master.m3u8'}]}]}));
    if(name.endsWith('master.m3u8') || name.endsWith(',delivery=hls'))
        return send('application/vnd.apple.mpegurl','#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=120000,RESOLUTION=160x120\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=240000,RESOLUTION=320x240\nhigh.m3u8\n');
    if(/\/(?:low|high)\.m3u8$/.test(name))return send('application/vnd.apple.mpegurl',
        '#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:1,\n'+(name.endsWith('high.m3u8')?'high':'low')+'.ts\n#EXT-X-ENDLIST\n');
    if(name.endsWith('.ts'))return send('video/mp2t',fs.readFileSync(name.endsWith('high.ts')?'web/large240.mpegts':'web/main0.mpegts'));
    if(/\/(?:120|240)p\.mp4$/.test(name)||name.endsWith(',delivery=pmd')) {
        const data=file(name.includes('240p')?240:120);
        res.setHeader('Content-Length',data.length);
        return send('video/mp4',data);
    }
    return send('text/plain','unmatched',404);
}

export async function reviewDownloads({cmd,run,context,folder,files,choose,panel,state,retest}) {
    const {Input,BufferSource,MP4}=await import('mediabunny');
    const queue=await panel('#sidebar');
    const act=async expression=>(await cmd('script.evaluate',{expression,target:{context:queue.context},awaitPromise:true})).result?.value;
    const failures=[];
    for(const [host,page] of retest||cases) {
        const old=files(),before=await act('document.querySelector("article")?.id');
        await cmd('browsingContext.navigate',{context,url:'https://'+host+page,wait:'complete'});
        await sleep(500);
        try {
            const infinite=['www.espn.com','www.nationalgeographic.com','store.steampowered.com'].includes(host);
            const labelOnly=retest && ['www.bild.de','www.tiktok.com'].includes(host);
            if(retest && !labelOnly && !host.startsWith('www.bbc.'))assert.equal(await run('document.title'),'Loaded');
            if(!retest || !host.startsWith('www.bbc.'))assert.equal(await run('String(document.querySelector("#selected").duration)'),infinite?'Infinity':'1');
            await choose(90,65);
            for(let i=0;i<90;i++){
                if(await act('document.querySelector("article")?.id')!==before &&
                    await act('document.querySelector("article")?.dataset.state!=="checking"'))break;
                await sleep(100);
            }
            assert.notEqual(await act('document.querySelector("article")?.id'),before);
            const opts=JSON.parse(await act('JSON.stringify([...document.querySelectorAll("article:first-child option")].map(o=>o.text))'));
            assert.deepEqual(files(),old,'No download before confirmation');
            if(labelOnly){
                assert.equal(opts.length,1);
                assert.match(opts[0],/^240p · MP4 · [\d.]+ KiB$/);
            }
            assert.deepEqual(opts.slice(0,2).map(o=>parseInt(o)),labelOnly?[240]:[240,120],(await state(queue.context)).slice(0,250));
            if(host.startsWith('www.bbc.'))assert.equal(await run('document.querySelector("#selected")===null'),true);
            await act('document.querySelector("article .primary").click()');
            for(let i=0;i<78&&!files().some(f=>!old.includes(f));i++)await sleep(110);
            const saved=files().find(f=>!old.includes(f));
            assert.ok(saved,(await state(queue.context)).slice(0,240));
            const bytes=fs.readFileSync(path.join(folder,saved));
            const input=new Input({source:new BufferSource(bytes),formats:[MP4]});
            try {
                assert.equal(await (await input.getPrimaryVideoTrack()).getDisplayHeight(),240);
                assert.ok(await input.getPrimaryAudioTrack());
                const d=await input.computeDuration();
                assert.ok(d>=.8 && d<=1.5);
                console.log('Verified',host,'240p with audio',bytes.length,'bytes');
            } finally {input.dispose();}
        } catch(error) {
            console.log('Failed',host,error.message.slice(0,260));
            failures.push(host);
        }
    }
    assert.deepEqual(failures,[]);
    console.log('All',(retest||cases).length,'feedback fixtures saved the selected 240p content with audio.');
}
