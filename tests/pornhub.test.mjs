import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';

const entries=['content/web-video/providers/pornhub','content/web-video/providers/player-catalog','shared/ph-media','background/web-video/options'];
const bundle=await build({stdin:{contents:entries.map(path=>"export * from './src/"+path+"';").join('\n'),
    resolveDir:process.cwd()},bundle:true,write:false,format:'esm'});
const {phGroup,phSettings,phSelection,phClipId,phPlaylist,catalogSources,prepareOptions}=
    await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const page=new URL('https://www.pornhub.com/view_video.php?viewkey=example');
const origin='https://fixture.phncdn.com';
const signed='/fixture_opaque-value=,1700000000';
const row=(quality,id='973',prefix='')=>({quality,format:'hls',
    videoUrl:origin+prefix+'/hls/ab123/videos/202612/20/'+id+'/'+quality+'P_demo.mp4/master.m3u8?v=a%2Bb&y=1'});
const target={id:'903000088',key:'example',slot:'77',main:true};
const embed=(list,slot='77')=>'var flashvars_'+slot+' = '+JSON.stringify({mediaDefinitions:list})+';';
const options=async selection=>selection?catalogSources(page,selection.id,[],selection.rows):[];

test('the page ID, player instance and CDN directory can all differ',async()=>{
    const items=[row(1080),row(240),row(480),row(720)];
    const other=row(2160,'1973');
    const groups=phSettings(embed([other],'78')+embed(items).replaceAll('/','\\/'));
    const result=await options(phSelection(page,target,groups,[other.videoUrl,items[1].videoUrl]));
    assert.deepEqual(result.map(v=>v.height),[1080,720,480,240]);
    assert.deepEqual(result.map(v=>v.url),[items[0],items[3],items[2],items[1]].map(r=>r.videoUrl));
});
test('a path token is preserved end-to-end and only the media directory identifies the video',async()=>{
    const media=row(720,'973',signed);
    assert.equal(phClipId(new URL(media.videoUrl)),'973');
    assert.ok(phPlaylist(media.videoUrl));
    const result=await options(phSelection(page,target,phSettings(embed([media])),[]));
    assert.equal(result[0].url,media.videoUrl);
    assert.equal((await catalogSources(page,'202612',[],[media])).length,0);
    for(const wrong of [origin+'.invalid',origin+':8877','http://fixture.phncdn.com','https://a@fixture.phncdn.com',
        origin+'/arbitrary',origin+'/nested/other']) {
        const address=media.videoUrl.replace(origin,wrong);
        assert.equal(phPlaylist(address),false);
        assert.equal(phClipId(new URL(address)),undefined);
    }
});
test('when the wrapper changes, match a single observed clip to its own list',async()=>{
    const groups=phSettings(embed([row(720),row(240)])+embed([row(1080,'1973')],'78'));
    const result=await options(phSelection(page,{...target,slot:undefined},groups,[row(240).videoUrl]));
    assert.deepEqual(result.map(r=>r.height),[720,240]);
    const unclear=phSelection(page,{main:false},groups,[row(240).videoUrl,row(1080,'1973').videoUrl]);
    assert.equal(unclear,undefined);
});
test('an exact player key, local JSON and an observed master can supply complementary qualities',async()=>{
    const local=phSettings(JSON.stringify({player:{mediaDefinition:[row(240)]}}),true);
    const linked=phGroup({video_key:'example',qualityItems:[{url:row(720).videoUrl,label:'720p'}]});
    const foreign=phGroup({video_key:'other',mediaDefinitions:[row(1440)]});
    const result=await options(phSelection(page,target,[...local,linked,foreign],[row(480).videoUrl]));
    assert.equal(result.length,3);
    assert.deepEqual(result.map(v=>v.url),[row(720).videoUrl,row(240).videoUrl,row(480).videoUrl]);
});
test('a conflicting direct file or mixed-ID list cannot select an unrelated storage ID',async()=>{
    const group=phGroup({mediaDefinitions:[row(1080),row(240)]},'77');
    assert.equal(phSelection(page,{...target,current:'1973'},[group],[]),undefined);
    const mixed=phSettings(embed([row(1080),row(240,'1973')]));
    assert.deepEqual(await options(phSelection(page,target,mixed,[])),[]);
    assert.deepEqual(await options(phSelection(page,target,[{...group,key:'different'}],[])),[]);
});
test('only plain data is copied from the live player, without page getters or serialization',()=>{
    let calls=0;
    const bad=()=>{calls++;throw Error('unsafe');};
    const values=[row(720),Object.defineProperty({},'videoUrl',{get:bad}),Object.defineProperty(row(480),'drm',{get:bad})];
    Object.defineProperty(values,Symbol.iterator,{get:bad});
    const player=Object.defineProperty({videoId:973,mediaDefinitions:values,toJSON:bad},'qualityItems',{get:bad});
    const group=phGroup(player,'77');
    assert.deepEqual(group.rows,[row(720)]);
    assert.equal(calls,0);
    assert.equal(phGroup({...player,isPrivate:true}),undefined);
});
test('bounded static declarations accept data literals and reject expressions and security flags',()=>{
    const high=row(1080).videoUrl;
    assert.equal(phSettings("flashvars_77.mediaDefinitions = [{format:'hls',videoUrl:'"+high+"',quality:'1080p'}];")[0].rows[0].videoUrl,high);
    assert.equal(phSettings("var qualityItems_77=[{url:'"+high+"',label:'1080p'}];")[0].rows[0].url,high);
    for(const text of ['var flashvars_77={mediaDefinitions:run()};','var flashvars_77={mediaDefinitions:[]}+bad();',
        ' '.repeat(524288)+embed([row(720)]),embed([{...row(480),encrypted:true}])])
        assert.deepEqual(phSettings(text),[]);
    for(const k of ['isPremium','locked','isPrivate','isVault','encrypted','drm','isPreview'])
        assert.equal(phGroup({mediaDefinitions:[{...row(720),[k]:true}]}),undefined);
});
test('a linked site list expands once with its original query and cannot traverse redirects or other origins',async t=>{
    const list='/video/get_media?s=example%2B1%3D&u=2';
    const remote={format:'mp4',remote:true,videoUrl:list};
    const calls=[];
    t.mock.method(globalThis,'fetch',async (url,init)=>{
        calls.push([url,init.credentials,init.redirect,init.referrerPolicy]);
        return Response.json({mediaDefinitions:[row(1080),row(720,'1973'),{...row(480),isVault:true},
            {...remote,videoUrl:list+'&again'}, {url:origin+'/videos/202612/20/973/file.mp4',label:'480p',filesize:12345}]});
    });
    for(const host of ['www.pornhub.org','www.pornhub.com']) {
        const doc=new URL('https://'+host+'/embed/example');
        const rows=[row(240),remote,remote,...['https://other.example'+list,'https://user@'+host+list,'/video/get_media/other?x=1',
            '/video/get_media','/admin','http://'+host+list].map(videoUrl=>({...remote,videoUrl}))];
        const files=await catalogSources(doc,'973',[],rows);
        assert.deepEqual(calls.splice(0),[[doc.origin+list,'omit','error','no-referrer']]);
        assert.deepEqual(files.map(r=>r.height),[1080,240,480]);
        assert.equal(files[2].bytes,12345);
    }
});
test('broken optional catalogs leave the current master and its quality intact',async t=>{
    const results=[new Response(null,{status:403}),new Response('bad json'),Response.json([]),
        Response.json([{...row(720),pad:'x'.repeat(270000)}])];
    t.mock.method(globalThis,'fetch',async()=>results.shift());
    const groups=phSettings(embed([row(240),{format:'mp4',videoUrl:'/video/get_media?s=given'}]));
    for(let n=results.length;n>0;n--) {
        const files=await options(phSelection(page,target,groups,[row(240).videoUrl]));
        assert.deepEqual(files.map(r=>[r.height,r.url]),[[240,row(240).videoUrl]]);
    }
    assert.equal(results.length,0);
});
test('the choices use the actual playlists, skip unavailable entries and keep portrait dimensions',async t=>{
    const items=[row(1080),row(720),row(480),row(240)];
    const files=await options(phSelection(page,target,phSettings(embed(items)),[items[3].videoUrl]));
    t.mock.method(globalThis,'fetch',async url=>{
        const h=items.find(r=>r.videoUrl===url).quality;
        return h===480?new Response(null,{status:403}):new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=420000,RESOLUTION='+
            h+'x'+Math.round(h*4/3)+'\nchild.m3u8');
    });
    const result=await prepareOptions({catalog:true,details:{height:320,width:240,duration:1},
        sources:files.map(r=>r.url),kinds:Object.fromEntries(files.map(r=>[r.url,'hls'])),
        metadata:Object.fromEntries(files.map(r=>[r.url,r]))},AbortSignal.timeout(2000));
    assert.deepEqual(result.map(r=>r.label.split(' ')[0]),['1080×1440','720×960','240×320']);
});
