import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPlayer } from './helpers/load-source.mjs';

const { siteSources }=await loadPlayer('site-sources');

function fixture(t,href) {
    const page=new URL(href);
    const video={ currentSrc:'blob:'+page.origin+'/current',duration:12,poster:'',closest:()=>null };
    const scripts=[];
    const inline=(textContent,type='application/json')=>({ textContent,getAttribute:key=>key==='type'?type:null });
    const document={
        getElementById:id=>id===video.id ? video : null,
        querySelectorAll:selector=>selector==='video' ? [video] : scripts
    };
    globalThis.location=page;
    globalThis.document=document;
    t.after(()=>{delete globalThis.location;delete globalThis.document;});
    t.mock.method(globalThis,'fetch',()=>assert.fail('Inline discovery must not fetch another page'));
    return { video,scripts,inline };
}

test('the dispatcher recognizes only declared Kick data and keeps the original HLS query',async t=>{
    const id='clip_01J8RGZRKHXHXXKJEHGRM932A5';
    const page='https://kick.com/example/clips/'+id;
    const { video,scripts,inline }=fixture(t,page);
    const url='https://clips.kick.com/clips/ff/'+id+'/playlist.m3u8?original=1%2F2';
    const schema=JSON.stringify({'@type':'VideoObject',url:page,contentUrl:url,duration:'PT12S'});
    scripts.push(inline(schema));
    assert.deepEqual((await siteSources(video)).sources,[]);
    scripts.push(inline(schema,'application/ld+json'));
    const result=await siteSources(video);
    assert.deepEqual(result.sources.map(s=>s.url),[url]);
    assert.equal(result.duration,12);
    video.mediaKeys={};
    assert.equal((await siteSources(video)).blocked,true);
});

test('Pinterest keeps matching script limits even when the page contains unrelated data',async t=>{
    const id='123456789';
    const { video,scripts,inline }=fixture(t,'https://www.pinterest.com/pin/'+id+'/');
    const url='https://v1.pinimg.com/videos/test/'+'a'.repeat(32)+'.mp4';
    const valid=inline(JSON.stringify({ id,videos:{videoUrls:[url]} }));
    const irrelevant=inline('unrelated');
    const other=inline(JSON.stringify({ id:'999999',videos:{videoUrls:[url]} }));
    scripts.push(...Array(110).fill(irrelevant),...Array(99).fill(other),valid);
    assert.deepEqual((await siteSources(video)).sources.map(s=>s.url),[url]);
    scripts.unshift(other);
    assert.deepEqual((await siteSources(video)).sources,[]);
    const oversize=inline(other.textContent.padEnd(2*1024*1024+1));
    scripts.splice(0,scripts.length,oversize,valid);
    assert.deepEqual((await siteSources(video)).sources.map(s=>s.url),[url]);
    const large=inline(other.textContent.padEnd(2*1024*1024));
    scripts.splice(0,scripts.length,large,large,large,valid);
    assert.deepEqual((await siteSources(video)).sources,[]);
});

test('Medal preserves the current player and appends only its published alternate resolutions',async t=>{
    const id='abc12345';
    const page='https://medal.tv/games/example/clips/'+id;
    const { video,scripts,inline }=fixture(t,page);
    const url='https://cdn.medal.tv/source/1234/clip.mp4?given=1';
    Object.assign(video,{ id:id+'-player',currentSrc:url,videoHeight:360,videoWidth:640 });
    const clip={ contentId:id,contentShareUrl:page,privacy:0,hasAccess:true,processed:true,
        state:{type:'published',isShareable:true},videoLengthSeconds:12,sourceHeight:720,contentUrl:url,
        contentUrl720p:url+'&t=720p' };
    const row='q:'+JSON.stringify({clip})+'\n';
    scripts.push(inline('self.__next_f.push('+JSON.stringify([1,row])+');'));
    const result=await siteSources(video);
    assert.deepEqual(result.sources.map(s=>[s.url,s.height]),[[url,360],[clip.contentUrl720p,720]]);
    video.id='preview';
    assert.deepEqual((await siteSources(video)).sources,[]);
});

test('dedicated Instagram and Threads pages never enter generic provider discovery',async t=>{
    const {video}=fixture(t,'https://www.instagram.com/');
    video.closest=()=>assert.fail('A dedicated page must not be inspected by a generic provider');
    for(const host of ['www.instagram.com','www.threads.com','vimeo.com.example.org','www.pinterest.com.invalid']){
        globalThis.location=new URL('https://'+host+'/');
        assert.deepEqual((await siteSources(video)).sources,[]);
    }
});
