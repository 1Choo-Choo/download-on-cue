import {build} from 'esbuild';
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const entries=[
    'stream/transfer','background/web-video/player-response','background/web-video/options','content/web-video/providers/regional',
    'shared/published-sources','content/web-video/providers/tiktok'
];
const bundle=await build({stdin:{contents:entries.map(f=>"export * from './src/"+f+"';").join('\n'),
    resolveDir:process.cwd()},bundle:true,write:false,format:'esm'});
const {directHeaders,newsVersion,playerRoute,playerJson,publishedChoices,bildFile,prepareOptions,tiktok,observePlayerData}=
    await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const page=new URL('https://www.bbc.com/news/articles/c12345678');
const editorial={versionId:'p1234567',types:['Editorial'],duration:69};
const news=(clips,slug=page.pathname)=>({props:{pageProps:{page:{[slug]:{contents:clips.map(item=>({type:'video',model:{
    blocks:[{type:'media',model:{format:'video',subType:'clip',versions:[item]}}]
}}))}}}}});
test('BBC news identifies only the current article’s unique editorial clip',()=>{
    assert.equal(newsVersion(page,news([editorial],'@"news","articles","c12345678",')),editorial.versionId);
    for(const value of [news([]),news([editorial,editorial]),news([editorial],'/news/articles/other'),
        ...[{duration:0},{drm:true},{live:true},{isPreview:true},{types:['Trailer']},{versionId:'bad'}].map(e=>news([{...editorial,...e}]))])
        assert.equal(newsVersion(page,value),undefined);
    for(const p of ['https://bbc.com.example.org/news/articles/c12345678','https://www.bbc.co.uk/news/live/c12345678'])
        assert.equal(newsVersion(new URL(p),news([editorial])),undefined);
});

const feed='https://weibo.com/home',route='https://weibo.com/ajax/statuses/show?id=11111';
const mk=(id,heights=[360,720])=>({idstr:id,page_info:{media_info:{duration:20,
    playback_list:heights.map(height=>({play_info:{height,url:'https://video.weibocdn.com/'+id+'/'+height+'.mp4'}}))}}});
const data=JSON.stringify({items:[mk('11111'),mk('22222')]});
const chosen={src:'blob:'+feed.replace('/home','')+'/clip',id:'22222',poster:'',seen:[],single:false,seconds:20};
const select=(r,sel={})=>publishedChoices(new URL(feed),{...chosen,...sel},[],playerJson('weibo',JSON.stringify(r)));
test('Player responses require specific paths, HTTPS and the same provider',()=>{
    assert.equal(playerRoute(route,feed),'weibo');
    assert.equal(playerRoute('https://api.vk.com/method/video.get','https://vk.ru/feed'),'vk');
    for(const [url,p] of [[route,'https://other.example/'],[route,'http://weibo.com'],
        ['https://weibo.com.evil.example/ajax/statuses/show',feed],['https://weibo.com/ajax/statuses/showExtra',feed],
        ['https://weibo.com/ajax/account/settings',feed],['https://rutube.ru/api/play/options/'+'a'.repeat(32)+'/?p=private','https://rutube.ru/'],
        ['https://example.org@weibo.com/ajax/statuses/show',feed],['invalid',feed]])
        assert.equal(playerRoute(url,p),undefined);
});
test('A fresh response may add renditions without crossing feed items',()=>{
    const list=select({items:[mk('11111'),mk('22222',[360]),mk('22222')]});
    assert.deepEqual(list.map(s=>s.height),[720,360]);
    assert.ok(list.every(s=>s.url.includes('/22222/')));
    assert.deepEqual(select({items:[mk('22222',[360]),mk('22222',[720])]}),[]);
    assert.deepEqual(select({items:[mk('11111')]}),[]);
    assert.deepEqual(select({items:[mk('22222')]},{seconds:400}),[]);
    assert.deepEqual(select({items:[mk('22222')]},{id:undefined}),[]);
    assert.deepEqual(select({items:[mk('22222')]},{src:'https://video.weibocdn.com/22222/360.mp4'}).map(s=>s.height),[720,360]);
    assert.deepEqual(select({items:[mk('22222')]},{src:'https://video.weibocdn.com/22222/360.mp4',id:'11111'}),[]);
});
test('Player response parser rejects protected and unrelated content or executable wrappers',()=>{
    for(const extra of [{drm:true},{is_live:true},{is_paid:true},{private:true},{isAdvert:true,is_ad:true},{isPreview:true}])
        assert.deepEqual(playerJson('weibo',JSON.stringify({...mk('11111'),...extra})),[]);
    for(const raw of ['{bad','handler('+data+')','x'.repeat(2097153),JSON.stringify({ads:[mk('11111')]})])
        assert.deepEqual(playerJson('weibo',raw),[]);
    const r=mk('33333');
    r.page_info.media_info.playback_list[0].play_info.url='https://local.example/360.mp4';
    r.page_info.media_info.playback_list[1].play_info.url='https://video.weibocdn.com/v.mp4?range=0-1000';
    assert.deepEqual(playerJson('weibo',JSON.stringify(r)),[]);
    assert.deepEqual(playerJson('qq',JSON.stringify({vinfo:JSON.stringify({vl:{vi:[{drm_type:1,ul:{ui:[{url:'https://qa.qq.com/v.mp4'}]}}]}})})),[]);
});

