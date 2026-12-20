import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const load = async file => {
    const result = await build({entryPoints:[file],format:'esm',bundle:true,write:false});
    return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
};
const {PageStyles} = await load('src/content/utils/styles.ts');
const {fetchMedia} = await load('src/content/utils/media.ts');
const {connectArchive} = await load('src/background/archive.ts');

function element() {
    const values = new Map();
    return {isConnected:true,style:{
        getPropertyValue:key=>values.get(key)?.value ?? '',
        getPropertyPriority:key=>values.get(key)?.priority ?? '',
        setProperty:(key,value,priority='')=>values.set(key,{value,priority})
    }};
}

test('restores original values and priorities and leaves newer edits alone',()=>{
    const styles=new PageStyles();
    const el=element();
    el.style.setProperty('display','flex','important');
    styles.set(el,'display','none');
    styles.set(el,'clip-path','inset(4px)');
    el.style.setProperty('clip-path','inset(8px)');
    styles.clear();
    assert.equal(el.style.getPropertyValue('display'),'flex');
    assert.equal(el.style.getPropertyPriority('display'),'important');
    assert.equal(el.style.getPropertyValue('clip-path'),'inset(8px)');
});

test('releases detached feed items without changing the active player',()=>{
    const styles=new PageStyles(), a=element(), b=element();
    styles.set(a,'pointer-events','none');
    styles.set(b,'pointer-events','none');
    a.isConnected=false;
    styles.clear(true);
    assert.equal(a.style.getPropertyValue('pointer-events'),'');
    assert.equal(b.style.getPropertyValue('pointer-events'),'none');
    styles.clear();
    assert.equal(b.style.getPropertyValue('pointer-events'),'');
});

test('ZIP cancellation interrupts the media transfer without another fetch',async t=>{
    const controller=new AbortController();
    const mock=t.mock.method(globalThis,'fetch',async (url,{signal})=>new Promise((resolve,reject)=>{
        signal.addEventListener('abort',()=>reject(signal.reason));
    }));
    const transfer=fetchMedia('https://cdn.example.invalid/file',controller.signal);
    controller.abort();
    await assert.rejects(transfer,{name:'AbortError'});
    assert.equal(mock.mock.callCount(),1);
});

test('archive ports require a normal Instagram tab',()=>{
    for (const sender of [undefined,{tab:{incognito:true},url:'https://www.instagram.com/'},
        {tab:{},url:'https://www.threads.com/'},{url:'https://www.instagram.com/'}]) {
        let closed=false;
        connectArchive({name:'zip',sender,disconnect(){closed=true;}});
        assert.equal(closed,true);
    }
});
