import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const result = await build({
    entryPoints: ['src/content/utils/media.ts'], format: 'esm', bundle: true, write: false
});
const { createLookup, mediaId, postCode, findPostCode, getImgOrVideoUrl, ownerName, getDataFromAPI, fetchMedia, missingSlide, carouselItems } =
    await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
globalThis.location = new URL('https://www.instagram.com/');
const photo = { image_versions2: { candidates: [{ url: 'https://example.com/one.jpg' }] } };
const good = { status: 'ok', items: [photo] };
const ok = () => Response.json(good);
const mock = (t, fn) => t.mock.method(globalThis, 'fetch', fn);

test('only nonempty slide lists are carousels', () => {
    for (const field of [undefined, null, [], {}]) {
        assert.equal(carouselItems({carousel_media: field}), null);
    }
    const items = [photo, photo];
    assert.equal(carouselItems({carousel_media: items}), items);
});
test('single Reels with null or empty carousel data keep their MP4', async t => {
    const video = {media_type: 2, video_versions: [{url: 'https://example.com/video.mp4'}]};
    const responses = [null, []];
    mock(t, async () => Response.json({status:'ok', items:[{...video, carousel_media: responses.shift()}]}));
    const api = createLookup();
    for (const id of ['1', '2']) {
        assert.equal(getImgOrVideoUrl(await api.get(id)), video.video_versions[0].url);
    }
});

test('preserves long Instagram IDs exactly and rejects malformed codes', () => {
    assert.equal(mediaId('DgxsxNoEWsd'), '4049214435914509085');
    assert.equal(mediaId('A-_'), '4031');
    assert.equal(mediaId('a/../b'), null);
});
test('finds direct, creator-prefixed and feed posts and ignores off-site links', () => {
    for (const path of ['/p/Abc/', '/owner.name/reel/Abc', '/reels/Abc/', '/tv/Abc/']) {
        assert.equal(postCode(path), 'Abc');
    }
    const links = ['https://example.com/p/Wrong/', '/jane/p/Right/?img_index=2'];
    assert.equal(findPostCode({matches:()=>false,closest:()=>({}),querySelector: () => null, querySelectorAll: () =>
        links.map(url => Object.assign(new URL(url,location.origin),{closest:()=>null}))}), 'Right');
});
test('prefers the post owner over tagged accounts', () => {
    assert.equal(ownerName({owner:{username:'author'}, user:{username:'other'}}), 'author');
    assert.equal(ownerName({user:{username:'creator'}}), 'creator');
});
test('largest resolution wins without altering the input or replacing a video with a thumbnail', () => {
    const options = [{width:10,height:10,url:'https://example.com/small'}, {width:50,height:60,url:'https://example.com/large'}];
    assert.equal(getImgOrVideoUrl({video_versions:options,...photo}), options[1].url);
    assert.equal(getImgOrVideoUrl({image_versions2:{candidates:options}}), options[1].url);
    assert.equal(options[0].width, 10);
    assert.equal(getImgOrVideoUrl({...photo, media_type:2,video_versions:[]}), '');
    assert.equal(getImgOrVideoUrl({video_versions:[{url:'blob:player'}]}), '');
});
for (const [name, bad] of Object.entries({
    'HTTP 200 with status fail': () => Response.json({status:'fail',status_code:'200'}),
    'empty items': () => Response.json({status:'ok',items:[]}),
    'no usable slides': () => Response.json({status:'ok',items:[{carousel_media:[{},{}]}]}),
    'a carousel missing its slides': () => Response.json({status:'ok',items:[{...photo,media_type:8,carousel_media:[]}]}),
    'another post': () => Response.json({status:'ok',items:[{...photo,pk:'11'}]}),
    'HTML instead of JSON': () => new Response('<html>'),
    'a network error': () => { throw Error('offline'); }
})) test('retry after '+name, async t => {
    const api = createLookup();
    let calls = 0;
    mock(t, async (url, options) => {
        assert.equal(url, 'https://www.instagram.com/api/v1/media/42/info/');
        assert.equal(options.credentials, 'same-origin');
        return ++calls === 1 ? bad() : ok();
    });
    assert.equal(await api.get('42'), null);
    assert.deepEqual(await api.get('42'), photo);
    assert.deepEqual(await api.get('42'), photo);
    assert.equal(calls, 2);
});
test('shares concurrent lookups and refreshes after 60 seconds', async t => {
    let now = 100;
    t.mock.method(Date, 'now', () => now);
    const fn = mock(t, async () => ok());
    const api = createLookup();
    await Promise.all([api.get('12'),api.get('12')]);
    assert.equal(fn.mock.callCount(),1);
    now += 61000;
    await api.get('12');
    assert.equal(fn.mock.callCount(),2);
});
test('uses only the matching embedded post without a network request', async t => {
    const fn = mock(t, async () => ok());
    location.pathname='/p/BCD/';
    globalThis.document={scripts:[{text:JSON.stringify({items:[{...photo,code:'wrong'},{...photo,code:'BCD'}]})}]};
    try {
        assert.equal((await getDataFromAPI({matches:()=>false,closest:()=>({}),querySelector:()=>null,querySelectorAll:()=>[]})).code,'BCD');
        assert.equal(fn.mock.callCount(),0);
    } finally { location.pathname='/'; delete globalThis.document; }
});
test('rejects HTML, empty files, and expired media downloads', async t => {
    const responses = [new Response('not a photo'), new Response('',{headers:{'content-type':'video/mp4'}}),
        new Response('expired',{status:403}),new Response('sample',{headers:{'content-type':'video/mp4'}})];
    mock(t,async()=>responses.shift());
    for (let i=0;i<3;i++) await assert.rejects(fetchMedia('https://example.com/file'));
    assert.equal((await fetchMedia('https://example.com/fresh')).type,'video/mp4');
});

