import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(name) {
    const result = await build({entryPoints:['src/content/utils/'+name+'.ts'],format:'esm',bundle:true,write:false});
    return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
}
const {formatFilename} = await load('filename');
const {shortcutSelector} = await load('shortcut');
const {getImgOrVideoUrl,smallerVersion,fetchDownload} = await load('media');
const sample = {url:'https://example.invalid/photo.jpg',username:'example',datetime:'2026-06-15T14:30:00',id:'12345',type:'POST',index:2};
const name = (setting_format_filename, params = {}, settings = {}) =>
    formatFilename({...sample,...params},{setting_format_filename,...settings});

test('legacy filenames keep their original index, dates and types',()=>{
    assert.equal(name(undefined),'example-12345_2-20260615_143000');
    assert.equal(name('{id}-{type}',{type:'REEL',index:undefined}),'12345-REEL');
    assert.equal(name('{id}-{datetime}',{datetime:0},{setting_enable_datetime_format:false}),'12345_2-0');
    assert.equal(name('{username}-{datetime}',{},{setting_format_datetime:'YYYY-MM'}),'example-2026-06_2');
});
test('the index tag controls position without duplicating automatic numbering',()=>{
    assert.equal(name('{index}-{id}'),'02-12345');
    assert.equal(name('{type}_{index}_{id}',{index:11}),'POST_11_12345');
    assert.equal(name('{username}-{index}-{id}',{index:undefined}),'example-12345');
    assert.equal(name('{id}_{index}',{},{setting_format_use_indexing:false}),'12345');
    assert.equal(name('{index}-{id}',{index:undefined}),'12345');
    assert.equal(name('{username}',{},{setting_format_use_indexing:false}),'example');
});
test('missing fields and literal replacement characters remain safe',()=>{
    assert.equal(name(undefined,{datetime:'bad date'}),'12345_2');
    assert.equal(name(undefined,{id:undefined,username:undefined}),'photo_2');
    assert.equal(name(undefined,{id:'',url:'',index:undefined}),'media');
    assert.equal(name('{username}-{index}',{username:'$&'},{}),'$&-02');
    assert.equal(name('{type}-{index}',{type:'THRD',username:undefined}),'THRD-02');
});
test('reserved Windows names and path separators do not reach the filesystem',()=>{
    for (const id of ['CON','com1','CON.txt','lpt9','NUL','AUX','PrN']) {
        assert.equal(name('{id}',{id,index:undefined}),'_'+id);
    }
    assert.equal(name('{id}',{id:'a/b:*c?<>|. ',index:undefined}),'a_b__c____');
    assert.equal(name('{id}',{id:'..',index:undefined}),'media');
});
test('long multilingual names retain a distinguishing suffix and valid Unicode',()=>{
    const user = '旅🦉'.repeat(100);
    const first = name('{username}-{id}-{index}',{username:user});
    assert.ok(first.length<=128 && Buffer.byteLength(first)<=230 && first.isWellFormed());
    assert.match(first,/_02$/);
    assert.notEqual(first,name('{username}-{id}-{index}',{username:user,id:'12346'}));
});
test('shortcuts default to off, require matching modifiers and reject repeats',()=>{
    const event = {altKey:true,shiftKey:true,code:'KeyD'};
    const settings = {setting_download_key:'D',setting_zip_key:'Z'};
    assert.equal(shortcutSelector(event,{}),undefined);
    assert.equal(shortcutSelector(event,settings),'.download-btn');
    assert.equal(shortcutSelector({...event,code:'KeyZ'},settings),'.zip-btn');
    for (const change of [{altKey:false},{shiftKey:false},{repeat:true},{ctrlKey:true},{isComposing:true},{defaultPrevented:true}]) {
        assert.equal(shortcutSelector({...event,...change},settings),undefined);
    }
});
const movie = {
    media_type:2,
    image_versions2:{candidates:[{url:'https://example.invalid/poster',width:1000,height:1000}]},
    video_versions:[160,640,320,640].map(width=>({url:'https://example.invalid/'+width,width,height:100}))
};
test('the next resolution stays within the same slide and media type',()=>{
    assert.equal(getImgOrVideoUrl(movie), 'https://example.invalid/640');
    assert.deepEqual(smallerVersion(movie),{url:'https://example.invalid/320',kind:'video'});
    assert.equal(smallerVersion({...movie,video_versions:[]}),undefined);
    assert.equal(smallerVersion({...movie,video_versions:[movie.video_versions[1]]}),undefined);
});
test('one eligible fallback is reported and all file checks still apply',async t=>{
    const calls=[];
    t.mock.method(globalThis,'fetch',async url=>{
        calls.push(url);
        return calls.length%2 ? new Response('',{status:503}) : new Response('movie',{headers:{'content-type':calls.length===2?'video/mp4':'image/jpeg'}});
    });
    const result=await fetchDownload(getImgOrVideoUrl(movie),smallerVersion(movie));
    assert.equal(result.reduced,true);
    assert.equal(await result.file.text(),'movie');
    assert.deepEqual(calls,['https://example.invalid/640','https://example.invalid/320']);
    await assert.rejects(fetchDownload(getImgOrVideoUrl(movie),smallerVersion(movie)),/unexpected format/);
    assert.equal(calls.length,4);
});
test('no fallback on access restrictions, incomplete files, cancellation or disabled setting',async t=>{
    let count=0;
    const statuses=[401,403,429,206,503,503];
    t.mock.method(globalThis,'fetch',async ()=>new Response('x',{status:statuses[count++],headers:{'content-type':'video/mp4'}}));
    for (let i=0;i<6;i++) {
        await assert.rejects(fetchDownload('https://example.invalid/test'+i,i===4?undefined:smallerVersion(movie),i===5?AbortSignal.abort():undefined));
        assert.equal(count,i+1);
    }
});
