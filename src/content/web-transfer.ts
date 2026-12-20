import { manifestRoute,webUrl } from '../shared/web-video';
import { layeredPlayers, listedResource, picturePlaylist } from './web-video/layered';
import { groupedFormats } from './web-video/player-formats';
import { regional, articleClip } from './web-video/providers/regional';
import { regionalHost,domain,mainlandId,type PlayerData } from '../shared/player-data';
import { provider } from './web-video/providers/common';
import { siteSources } from './web-video/site-sources';
import type { PublishedGroup } from '../shared/published-sources';
import { publishedSite, publishedMedia, watchStoreTrailers } from './web-video/providers/published-media';
import { playerCatalog } from './web-video/providers/player-catalog';
import { phPlaylist } from '../shared/ph-media';
import { pornhubCatalog } from './web-video/providers/pornhub';

// No recording begins at page load. Only a user-approved command in the
// extension's background page can consume the one-use player reference.
(() => {
    const ph = location.protocol === 'https:' && /(^|\.)pornhub\.(?:com|org)$/.test(location.hostname);
    let selected: { key: string; video: HTMLVideoElement; src: string; url: string; expires: number } | undefined;
    const trusted = (sender: browser.runtime.MessageSender | undefined) =>
        sender?.id === browser.runtime.id &&
        !sender.tab && sender.url === browser.runtime.getURL('_generated_background_page.html');
    function preparePlayback(video: HTMLVideoElement) {
        if (!('mozCaptureStream' in video || 'captureStream' in video) || video.mediaKeys || video.srcObject ||
            !Number.isFinite(video.duration) || video.duration <= 0 || !video.currentSrc.startsWith('blob:')) return;
        const key = crypto.randomUUID();
        selected = { key, video, src: video.currentSrc, url: location.href, expires: Date.now() + 15 * 60000 };
        setTimeout(() => { if (selected?.key === key) selected = undefined; }, 15 * 60000);
        return key;
    }
    Object.assign(globalThis, { preparePlayback });
    // An event page may go to sleep or a player may fill the Resource Timing
    // buffer before the user opens the menu. Retain only a bounded set of
    // manifest addresses in that exact document, not media bytes or headers.
    if(!ph && location.protocol==='https:' && !/(^|\.)(youtube(-nocookie)?|redgifs|reddit|redtube)\.com(\.br)?$/.test(location.hostname)) {
        const manifests=new Map<string,{kind:'hls'|'dash';when:number;page:string}>();
        browser.runtime.onMessage.addListener((m,sender)=>{
            if(!trusted(sender) || m?.type!=='frame-playlist' || !['hls','dash'].includes(m.kind) ||
                typeof m.url!=='string' || m.url.length>16384 || !m.url.startsWith('https://') ||
                m.page!==location.href.split('#')[0])return;
            manifests.delete(m.url);
            manifests.set(m.url,{ kind:m.kind,when:Date.now(),page:m.page });
            if(manifests.size>24)manifests.delete(manifests.keys().next().value!);
        });
        // Long episodes can evict the master playlist from Resource Timing.
        // Firefox can also withhold cross-origin webRequest observations.
        const watch=/(^|\.)(?:espn\.com|nationalgeographic\.com|anime\.nexus)$/.test(location.hostname);
        if(typeof PerformanceObserver!=='undefined') {
            const observer=new PerformanceObserver(list=>{
                for(const { name } of list.getEntries()){
                    if(name.length>16384 || !/\.(?:mpd|m3u8)(?:[?#]|$)|\/(?:hls|dash)\//i.test(name))continue;
                    const entry=listedResource(name);
                    if(!entry || (!watch && !document.querySelector(layeredPlayers)))continue;
                    manifests.delete(entry.url);
                    manifests.set(entry.url,{ kind:entry.kind,when:Date.now(),page:location.href.split('#')[0] });
                    if(manifests.size>24)manifests.delete(manifests.keys().next().value!);
                }
            });
            observer.observe({ type:'resource',buffered:true });
        }
        const currentLists=()=>[...manifests].filter(([,m])=>m.page===location.href.split('#')[0] &&
            Date.now()-m.when<3600000).reverse().map(([url,m])=>({ url,kind:m.kind }));
        const framePlaylists=()=>{
            const entries=currentLists();
            if(document.querySelectorAll('video').length===1) {
                for(const r of performance.getEntriesByType('resource').slice(-128).reverse()) {
                    if(entries.length>=24)break;
                    const url=webUrl(r.name);
                    const kind=url && manifestRoute(url);
                    if(url && kind && !entries.some(m=>m.url===url.href))entries.push({ url:url.href,kind });
                }
            }
            return entries;
        };
        window.addEventListener('pagehide',()=>manifests.clear());
        Object.assign(globalThis,{ framePlaylists,groupedFormats,layeredPlayers,
            surfacePlaylist:(box:Element)=>picturePlaylist(box,currentLists()) });
    }
    if(location.protocol==='https:' && regionalHost(location.hostname)){
        const tracks=new Map<string,PlayerData & {when:number}>();
        if(domain(location.hostname,'bilibili.com')){
            browser.runtime.onMessage.addListener((m,sender)=>{
                if(!trusted(sender) || m?.type!=='bili-renditions' || m.origin!==location.origin ||
                    !Array.isArray(m.pairs) || m.pairs.length>16 || !m.pairs.length)return;
                const page=new URL(location.href);
                if(mainlandId(page)!==m.id || (page.searchParams.get('p') || '1')!==m.part)return;
                const key=m.id+'/'+m.part+'/'+m.cid;
                tracks.delete(key);
                tracks.set(key,{ when:Date.now(),duration:m.duration,pairs:m.pairs });
                if(tracks.size>3)tracks.delete(tracks.keys().next().value!);
            });
            window.addEventListener('pagehide',()=>tracks.clear());
        }
        Object.assign(globalThis,{ articleClip,regional:(video:HTMLVideoElement)=>regional(video,key=>{
            const hit=tracks.get(key);
            if(hit && Date.now()-hit.when<1800000)return { pairs:hit.pairs,duration:hit.duration };
        }) });
    }
    if(location.origin==='https://store.steampowered.com')Object.assign(globalThis,{ publishedMedia:watchStoreTrailers() });
    if(location.protocol==='https:' && publishedSite(location.hostname)) {
        // The event page can unload between playback and the native menu.
        // Retain a bounded set only in the originating document, for 10 min.
        let recent:{ page:string; at:number; items:PublishedGroup[]; size:number }[]=[];
        let expiry=0;
        const clear=()=>{recent=[];clearTimeout(expiry);};
        const current=()=>{
            const now=Date.now(),page=location.href.split('#')[0];
            recent=recent.filter(r=>r.page===page && now-r.at<600000);
            return recent.flatMap(r=>r.items);
        };
        browser.runtime.onMessage.addListener((m,sender)=>{
            if(!trusted(sender) || m?.type!=='published-video-groups' || m.page!==location.href.split('#')[0] ||
                !Array.isArray(m.groups) || !m.groups.length || m.groups.length>16)return;
            current();
            const size=JSON.stringify(m.groups).length;
            if(size>196608)return;
            recent.unshift({ page:m.page,at:Date.now(),items:m.groups,size });
            while(recent.length>8 || recent.reduce((n,g)=>n+g.size,0)>393216)recent.pop();
            clearTimeout(expiry);
            expiry=window.setTimeout(clear,600000);
        });
        window.addEventListener('pagehide',clear);
        Object.assign(globalThis,{ publishedMedia:(video:HTMLVideoElement,seen:string[])=>publishedMedia(video,seen,current()) });
    }
    if(location.protocol==='https:' && provider(location.hostname))Object.assign(globalThis,{ siteSources });
    window.addEventListener('pagehide', () => { selected = undefined; });

    if (/(^|\.)youtube(?:-nocookie)?\.com$/.test(location.hostname)) {
        // A document-scoped cache, accessible only from the isolated probe.
        // The background checks the player's current media identity again.
        const seen = new Map<string,{url:string;kind:string;time:number}>();
        browser.runtime.onMessage.addListener((m,sender)=>{
            if (!trusted(sender) || m?.type!=='player-media' || m.origin!==location.origin ||
                !['yt-file','sabr'].includes(m.kind) || typeof m.url!=='string' || m.url.length>16384 ||
                !/^https:\/\/[\w.-]+\.googlevideo\.com\/videoplayback\?/.test(m.url)) return;
            const params=new URL(m.url).searchParams;
            const id=params.get('id');
            if (!id) return;
            const key = id+'/'+m.kind+'/'+(params.get('itag')||'');
            seen.delete(key);
            seen.set(key,{ url:m.url,kind:m.kind,time:Date.now() });
            if (seen.size>16) seen.delete(seen.keys().next().value!);
        });
        window.addEventListener('pagehide',()=>seen.clear());
        Object.assign(globalThis,{
            observedMedia:()=>[...seen.values()].filter(r=>Date.now()-r.time<3600000).reverse()
        });
    }

    if (location.protocol==='https:' && /(^|\.)redgifs\.com$/.test(location.hostname)) {
        // Resource Timing has a small page-wide buffer. Keep only actual
        // RedGIFs playlist addresses in this isolated document, never headers.
        const recent=new Map<string,number>();
        const observer=new PerformanceObserver(list=>{
            for (const { name } of list.getEntries()) {
                if(name.length>16384 || !/^https:\/\/api\.redgifs\.com\/v2\/gifs\/[a-z0-9]{6,96}\/[\w-]+\.m3u8(?:[?#]|$)/i.test(name)) continue;
                recent.delete(name);
                recent.set(name,Date.now());
                if(recent.size>40) recent.delete(recent.keys().next().value!);
            }
        });
        observer.observe({ type:'resource',buffered:true });
        window.addEventListener('pagehide',()=>recent.clear());
        Object.assign(globalThis,{ clipPlaylists:()=>[...recent].reverse().filter(([,t])=>Date.now()-t<3600000).map(([u])=>u) });
    }
    const rt = location.protocol==='https:' && /(^|\.)redtube\.com(?:\.br)?$/.test(location.hostname);
    if (ph || rt) {
        if(rt)Object.assign(globalThis,{ playerCatalog });
        // A long page can evict the master playlist from performance entries.
        const manifests = new Map<string, number>();
        let page = location.pathname + location.search;
        function checkPage() {
            if (page !== location.pathname + location.search) {
                manifests.clear();
                page = location.pathname + location.search;
            }
        }
        function remember(raw: string) {
            if (!isMediaHost(raw) || !/\.m3u8$/i.test(new URL(raw).pathname)) return;
            checkPage();
            manifests.delete(raw);
            manifests.set(raw, Date.now());
            if (manifests.size > 16) manifests.delete(manifests.keys().next().value!);
        }
        const observer = new PerformanceObserver(list => {
            for (const entry of list.getEntries()) remember(entry.name);
        });
        observer.observe({ type: 'resource', buffered: true });
        window.addEventListener('pagehide', () => manifests.clear());
        function videoPlaylists() {
            checkPage();
            return [...manifests].filter(([, stamp]) => Date.now() - stamp < 2 * 3600000)
                .map(([url]) => url).reverse()
                .sort((a, b) => Number(b.includes('/master.m3u8')) - Number(a.includes('/master.m3u8')));
        }
        Object.assign(globalThis,{ videoPlaylists });
        if(ph)Object.assign(globalThis,{
            publishedMedia:(video:HTMLVideoElement,seen:string[])=>pornhubCatalog(video,[...videoPlaylists(),...seen])
        });
        browser.runtime.onMessage.addListener((m, sender) => {
            if (sender.id !== browser.runtime.id) return;
            if (m?.type === 'observed-playlist' && !sender.tab && m.url && m.page === location.href.split('#')[0]) {
                remember(m.url);
            }
        });
    }

    function isMediaHost(raw: string) {
        if (typeof raw !== 'string' || raw.length > 16384 || !/^https:\/\/[-\w.]+\.(?:phncdn|rdtcdn)\.com\//i.test(raw)) return false;
        const u = new URL(raw);
        if(ph)return phPlaylist(raw);
        return !u.username && !u.password && u.hostname.endsWith('.rdtcdn.com') && u.pathname.startsWith('/hls/');
    }
    browser.runtime.onConnect.addListener(port => {
        if (!port.name.startsWith('playback-') || !trusted(port.sender)) return;
        const source = selected;
        if (!source || port.name !== 'playback-' + source.key || source.expires < Date.now()) {
            port.disconnect();
            return;
        }
        selected = undefined;
        const { video, src, url } = source;
        const valid = () => video.isConnected && location.href === url && video.currentSrc === src &&
            !video.mediaKeys && !video.srcObject && !video.closest('.ad-showing,.ad-interrupting');
        const events = new AbortController();
        const opts = { signal: events.signal };
        let stream: MediaStream | undefined, recorder: MediaRecorder | undefined;
        let ended = false, done = false;
        const wasPaused = video.paused;
        const loop = video.loop;
        const start = video.currentTime;
        const speed = video.playbackRate;
        const send = (value: unknown) => { try { port.postMessage(value); } catch { /* Closed tab. */ } };
        const finish = (ok = false) => {
            if (done) return;
            done = true;
            events.abort();
            if (recorder && recorder.state !== 'inactive') recorder.stop();
            stream?.getTracks().forEach(track => track.stop());
            if (valid()) {
                if (loop) video.loop = true;
                if (video.playbackRate === 1 && speed !== 1) video.playbackRate = speed;
                if (!ok && wasPaused) video.pause();
                if (!ok && Number.isFinite(start)) video.currentTime = start;
            }
            send({ done: true, ok });
        };
        const cancel = () => finish(false);
        port.onDisconnect.addListener(cancel);
        async function begin() {
            if (!valid() || !Number.isFinite(video.duration) || video.duration <= 0) return cancel();
            video.pause();
            if (loop) video.loop = false;
            if (video.playbackRate !== 1) video.playbackRate = 1;
            if (video.currentTime > 0.05 || video.ended) {
                video.currentTime = 0;
                await new Promise<void>(resolve => {
                    video.addEventListener('seeked', () => resolve(), { once: true, ...opts });
                    setTimeout(resolve, 6000);
                });
            }
            if (done || !valid() || video.currentTime > 0.35) return cancel();
            const element = video as HTMLVideoElement & { mozCaptureStream?(): MediaStream; captureStream(): MediaStream };
            stream = element.mozCaptureStream?.() || element.captureStream();
            if (!stream.getVideoTracks().length) return cancel();
            const mimeType = 'video/webm;codecs=vp8,opus';
            recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4000000 });
            recorder.ondataavailable = e => {
                if (done) return;
                if (!valid()) return cancel();
                if (e.data.size) send({ chunk: e.data, seconds: video.currentTime, duration: video.duration });
            };
            recorder.onerror = cancel;
            recorder.onstop = () => finish((ended || video.ended) && valid());
            video.addEventListener('ended', () => {
                ended = true;
                if (recorder?.state !== 'inactive') recorder?.stop();
            }, opts);
            for (const type of ['seeking', 'emptied', 'encrypted', 'error']) {
                video.addEventListener(type, cancel, opts);
            }
            video.addEventListener('ratechange', () => { if (video.playbackRate !== 1) cancel(); }, opts);
            video.addEventListener('pause', () => {
                if (!video.ended && recorder?.state === 'recording') recorder.pause();
            }, opts);
            video.addEventListener('playing', () => { if (recorder?.state === 'paused') recorder.resume(); }, opts);
            recorder.start(2000);
            await video.play();
        }
        void begin().catch(cancel);
    });
})();
