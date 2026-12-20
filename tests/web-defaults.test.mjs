import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { setImmediate } from 'node:timers/promises';
import { build } from 'esbuild';

const bundle=async (entry,format)=>(await build({
    entryPoints:['src/'+entry+'.ts'],bundle:true,write:false,format
})).outputFiles[0];
const jobs=await bundle('background/web-video/jobs','esm');
const ui=await bundle('stream/index','iife');
const panelURL='moz-extension://test/stream/index.html';

async function queue(t) {
    const api=await import('data:text/javascript;base64,'+Buffer.from(jobs.contents).toString('base64')+'#'+crypto.randomUUID());
    const prefs={},downloads=[],badges=[];
    let cards,command,disconnect,reads=0;
    const browser={
        runtime:{ id:'test',getURL:()=>panelURL },
        action:{ setBadgeText:({ text })=>badges.push(text) },
        tabs:{ connect:()=>({ onDisconnect:{ addListener(){} },disconnect(){},onMessage:{ addListener:fn=>{
            fn({ chunk:new Blob(['clip']),duration:1,seconds:1 });
            fn({ done:true,ok:true });
        } } }) },
        downloads:{ download:async options=>downloads.push(options) },
        storage:{ sync:{ get:async ()=>{
            reads++;
            if (prefs.fail) throw Error('Storage unavailable');
            return { ...prefs };
        } } }
    };
    globalThis.chrome=globalThis.browser=browser;
    t.after(()=>{delete globalThis.chrome;delete globalThis.browser;});
    const connect=()=>api.connectStream({ name:'video-panel',sender:{ id:'test',url:panelURL+'#sidebar' },
        onMessage:{ addListener:fn=>{command=fn;} },onDisconnect:{ addListener:fn=>{disconnect=fn;} },
        postMessage:list=>{cards=structuredClone(list);} });
    connect();
    return { prefs,downloads,badges,connect,disconnect:()=>disconnect(),command:m=>command(m),
        open:api.openStream,reads:()=>reads,cards:()=>cards,async add(job) {
        await api.openStream(job);
        assert.equal(cards[0].state,'ready',cards[0].status);
        return cards[0];
    } };
}

// Known metadata keeps these job tests offline, even for unknown heights.
function files(...heights) {
    const sources=heights.map((_,n)=>'https://cdn.example.org/item-'+n+'.mp4');
    const metadata=Object.fromEntries(sources.map((src,n)=>[src,{ height:heights[n],bytes:1024+n }]));
    return { title:'Example',sources,metadata,kinds:Object.fromEntries(sources.map(s=>[s,'mp4'])) };
}

test('opening a job reads preferences once, preserves every option and waits for confirmation',async t=>{
    const q=await queue(t);
    const first=await q.add(files(2160,1080,540,360));
    assert.equal(first.initialIndex,0);
    assert.equal(first.ask,false);
    Object.assign(q.prefs,{ setting_web_quality:'720',setting_web_ask:true,setting_web_folder:'Travel' });
    const job=files(2160,1080,540,360);
    const second=await q.add(job);
    assert.deepEqual(second.options,first.options);
    assert.equal(second.initialIndex,2);
    assert.equal(second.ask,true);
    assert.equal(job.folder,'Travel');
    assert.equal(q.cards()[1].ask,false);
    assert.equal(q.cards()[1].initialIndex,0);
    assert.equal(q.reads(),2);
    assert.deepEqual(q.downloads,[]);
    assert.doesNotMatch(JSON.stringify(q.cards()),/Travel|cdn\.example/);
    q.command({ type:'start',id:second.id,index:1,title:'Manual',prompt:false });
    assert.equal(q.downloads[0].url,job.sources[1]);
    assert.equal(q.downloads[0].filename,'Travel/Manual.mp4');
    assert.equal(q.downloads[0].saveAs,undefined);
    assert.equal(q.reads(),2);
});

test('targets choose the highest eligible height, then the next higher one, preserving ties and unknowns',async t=>{
    const q=await queue(t);
    for (const [target,heights,index] of [
        ['best',[2160,1080,720],0],
        ['2160',[4320,2160,720],1],
        ['1440',[2160,1440,1080],1],
        ['1080',[2160,1080,1080,720],1],
        ['720',[1080,710,540],1],
        ['480',[2160,720,540,undefined],2],
        ['360',[undefined,undefined],0],
        ['360',[1080,720,360,240],2]
    ]) {
        q.prefs.setting_web_quality=target;
        const card=await q.add(files(...heights));
        assert.equal(card.initialIndex,index,card.options.join(', '));
        assert.equal(card.options.length,heights.length);
    }
});

test('track pairs use their encoded height even when the provider ranks a different file first',async t=>{
    const q=await queue(t);
    const pairs=[360,1080,720,720,480].map((height,n)=>({
        height,container:'mp4',encoding:n===3?'AV1':'H.264',
        video:{ url:'https://cdn.example.org/video-'+n,bytes:4096 }
    }));
    const job=()=>({ title:'Pairs',youtubeId:'abcdefghijk',sources:[],pairs });
    const first=await q.add(job());
    assert.equal(first.initialIndex,0);
    q.prefs.setting_web_quality='720';
    const second=await q.add(job());
    assert.deepEqual(first.options,second.options);
    assert.equal(second.initialIndex,2);
    assert.match(second.options[2],/720p.*H\.264/);
    assert.match(second.options[3],/720p.*AV1/);
});

