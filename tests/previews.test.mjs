import {build} from 'esbuild';
import assert from 'node:assert/strict';
import {test} from 'node:test';

const code=await build({entryPoints:['src/background/web-video/jobs.ts'],bundle:true,write:false,format:'esm'});
const url='moz-extension://test/stream/index.html';
async function panelTest(t) {
    const jobs=await import('data:text/javascript;base64,'+Buffer.from(code.outputFiles[0].contents).toString('base64')+'#'+crypto.randomUUID());
    globalThis.browser={runtime:{id:'test',getURL:()=>url}};
    t.after(()=>{delete globalThis.browser;});
    function connect(where) {
        const updates=[];
        const port={name:'video-panel',sender:{id:'test',url:url+where},
            onMessage:{addListener:fn=>{port.receive=fn;}},onDisconnect:{addListener:fn=>{port.close=fn;}},
            postMessage:cards=>updates.push(structuredClone(cards)),disconnect:()=>{port.denied=true;}};
        jobs.connectStream(port);
        return {port,updates};
    }
    return {connect,add:thumbnail=>jobs.openStream({title:'Test',sources:[],error:'No video',thumbnail})};
}

test('a frame is delivered once to each approved panel and removed with the card',async t=>{
    const {connect,add}=await panelTest(t);
    const img='data:image/jpeg;base64,/9j/AAAA';
    const first=connect('#popup');
    await add(img);
    const images=panel=>panel.updates.flat().filter(c=>c.thumbnail).map(c=>c.thumbnail);
    const second=connect('#sidebar');
    assert.deepEqual(images(first),[img]);
    assert.deepEqual(images(second),[img]);
    const [card]=first.updates.at(-1);
    assert.equal(card.state,'failed');
    first.port.receive({type:'remove',id:card.id});
    assert.deepEqual(second.updates.at(-1),[]);
    assert.deepEqual(connect('#popup').updates,[[]]);
});

test('video previews cannot be external URLs, SVGs, oversized data or arbitrary text',async t=>{
    const {connect,add}=await panelTest(t);
    const first=connect('#popup');
    for(const value of ['https://media.example/preview.jpg','data:image/svg+xml;base64,/9j/AAAA',
        'data:image/jpeg;base64,NOTAJPEG','data:image/jpeg;base64,/9j/'+ 'A'.repeat(24576)]) await add(value);
    assert.equal(first.updates.flat().some(c=>c.thumbnail),false);
    const bad=connect('/wrong');
    assert.equal(bad.port.denied,true);
    assert.deepEqual(bad.updates,[]);
});
