import { load, loadProvider } from './helpers/load-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cases,specimen } from './feedback-firefox.mjs';

const {publishedChoices,publishedSite,storeTrailers}=await loadProvider('published-media');
const { tiktok }=await loadProvider('tiktok');
const {tikPost,tikItems}=await loadProvider('tiktok-post');
const {prepareOptions}=await load('background/web-video/options');
const {resolution,mediaLabel}=await load('stream/labels');
const page=h=>new URL('https://'+h+cases.find(([host])=>host===h)[1]);
function select(h,roots,extra={}) {
    const url=page(h);
    return publishedChoices(url,{single:true,poster:'',seconds:1,seen:[],src:'blob:'+url.origin+'/selected',...extra},roots);
}

test('BILD associates the right story despite preloads and refuses same-length ambiguity',()=>{
    const h='www.bild.de',item=specimen(h);
    const other=JSON.parse(JSON.stringify(item).replaceAll(item.id,'f'.repeat(24)));
    const context={single:false};
    assert.equal(select(h,[{related:[other],player:item}],context).length,2);
    assert.deepEqual(select(h,[other,item],context),[]);
    assert.deepEqual(select(h,[item],{...context,seconds:63}),[]);
    const poster='https://images.bild.de/selected.jpg';
    const seen=[item.sourceConfig.hls];
    for(const extra of [{seen},{poster}]) {
        const options=select(h,[other,{...item,poster}],{...context,...extra});
        assert.equal(options.length,2);
        assert.ok(options.every(f=>f.url.includes(item.id)));
    }
    for(const protection of [{isLive:true},{isPremium:true},{premiumEntitlements:['premium']},{isAd:true}])
        assert.deepEqual(select(h,[{...item,...protection}],context),[]);
});

test('VK and RedNote select the requested clip, rejecting other IDs and off-site assets',()=>{
    for(const h of ['vk.ru','vk.com','www.rednote.com']) {
        const item=specimen(h);
        const key=h.startsWith('vk')?'vid':'noteId';
        const other={...item,[key]:'55555'};
        assert.deepEqual(select(h,[other]),[]);
        assert.deepEqual(select(h,[other,item]).map(s=>s.height),[240,120]);
        assert.deepEqual(select(h,[item],{single:false}),[]);
        assert.equal(select(h,[item],{single:false,id:String(item[key])}).length,2);
        assert.deepEqual(select(h,[item],{src:'https://other.example/next.mp4'}),[]);
        assert.deepEqual(select(h,[{...item,drm:true}]),[]);
        assert.equal(publishedSite(h+'.example'),undefined);
    }
    const bad=specimen('www.rednote.com');
    for(const f of bad.video.media.stream.h264)f.masterUrl='https://example.com/else.mp4';
    assert.deepEqual(select('www.rednote.com',[bad]),[]);
    assert.equal(publishedSite('www.xiaohongshu.com'),'rednote');
});
test('Weibo rejects audio-only, ad and protected entries while preserving published sizes',()=>{
    const h='weibo.com', item=specimen(h),list=item.page_info.media_info.playback_list;
    for(const extra of [{audioOnly:true},{is_ad:true},{drm:true},{is_private:true},{hasAudio:false}])
        list.push({play_info:{url:'https://qa.weibocdn.com/other.mp4',...extra}});
    const options=select(h,[item]);
    assert.equal(options.length,2);
    assert.equal(options[0].bytes,list[1].play_info.size);
    assert.deepEqual(select(h,[{...item,isPaid:true}]),[]);
});
test('Published player URLs must be complete, on the allowed CDN and unprotected',()=>{
    for(const h of ['v.qq.com','tv.naver.com','kick.com','dzen.ru']) {
        const data=specimen(h);
        assert.ok(select(h,[data]).length);
        const redirected=JSON.parse(JSON.stringify(data).replaceAll('https://qa.','https://bad.example/qa.'));
        assert.deepEqual(select(h,[redirected]),[]);
        assert.deepEqual(select(h,[{...data,is_live:true}]),[]);
    }
    assert.deepEqual(select('tv.sohu.com',[{duration:1,streams:{mp4:['https://qa.sohu.com/1.mp4','https://qa.sohu.com/2.mp4']}}]),[]);
    const api={id:'1234567890abcdef12345678abcd1234',video_balancer:{m3u8:'https://qa.rutube.ru/playlist.m3u8'}};
    assert.equal(select('rutube.ru',[api]).length,1);
    assert.deepEqual(select('rutube.ru',[{...api,id:'f'.repeat(32)}]),[]);
});
test('TikTok Explore modal ID does not apply to adjacent players and supports snake-case formats',t=>{
    const h='www.tiktok.com',item=specimen(h);
    const fake=selected=>({matches:q=>selected && q.includes('dialog'),getAttribute:()=>null,querySelectorAll:()=>[]});
    const before=globalThis.document;
    t.after(()=>{if(before)globalThis.document=before;else delete globalThis.document;});
    globalThis.document={querySelectorAll:()=>[{},{}]};
    assert.equal(tikPost(fake(false),page(h)),undefined);
    const post=tikPost(fake(true),page(h));
    assert.equal(post.id,item.aweme_id);
    const [match]=tikItems([item,{...item,aweme_id:'9999999'}],post,'');
    assert.deepEqual(tiktok(match,post.id).sources.map(s=>s.height).sort(),[120,240]);
    assert.deepEqual(tiktok(match,'9999999').sources,[]);
    assert.equal(tiktok({...match,is_private:true},post.id).blocked,true);
    for(const f of match.video.bit_rate)f.drm_type=1;
    assert.deepEqual(tiktok(match,post.id).sources,[]);
});
test('Store trailer IDs are bound to both the selected app and video',()=>{
    const h='store.steampowered.com',base='https://video.fastly.steamstatic.com/store_trailers/1234/5555/h/1234/';
    const trailer={hlsManifest:base+'hls_264_master.m3u8',dashManifests:[base+'dash_h264.mpd','https://other.example/dash_h264.mpd']};
    const data={trailers:[trailer]};
    assert.equal(storeTrailers(page(h),data,'1234/5555').length,2);
    for(const id of ['1234/5556','4567/5555',''])assert.deepEqual(storeTrailers(page(h),data,id),[]);
    assert.deepEqual(storeTrailers(page(h),{trailers:[trailer,trailer]},'1234/5555'),[]);
    assert.deepEqual(storeTrailers(page(h),{trailers:[{...trailer,isPaid:true}]},'1234/5555'),[]);
});

