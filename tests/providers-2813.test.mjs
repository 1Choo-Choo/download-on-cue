import { loadPlayer, loadProvider } from './helpers/load-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { provider }=await loadProvider('common');
const { kickClip }=await loadProvider('clips');
const { wistiaEmbed }=await loadProvider('embeds');
const { inlineSettings }=await loadPlayer('player-literals');
const { groups }=await loadPlayer('player-formats');
const id='clip_01J8RGZRKHXHXXKJEHGRM932A5',other=id.slice(0,-1)+'B';
const base='https://clips.kick.com/clips/f2/'+id+'/';
const hls=base+'playlist.m3u8';
const page=new URL('https://kick.com/spreen/clips/'+id);
const selection={ src:'blob:https://kick.com/selected',single:true,duration:44.72 };
const data={ id,duration:43,playback_url:hls,thumbnail_url:base+'thumbnail.webp' };
const schema=extra=>JSON.stringify({ '@graph':[{ '@type':'VideoObject',url:page.href,contentUrl:hls,duration:'PT43S',...extra }] });
const packet=value=>'self.__next_f.push('+JSON.stringify([1,value])+')';
const hydration=(...clips)=>packet('e:I["module"]\nf9:'+JSON.stringify(['$','$L13f',null,{
    state:{ mutations:[],queries:clips.map(clip=>({ state:{ data:{ clip } } })) }
}])+'\n');

test('Wistia selects only completed public MP4 deliveries for the current embed',()=>{
    const page=new URL('https://fast.wistia.net/embed/iframe/26sk4lmiix');
    const src='blob:'+page.origin+'/selected';
    const asset={ url:'https://embed-ssl.wistia.com/deliveries/'+'a'.repeat(40)+'.bin',type:'hd_mp4_video',
        public:true,status:2,ext:'mp4',width:1280,height:720,size:14724552 };
    const second={ ...asset,url:asset.url.replace('aaaa','bbbb'),type:'iphone_video',width:640,height:360 };
    const config=extra=>'  W.iframeInit('+JSON.stringify({ hashedId:'26sk4lmiix',type:'Video',status:2,
        protected:false,duration:44.42,assets:[asset,second],...extra })+', {});';
    const read=extra=>wistiaEmbed(page,src,44.5,config(extra));
    assert.deepEqual(read().sources.map(s=>[s.height,s.mime]),[[720,'video/mp4'],[360,'video/mp4']]);
    assert.equal(read({ protected:true }).blocked,true);
    for(const extra of [{ public:false },{ status:1 },{ type:'still_image' },{ drm:true },{ ext:'mp3' },
        { url:asset.url.replace('embed-ssl.','other.') }])
        assert.deepEqual(read({ assets:[{ ...asset,...extra }] }).sources,[]);
    for(const extra of [{ hashedId:'anotherid1' },{ duration:7 }])assert.deepEqual(read(extra).sources,[]);
});

test('Kick public schema and Next.js state both resolve the selected blob to its declared HLS playlist',()=>{
    assert.equal(provider('kick.com'),'kick');
    assert.equal(provider('kick.com.other.example'),undefined);
    const next=hydration({ ...data,id:other,playback_url:hls.replace(id,other) },data);
    for(const scripts of [[schema()],[next],[schema(),next]]) {
        const found=kickClip(page,selection,scripts);
        assert.equal(found.duration,43);
        assert.deepEqual(found.sources.map(f=>[f.url,f.mime]),[[hls,'application/vnd.apple.mpegurl']]);
    }
});

test('Kick keeps an exact player binding, including on pages with several videos',()=>{
    const poster=base+'thumbnail.webp';
    const signed=hls+'?t=public%2Fsample&v=2';
    const scripts=[hydration({ ...data,playback_url:signed })];
    const multi={ ...selection,single:false };
    assert.equal(kickClip(page,{ ...multi,poster },scripts).sources[0].url,signed);
    for(const extra of [multi,{ poster:poster.replace(id,other) },{ duration:3 },{ src:'blob:https://other.example/id' },
        { src:'https://cdn.example.org/preview.mp4' },{ duration:NaN },{ poster:'https://example.org/default.webp' }])
        assert.deepEqual(kickClip(page,{ ...selection,...extra },scripts).sources,[]);
    assert.equal(kickClip(page,{ ...selection,duration:NaN,history:[signed] },scripts).sources[0].url,signed);
    assert.deepEqual(kickClip(page,selection,[...scripts,schema()]).sources,[]);
});

test('Kick rejects unrelated, partial, restricted, and invented source URLs',()=>{
    for(const url of [hls.replace(id,other),hls.replace('clips.','fake.clips.'),hls.replace('clips.','user@clips.'),
        hls.replace('playlist.m3u8','1502.ts'),hls+'?range=0-1',hls.replace('https:','http:')])
        assert.deepEqual(kickClip(page,selection,[schema({ contentUrl:url })]).sources,[]);
    for(const flags of [{ drm:true },{ is_live:true },{ is_private:true },{ isAccessibleForFree:false }])
        assert.equal(kickClip(page,selection,[schema(),hydration({ ...data,...flags })]).blocked,true);
    assert.deepEqual(kickClip(page,selection,[schema({ url:page.href.replace(id,other) })]).sources,[]);
    assert.deepEqual(kickClip(page,selection,[hydration({ id,duration:43 })]).sources,[]);
});

test('Next.js model quality lists stay attached to the active rendition and retain origin filters',()=>{
    const src='https://cdn.example.org/360.mp4',high=src.replace('360','720');
    const options={ src,base:'https://article.example.org/',manifests:[],single:false };
    const rows=[...inlineSettings(hydration({ sources:[src,high,'https://different.example/1080.mp4'] },
        { sources:['https://cdn.example.org/decoy.mp4'] }))];
    assert.equal(rows.length,1);
    assert.deepEqual(groups(rows[0],options).map(f=>f.url),[src,high]);
    const restricted=[...inlineSettings(hydration({ drm:true,sources:[src,high] }))][0];
    assert.deepEqual(groups(restricted,options),[]);
});

test('Next.js packet parser accepts only complete JSON data rows',()=>{
    const model='{"sources":["https://cdn.example.org/video.mp4"]}';
    for(const text of [packet('a:I'+model),packet('a:'+model.slice(0,-1)),packet('a:'+model+';run()'),
        packet('a:'+model)+';run()',packet('a:'+model).replace('[1,','[2,'),packet('a:['+' '.repeat(2097152)+model+']')])
        assert.deepEqual([...inlineSettings(text)],[]);
});