test('storage failure leaves the existing first option and Firefox save behavior available',async t=>{
    const q=await queue(t);
    q.prefs.fail=true;
    const job=files(1080,720);
    const card=await q.add(job);
    assert.equal(card.initialIndex,0);
    assert.equal(card.ask,false);
    assert.equal(job.folder,'');
    q.command({ type:'start',id:card.id,index:0,title:'Manual',prompt:true });
    assert.equal(q.downloads[0].saveAs,true);
});

// Render the actual panel script with only its card and port DOM contracts.
function panel(hash) {
    const nodes=new Map(),messages=[];
    const list={ children:[],prepend(node){this.children.unshift(node);nodes.set(node.id,node);} };
    for (const id of ['settings','side','folder','empty']) nodes.set(id,{});
    nodes.set('cards',list);
    function cloneNode() {
        const fields=new Map();
        const select={ options:[],selectedIndex:-1,
            replaceChildren(...options){this.options=options;this.selectedIndex=options.length?0:-1;},
            get value(){return this.options[this.selectedIndex]?.text || '';},
            set value(text){this.selectedIndex=this.options.findIndex(o=>o.text===text);}
        };
        fields.set('select',select);
        fields.set('input',{ value:'' });
        const prompt={};
        fields.set('.prompt',prompt);
        fields.set('.form',{ contains:()=>!prompt.moved });
        fields.set('.record',{ before:label=>{label.moved=true;} });
        return { dataset:{},querySelector(key) {
            if (!fields.has(key)) fields.set(key,{ classList:{ toggle(){} },hasAttribute(){return false;},removeAttribute(){} });
            return fields.get(key);
        } };
    }
    const document={ documentElement:{ classList:{ toggle(){} } },getElementById:id=>nodes.get(id),
        querySelector:()=>({ content:{ firstElementChild:{ cloneNode } } }) };
    let render;
    const port={ onMessage:{ addListener:fn=>{render=fn;} },postMessage:m=>messages.push(structuredClone(m)) };
    runInNewContext(ui.text,{ window:{ addEventListener(){} },document,location:{ hash },
        Option:class { constructor(text){this.text=text;} },
        browser:{ runtime:{ connect:()=>port },tabs:{ query:async()=>[] } } });
    return { render,messages,get:id=>nodes.get(id) };
}

test('panel defaults apply after checking and manual changes survive progress on other cards',()=>{
    const p=panel('#sidebar');
    const card={ id:'test',title:'Example',host:'example.org',state:'ready',status:'Ready',ask:true,
        initialIndex:1,options:['1080p','720p','360p'] };
    p.render([{ ...card,state:'checking',ask:false,initialIndex:0,options:[] }]);
    p.render([card]);
    const node=p.get(card.id);
    const ask=node.querySelector('input[type=checkbox]'),select=node.querySelector('select');
    assert.equal(ask.checked,true);
    assert.equal(select.value,'720p');
    ask.checked=false;
    select.selectedIndex=2;
    select.onchange();
    node.querySelector('input').value='New title';
    for (const ratio of [0,0.25,0.8,1]) p.render([{ ...card,id:'other',state:'running',ratio },card]);
    assert.equal(ask.checked,false);
    assert.equal(select.value,'360p');
    assert.deepEqual(p.messages,[]);
    node.querySelector('.primary').onclick();
    assert.deepEqual(p.messages,[{ type:'start',id:card.id,index:2,title:'New title',prompt:false }]);
    assert.equal(p.get('settings').href,'../popup/index.html?from=sidebar');
    assert.equal(panel('#popup').get('settings').href,'../popup/index.html?from=popup');
});

test('recording-only cards expose the same save prompt and honor edits when saving a WebM',async t=>{
    const q=await queue(t);
    Object.assign(q.prefs,{ setting_web_folder:'Videos',setting_web_ask:true });
    const p=panel('#sidebar');
    for (const override of [false,true]) {
        const card=await q.add({ title:'Recording',sources:[],playback:{ tabId:3,frameId:0,key:'test',duration:1 } });
        assert.equal(card.record,true);
        p.render(q.cards());
        const node=p.get(card.id);
        const ask=node.querySelector('input[type=checkbox]');
        assert.equal(node.querySelector('.form').hidden,true);
        assert.equal(node.querySelector('.prompt').moved,true);
        assert.equal(ask.checked,true);
        if (override) ask.checked=false;
        p.render(q.cards());
        node.querySelector('.record').onclick();
        const message=p.messages.at(-1);
        assert.equal(message.index,-1);
        assert.equal(message.prompt,!override);
        q.command(message);
        await setImmediate();
        assert.equal(q.cards()[0].state,'saved');
        assert.equal(q.downloads.at(-1).filename,'Videos/Recording.webm');
        assert.equal(q.downloads.at(-1).saveAs,override?undefined:true);
    }
});

