import { loadPlayer, loadProvider } from './helpers/load-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { provider }=await loadProvider('common');
const { adobeBridge,daily,dailyObserved,vimeo }=await loadProvider('embeds');
const { pinterest,facebook,twitter }=await loadProvider('social');
const { medalClip }=await loadProvider('clips');
const { groups }=await loadPlayer('player-formats');
const links=result=>result.sources.map(s=>s.url);

test('additional player hosts do not grant unrelated sites access to provider readers',()=>{
    assert.equal(provider('www.pinterest.com'),'pinterest');
    assert.equal(provider('video.tv.adobe.com'),'adobe');
    for(const host of ['notpinterest.com','video.tv.adobe.com.example.org','unrelated.adobe.com','instagram.com'])
        assert.equal(provider(host),undefined);
});

test('Adobe TV matches both embed identifiers and only the current video’s completed renditions',()=>{
    const host='https://images-tv.adobe.com/video/';
    const files=[{ videoID:'a',src:host+'high.mp4',duration:10400,bitrate:980,height:720 },
        { videoID:'a',src:host+'low.webm',duration:10444,height:360 },
        { videoID:'a',src:'https://elsewhere.example.org/a.mp4' },
        { videoID:'a',src:host+'protected.mp4',drm:true }];
    const script=extra=>'var bridge = '+JSON.stringify({ viewBucketID:'123',humanID:123,sources:files,...extra })+';';
    const src=files[0].src;
    const selected=adobeBridge(script(),'123',src,10.4);
    assert.deepEqual(links(selected),[src,files[1].src]);
    assert.equal(selected.sources[0].bitrate,980000);
    assert.equal(selected.sources[1].mime,'video/webm');
    assert.equal(adobeBridge(script(),'123','blob:example',10.4).sources.length,2);
    assert.equal(adobeBridge(script(),'123','blob:example',35).sources.length,0);
    assert.equal(adobeBridge(script(),'124',src).sources.length,0);
    assert.equal(adobeBridge(script({ humanID:124 }),'123',src).sources.length,0);
    assert.equal(adobeBridge(script({ sources:[...files,{ videoID:'b',src:host+'x.mp4' }] }),'123',src).sources.length,0);
    assert.equal(adobeBridge(script({ drm:true }),'123',src).blocked,true);
    assert.equal(adobeBridge('var bridge = {sources:getFiles()};','123',src).sources.length,0);
});

test('Pinterest combines completed Relay responses without reading another pin',()=>{
    const key='a'.repeat(32),other='b'.repeat(32),id='12345678901';
    const host='https://v1.pinimg.com/videos/mc/';
    const file=host+'720p/aa/bb/cc/'+key+'.mp4',master=host+'hls/aa/bb/cc/'+key+'.m3u8';
    const relay=(entityId,videos)=>'window.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__("%7B%22variables%22%3A%7B%7D%7D",'+
        JSON.stringify({ data:{ pin:{ data:{ entityId,videos } } } })+');';
    const first=relay(id,{ videoUrls:[file,master] });
    const second=relay(id,{ videoList:{ vHLSV3MOBILE:{ url:master,height:1920,width:1080 },
        v720P:{ url:file,height:1920,width:1080 } } });
    const decoy=relay('99999999999',{ videoUrls:[file.replace(key,other)] });
    const selection={ id,src:'blob:local' };
    const result=pinterest([first,second,decoy],selection);
    assert.deepEqual(links(result),[master,file]);
    assert.deepEqual(result.sources.map(s=>s.height),[1920,1920]);
    assert.deepEqual(links(pinterest([first,decoy],{ src:file })),[master,file]);
    assert.deepEqual(links(pinterest([first,decoy],{ src:'blob:local',poster:
        'https://i.pinimg.com/videos/thumbnails/originals/aa/bb/cc/'+key+'.0000000.jpg' })),[master,file]);
    for(const rows of [[decoy],[first,relay(id,{ videoUrls:[file.replace(key,other)] })],
        [relay(id,{ videoUrls:[file.replace('pinimg.com','pinimg.com.invalid')] })],
        [relay(id,{ drm:true,videoUrls:[file] })],[first.replace('{"data":','{"data":doSomething(),')]])
        assert.deepEqual(links(pinterest(rows,selection)),[]);
    assert.deepEqual(links(pinterest([first],{ src:'blob:local' })),[]);
});

test('LinkedIn extensionless files keep original query, label and advertised bitrate',()=>{
    const list=[640,360,720].map(height=>({ src:'https://dms.licdn.com/playlist/vid/v2/clip/mp4-'+height+
        'p-30fp-crf28/0/001?issued=1',type:'video/mp4','data-bitrate':height*200 }));
    const picked=groups({ sources:list },{ src:list[0].src,base:'https://www.linkedin.com/posts/demo',single:true,manifests:[] });
    assert.deepEqual(picked.map(s=>s.url),list.map(i=>i.src));
    assert.deepEqual(picked.map(s=>s.height),[640,360,720]);
    assert.deepEqual(picked.map(s=>s.bitrate),[128000,72000,144000]);
});

