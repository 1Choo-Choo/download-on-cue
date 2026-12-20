import {build} from 'esbuild';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

async function bundle(module) {
    return (await build({entryPoints:['src/'+module+'.ts'],bundle:true,write:false,format:'esm'})).outputFiles[0].text;
}
const load=async name=>import('data:text/javascript;base64,'+Buffer.from(await bundle(name)).toString('base64'));
const {prepareOptions}=await load('background/web-video/options');
const {inspectPlayer}=await load('background/web-video/probe');
const events=await bundle('content/web-events');
const mp4=fs.readFileSync('tests/web/large240.mp4');
const webm=fs.readFileSync('tests/web/sample.webm');
const first='https://media.example.com/selected.mp4';
const second='https://media.example.com/alternate.mp4';
const blankSignal=new AbortController().signal;
function job(files) {
    return {title:'Test',sources:files,metadata:{[first]:{bytes:80000,height:120}},
        kinds:Object.fromEntries(files.map(u=>[u,u.endsWith('.mp4')?'mp4':'webm']))};
}

test('the prefix of an alternate MP4 or WebM supplies dimensions without a full download',async t=>{
    const calls=[];
    const third='https://media.example.com/other.webm';
    const fourth='https://media.example.com/last.mp4';
    t.mock.method(globalThis,'fetch',async(url,init)=>{
        const headers={'content-length':'80000'};
        if(init.method==='HEAD')return new Response(null,{headers});
        assert.equal(init.credentials,'omit');
        assert.equal(init.redirect,'error');
        assert.equal(init.headers.Range,'bytes=0-65535');
        calls.push(url);
        const data=new Uint8Array(65536);
        data.set(url===second?mp4:webm);
        return new Response(data,{status:206,headers:{'content-range':'bytes 0-65535/80000'}});
    });
    const options=await prepareOptions(job([first,second,third,fourth]),blankSignal);
    assert.deepEqual(calls.sort(),[second,third].sort());
    const height=url=>options.find(o=>o.value.direct===url).height;
    assert.equal(height(first),120);
    assert.equal(height(second),240);
    assert.equal(height(third),120);
    assert.equal(height(fourth),undefined);
});

test('a bad prefix never turns into a misleading quality label or hides the direct file',async t=>{
    const data=new Uint8Array(65536);
    data.set(mp4);
    let send;
    t.mock.method(globalThis,'fetch',async (url,init)=>init.method==='HEAD'?
        new Response(null,{headers:{'Content-Length':'80000'}}):send());
    for(const response of [
        ()=>new Response(data,{status:200}),
        ()=>new Response(data,{status:206,headers:{'Content-Range':'bytes 0-65535/90000'}}),
        ()=>new Response(data,{status:206,headers:{'Content-Range':'bytes 0-65535/80000','Content-Type':'text/html'}}),
        ()=>new Response(data.slice(0,52),{status:206,headers:{'Content-Range':'bytes 0-65535/80000'}}),
        ()=>{throw Error('no range support');}
    ]) {
        send=response;
        const list=await prepareOptions(job([first,second]),blankSignal);
        assert.equal(list.length,2);
        assert.equal(list.find(o=>o.value.direct===second).height,undefined);
    }
});