test('an available slide is independent of the ZIP completeness check', async t => {
    const item = {carousel_media:[photo,{}]};
    mock(t, async () => Response.json({status:'ok',items:[item]}));
    const found = await createLookup().get('51');
    assert.equal(getImgOrVideoUrl(found.carousel_media[0]), getImgOrVideoUrl(photo));
    assert.equal(missingSlide(found), 2);
    assert.equal(missingSlide({carousel_media:[photo,photo], carousel_media_count:3}), 3);
    assert.equal(missingSlide({carousel_media:[photo,photo]}), null);
});

test('server restrictions never trigger automatic retries', async t => {
    for (const [status,reason] of [[401,/Sign in/],[403,/Access denied/],[429,/Too many/]]) {
        const fn = mock(t, async () => new Response('',{status}));
        await assert.rejects(createLookup().get('14'), reason);
        assert.equal(fn.mock.callCount(),1);
        fn.mock.restore();
    }
});

test('a different post cannot consume the refresh of an expired embedded link', async t => {
    const old = {code:'F',video_versions:[{url:'https://example.com/old'}]};
    const fresh = {code:'F',video_versions:[{url:'https://example.com/new'}]};
    globalThis.document = {scripts:[{text:JSON.stringify([old,{...photo,code:'G'}])}]};
    const fn = mock(t, async url => url.endsWith('/old') ? new Response('',{status:403}) :
        Response.json({status:'ok',items:[fresh]}));
    const lookup = async code => {
        location.pathname='/reel/'+code+'/';
        return getImgOrVideoUrl(await getDataFromAPI({matches:()=>false,closest:()=>({}),querySelector:()=>null,querySelectorAll:()=>[]}));
    };
    try {
        await assert.rejects(fetchMedia(await lookup('F')), /expired/);
        assert.equal(await lookup('G'),getImgOrVideoUrl(photo));
        assert.equal(await lookup('F'),getImgOrVideoUrl(fresh));
        assert.equal(await lookup('F'),getImgOrVideoUrl(fresh));
        assert.equal(fn.mock.callCount(),2);
    } finally { location.pathname='/'; delete globalThis.document; }
});

test('rejects truncated and unverifiable ranges and accepts a complete response',async t => {
    const cases = [[206,'bytes 0-4/1000'],[206,'bytes 5-9/10'],[206,null],[206,'bytes 0-4/*'],
        [200,null,'99'],[200,'bytes 0-4/6'],[206,'bytes 0-4/5','5'],[200,null,'5']];
    mock(t,async () => {
        const [status,range,length] = cases.shift();
        const headers = {'content-type':'video/mp4'};
        if (range) headers['content-range']=range;
        if (length) headers['content-length']=length;
        return new Response('12345',{headers,status});
    });
    for (let i=0;i<6;i++) await assert.rejects(fetchMedia('https://example.com/movie'));
    for (let i=0;i<2;i++) assert.equal((await fetchMedia('https://example.com/movie')).size,5);
});
