import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(entry) {
    const result = await build({ entryPoints: ['src/'+entry+'.ts'], format:'esm', bundle:true, write:false });
    return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
}
const { selectMedia } = await load('content/selection');
const selectVideo = (data,target)=>selectMedia(data,{...target,kind:'video'});
const { registerMediaMenu } = await load('background/video-menu');
const { downloadResource } = await load('content/utils/fn');
const first = { video_versions:[{url:'https://example.invalid/first'}] };
const last = { video_versions:[{url:'https://example.invalid/last'}] };
const photo = { image_versions2:{candidates:[{url:'https://example.invalid/pic'}]} };
const album = { carousel_media:[first,photo,last] };
const target = { index:-1, mounted:0, offset:-1, src:'blob:player' };

test('right-click chooses one matching video by source, mounted position or slide',()=>{
    assert.equal(selectVideo(first,target).item,first);
    assert.equal(selectVideo(album,{...target,src:last.video_versions[0].url}).number,3);
    assert.equal(selectVideo(album,{...target,mounted:3,offset:2}).item,last);
    assert.equal(selectVideo(album,{...target,mounted:2,offset:0,index:2}).item,last);
    assert.equal(selectVideo({carousel_media:[photo,last]},target).number,2);
});
test('ambiguous, incomplete or photo-only selections never default to the first clip',()=>{
    for (const [data,index] of [[photo,-1],[album,-1],[album,1],[album,4],
        [{carousel_media:[photo,last],carousel_media_count:4},-1]]) {
        assert.throws(()=>selectVideo(data,{...target,index}), /identify this media|slide/);
    }
});
test('video action declines a server response containing a cover photo',async()=>{
    const original = globalThis.fetch;
    globalThis.fetch = async()=>new Response('jpeg',{headers:{'Content-Type':'image/jpeg'}});
    try {
        await assert.rejects(downloadResource({url:'https://example.invalid/poster'},'video'),/different file type/);
    } finally { globalThis.fetch = original; }
});
test('native menu gates by site, private window, frame, Threads opt-in and menu lifetime',async()=>{
    const event = ()=>({addListener(fn){this.fire=fn;}});
    const ig='https://www.instagram.com', threads='https://www.threads.com';
    const calls=[], updates=[];
    const items = new Map();
    let finish, enabled=false;
    const menus={onShown:event(),onHidden:event(),onClicked:event(), create(opts){items.set(opts.id,opts);},
        async update(id,opts){updates.push(opts.visible);},async refresh(){}};
    const runtime={onInstalled:event()};
    globalThis.browser={menus,runtime,tabs:{sendMessage(id,m,options){
        calls.push([id,m.type,m.targetId,options.frameId]);
        return m.targetId===9 ? new Promise(resolve=>{finish=resolve;}) : Promise.resolve('video');
    }}};
    registerMediaMenu(ig, threads, ()=>enabled);
    runtime.onInstalled.fire();
    const item=items.get('instagram-downloader');
    assert.equal(item.visible,false);
    const root=items.get('feed-menu');
    assert.equal(root.visible,true);
    for(const menu of [root,items.get('feed-media'),items.get('feed-zip')]) {
        assert.deepEqual(menu.contexts,['all']);
        assert.deepEqual(menu.viewTypes,['tab']);
    }
    assert.ok(root.documentUrlPatterns.includes(ig+'/'));
    assert.ok(root.documentUrlPatterns.includes(ig+'/?*'));
    assert.equal(items.get('feed-media').parentId,root.id);
    assert.equal(items.get('feed-zip').parentId,root.id);
    assert.deepEqual(item.documentUrlPatterns,[ig+'/*',threads+'/*']);
    const tab={id:12}, info={pageUrl:ig+'/reel/E/',targetElementId:2,menuItemId:'save-media'};
    for (const invalid of [{frameId:1},{pageUrl:ig+'.invalid/'},{pageUrl:threads+'/'},{targetElementId:undefined}]) {
        await menus.onShown.fire({...info,...invalid},tab);
    }
    await menus.onShown.fire(info,{...tab,incognito:true});
    assert.equal(calls.length,0);
    const stale=menus.onShown.fire({...info,targetElementId:9},tab);
    menus.onHidden.fire();
    finish(true);
    await stale;
    assert.deepEqual(updates,[]);
    enabled=true;
    await menus.onShown.fire({...info,pageUrl:threads+'/'},tab);
    assert.equal(updates.at(-1),true);
    menus.onClicked.fire(info,tab);
    assert.deepEqual(calls.at(-1),[12,'save-media',2,0]);
    menus.onHidden.fire();
    updates.length=0;
    const frame={contexts:['frame','all'],frameId:72,menuIds:[],menuItemId:'frame-media'};
    const home={id:12,url:ig+'/'};
    assert.equal(items.get('player-frame').visible,false);
    const n=calls.length;
    for(const other of [{...home,incognito:true},{...home,url:ig+'.invalid/'},{...home,url:ig+'/p/A/'}]){
        await menus.onShown.fire(frame,other);
        menus.onClicked.fire(frame,other);
    }
    assert.equal(calls.length,n);
    await menus.onShown.fire(frame,home);
    assert.equal(updates.at(-1),true);
    menus.onClicked.fire(frame,home);
    assert.deepEqual(calls.slice(n),[[12,'frame-probe',72,0],[12,'frame-media',72,0]]);
    menus.onHidden.fire();
    assert.equal(updates.at(-1),false);
    updates.length=0;
    calls.length=0;
    const feed={pageUrl:ig+'/?variant=following',menuItemId:'feed-media',menuIds:[root.id],contexts:['audio','all']};
    globalThis.browser.tabs.sendMessage=async(id,m)=>{
        calls.push([id,m.type,m.targetId]);
        throw new Error('No probe response');
    };
    await menus.onShown.fire(feed,tab);
    menus.onClicked.fire(feed,tab);
    menus.onHidden.fire();
    assert.deepEqual(calls,[[12,'feed-probe',null],[12,'feed-media',null]]);
    assert.deepEqual(updates,[]);
    delete globalThis.browser;
});