test('Facebook delivery metadata retains parent protection, duration and post identity',()=>{
    const delivery={ id:'123456',browser_native_hd_url:'https://media.fbcdn.net/hd.mp4',
        browser_native_sd_url:'https://media.fbcdn.net/sd.mp4' };
    const row={ id:delivery.id,videoDeliveryLegacyFields:delivery,playable_duration_in_ms:15000 };
    const selected={ id:delivery.id,src:'blob:local' };
    const result=facebook([row],selected);
    assert.equal(result.duration,15);
    assert.deepEqual(links(result),[delivery.browser_native_hd_url,delivery.browser_native_sd_url]);
    assert.ok(facebook([{ ...row,drm_info:'present' }],selected).blocked);
    assert.ok(facebook([{ ...row,is_live_streaming:true }],selected).blocked);
    assert.deepEqual(links(facebook([{ ...row,id:'99999' }],selected)),[]);
});

test('Dailymotion prefers only the current video’s observed final playlist to a director URL',()=>{
    const id='x123456',director='https://cdndirector.dailymotion.com/cdn/manifest/video/'+id+'.m3u8?issued=1';
    const data={ id,mode:'vod',qualities:{ auto:[{ url:director,type:'application/x-mpegURL' }] } };
    const final='https://media.dmcdn.net/manifest/video/'+id+'.m3u8?different=2';
    const other=[final.replace(id,id+'7'),final.replace('dmcdn.net','dmcdn.net.example.org'),
        final.replace('manifest','ads'),final+'&video=x999999'];
    assert.deepEqual(links(dailyObserved(daily(data,id),id,other)),[director]);
    assert.deepEqual(links(dailyObserved(daily(data,id),id,[...other,final])),[final]);
    for(const flag of ['private','protected_delivery','is_password_protected'])
        assert.ok(dailyObserved(daily({ ...data,[flag]:true },id),id,[final]).blocked);
});

test('Vimeo uses only the active embed’s advertised mirror',()=>{
    const url='https://media.vimeocdn.com/master.m3u8';
    const fallback_url=url+'?fallback=1';
    const cdns={ main:{ url,fallback_url } };
    const row={ video:{ id:12345 },request:{ files:{ hls:{ cdns,default_cdn:'main' } } } };
    assert.deepEqual(links(vimeo(row,'12345',[fallback_url])),[fallback_url]);
    assert.deepEqual(links(vimeo(row,'12345',[url+'?other=1'])),[url]);
    assert.ok(vimeo({ ...row,request:{ ...row.request,drm:{ asset:'private' } } },'12345',[fallback_url]).blocked);
});

test('X only accepts complete observed files for the selected media ID',()=>{
    const file='https://video.twimg.com/ext_tw_video/987654/pu/vid/avc1/1280x720/clip.mp4?issued=1';
    const selected={ src:'blob:local',poster:'https://pbs.twimg.com/ext_tw_video_thumb/987654/pu/img/cover.jpg',
        history:[file,file.replace('987654','987655'),file.replace('clip','segment01'),file+'&range=0-30'] };
    assert.deepEqual(links(twitter([],selected)),[file]);
    assert.ok(twitter([{ video_info:{ drm:true,variants:[{ url:file }] } }],selected).blocked);
});

test('Medal selects the localized main player and ignores the animated logo, previews and adjacent clips',()=>{
    const id='sample123456',page=new URL('https://medal.tv/pt/games/test/clips/'+id);
    const file='https://cdn.medal.tv/source/1234/clip.mp4?auth=issued';
    const clip={ contentId:id,contentShareUrl:'https://medal.tv/games/test/clips/'+id,privacy:0,hasAccess:1,
        processed:1,state:{ type:'published',isShareable:true },videoLengthSeconds:9,sourceHeight:1080,
        contentUrl:file,contentUrl1080p:file+'&t=1080p',contentUrl720p:file+'&t=720p',
        contentUrl480p:file.replace('clip','other')+'&t=480p',contentPreview240p:file+'&t=240p' };
    const pick=(extra={},src=file,duration=9.073,player=id+'-player')=>{
        const payload='2:'+JSON.stringify({ clip:{ ...clip,...extra } })+'\n';
        return medalClip(page,player,src,duration,['self.__next_f.push('+JSON.stringify([1,payload])+');']);
    };
    assert.deepEqual(links(pick()),[clip.contentUrl1080p,clip.contentUrl720p]);
    assert.deepEqual(links(pick({},'https://cdn.medal.tv/assets/next/video/animated-medal-logo.webm',2)),[]);
    assert.deepEqual(links(pick({},file,2)),[]);
    assert.deepEqual(links(pick({},file,9,'another-player')),[]);
    assert.deepEqual(links(pick({ contentId:'another' })),[]);
    assert.deepEqual(links(pick({ contentShareUrl:'https://elsewhere.example.org/games/test/clips/'+id })),[]);
    for(const flag of [{ privacy:1 },{ requireLogin:true },{ hasAccess:0 },{ drm:true },{ policyRemoved:true }])
        assert.ok(pick(flag).blocked);
});
