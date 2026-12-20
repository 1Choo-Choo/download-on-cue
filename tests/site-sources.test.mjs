import { load, loadProvider } from './helpers/load-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { provider }=await loadProvider('common');
const { vimeo,daily,dailyMetadata,inlineVimeo }=await loadProvider('embeds');
const { tiktok }=await loadProvider('tiktok');
const { facebook,twitter }=await loadProvider('social');
const {redTubeBitrate}=await load('stream/labels');
const {prepareOptions}=await load('background/web-video/options');
const {catalogSources}=await loadProvider('player-catalog');
const rt='https://cdn.rdtcdn.com/videos/abc_123_720P_4000K_track.mp4?rate=100&burst=42';

test('RedTube rates are specific to the rendition and never inferred from throughput settings',()=>{
    assert.equal(redTubeBitrate(new URL(rt),720),4000000);
    assert.equal(redTubeBitrate(new URL(rt),480),undefined);
    for(const url of [rt.replace('4000K',''),rt.replace('4000K','000K'),rt.replace('rdtcdn.com','other.net'),
        rt.replace('videos/','other/'),rt.replace('https:','http:'),rt.replace('4000K','4000Kbps')]){
        assert.equal(redTubeBitrate(new URL(url),720),undefined);
    }
});
test('direct MP4 falls back to an estimate only with both duration and a known rate',async t=>{
    const calls=[];
    t.mock.method(globalThis,'fetch',async(url,options)=>{
        calls.push([url,options.method]);
        return new Response(null,{status:410,headers:{'content-length':'136','content-type':'text/html'}});
    });
    const job={sources:[rt],details:{duration:646},kinds:{[rt]:'mp4'},metadata:{[rt]:{height:720}},catalog:true};
    const choices=async j=>(await prepareOptions(j,AbortSignal.timeout(2000)))[0].label;
    assert.equal(await choices(job),'720p · MP4 · ≈ 308 MiB');
    assert.equal(await choices({...job,details:{}}),'720p · MP4 · Size unknown');
    assert.equal(await choices({...job,metadata:{[rt]:{height:720,bytes:10485760}}}),'720p · MP4 · 10 MiB');
    assert.deepEqual(calls,[[rt,'HEAD'],[rt,'HEAD']]);
});
test('RedTube preserves explicit sizes supplied in the player catalog',async()=>{
    const spec=JSON.stringify({mediaDefinition:[{videoUrl:rt,quality:720,format:'mp4',fileSize:'123456'}]});
    const [item]=await catalogSources(new URL('https://www.redtube.com/123'),'123',[spec]);
    assert.equal(item.bytes,123456);
});
test('popular player checks are limited to exact site families',()=>{
    for(const [host,site] of [['player.vimeo.com','vimeo'],['geo.dailymotion.com','daily'],['www.tiktok.com','tiktok'],
        ['m.facebook.com','facebook'],['x.com','twitter'],['mobile.twitter.com','twitter']]){
        assert.equal(provider(host),site);
        assert.equal(provider(host+'.example.org'),undefined);
        assert.equal(provider('fake'+host.split('.').slice(-2).join('.')),undefined);
    }
    assert.equal(provider('www.instagram.com'),undefined);
});
const master='https://vod.vimeocdn.com/example/playlist.m3u8';
const file='https://vod.vimeocdn.com/example/clip.mp4';
const config={video:{id:12345,duration:62},request:{files:{
    progressive:[{url:file,width:1280,height:720,bitrate:2400},{url:file},{url:'https://unrelated.example/file.mp4'}],
    hls:{default_cdn:'main',cdns:{fallback:{url:master+'?fallback=1'},main:{url:master}}}}}};
test('Vimeo reads only JSON for the selected player and one default master',()=>{
    const source='window.playerConfig = '+JSON.stringify({...config,title:'a } ] " b'})+';doSomething();';
    const data=inlineVimeo(source);
    const found=vimeo(data,'12345');
    assert.equal(found.duration,62);
    assert.deepEqual(found.sources.map(i=>i.url),[master,file]);
    assert.equal(found.sources[1].bitrate,2400000);
    assert.deepEqual(vimeo(data,'54321').sources,[]);
    assert.ok(vimeo({...data,request:{...data.request,drm:{asset:'restricted'}}},'12345').blocked);
    assert.ok(vimeo({...data,video:{...data.video,live_event:{status:'is_live'}}},'12345').blocked);
    assert.equal(inlineVimeo('window.playerConfig = {video:runScript()};'),undefined);
    assert.equal(inlineVimeo(source.repeat(9000)),undefined);
});
const dailyData={id:'x12345',duration:77,qualities:{auto:[{type:'application/x-mpegURL',url:'https://cdndirector.dailymotion.com/abc.m3u8'}],
    480:[{type:'video/mp4',url:'https://vod.dmcdn.net/clip.mp4'},{type:'video/mp4',url:'https://foreign.com/clip.mp4'}]}};