test('trailing MP4 metadata corrects an overstated Medal label and suppresses identical renditions',async t=>{
    const pos=mp4.indexOf('moov')-4;
    const ftyp=mp4.subarray(0,mp4.readUInt32BE(0));
    const mdat=Buffer.alloc(70000);
    mdat.writeUInt32BE(mdat.length,0);
    mdat.write('mdat',4);
    const data=Buffer.concat([ftyp,mdat,mp4.subarray(pos,pos+mp4.readUInt32BE(pos))]);
    const active='https://cdn.medal.tv/public.mp4';
    const alt=active+'?t=1080p';
    const request={...job([active,alt]),host:'medal.tv',catalog:true,details:{width:160,height:120},
        metadata:{[active]:{bytes:data.length,width:160,height:120},[alt]:{bytes:data.length,height:1080}},
        kinds:{[active]:'mp4',[alt]:'mp4'}};
    const ranges=[];
    t.mock.method(globalThis,'fetch',async(url,init)=>{
        const [a,b]=init.headers.Range.slice(6).split('-').map(Number);
        ranges.push([url,a,b]);
        return new Response(data.subarray(a,b+1),{status:206,headers:{'Content-Range':'bytes '+a+'-'+b+'/'+data.length}});
    });
    const choices=await prepareOptions(request,blankSignal);
    assert.deepEqual(ranges,[[alt,0,65535],[alt,ftyp.length+mdat.length,data.length-1]]);
    assert.deepEqual(choices.map(o=>o.height),[240,120]);
    Object.assign(request.details,{width:320,height:240});
    Object.assign(request.metadata[active],request.details);
    assert.deepEqual((await prepareOptions(request,blankSignal)).map(o=>o.value.direct),[active]);
    data.write('junk',ftyp.length+mdat.length+4);
    Object.assign(request.details,{width:160,height:120});
    Object.assign(request.metadata[active],request.details);
    assert.deepEqual((await prepareOptions(request,blankSignal)).map(o=>o.value.direct),[active]);
});

function gesture({src=first,keys=null}={}) {
    class Element {}
    class Video extends Element {querySelectorAll(){return [];} }
    const v=Object.assign(new Video(),{isConnected:true,currentSrc:src,videoWidth:320,videoHeight:180,duration:3,mediaKeys:keys});
    const page={hostname:'player.example.com',protocol:'https:',href:'https://player.example.com/watch'};
    const listeners={};
    let receive,target=v;
    const browser={menus:{getTargetElement(){return target;}},runtime:{id:'test',onMessage:{addListener(fn){receive=fn;}}}};
    const world=vm.createContext({browser,window:{addEventListener(k,f){listeners[k]=f;},setTimeout(){return 1;}},
        navigator:{userAgent:'Firefox/164.0'},location:page,Element,HTMLVideoElement:Video,clearTimeout(){}});
    vm.runInContext(events,world);
    const click=(isTrusted=true)=>listeners.contextmenu({isTrusted,target:v,composedPath:()=>[v],stopImmediatePropagation(){}});
    const probe=id=>receive({type:'web-player-probe',targetId:id},{id:'test'});
    const detach=()=>{target=null;v.isConnected=false;};
    return {world,page,v,click,probe,detach,browser};
}

test('a detached overlay can only resolve the exact trusted target from the same page',async()=>{
    const {world,page,click,probe,detach}=gesture();
    click(false);
    assert.equal(await probe(37),false);
    click();
    assert.equal(await probe(37),true);
    detach();
    assert.equal(world.resolveWebVideo(null,37).src,first);
    assert.equal(world.resolveWebVideo(null,38),undefined);
    page.href+='/new';
    assert.equal(world.resolveWebVideo(null,37),undefined);
    for(const config of [{src:'blob:https://player.example.com/stream'},{keys:{}},{src:'https://media.example.com/chunk.m4s'}]) {
        const g=gesture(config);
        g.click();
        assert.equal(g.world.resolveWebVideo(g.v,1).dimensions,undefined);
    }
});

test('native file selection survives sidebar reflow without accepting a replacement source',async t=>{
    const g=gesture();
    g.click();g.detach();
    Object.assign(globalThis,{document:{querySelectorAll:()=>[]},location:g.page,browser:g.browser,HTMLVideoElement:g.world.HTMLVideoElement,resolveWebVideo:g.world.resolveWebVideo});
    t.after(()=>{for(const n of ['document','location','browser','HTMLVideoElement','resolveWebVideo'])delete globalThis[n];});
    const saved=await inspectPlayer(43,first,g.page.href);
    assert.equal(saved.src,first);
    assert.equal(saved.details.height,180);
    assert.ok((await inspectPlayer(43,second,g.page.href)).error);
    g.v.mediaKeys={};
    assert.ok((await inspectPlayer(43,first,g.page.href)).error);
});
