// Run with node tests/firefox.mjs dist/firefox --format-matrix.
// Firefox executes the source modules in a blank test page. No mapped
// site is contacted. Mocked bytes cannot verify a production player.
import fs from 'node:fs';
import {build} from 'esbuild';
import assert from 'node:assert/strict';

async function scenario(rows, encoded) {
    const {groups, prepareOptions, assemble, transfer, dashPlan}=globalThis.matrixEngine;
    const results=[];
    const bytes=Object.fromEntries(Object.entries(encoded).map(([name,value])=>[name,Uint8Array.from(atob(value),c=>c.charCodeAt(0))]));
    const master='#EXTM3U\n#EXT-X-DEFINE:QUERYPARAM="folder"\n#EXT-X-STREAM-INF:BANDWIDTH=132000,NAME="120p"\n{$folder}/child.m3u8\n';
    const child='#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n#EXT-X-DEFINE:IMPORT="folder"\n#EXTINF:1.000,\n../{$folder}/part.ts\n#EXT-X-ENDLIST\n';
    const files=new Map([['/clip.mp4',bytes['large240.mp4']],['/clip.webm',bytes['sample.webm']],['/master.m3u8',master],['/vod/child.m3u8',child],['/vod/part.ts',bytes['main0.mpegts']]]);
    function adaptation(kind,id) {
        const init=bytes['init-stream'+id+'.m4s'];
        const chunks=[bytes['chunk-stream'+id+'-00001.m4s']];
        if(id===1)chunks.push(bytes['chunk-stream1-00002.m4s']);
        files.set('/'+kind+'.mp4',new Blob([init,...chunks]));
        let offset=init.byteLength;
        const parts=chunks.map(chunk=>{
            const start=offset;
            offset+=chunk.byteLength;
            return '<SegmentURL mediaRange="'+start+'-'+(offset-1)+'"/>';
        });
        return '<AdaptationSet mimeType="'+kind+'/mp4"><Role value="main"/><SegmentList><Initialization range="0-'+(init.byteLength-1)+'"/></SegmentList>'+
            '<Representation id="'+id+'" bandwidth="90000" '+(id===0?'width="160" height="120"':'')+'><BaseURL>'+kind+'.mp4</BaseURL><SegmentList>'+
            parts.join('')+'</SegmentList></Representation></AdaptationSet>';
    }
    const mpd='<MPD mediaPresentationDuration="PT1S"><Period>'+adaptation('video',0)+adaptation('audio',1)+
        '<AdaptationSet mimeType="video/mp4"><EssentialProperty schemeIdUri="http://dashif.org/guidelines/trickmode"/><Representation id="bad" bandwidth="999999"><BaseURL>preview.mp4</BaseURL></Representation></AdaptationSet>'+
        '<AdaptationSet mimeType="audio/mp4"><Role value="commentary"/><Representation id="other" bandwidth="999991"><BaseURL>other.mp4</BaseURL></Representation></AdaptationSet></Period></MPD>';
    files.set('/manifest.mpd',mpd);
    function check(ok,reason){if(!ok)throw Error(reason);}
    const base='https://sample.invalid/';
    const plan=dashPlan('<MPD><Period><AdaptationSet mimeType="video/mp4"><Representation id="v"><SegmentTemplate duration="2" startNumber="42" endNumber="43" initialization="i.m4s" media="$Number$.m4s"/></Representation></AdaptationSet></Period></MPD>',base);
    check(plan.video.join(' ')===[base+'i.m4s',base+'42.m4s',base+'43.m4s'].join(' '),'DASH endNumber');
    for(const bad of [mpd.replace('0-','999999-'),mpd.replace('<Period>','<Period><ContentProtection/>'),mpd.replace('<MPD ','<MPD type="dynamic" ')]) {
        let rejected=false;
        try {dashPlan(bad,base);}catch{rejected=true;}
        check(rejected,'unsafe DASH plan');
    }
    let origin,selected,saved;
    const network=globalThis.fetch;
    const downloads=globalThis.browser;
    try {
        globalThis.fetch=async (url,init)=>{
            const u=new URL(url);
            check(u.origin===origin && files.has(u.pathname) && init.credentials==='omit' && init.redirect==='error','unexpected request');
            const file=new Blob([files.get(u.pathname)]);
            const fields={'Content-Length':String(file.size)};
            const response=(data,options)=>Object.defineProperty(new Response(data,options),'url',{value:url});
            if(init.method==='HEAD')return response(null,{headers:fields});
            if(init.headers?.Range) {
                const [,first,last]=/^bytes=(\d+)-(\d+)$/.exec(init.headers.Range);
                return response(file.slice(+first,+last+1),{status:206,headers:{'Content-Range':'bytes '+first+'-'+last+'/'+file.size}});
            }
            return response(file,{headers:fields});
        };
        globalThis.browser={downloads:{async download(item){
            check(item.url===selected && item.filename.endsWith(new URL(selected).pathname.split('.').at(-1)),'wrong file');
            saved=true;
            return 1;
        }}};
        // A mixed manifest must select WebM with Opus rather than the higher
        // bitrate AAC track. No compatible audio means no WebM option.
        origin=new URL(base).origin;
        const extra='<AdaptationSet mimeType="video/webm" codecs="vp9"><Representation id="vp9" height="120" bandwidth="160000"><BaseURL>visual.webm</BaseURL></Representation></AdaptationSet>';
        const sound='<AdaptationSet mimeType="audio/webm" codecs="opus"><Representation id="opus" bandwidth="21000"><BaseURL>sound.webm</BaseURL></Representation></AdaptationSet>';
        files.set('/visual.webm',bytes['visual.webm']);
        files.set('/sound.webm',bytes['sound.webm']);
        const dash=base+'mixed.mpd';
        const mixed={sources:[dash],title:'Mixed'};
        const abort=new AbortController().signal;
        files.set('/mixed.mpd',mpd.replace('</Period>',extra+'</Period>'));
        check((await prepareOptions(mixed,abort)).length===1,'mismatched DASH audio');
        files.set('/mixed.mpd',mpd.replace('</Period>',extra+sound+'</Period>'));
        const versions=await prepareOptions(mixed,abort);
        const webm=versions.find(o=>o.value.container==='webm');
        check(versions.length===2 && webm?.label.includes('WebM'),'WebM choice');
        const joined=await assemble(webm.value,abort,()=>{});
        const markup=await joined.text();
        check(joined.type==='video/webm' && /V_VP[89]|V_AV1/.test(markup) && markup.includes('A_OPUS'),'WebM output');
        for(const [domain,formats] of rows) {
            const result={domain,passed:[],failed:[]};
            results.push(result);
            for(const fmt of formats) {
                try {
                    origin=new URL('https://'+domain).origin;
                    const path={MP4:'/clip.mp4',WEBM:'/clip.webm',HLS:'/master.m3u8?folder=vod',DASH:'/manifest.mpd'}[fmt];
                    selected=origin+path;
                    const adaptive=fmt==='HLS'||fmt==='DASH';
                    const entries=groups({streams:[{fileUrl:selected},{fileUrl:origin+'/cover.jpg'}]},{
                        src:adaptive?'blob:'+origin+'/selected':selected,base:origin+'/',single:true,manifests:[selected]
                    });
                    check(entries.length===1 && entries[0].url===selected,'source identity');
                    const job={sources:[entries[0].url],kinds:{[selected]:fmt.toLowerCase()},title:'Sample',details:{duration:1}};
                    const signal=new AbortController().signal;
                    const options=await prepareOptions(job,signal);
                    check(options.length===1 && options[0].label.includes(fmt),'format selection');
                    if(adaptive) {
                        check(options[0].height===120,'wrong height');
                        const file=await assemble(options[0].value,signal,()=>{});
                        const data=await file.text();
                        check(file.size>1024 && file.type==='video/mp4' && ['ftyp','moov','soun','vide'].every(marker=>data.includes(marker)),'incomplete stream');
                    } else {
                        saved=false;
                        await transfer(job,options[0].value,signal,()=>{},'Sample',false);
                        check(saved,'Firefox handoff');
                        check(!options[0].label.includes('Size unknown'),'size '+options[0].label);
                    }
                    result.passed.push(fmt);
                } catch(e) {
                    result.failed.push(fmt);
                    result.reason=(result.reason||'')+fmt+' '+String(e.message).slice(0,96)+' ';
                }
            }
        }
    } finally {
        globalThis.fetch=network;
        globalThis.browser=downloads;
    }
    return JSON.stringify(results);
}