test('Dailymotion fetches bounded public metadata only for the selected ID and never includes credentials',async t=>{
    const calls=[];
    t.mock.method(globalThis,'fetch',async(url,init)=>{
        calls.push([url,init.credentials,init.referrerPolicy,init.redirect]);
        return Response.json(dailyData);
    });
    assert.equal((await dailyMetadata('x12345/other')).sources.length,0);
    const found=await dailyMetadata('x12345');
    assert.deepEqual(calls,[['https://www.dailymotion.com/player/metadata/video/x12345','omit','no-referrer','error']]);
    assert.equal(found.sources.length,2);
    assert.equal(found.sources.find(s=>s.mime==='video/mp4').height,480);
    assert.equal(daily(dailyData,'x34567').sources.length,0);
    assert.ok(daily({...dailyData,live:true},'x12345').blocked);
    assert.ok(daily({...dailyData,drm:true},'x12345').blocked);
});
test('a non-JSON or oversized player response is discarded',async t=>{
    const responses=[new Response('bad',{status:403}),new Response(JSON.stringify(dailyData),{headers:{'Content-Type':'text/html'}}),
        Response.json({...dailyData,padding:'a'.repeat(2100000)})];
    t.mock.method(globalThis,'fetch',async()=>responses.shift());
    while(responses.length)assert.deepEqual((await dailyMetadata('x12345')).sources,[]);
});
test('TikTok keeps one mirror per encoding with portrait dimensions, bytes and bitrate',()=>{
    const playable='https://media.tiktokcdn.com/video/a/';
    const item={id:'414141',video:{duration:17,bitrateInfo:[
        {Bitrate:700000,PlayAddr:{Width:540,Height:960,DataSize:112233,UrlList:[playable,playable+'backup']}},
        {Bitrate:1234567,PlayAddr:{Width:720,Height:1280,UrlList:['https://foreign.com/v',playable+'high']}},
        {IsBytevc2:1,PlayAddr:{UrlList:[playable+'unsupported']}}]}};
    const selected=tiktok(item,'414141');
    assert.equal(selected.sources.length,2);
    assert.deepEqual(selected.sources.map(x=>x.url),[playable,playable+'high']);
    assert.equal(selected.sources[0].bytes,112233);
    assert.equal(selected.sources[1].bitrate,1234567);
    assert.equal(selected.sources[1].height,1280);
    assert.equal(tiktok(item,'414142').sources.length,0);
    assert.ok(tiktok({...item,privateItem:true},'414141').blocked);
});
test('Facebook matches the chosen post or its exact current media URL and keeps HD and SD distinct',()=>{
    const low='https://media.fbcdn.net/low.mp4?post=2';
    const high='https://media.fbcdn.net/high.mp4?post=2';
    const rows=[{id:'1',playable_url:low.replace('post=2','post=1')},{id:'2',browser_native_sd_url:low,browser_native_hd_url:high}];
    assert.deepEqual(facebook(rows,{src:low}).sources.map(s=>s.qualityName),['HD','SD']);
    assert.deepEqual(facebook(rows,{id:'2',src:'blob:local'}).sources.map(s=>s.url),[high,low]);
    assert.deepEqual(facebook(rows,{src:'blob:local'}).sources,[]);
    assert.deepEqual(facebook(rows,{id:'3',src:low}).sources,[]);
    assert.ok(facebook([{...rows[1],is_drm_protected:true}],{src:low}).blocked);
});
test('X matches the asset in the poster to the same video across JSON and observed playlists',()=>{
    const host='https://video.twimg.com/ext_tw_video/';
    const post=id=>({video_info:{duration_millis:12000,variants:[
        {content_type:'video/mp4',bitrate:500000,url:host+id+'/pu/vid/640x360/clip.mp4'},
        {content_type:'video/mp4',bitrate:2000000,url:host+id+'/pu/vid/1280x720/clip.mp4'}]}});
    const poster='https://pbs.twimg.com/ext_tw_video_thumb/99999/pu/img/test.jpg';
    const history=[host+'11111/pu/master.m3u8',host+'99999/pu/master.m3u8'];
    const selected=twitter([post('11111'),post('99999')],{src:'blob:local',poster,history});
    assert.equal(selected.duration,12);
    assert.deepEqual(selected.sources.map(s=>s.height),[360,720,undefined]);
    assert.ok(selected.sources.every(s=>s.url.includes('/99999/')));
    assert.deepEqual(twitter([post('11111')],{src:'blob:local',history}).sources,[]);
});