test('Settings navigation keeps only explicitly edited fields on the same queued card',async t=>{
    const q=await queue(t);
    const p=panel('#sidebar');
    const untouched=await q.add(files(720,360));
    const edited=await q.add(files(1080,720,360));
    p.render(q.cards());
    const node=p.get(edited.id);
    const name=node.querySelector('input'),select=node.querySelector('select'),ask=node.querySelector('input[type=checkbox]');
    name.value='New name';
    name.oninput();
    p.render(q.cards());
    select.selectedIndex=1;
    select.onchange();
    ask.checked=true;
    ask.onchange();
    assert.deepEqual(p.messages,[]);
    p.get('settings').onclick();
    assert.deepEqual(p.messages,[{ type:'draft',id:edited.id,title:name.value,quality:edited.options[1],prompt:true }]);
    q.command(p.messages[0]);
    q.command({ type:'draft',id:edited.id,quality:'unlisted quality' });
    q.disconnect();
    q.prefs.setting_web_quality='360';
    q.connect();
    const back=panel('#sidebar');
    back.render(q.cards());
    const restored=back.get(edited.id);
    assert.equal(restored.querySelector('input').value,name.value);
    assert.equal(restored.querySelector('select').selectedIndex,1);
    assert.equal(restored.querySelector('input[type=checkbox]').checked,true);
    back.get('settings').onclick();
    assert.deepEqual(back.messages,[]);
    assert.deepEqual(q.cards()[1],untouched);
    assert.equal(q.reads(),2);
    assert.deepEqual(q.downloads,[]);
});

test('ready badge is limited to manual sidebar jobs with no open panel and preserves existing priorities',async t=>{
    const q=await queue(t);
    q.disconnect();
    await q.open(files(1080,720));
    assert.deepEqual(q.badges,[]);
    q.prefs.setting_web_sidebar=false;
    await q.open(files(720,360));
    await q.open(files(480,360));
    assert.deepEqual(q.badges,['1','2']);
    q.connect();
    assert.equal(q.badges.at(-1),'');
    q.disconnect();
    assert.equal(q.badges.at(-1),'2');
    await q.open({ title:'Unavailable',sources:[],error:'Unavailable' });
    assert.equal(q.badges.at(-1),'!');
    q.connect();
    const ready=q.cards().find(card=>card.state==='ready');
    q.command({ type:'start',id:ready.id,title:ready.title,index:0 });
    assert.equal(q.badges.at(-1),'1');
    await setImmediate();
    assert.equal(q.badges.at(-1),'!');
});

test('closed queue survives review, expires only hidden cards and keeps the summary anonymous',async t=>{
    const q=await queue(t);
    const reports=[],cleared=[];
    let tick,stopped=false;
    const originalClear=globalThis.clearInterval;
    t.mock.method(Date,'now',()=>time);
    let time=10000;
    globalThis.window={setInterval(cb,ms){tick=cb;assert.equal(ms,10000);return 101;}};
    globalThis.clearInterval=(timer)=>{if(timer===101)stopped=true;else originalClear(timer);};
    t.after(()=>{delete globalThis.window;globalThis.clearInterval=originalClear;});
    browser.storage.session={
        async set(data){reports.push(structuredClone(data.videoTransfers));},
        async remove(name){cleared.push(name);}
    };
    q.prefs.setting_web_sidebar=false;
    q.disconnect();
    await q.open(files(1080,720));
    assert.equal(reports.at(-1).waiting,1);
    assert.equal(reports.at(-1).count,0);
    time+=35000;
    tick();
    q.connect();
    const selected=q.cards()[0];
    assert.equal(selected.state,'ready');
    assert.equal(stopped,true);
    assert.deepEqual(cleared,['videoTransfers']);
    q.disconnect();
    time+=550000;
    tick();
    await q.open(files(480,360));
    assert.equal(reports.at(-1).waiting,2);
    time+=51000;
    tick();
    assert.equal(reports.at(-1).waiting,1);
    q.connect();
    assert.equal(q.cards().length,1);
    assert.notEqual(q.cards()[0].id,selected.id);
    const current=q.cards()[0];
    q.disconnect();
    // Keep a transfer in progress while the previous review deadline passes.
    let complete;
    browser.downloads.download=()=>new Promise(resolve=>{complete=resolve;});
    q.command({type:'start',id:current.id,index:0,title:'Private video title'});
    assert.equal(reports.at(-1).count,1);
    time+=700000;
    tick();
    assert.equal(reports.at(-1).count,1);
    assert.equal(reports.at(-1).waiting,0);
    complete(1);
    await setImmediate();
    q.connect();
    assert.equal(q.cards()[0].state,'saved');
    q.disconnect();
    await q.open(files(360));
    time+=610000;
    tick();
    assert.equal(q.badges.at(-1),'');
    assert.ok(cleared.length>=3);
    assert.doesNotMatch(JSON.stringify(reports),/private|video title|example|https|mp4|preview/i);
    assert.deepEqual(Object.keys(reports.at(-1)).sort(),['count','progress','updated','waiting']);
});