export async function matrix(run) {
    const rows=JSON.parse(fs.readFileSync('matrix-targets.json','utf8'));
    assert.equal(new Set(rows.map(([domain])=>domain)).size,rows.length);
    const files=['visual.webm','sound.webm','large240.mp4','sample.webm','main0.mpegts','init-stream0.m4s','init-stream1.m4s','chunk-stream0-00001.m4s','chunk-stream1-00001.m4s','chunk-stream1-00002.m4s'];
    const encoded=Object.fromEntries(files.map(name=>[name,fs.readFileSync('web/'+name).toString('base64')]));
    const contents=[
        "export {groups} from '../src/content/web-video/player-formats';",
        "export {prepareOptions} from '../src/background/web-video/options';",
        "export {assemble} from '../src/stream/assemble';",
        "export {transfer} from '../src/stream/transfer';",
        "export {dashPlan} from '../src/stream/dash';"
    ].join('\n');
    const {outputFiles}=await build({stdin:{contents,resolveDir:process.cwd()},format:'iife',globalName:'matrixEngine',bundle:true,minify:true,write:false});
    const setup=await run(outputFiles[0].text+'\n;typeof matrixEngine');
    assert.equal(setup,'object');
    const results=[];
    for(let i=0;i<rows.length;i+=150) {
        const res=await run('('+scenario.toString()+')('+JSON.stringify(rows.slice(i,i+150))+','+JSON.stringify(encoded)+').catch(e=>JSON.stringify({error:e.message}))');
        const batch=JSON.parse(res);
        if(!Array.isArray(batch))throw Error(batch.error);
        results.push(...batch);
    }
    fs.writeFileSync('../dist/compatibility.ndjson',results.map(r=>JSON.stringify(r)).join('\n')+'\n');
    const counts=results.reduce((sum,r)=>{for(const key of r.passed)sum[key]=(sum[key]||0)+1;return sum;},{});
    const failed=results.filter(r=>r.failed.length);
    console.log('Offline format checks',counts,'domains',results.length,'with failures',failed.length,failed.slice(0,3));
    assert.equal(results.length,rows.length);
    assert.equal(failed.length,0);
}
