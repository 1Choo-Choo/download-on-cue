import {build} from 'esbuild';
import test from 'node:test';
import assert from 'node:assert/strict';

const result=await build({stdin:{resolveDir:process.cwd(),contents:[
    "export {expandHls,hlsVariants,selectHls} from './src/stream/hls';",
    "export {reader} from './src/stream/network';",
    "export {mediaKind} from './src/background/web-video/detect';",
    "export {commonsOriginal} from './src/content/web-video/providers/embeds';"
].join('\n')},bundle:true,write:false,format:'esm'});
const {expandHls,hlsVariants,selectHls,reader,mediaKind,commonsOriginal}=
    await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
const root='https://cdn.example.org/master?path=vod%2Fsource&unused=discard';
const head='#EXTM3U\n';
const vod='#EXTINF:5,\nchunk.ts\n#EXT-X-ENDLIST';

test('HLS expands explicit query parameters, preserves audio and scopes master definitions',()=>{
    const text=head+'#EXT-X-DEFINE:QUERYPARAM="path"\n#EXT-X-DEFINE:NAME="quality",VALUE="1080p"\n'+
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",URI="{$path}/sound.m3u8"\n'+
        '#EXT-X-STREAM-INF:NAME="{$quality}",BANDWIDTH=1000000,AUDIO="audio"\n{$path}/video.m3u8\n'+
        '#EXT-X-STREAM-INF:BANDWIDTH=500000\nlow.m3u8';
    const master=expandHls(text,root);
    const [first]=hlsVariants(master.text,root);
    assert.equal(first.height,1080);
    assert.equal(first.url,'https://cdn.example.org/vod/source/video.m3u8');
    const selection=selectHls(master.text,root,first.key);
    assert.match(selection,/source\/sound\.m3u8/);
    assert.doesNotMatch(selection,/discard|unused|DEFINE|low\.m3u8|\{\$/);
    const segment=head+vod.replace('chunk','{$quality}');
    assert.throws(()=>expandHls(segment,first.url,master.variables),/variable/);
    const imported=head+'#EXT-X-DEFINE:IMPORT="quality"\n'+segment.slice(head.length);
    assert.match(expandHls(imported,first.url,master.variables).text,/1080p\.ts/);
    assert.throws(()=>expandHls(imported,first.url),/variable/);
});

test('HLS rejects protected streams, broken definitions, control characters and expansion bombs',()=>{
    const tag='#EXT-X-DEFINE:NAME="n",VALUE="clip"\n';
    for(const invalid of [tag+tag,'#EXT-X-DEFINE:QUERYPARAM="other"\n',
        '#EXT-X-DEFINE:NAME="n",IMPORT="n",VALUE="v"\n',tag+'#EXT-X-KEY:METHOD=SAMPLE-AES\n',
        '#EXT-X-DEFINE:NAME="n",VALUE="{$n}"\n','#EXT-X-DEFINE:NAME="n",VALUE="'+'x'.repeat(4096)+'"\n'+'{$n}'.repeat(512)+'\n']) {
        assert.throws(()=>expandHls(head+invalid+vod,root));
    }
    assert.throws(()=>expandHls(head+'#EXT-X-DEFINE:QUERYPARAM="path"\n'+vod,root.replace('vod','%0Avod')),/variable/);
    assert.throws(()=>expandHls(head+tag+'#EXTINF:1,\n{$n}.ts',root),/Live/);
});

test('recognize clear CDN manifest routes without treating arbitrary web requests as media',()=>{
    const kind=(path,type='application/octet-stream')=>mediaKind(new URL(path,root),'GET',type);
    assert.equal(kind('/assets/track.ism/Manifest(format=m3u8-aapl)'),'hls');
    assert.equal(kind('/channel.ism/Manifest(format=mpd-time-csf)'),'dash');
    assert.equal(kind('/hls/clip/playlist','text/plain'),'hls');
    assert.equal(kind('/v1/dash/id/manifest','application/xml'),'dash');
    assert.equal(kind('/manifest.xml?format=dash','text/xml'),'dash');
    assert.equal(kind('/stream?format=m3u8'),'hls');
    for(const url of ['/account?type=dash','/hls/clip/segment.ts','/dash/1/chunk.m4s','/manifest?format=hls&range=4',
        '/playlist','/master.html?format=hls','https://127.0.0.1/hls/master'])assert.equal(kind(url),undefined,url);
    assert.equal(kind('/stream?format=hls','application/json'),undefined);
    assert.equal(kind('/stream?format=hls','text/html'),undefined);
});

test('DASH exact byte ranges are checked before writing and share the job byte budget',async t=>{
    const chunks=[],totals=[];
    const writer={async write(data){chunks.push(...data);}};
    const read=reader(root,new AbortController().signal,n=>totals.push(n),true);
    let status=206,range='bytes 20-22/100',content=[1,2,3];
    t.mock.method(globalThis,'fetch',async (url,init)=>{
        assert.equal(url,'https://cdn.example.org/v.mp4');
        assert.equal(init.headers.Range,'bytes=20-22');
        assert.equal(init.credentials,'omit');
        assert.equal(init.redirect,'error');
        const res=new Response(new Uint8Array(content),{status,headers:{'Content-Range':range}});
        return Object.defineProperty(res,'url',{value:url});
    });
    const part={url:'v.mp4',start:20,end:22};
    await read(part,writer);
    assert.deepEqual(chunks,[1,2,3]);
    assert.equal((await read(part)).size,3);
    assert.deepEqual(totals,[3,6]);
    status=200;
    await assert.rejects(read(part,writer),/unavailable/);
    status=206;
    range='bytes 19-21/100';
    await assert.rejects(read(part,writer),/unavailable/);
    assert.deepEqual(chunks,[1,2,3]);
    range='bytes 20-22/100';
    content=[1,2];
    await assert.rejects(read(part),/incomplete/);
    content=[1,2,3,4];
    await assert.rejects(read(part),/length/);
});

test('a Commons file requires agreement between the selected player, page, and original media link',()=>{
    const file='Short_film.webm';
    const page=new URL('https://commons.wikimedia.org/wiki/File:'+file);
    const raw='https://upload.wikimedia.org/wikipedia/commons/1/1c/'+file+'?source=player';
    assert.deepEqual(commonsOriginal(page,'Short film.webm',raw,'(1,920 × 1,080 pixels)'),
        {url:raw,width:1920,height:1080,mime:'video/webm'});
    for(const addr of [raw.replace('Short','Other'),raw.replace('upload.','other.'),raw.replace('/1/','/transcoded/1/'),raw.replace('.webm','.mp3')]) {
        assert.equal(commonsOriginal(page,file,addr,''),undefined);
    }
    assert.equal(commonsOriginal(page,'Other.webm',raw,''),undefined);
    assert.equal(commonsOriginal(new URL('https://other.org/wiki/File:'+file),file,raw,''),undefined);
});