const url='https://media.example.net/master.m3u8';
function check(job){return prepareOptions({sources:[url],requireVod:true,...job},new AbortController().signal);}
test('Indefinite players offer only confirmed finished video variants',async t=>{
    const master='#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=120000,RESOLUTION=160x120\nlive.m3u8\n'+
        '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360\nend.m3u8\n'+
        '#EXT-X-STREAM-INF:BANDWIDTH=1800000,RESOLUTION=1280x720\nlocked.m3u8\n';
    const live='#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\npart.ts\n';
    const end=live+'#EXT-X-ENDLIST\n';
    const original=globalThis.fetch;
    t.after(()=>{globalThis.fetch=original;});
    globalThis.fetch=async u=>new Response(u===url?master:u.endsWith('live.m3u8')?live:
        u.endsWith('locked.m3u8')?end.replace('#EXTINF','#EXT-X-KEY:METHOD=AES-128\n#EXTINF'):end,{status:200});
    const choices=await check({});
    assert.deepEqual(choices.map(o=>o.height),[360]);
    assert.equal(choices[0].duration,10);
    await assert.rejects(check({details:{duration:125}}),/finished/);
    await assert.rejects(check({sources:[url.replace('master','live')]}),/finished/);
    await assert.rejects(check({kinds:{[url]:'mp4'}}));
});
test('Sohu ignores a bogus 16p token and checks small MP4s against the selected duration',async t=>{
    const file='https://qa.sohu.com/16p/media.mp4';
    assert.deepEqual(resolution(file),{});
    assert.deepEqual(resolution('https://qa.sohu.com/t.mp4?height=16'),{});
    assert.doesNotMatch(mediaLabel('MP4',{height:16}),/16p/);
    const clip=fs.readFileSync(new URL('./web/large240.mp4',import.meta.url));
    const data=Buffer.concat([clip,Buffer.alloc(65536)]);
    const original=globalThis.fetch;
    t.after(()=>{globalThis.fetch=original;});
    globalThis.fetch=async()=>new Response(data.subarray(0,65536),{status:206,headers:{
        'content-range':'bytes 0-65535/'+data.length,'content-type':'video/mp4'}});
    const options=duration=>check({requireVod:false,host:'tv.sohu.com',sources:[file],kinds:{[file]:'mp4'},
        metadata:{[file]:{height:16,bytes:data.length}},details:{duration}});
    const [choice]=await options(1);
    assert.equal(choice.height,240);
    await assert.rejects(options(540));
});
