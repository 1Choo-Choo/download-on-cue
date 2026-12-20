import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import fs from 'node:fs';

const manifest = JSON.parse(fs.readFileSync('src/manifest.firefox.json','utf8'));
const ig = 'https://www.instagram.com/api/graphql', threads = 'https://www.threads.com/graphql/query';
const state = {}, sync = {}, local = {reels:1,threads:2,other:true};
const event = () => ({addListener(fn){this.fire = fn;}});
let filter;
const area = db => ({
    get: async () => structuredClone(db),
    set: async data => Object.assign(db,structuredClone(data)),
    remove: async keys => { for (const key of [keys].flat()) delete db[key]; }
});
const browser = globalThis.browser = {
    runtime: {onInstalled:event(),onMessage:event(),onConnect:event()},
    tabs: {onRemoved:event(),onUpdated:event()},
    permissions: {contains:async ({origins}) => {assert.deepEqual(origins,manifest.host_permissions);return true;}},
    storage: {local:area(local),session:area(state),sync:area(sync),onChanged:event()},
    webRequest: {
        onBeforeRequest:event(),onBeforeSendHeaders:event(),onResponseStarted:event(),
        filterResponseData() {
            return filter={chunks:[],write(b){this.chunks.push(Buffer.from(b));},close(){},disconnect(){}};
        }
    }
};
const result = await build({entryPoints:['src/background/firefox.ts'],bundle:true,write:false,format:'esm'});
await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));

function begin(url, tabId=1, incognito=false) {
    filter = undefined;
    browser.webRequest.onBeforeRequest.fire({url,method:url.includes('reels_media')?'GET':'POST',incognito,tabId});
    return filter;
}
function send(stream, item, prefix='') {
    const b=Buffer.from(prefix+JSON.stringify(item)), mid=Math.floor(b.length/2);
    for(const data of [b.subarray(0,mid),b.subarray(mid)]) stream.ondata({data});
    assert.deepEqual(Buffer.concat(stream.chunks), b);
    stream.onstop();
}
const read = (url=ig,id=1,incognito=false) => browser.runtime.onMessage.fire({
    type:'get_media_cache',data:['threads','reels_edges_data','reels_media','stories_user_ids','highlights_data']
}, {tab:{id,incognito},url});
const reel = code => ({data:{xdt_api__v1__clips__home__connection_v2:{
    edges:[{node:{media:{code,caption:'not retained',user:{username:'person'},video_versions:[{url:'https://example.com/video'}]}}}]
}}});
const toggle = value => browser.storage.onChanged.fire({setting_enable_threads:{newValue:value}},'sync');

test('Instagram-only response filter by default, private browsing excluded and legacy data removed selectively',async () => {
    assert.equal(manifest.incognito,'not_allowed');
    assert.deepEqual(manifest.host_permissions,['https://www.instagram.com/*']);
    assert.deepEqual(manifest.optional_host_permissions,['https://www.threads.com/*']);
    assert.ok(!manifest.permissions.includes('unlimitedStorage'));
    await browser.runtime.onInstalled.fire();
    assert.equal(sync.setting_enable_threads,false);
    assert.deepEqual(local,{other:true});
    sync.setting_enable_threads=true;
    sync.setting_format_filename='custom';
    await browser.runtime.onInstalled.fire();
    assert.equal(sync.setting_enable_threads,true);
    assert.equal(sync.setting_format_filename,'custom');
    toggle(false);
    assert.equal(begin(ig,1,true),undefined);
    assert.equal(await read(ig,1,true),undefined);
});
test('overlapping responses are serialized, scoped by tab and cleaned on close',async () => {
    send(begin(ig),reel('one'));
    send(begin(ig),reel('two'));
    assert.deepEqual((await read()).reels_edges_data.map(([id])=>id),['one','two']);
    assert.ok(!JSON.stringify(state).includes('not retained'));
    assert.deepEqual(await read(ig,2),{});
    browser.tabs.onRemoved.fire(1);
    assert.deepEqual(await read(),{});
});
test('turning Threads off also drops in-flight data without disrupting Instagram',async () => {
    assert.equal(begin(threads),undefined);
    toggle(true);
    const payload={data:{replyPost:{code:'T',user:{username:'person'}}}};
    send(begin(threads),payload);
    send(begin(ig),reel('ig'));
    assert.equal((await read(threads)).threads[0][0],'T');
    const late=begin(threads);
    toggle(false);
    assert.equal(begin(threads),undefined);
    toggle(true);
    send(late,payload);
    assert.deepEqual(await read(threads),{});
    assert.equal((await read()).reels_edges_data.length,1);
    toggle(false);
});
test('story owner mapping and Highlight records survive fragmented responses',async () => {
    send(begin('https://www.instagram.com/ajax/bulk-route-definitions/'),
        {payload:{payloads:{'/stories/example/':{result:{exports:{rootView:{props:{user_id:'45'}}}}}}}},'for (;;);');
    send(begin(ig),{data:{xdt_api__v1__feed__reels_media__connection:{edges:[{node:{id:'highlight:21',items:[{pk:'5'}]}}]}}});
    const saved=await read();
    assert.deepEqual(saved.stories_user_ids,[['example','45']]);
    assert.equal(saved.highlights_data[0][1].items[0].pk,'5');
});
test('cache stays under both limits and stale entries are evicted',async t => {
    const now=Date.now();
    t.mock.method(Date,'now',()=>now);
    const feed='https://www.instagram.com/api/v1/feed/reels_media/?reel_ids=1';
    const fill=size=>send(begin(feed),{reels_media:Array.from({length:225},(_,i)=>({
        id:String(i),items:[{video_versions:[{url:'https://example.com/'+'a'.repeat(size)}]}]
    }))});
    fill(3);
    const list=(await read()).reels_media;
    assert.equal(list.length,200);
    assert.equal(list.at(-1).id,'224');
    fill(18000);
    assert.ok((await read()).reels_media.length<200);
    assert.ok(Buffer.byteLength(JSON.stringify(state.mediaSession))<=3*1024*1024);
    Date.now.mock.mockImplementation(()=>now+601000);
    assert.deepEqual(await read(),{});
    assert.deepEqual(state,{});
    assert.deepEqual(local,{other:true});
});
