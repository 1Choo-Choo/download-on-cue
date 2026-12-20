// Desktop only. Marionette inspects Firefox's native menu in the disposable test profile.
import { BlobReader, ZipReader, Uint8ArrayWriter } from '@zip.js/zip.js';
import net from 'node:net';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

export async function prefs() {
    const server = net.createServer().listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    server.close();
    return { 'marionette.port': port };
}

export async function start(port) {
    const socket = net.connect(port, '127.0.0.1');
    socket.setTimeout(130000, () => socket.destroy(Error('Marionette timeout')));
    let buffer = Buffer.alloc(0), id = 0;
    let reply;
    const hello = new Promise(resolve => { reply = resolve; });
    socket.on('data', chunk => {
        buffer = Buffer.concat([buffer, chunk]);
        const colon = buffer.indexOf(':');
        if (colon < 0) return;
        const end = colon + 1 + Number(buffer.subarray(0,colon));
        if (buffer.length < end) return;
        const packet = JSON.parse(buffer.subarray(colon+1,end));
        buffer = buffer.subarray(end);
        reply(packet);
    });
    await hello;
    function call(method, parameters) {
        const body = JSON.stringify([0, ++id, method, parameters]);
        return new Promise((resolve,reject) => {
            reply = ([,,error,result]) => error ? reject(Error(error.message)) : resolve(result);
            socket.write(Buffer.byteLength(body) + ':' + body);
        });
    }
    const session = await call('WebDriver:NewSession', { capabilities: { alwaysMatch: {webSocketUrl:true,...(process.argv.includes('--site-stream')?{acceptInsecureCerts:true}:{})} }, webSocketUrl:true,...(process.argv.includes('--site-stream')?{acceptInsecureCerts:true}:{}) });
    console.log('Marionette session',session.capabilities.browserVersion,!!session.capabilities.webSocketUrl,session.capabilities.acceptInsecureCerts);
    await call('Marionette:SetContext', {value:'chrome'});
    const ui = async script => (await call('WebDriver:ExecuteScript', {
        script: 'const menu = document.getElementById("contentAreaContextMenu");' +
            'const item = [...menu.children].find(i=>i.label==="Instagram Downloader" && !i.hidden);' + script,
        args: [], newSandbox: true, sandbox: 'default', filename: 'menu-test', line: 1
    })).value;
    return {ui, session, socket};
}