test('the early feed script only listens for native context menus',async()=>{
    const {runInNewContext}=await import('node:vm');
    const {outputFiles}=await build({entryPoints:['src/content/feed-events.ts'],bundle:true,write:false});
    const events=[];
    const window={addEventListener(name,callback,options){
        events.push([name,options.capture,options.passive]);
    }};
    runInNewContext(outputFiles[0].text,{browser:{runtime:{}},window});
    assert.deepEqual(events,[['contextmenu',true,true]]);
});

test('stream workaround is version-limited, local to the feed and never changes the video source',async()=>{
    const {runInNewContext}=await import('node:vm');
    const {outputFiles}=await build({entryPoints:['src/content/feed-events.ts'],bundle:true,write:false});
    const src='blob:https://www.instagram.com/1af2e028-9d03-43ce-b3ea-4fef5ab007a0';
    for(const [version,url,route,expected] of [
        ['162.0.1',src,'/',true],['163.0',src,'/following/feed/',true],
        ['164.0a1',src,'/',false],['161.0',src,'/',false],
        ['162.0.1',src,'/reel/B/',false],['162.0.1','https://cdn.example.invalid/video.mp4','/',false],
        ['162.0.1',src.replace('instagram.com','example.invalid'),'/',false],
        ['162.0.1',src+'?x=1','/',false],['162.0.1','','/',false],
    ]){
        const listeners={}, timers=[];
        const runtime={getBrowserInfo:async()=>({version})};
        class Element {closest(){return null;} matches(){return false;}}
        class HTMLVideoElement extends Element {
            currentSrc=url;
            localName='video';
            value=null;
            getAttribute(){return this.value;}
            removeAttribute(){this.value=null;}
            setAttribute(k,v){this.value=v;}
            style={
                getPropertyValue:()=>this.value||'',
                getPropertyPriority:()=>this.value?'important':'',
                setProperty:(k,v)=>{this.value=v;},
            };
        }
        const timeout=fn=>timers.push(fn);
        const window={addEventListener(k,v){listeners[k]=v;},setTimeout:timeout};
        runInNewContext(outputFiles[0].text,{browser:{runtime},window,Element,HTMLVideoElement,
            location:{pathname:route},performance,setTimeout:timeout});
        await new Promise(resolve=>setImmediate(resolve));
        const video=new HTMLVideoElement();
        const click={type:'contextmenu',isTrusted:true,target:video};
        for(const change of [{isTrusted:false},{shiftKey:true},{defaultPrevented:true}]) {
            listeners.contextmenu({...click,...change});
            assert.equal(video.value,null);
        }
        listeners.contextmenu(click);
        assert.equal(video.value,expected?'url("'+url+'")':null);
        while(timers.length) timers.shift()();
        assert.equal(video.value,null);
        assert.equal(video.currentSrc,url);
        if(expected) {
            listeners.contextmenu(click);
            video.value='linear-gradient(red,black)';
            while(timers.length) timers.shift()();
            assert.equal(video.value,'linear-gradient(red,black)');
        }
    }
});