test('Response tap passes through the original bytes and sends only media descriptors to the issuing frame',t=>{
    const original=globalThis.browser;
    t.after(()=>{if(original)globalThis.browser=original;else delete globalThis.browser;});
    let opens=0,closed=false,disconnected=false;
    const packets=[],chunks=[];
    const filter={write:value=>chunks.push(new Uint8Array(value)),close:()=>{closed=true;},disconnect:()=>{disconnected=true;}};
    globalThis.browser={webRequest:{filterResponseData:()=>{opens++;return filter;}},
        tabs:{sendMessage:async(...args)=>{packets.push(args);}}};
    const request={tabId:42,frameId:4,url:route,documentUrl:feed,requestId:'id',method:'GET'};
    for(const override of [{incognito:true},{frameId:-1},{tabId:-1},{method:'OPTIONS'},{documentUrl:'https://other.org'},{url:route.replace('show','private')}])
        observePlayerData({...request,...override});
    assert.equal(opens,0);
    observePlayerData(request);
    const body=Buffer.from(JSON.stringify({author:'example name',comment:'sample text',data:JSON.parse(data)}));
    for(const part of [body.subarray(0,25),body.subarray(25)])filter.ondata({data:Uint8Array.from(part).buffer});
    filter.onstop();
    assert.equal(closed,true);
    assert.deepEqual(Buffer.concat(chunks),body);
    assert.equal(packets.length,1);
    assert.deepEqual(packets[0][2],{frameId:4});
    assert.equal(packets[0][0],42);
    assert.equal(packets[0][1].groups.length,2);
    assert.doesNotMatch(JSON.stringify(packets),/example name|sample text|statuses\/show|author|comment|play_info/);
    observePlayerData(request);
    filter.ondata({data:new ArrayBuffer(2097153)});
    assert.ok(disconnected);
    assert.equal(packets.length,1);
});

test('BILD measures only the published file, omits credentials and keeps the original delivery URL',async t=>{
    const original=globalThis.fetch;
    t.after(()=>{globalThis.fetch=original;});
    const src='https://hds.ak.token.bild.de/'+'a'.repeat(24)+',delivery=pmd';
    let ref='https://bild.cdn.content-discovery.video/media/file-v720p.mp4',hits=0;
    globalThis.fetch=async(u,settings)=>{
        hits++;
        assert.equal(u,src);
        assert.equal(settings.method,'HEAD');
        assert.equal(settings.credentials,'omit');
        assert.equal(settings.referrerPolicy,'no-referrer');
        return {status:200,url:ref,headers:new Headers({'content-type':'video/mp4','content-length':'17725528'})};
    };
    const signal=new AbortController().signal;
    const [choice]=await prepareOptions({host:'www.bild.de',sources:[src],kinds:{[src]:'mp4'}},signal);
    assert.equal(choice.label,'720p · MP4 · 16.9 MiB');
    assert.equal(choice.value.direct,src);
    assert.equal(await bildFile(src+'?url=x',signal),undefined);
    assert.equal(hits,1);
    ref=ref.replace('.video/','.video.other.org/');
    assert.equal(await bildFile(src,signal),undefined);
});

test('TikTok resolves incomplete quality labels from the file header and nested playback fields',async t=>{
    const original=globalThis.fetch;
    t.after(()=>{globalThis.fetch=original;});
    const url='https://v.tiktokcdn.com/t/clip.mp4';
    const bytes=Buffer.concat([fs.readFileSync(new URL('./web/large240.mp4',import.meta.url)),Buffer.alloc(65536)]);
    globalThis.fetch=async(u,opts)=>{
        assert.equal(opts.headers.Range,'bytes=0-65535');
        assert.equal(opts.credentials,'omit');
        return new Response(bytes.subarray(0,65536),{status:206,headers:{'content-type':'video/mp4','content-range':'bytes 0-65535/'+bytes.length}});
    };
    const [choice]=await prepareOptions({host:'www.tiktok.com',sources:[url],kinds:{[url]:'mp4'},
        metadata:{[url]:{bytes:bytes.length}}},new AbortController().signal);
    assert.equal(choice.height,240);
    const entry=tiktok({id:'111111',video:{play_addr:{url_list:[url],width:720,height:1280,data_size:500001}}},'111111');
    assert.deepEqual(entry.sources.map(f=>[f.width,f.height,f.bytes]),[[720,1280,500001]]);
});

test('Weibo supplies only its real origin on a direct Weibo media request',()=>{
    assert.deepEqual(directHeaders('weibo.com','https://f.us.sinaimg.cn/file.mp4'),[{name:'Referer',value:'https://weibo.com/'}]);
    for(const url of ['http://f.us.sinaimg.cn/a','https://f.video.weibocdn.com.example/a','https://example.com/',
        'https://user@f.video.weibocdn.com/a','https://f.video.weibocdn.com:8443/a','invalid'])
        assert.equal(directHeaders('weibo.com',url),undefined);
    assert.equal(directHeaders('weibo.com.other','https://f.video.weibocdn.com/file.mp4'),undefined);
    assert.equal(directHeaders('www.instagram.com','https://f.video.weibocdn.com/file.mp4'),undefined);
});
test('QQ observed proxy route and private Rutube exclusions',()=>{
    assert.equal(playerRoute('https://vd6.l.qq.com/vinfo_proxy','https://v.qq.com/x/page/12345678901.html'),'qq');
    const id='a'.repeat(32),data={id,video_balancer:{m3u8:'https://qa.rutube.ru/index.m3u8'}};
    assert.deepEqual(playerJson('rutube',JSON.stringify({...data,live_streams:[{}]})),[]);
    const u=new URL('https://rutube.ru/video/'+id+'/?p=private');
    assert.deepEqual(publishedChoices(u,{...chosen,id,src:'blob:'+u.origin+'/x'},[data]),[]);
});
