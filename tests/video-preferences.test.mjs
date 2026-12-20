import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(file) {
    const { outputFiles } = await build({entryPoints:['src/'+file+'.ts'],bundle:true,write:false,format:'esm'});
    return import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'));
}
const { VIDEO_DEFAULTS, VIDEO_KEYS, getVideoPreferences, normalizeVideoPreferences, isVideoFolder } = await load('shared/video-preferences');
const { registerMediaMenu } = await load('background/video-menu');
const { inspectPlayer } = await load('background/web-video/probe');
const { transfer } = await load('stream/transfer');

test('video settings allowlist is independent from Instagram, with safe field-level fallbacks',async t=>{
    const prefs = Object.assign(Object.create({setting_web_sidebar:false}),{
        setting_web_quality:720,setting_web_ask:true,setting_web_previews:'false',
        setting_web_folder:'../',setting_enable_threads:true,surprise:22
    });
    assert.deepEqual(normalizeVideoPreferences(prefs),{...VIDEO_DEFAULTS, setting_web_ask:true});
    const saved = {setting_web_quality:'720',setting_web_folder:'My videos',setting_web_previews:false};
    let keys;
    globalThis.browser={ storage:{sync:{async get(wanted){ keys=wanted; return {...saved,key:123}; }}}};
    t.after(()=>delete globalThis.browser);
    assert.deepEqual(await getVideoPreferences(),{...VIDEO_DEFAULTS,...saved});
    assert.deepEqual(keys,VIDEO_KEYS);
    browser.storage.sync.get=async()=>{throw Error('offline');};
    assert.deepEqual(await getVideoPreferences(),VIDEO_DEFAULTS);
});

test('folder validation permits one ordinary relative directory, including international names',()=>{
    for (const folder of ['', 'Family Movies', 'Viagens – São Paulo', '旅行 🎞', 'a'.repeat(80), 'Video.2', 'auxiliary', 'company']) {
        assert.equal(isVideoFolder(folder), true,folder);
    }
    for (const folder of [null,[],32,{},'a'.repeat(81),'..','.hidden','./x','%2E%2E','a%2Fb','%5c','C:','/tmp','a\\b','x/../c',
        'CON','con.txt','NUL .bin','aux','com1','LPT²','COM0.foo','CONOUT$','a|b','a*b','a<b','a?b','a:b','a"b',
        'leading.','\u202ereversed','\n','\ud800',' control',' space ','a\u0000b',' '] ) {
        assert.equal(isVideoFolder(folder),false,String(folder));
    }
});

test('relative folder is checked again in both direct and blob saves with save-as overrides',async t=>{
    const calls=[];
    globalThis.browser={ downloads:{async download(opts){ calls.push(opts);return 1; }}};
    t.after(()=>delete globalThis.browser);
    for (const [folder,source,ask] of [
        ['São Paulo',{direct:'https://example.invalid/file.mp4',ext:'mp4'},false],
        ['Clips',{blob:new Blob(['ok']),ext:'webm'},true],
        ['..\\escape',{direct:'https://example.invalid/file.mp4',ext:'mp4'},false]
    ]) await transfer({folder},source,new AbortController().signal,()=>{},'../My:movie',ask);
    assert.deepEqual(calls.map(c=>[c.filename,c.saveAs,c.conflictAction]),[
        ['São Paulo/My movie.mp4',undefined,'uniquify'],['Clips/My movie.webm',true,'uniquify'],['My movie.mp4',undefined,'uniquify']
    ]);
});

test('sync changes beat pending reads, respect key removal and update the next native menu gesture',async t=>{
    const event=()=>({addListener(cb){this.emit=cb;}});
    const menus={onShown:event(),onHidden:event(),onClicked:event()};
    const onChanged=event(),calls=[];
    let initial;
    globalThis.browser={menus,runtime:{onInstalled:event()},storage:{
        sync:{get:()=>new Promise(resolve=>{initial=resolve;})},onChanged
    },sidebarAction:{async open(){calls.push('open');}},scripting:{executeScript({args}){
        calls.push(args[3]);return new Promise(()=>{});
    }}};
    t.after(()=>delete globalThis.browser);
    registerMediaMenu('https://www.instagram.com','https://www.threads.com',()=>false);
    const click=id=>menus.onClicked.emit({menuItemId:'web-download-video',targetElementId:id,
        pageUrl:'https://site.invalid/film',mediaType:'video'}, {id:1,url:'https://site.invalid/film'});
    onChanged.emit({setting_web_sidebar:{newValue:false}},'sync');
    initial({setting_web_sidebar:true,setting_web_previews:false});
    await new Promise(resolve=>setImmediate(resolve));
    click(1);
    assert.deepEqual(calls,[false]);
    onChanged.emit({setting_web_sidebar:{newValue:true}},'local');
    onChanged.emit({setting_web_previews:{newValue:true}},'sync');
    click(2);
    assert.deepEqual(calls,[false,true]);
    onChanged.emit({setting_web_sidebar:{oldValue:false},setting_web_previews:{newValue:'off'}},'sync');
    click(3);
    assert.deepEqual(calls,[false,true,true,'open']);
});

test('disabling previews prevents canvas access in the injected player probe',async t=>{
    const page=new URL('https://site.invalid/watch');
    let canvases=0;
    const image='data:image/jpeg;base64,/9j/AAAA';
    const video={readyState:4,isConnected:true,currentSrc:'https://site.invalid/film.mp4',videoWidth:320,videoHeight:240,
        duration:3,closest(){return null;}};
    Object.assign(globalThis,{
        location:page,resolveWebVideo:()=>({video,src:video.currentSrc}),regional:()=>({pairs:[{}]}),
        document:{querySelectorAll:()=>[video],createElement(){canvases++;
            return {getContext:()=>({drawImage(){}}),toDataURL:()=>image};}}
    });
    t.after(()=>{for(const k of ['location','document','resolveWebVideo','regional']) delete globalThis[k];});
    assert.equal((await inspectPlayer(4,video.currentSrc,page.href,false)).thumbnail,undefined);
    assert.equal(canvases,0);
    assert.equal((await inspectPlayer(4,video.currentSrc,page.href,true)).thumbnail,image);
    assert.equal(canvases,1);
});