export async function check({cmd, run, context, folder, go, files, feed, buttons, requests, driver}) {
    const {ui,socket} = driver;
    try {
        const player = '<video width="240" height="160" controls></video>';
        const withPlayer = feed.replace('<article>', '<article>' + player);
        async function open(selector, expected = true, kind = 'video') {
            const before = requests.length;
            const center = process.argv.includes('--scroll') || process.argv.includes('--peer');
            const [x,y] = JSON.parse(await run('(()=>{const r=document.querySelector(' +
                JSON.stringify(selector) + ').getBoundingClientRect();const center=' + center +
                ';return JSON.stringify([Math.round(r.x+(center?r.width/2:20)),Math.round(r.y+(center?r.height/2:20))])})()'));
            await cmd('input.performActions', {context, actions:[{type:'pointer', id:'mouse', parameters:{pointerType:'mouse'},
                actions:[{type:'pointerMove', x, y, duration:30},{type:'pointerDown',button:2},{type:'pointerUp',button:2}]}]});
            await sleep(500);
            const state = await ui('return [menu.state,!!item];');
            console.log(selector, state);
            assert.deepEqual(state, ['open',expected]);
            if (expected) {
                await ui('item.openMenu(true); return true;');
                await sleep(200);
                const children = await ui('return [item.menupopup.state, ...[...item.menupopup.children].map(c=>c.label)];');
                console.log(children);
                assert.deepEqual(children, ['open', 'Download ' + kind, 'Download ZIP']);
            }
            assert.equal(requests.length, before, 'Opening a menu must not look up media');
        }
        async function choose(save = true, ext = '.mp4') {
            const old = files();
            await ui('const sub=item.menupopup; sub.activateItem(sub.children['+(ext==='.zip'?1:0)+']); return true;');
            for(let i=0;i<40;i++){
                await sleep(100);
                if(files().length > old.length || await run('!!document.querySelector("[data-downloader-notice][data-error]")')) break;
            }
            await sleep(300);
            const next = files().filter(name => !old.includes(name));
            console.log(next, await run('document.querySelector("[data-downloader-notice]")?.textContent'));
            assert.equal(next.length, Number(save));
            if (save) {
                assert.equal(path.extname(next[0]),ext);
                const bytes = fs.readFileSync(path.join(folder,next[0]));
                if (ext !== '.zip') assert.deepEqual(bytes,fs.readFileSync('fixture'+ext));
                else {
                    const zip = new ZipReader(new BlobReader(new Blob([bytes])), {useWebWorkers:false});
                    const entries = await zip.getEntries();
                    const media = entries.filter(e=>!e.filename.endsWith('.txt'));
                    for (const file of media) {
                        const content = await file.getData(new Uint8ArrayWriter(), {checkSignature:true});
                        assert.deepEqual(Buffer.from(content),fs.readFileSync('fixture'+path.extname(file.filename)));
                    }
                    await zip.close();
                    return media.map(e=>path.extname(e.filename));
                }
            } else assert.equal(await run('!!document.querySelector("[data-downloader-notice][data-error]")'),true);
        }
        // The home feed may route pointer events to a sibling overlay. Verify
        // both actions on the second post with a different video above it.
        const blocked = '<video width="240" height="160" style="pointer-events:none"></video>';
        const mask = '<div role="group" id="feed-mask" style="position:absolute;inset:0"></div>';
        const box = content => '<div style="position:relative;width:240px;height:160px;overflow:hidden">' + content + '</div>';
        const makePost = (path,content) => feed.replace('/frank/reel/B/',path).replace('<article>','<article>'+content);
        const front = makePost('/reel/E/', player);
        if (process.argv.includes('--peer')) {
            const photo = '<img width="240" height="160" src="https://cdn.example.invalid/photo.jpg">';
            const gap = '<div style="height:130vh"></div>';
            const direct = front.replace('<video ', '<video id="file" src="https://cdn.example.invalid/movie.mp4" ');
            const stream = player.replace('<video ', '<video muted loop style="background: black !important" ');
            await go('/',direct + gap + makePost('/p/D/',photo) + gap +
                makePost('/p/B/',box(stream+mask)));
            const before = process.argv.includes('--baseline');
            const media = fs.readFileSync('stream.mp4').toString('base64');
            async function startStream(base64) {
                const v = document.querySelectorAll('video')[1];
                const ms = new MediaSource();
                v.src = URL.createObjectURL(ms);
                await new Promise(resolve => ms.addEventListener('sourceopen',resolve,{once:true}));
                const sb = ms.addSourceBuffer('video/mp4; codecs="avc1.64000b"');
                sb.appendBuffer(Uint8Array.from(atob(base64),c=>c.charCodeAt(0)));
                await new Promise(resolve=>sb.addEventListener('updateend',resolve,{once:true}));
                ms.endOfStream();
                URL.revokeObjectURL(v.src);
                v.muted = true;
                await v.play();
                window.streamState = { v, src:v.currentSrc, style:v.getAttribute('style'), resets:0 };
                v.addEventListener('emptied',()=>window.streamState.resets++);
                return v.videoWidth;
            }
            const errors = () => ui('return Services.console.getMessageArray().filter(x=>x.message?.includes("NS_ERROR_MALFORMED_URI") && (x.sourceName||x.message).includes("ext-menus.js")).length;');
            const close = async () => {await ui('menu.hidePopup();return true;');await sleep(250);};
            const move = async selector => {
                await run('document.querySelector("'+selector+'").scrollIntoView({block:"center"})');
                await sleep(400);
            };
            await open('#file');
            await choose();
            await move('img');
            await open('img',true,'image');
            assert.ok(await ui('return [...menu.children].some(i=>i.label==="Photo tools" && !i.hidden);'));
            await choose(true,'.jpg');
            await move('#feed-mask');
            assert.equal(await run('('+startStream.toString()+')("'+media+'")'),160);
            const beforeErrors = await errors();
            for (const which of ['#feed-mask','article:last-of-type video']) {
                if(which.includes('video')) await run('document.querySelector("#feed-mask").remove()');
                await open(which,!before);
                const native = await ui('return [gContextMenu.onVideo, !document.getElementById("context-media-pause").hidden, !document.getElementById("context-savevideo").disabled, ...[...menu.children].filter(i=>!i.hidden && i.id.includes("menuitem-")).map(i=>i.label)];');
                console.log('video, pause, built-in save, add-ons',native);
                assert.ok(native[0] && native[1]);
                if(process.argv.includes('--visible-peer')) assert.ok(native.includes('Earlier plain menu'));
                assert.equal(await run('(()=>{const {v,src,style,resets}=streamState;return !v.paused && !v.error && v.currentSrc===src && v.getAttribute("style")===style && !resets})()'),true);
                if (before) { await close(); continue; }
                await choose();
                await open(which);
                assert.deepEqual(await choose(true,'.zip'),['.mp4']);
            }
            const count = (await errors()) - beforeErrors;
            console.log('Firefox menu URI errors',count);
            assert.equal(count,before?2:0);
            assert.deepEqual(requests,before?['4','3']:['4','3','1']);
            if (!before) {
                await open('article:last-of-type video');
                await ui('menu.activateItem(document.getElementById("context-media-pause"));return true;');
                await sleep(400);
                assert.equal(await run('streamState.v.paused'),true);
                await open('article:last-of-type video');
                await ui('menu.activateItem(document.getElementById("context-media-play"));return true;');
                await sleep(400);
                assert.equal(await run('!streamState.v.paused && !streamState.v.error && !streamState.resets'),true);
                console.log('Native pause and play passed');
            }
            return;
        }
        if (process.argv.includes('--scroll')) {
            const photo = '<img id="picture" width="240" height="160" src="https://cdn.example.invalid/photo.jpg">';
            const spacer = '<div style="height:145vh"></div>';
            await go('/',front + spacer + makePost('/p/D/',photo) + spacer);
            await open('video');
            await choose();
            async function scrollToPost(selector) {
                await run('document.querySelector('+JSON.stringify(selector)+').scrollIntoView({block:"center"})');
                await sleep(400);
                assert.equal(await run('location.pathname'),'/');
                assert.ok(await run('scrollY>innerHeight/2'));
            }
            async function append(code,html) {
                const post=spacer+makePost('/p/'+code+'/',box(html))+spacer;
                await run('document.body.insertAdjacentHTML("beforeend",'+JSON.stringify(post)+')');
            }
            await scrollToPost('#picture');
            await open('#picture',true,'image');
            await choose(true,'.jpg');
            await append('B', blocked+mask);
            await scrollToPost('#feed-mask');
            await open('#feed-mask');
            await choose();
            assert.deepEqual(requests,['4','3','1']);
            // Remove the first post as a virtualized feed would, keeping the URL.
            await run('document.querySelector("article").remove()');
            const layer='style="position:absolute;inset:0;width:100%;height:100%;border:none"';
            if (!process.argv.includes('--frame-only')) {
                // Firefox treats a <video> with metadata but no dimensions as
                // an audio target. Use a local PCM track above a masked player.
                const wave=Buffer.alloc(8044,128);
                wave.write('RIFF'); wave.writeUInt32LE(8036,4); wave.write('WAVEfmt ',8);
                wave.writeUInt32LE(16,16); wave.writeUInt16LE(1,20); wave.writeUInt16LE(1,22);
                wave.writeUInt32LE(8000,24); wave.writeUInt32LE(8000,28);
                wave.writeUInt16LE(1,32); wave.writeUInt16LE(8,34);
                wave.write('data',36); wave.writeUInt32LE(8000,40);
                await append('G',blocked+'<video id="track" preload="auto" '+layer+' src="data:audio/wav;base64,'+wave.toString('base64')+'"></video>');
                await scrollToPost('#track');
                for(let n=0;n<25 && !(await run('document.querySelector("#track").readyState'));n++) await sleep(100);
                assert.ok(await run('document.querySelector("#track").readyState >= 1 && !document.querySelector("#track").videoWidth'));
                await open('#track');
                await choose();
                await open('#track');
                assert.deepEqual(await choose(true,'.zip'),['.mp4']);
                assert.equal(requests.at(-1),'6');
            }
            await append('H',blocked+'<iframe sandbox id="frame" '+layer+' srcdoc="<div>Player</div>"></iframe>');
            await scrollToPost('#frame');
            await open('#frame');
            await choose();
            await open('#frame');
            assert.deepEqual(await choose(true,'.zip'),['.mp4']);
            assert.equal(requests.at(-1),'7');
            // Response 7 omits the shortcode, so the archive uses the numeric ID.
            assert.ok(files().some(name => name.includes('frank-7-') && name.endsWith('.zip')));
            await open('#frame');
            await run('document.querySelector("#frame").remove()');
            await choose(false);
            await append('D','<iframe id="other" '+layer+' srcdoc="<p>Unrelated frame</p>"></iframe>');
            await scrollToPost('#other');
            await open('#other',false);
            await ui('menu.hidePopup();return true;');
            assert.equal(requests.at(-1),'7');
            console.log('Scroll, lazy mounting, recycling and later feed menus passed');
            return;
        }
        // A normal page target inside a player with no hit-testable video.
        // Use two posts and a query string to exercise Firefox's URL filter.
        const odd = '<div style="position:absolute;inset:0"><span id="nested" style="display:block;width:55px;height:55px">Play</span></div>';
        await go('/?variant=following',front+makePost('/p/B/',box(blocked.replace('pointer-events:none','pointer-events:none;opacity:0')+odd)));
        await open('#nested');
        await choose();
        await open('#nested');
        assert.deepEqual(await choose(true,'.zip'),['.mp4']);
        assert.deepEqual(requests,['1']);
        requests.length=0;
        const noPost = async selector => {
            const n = requests.length;
            await open(selector);
            await choose(false);
            assert.equal(requests.length,n);
        };
        // The Firefox page menu is still available if an earlier listener
        // stops propagation without cancelling the browser default.
        const intercept = '<script>for(const name of ["contextmenu","pointerdown","mousedown"]) window.addEventListener(name,e=>{if(e.button===2)e.stopImmediatePropagation()},true)</script>';
        const pageLayer = '<div id="surface" style="position:absolute;inset:0"></div>';
        const proxy = '<canvas width="240" height="160"></canvas>';
        await go('/',intercept + front + makePost('/frank/reel/B/',box(blocked + pageLayer)));
        await open('#surface');
        await choose();
        assert.deepEqual(requests,['1']);
        await open('#surface');
        assert.deepEqual(await choose(true,'.zip'),['.mp4']);
        await go('/',front + makePost('/p/B/',box(proxy+pageLayer)));
        await open('#surface');
        await choose();
        assert.equal(requests.at(-1),'1');
        await open('#surface');
        await run('document.querySelectorAll("time")[1].closest("a").href="/p/D/"');
        await choose(false);
        await go('/',intercept + front + makePost('/frank/reel/B/',box(pageLayer)));
        await open('#surface');
        await choose();
        assert.equal(requests.at(-1),'1');
        await go('/',makePost('/frank/reel/B/', box(blocked.replace('<video ', '<video aria-hidden="true" ')+mask)));
        await open('#feed-mask');
        await choose();
        await go('/',makePost('/p/B/',box(proxy + pageLayer)) + '<div role="dialog" id="blocking" style="position:fixed;inset:0"></div>');
        await noPost('#blocking');
        await go('/',makePost('/reel/B/',box(proxy + pageLayer)+'<p id="caption" style="height:100px">This is a caption.</p>'));
        await noPost('#caption');
        const portal = '<div id="portal" style="position:absolute;top:0;left:0;width:240px;height:160px"></div>';
        await go('/',front+'<div style="position:relative">'+makePost('/p/B/',box(blocked))+portal+'</div>');
        await open('#portal');
        await choose();
        assert.equal(requests.at(-1),'1');
        await go('/',intercept+front+makePost('/p/B/',box(pageLayer)));
        await open('#surface');
        await choose();
        assert.equal(requests.at(-1),'1');
        await go('/',makePost('/p/D/',box(pageLayer)));
        await open('#surface');
        await choose(false);
        await go('/',makePost('/p/B/',box(blocked)) + '<div role="dialog" style="position:fixed;inset:0">'+portal+'</div>');
        await noPost('#portal');
        console.log('Separate layer, ordinary post, mismatched media and dialog checks passed');
        console.log('Page menu, suppressed DOM events, surface-only player and toolbar identity passed');
        requests.length=0;
        await go('/', front + makePost('/frank/reel/B/',box(blocked + mask)));
        const old = files();
        await run('document.querySelectorAll("article")[1].querySelector(".download-btn").click()');
        for(let i=0;i<40 && files().length===old.length;i++) await sleep(100);
        const toolbar=files().find(f=>!old.includes(f));
        assert.ok(toolbar?.endsWith('.mp4'), '2nd feed post must work via its toolbar');
        assert.deepEqual(fs.readFileSync(path.join(folder,toolbar)),fs.readFileSync('fixture.mp4'));
        console.log('Feed toolbar saved expected clip');
        await sleep(800);
        await open('#feed-mask');
        await choose();
        await open('#feed-mask');
        assert.deepEqual(await choose(true,'.zip'),['.mp4']);
        assert.deepEqual(requests,['1']);
        const maskButton='<button id="play-layer" style="position:absolute;inset:0;width:100%;height:100%"></button>';
        await go('/',makePost('/p/C/',box('<li aria-posinset="2">'+blocked+'</li>'+maskButton)));
        await open('#play-layer');
        await choose();
        assert.equal(requests.at(-1),'2');
        await open('#play-layer');
        assert.deepEqual(await choose(true,'.zip'),['.jpg','.mp4']);
        await go('/',makePost('/frank/reel/B/',box(blocked+mask)));
        await run('document.getElementById("feed-mask").addEventListener("contextmenu",e=>e.currentTarget.remove())');
        await open('#feed-mask');
        await choose();
        await go('/',makePost('/frank/reel/B/',box(blocked+mask)));
        await open('#feed-mask');
        await run('document.querySelector("#permalink").href="/reel/E/"');
        await choose(false);
        await go('/',makePost('/p/B/',box(blocked+'<button id="small" style="position:absolute;inset:0;width:46px;height:46px">Mute</button>')));
        await noPost('#small');
        await go('/',makePost('/p/B/',box(blocked.replace('pointer-events:none','pointer-events:none;visibility:hidden')+mask)));
        await open('#feed-mask');
        await choose();
        // Multiple player nodes do not make a single post with one clip ambiguous.
        await go('/',makePost('/p/B/',box(blocked+blocked.replace('pointer-events:none','position:absolute;inset:0;pointer-events:none')+mask)));
        await open('#feed-mask');
        await choose();
        await go('/',makePost('/p/B/',box(blocked+'<div role="dialog" style="position:absolute;inset:0">'+mask+'</div>')));
        await noPost('#feed-mask');
        const controlled = box(blocked + mask).replace('<div ', '<div data-visualcompletion="ignore-late-mutation" ');
        await go('/',makePost('/p/B/',controlled));
        assert.equal(await run('document.querySelector("video").controls'),true, 'Native controls should be enabled');
        await open('#feed-mask');
        await choose();
        const cover = '<img src="https://cdn.example.invalid/photo.jpg" id="cover" width="240" height="160" style="position:absolute;inset:0">';
        await go('/',makePost('/p/B/',box(blocked + cover)));
        await open('#cover');
        await choose();
        await go('/',makePost('/p/D/',box('<div style="width:5px;position:absolute;overflow:hidden">'+blocked+'</div>'+cover)));
        await open('#cover',true,'image');
        await choose(true,'.jpg');
        console.log('Native controls, full-size poster and clipped neighbour passed');
        console.log('Home-feed video masks, post identity, ZIP, changed media and exclusions passed');
        const feedFiles=files().length;
        requests.length=0;
        await go('/', feed.replace('/frank/reel/B/','/p/D/').replace('<article>','<article><div id="plain" style="height:60px"></div></article><article>').replace('id="permalink"', 'id="other"')+withPlayer);
        await open('video');
        await choose();
        assert.deepEqual(requests,['1']);
        await noPost('#plain');
        const post = '<section><main role="main"><article>' + player + '<section>' + buttons + '</section></article></main></section>';
        await go('/frank/reel/E/',post);
        await open('video');
        await choose();
        assert.equal(requests.at(-1),'4');
        await go('/p/C/?img_index=2',post.replace(player,'<div style="position:relative">'+player+'<div id="mask" style="position:absolute;inset:0"></div></div>'));
        await open('#mask');
        await choose();
        assert.equal(requests.at(-1),'2');
        await open('#mask');
        await run('history.replaceState({}, "", "/p/C/?img_index=1")');
        await choose(false);
        assert.equal(await run('document.querySelectorAll("[data-downloader-notice]").length'),1);
        await go('/p/D/',post);
        await open('video');
        await choose(false);
        const list = '<div style="display:flex;overflow:hidden;width:240px">' +
            '<li style="display:block;min-width:240px;position:relative" class="slide">' + player +
            '<div id="overlay" role="presentation" style="position:absolute;inset:0"></div></li>' +
            '<li style="display:block;min-width:240px" class="slide">' + player + '</li></div>';
        const fromMain = '<section><main role="main">' + list + '<section>' + buttons + '</section></main></section>';
        const clip = {media_type:2, video_versions:[{url:'https://cdn.example.invalid/movie.mp4'}]};
        const metadata = {code:'J', user:{username:'album'}, taken_at:1698000000, carousel_media:[{...clip,pk:'777'},
            {media_type:2,pk:'888',video_versions:[{url:'https://cdn.example.invalid/movie.mp4?old'}]}]};
        await go('/p/J/',fromMain + '<script type="application/json">' + JSON.stringify(metadata) + '</script>');
        await open('#overlay');
        await choose();
        assert.ok(files().some(name=>name.includes('album-777_1')));
        await run('document.body.insertAdjacentHTML("beforeend",\'<div role="dialog" id="modal" style="position:fixed;inset:0"></div>\')');
        await open('#modal',false);
        await ui('menu.hidePopup();return true;');
        assert.equal(files().length,feedFiles+4);
        const photo = '<img width="240" height="160" src="https://cdn.example.invalid/photo.jpg">';
        await go('/',feed.replace('/frank/reel/B/','/p/D/').replace('<article>','<article>'+photo));
        await open('img',true,'image');
        await choose(true,'.jpg');
        await open('img',true,'image');
        assert.deepEqual(await choose(true,'.zip'),['.jpg']);
        await go('/p/C/?img_index=1',post.replace(player,'<div style="position:relative">'+photo.replace('<img ','<img style="pointer-events:none" ')+
            '<div id="photo-mask" style="position:absolute;inset:0"></div></div>'));
        await open('#photo-mask',true,'image');
        await choose(true,'.jpg');
        await open('#photo-mask',true,'image');
        assert.deepEqual(await choose(true,'.zip'),['.jpg','.mp4']);
        const outer = '<div style="position:relative;width:240px"><li>'+photo+'</li>' +
            '<div id="outer-mask" style="position:absolute;inset:0"></div></div>';
        await go('/p/D/',post.replace(player,outer));
        await run('document.getElementById("outer-mask").addEventListener("contextmenu",e=>e.currentTarget.remove())');
        await open('#outer-mask',true,'image');
        await choose(true,'.jpg');
        await go('/frank/reel/E/',post);
        await open('video');
        assert.deepEqual(await choose(true,'.zip'),['.mp4']);
        // No player or post at the click point, even when another video is
        // available. Both commands must be present, with no download or lookup.
        const blank='<div id="blank" style="height:80px"></div>';
        for (const route of ['/', '/following/feed/?source=test']) {
            await go(route,blank+front);
            await noPost('#blank');
            const count=requests.length;
            await open('#blank');
            await choose(false,'.zip');
            assert.equal(requests.length,count);
        }
        console.log('Firefox native photo and video submenu passed');
    } finally { socket.destroy(); }
}
