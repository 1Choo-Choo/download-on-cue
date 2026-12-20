import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(entry) {
    const result = await build({entryPoints:['src/'+entry+'.ts'],format:'esm',bundle:true,write:false});
    return import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
}
const { encodeSettings, decodeSettings, keys } = await load('popup/backup');
const { queueArchive, sizeLabel } = await load('content/utils/zip');
const { threadCode } = await load('content/threads/post');
const { selectMedia } = await load('content/selection');

test('portable settings exclude Threads grants and cache data',()=>{
    const text=encodeSettings({setting_enable_threads:true,setting_include_caption:false,mediaSession:['private'],
        setting_format_filename:'{username}-{index}',setting_download_key:'K'});
    assert.doesNotMatch(text,/private|threads|mediaSession/);
    const restored=decodeSettings(text);
    assert.equal(Object.keys(restored).length,keys.length);
    assert.equal(restored.setting_include_caption,false);
    assert.equal(restored.setting_download_key,'K');
    assert.equal(restored.setting_format_filename,'{username}-{index}');
    assert.equal(encodeSettings(restored),text);
});
test('invalid or unsafe imports are rejected before storage',()=>{
    const sample=JSON.parse(encodeSettings({}));
    for(const change of [{setting_zip_key:'X',setting_download_key:'X'},{setting_download_key:'1'},
        {setting_format_filename:'\n'},{setting_format_datetime:'x'.repeat(513)},{setting_enable_threads:true},
        {setting_show_zip_download_icon:'true'},{setting_format_use_indexing:undefined},{extra:42}]) {
        assert.throws(()=>decodeSettings(JSON.stringify({...sample,settings:{...sample.settings,...change}})));
    }
    for(const bad of ['[]','{','false','{}',' '.repeat(17000)]) assert.throws(()=>decodeSettings(bad));
});
test('ZIP queue releases after failures and lets a waiting cancellation finish immediately',async()=>{
    const controller=new AbortController();
    const progress={signal:new AbortController().signal,update(){}};
    const order=[];
    let finish;
    const first=queueArchive(progress,()=>new Promise(resolve=>{order.push('first');finish=resolve;}));
    const cancelled=queueArchive({...progress,signal:controller.signal},async()=>{order.push('cancelled');});
    const third=queueArchive(progress,async()=>{order.push('third'); throw Error('disconnect');});
    controller.abort();
    await assert.rejects(cancelled);
    assert.deepEqual(order,['first']);
    finish(false);
    await first;
    await assert.rejects(third,/disconnect/);
    await queueArchive(progress,async()=>{order.push('fourth');return false;});
    assert.deepEqual(order,['first','third','fourth']);
    assert.deepEqual([22,1536,33554432].map(sizeLabel),['22 B','1.5 KiB','32.0 MiB']);
});
test('Threads keys keep hyphens and exclude query strings',()=>{
    assert.equal(threadCode(new URL('https://www.threads.com/@u.ser/post/A-__B/?a=b').pathname),'A-__B');
    assert.equal(threadCode('/@u/profile/'),undefined);
});
test('the clicked picture wins in a multi-photo carousel and ambiguous slides stop',()=>{
    const image=url=>({image_versions2:{candidates:[{url:'https://example.invalid/'+url}]}});
    const album={carousel_media:[image('1'),image('2')]};
    const target={src:'https://example.invalid/2',index:0,kind:'image',mounted:0,offset:-1};
    assert.equal(selectMedia(album,target).number,2);
    assert.throws(()=>selectMedia(album,{...target,src:'',index:-1}));
    assert.throws(()=>selectMedia(album,{...target,kind:'video'}));
});
