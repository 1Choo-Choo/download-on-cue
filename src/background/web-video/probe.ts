import type { PlayerData } from '../../shared/player-data';
import type { DeclaredSource, MediaDetails, SiteCatalog } from '../../shared/web-video';

interface PlayerSnapshot extends PlayerData {
    requireVod?: boolean;
    error?: string;
    src?: string;
    playerSrc?: string;
    thumbnail?: string;
    clip?: string;
    tile?: boolean;
    scoped?: boolean;
    catalog?: boolean;
    parents?: string[];
    manifests?: {url:string;kind:'hls'|'dash'}[];
    mime?: string;
    details?: MediaDetails;
    alternatives?: DeclaredSource[];
    local?: {blob:Blob;ext:string};
    playback?: {key:string;duration:number};
    youtubeId?: string;
    observed?: {kind:string;url:string}[];
    sources?: string[];
}

// Serialized by scripting.executeScript. Keep this function self-contained.
// It runs in the clicked frame once, only after the native command.
export async function inspectPlayer(id: number | null, expected: string, documentUrl: string, previews=true): Promise<PlayerSnapshot> {
    if (documentUrl !== location.href) return { error: 'The page changed. Try again on the current video.' };
    let player: HTMLVideoElement | null | undefined;
    if (id === null) {
        const candidates=[...document.querySelectorAll('video')];
        for(const host of document.querySelectorAll('shreddit-player')) {
            if(host.shadowRoot) candidates.push(...host.shadowRoot.querySelectorAll('video'));
        }
        const visible = candidates.filter(v => {
            const r = v.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 &&
                r.left < innerWidth && v.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true });
        });
        if (visible.length !== 1) return {
            error: visible.length ?
                'Several videos are visible. Right-click the specific video or open it on its own page.' :
                'No video is visible in this tab. Start playback or open an embedded video on its own page.'
        };
        player = visible[0];
    } else {
        let target:Element|null=null;
        try { target=browser.menus.getTargetElement(id) || null; } catch { /* The tile can outlive its player. */ }
        // A canvas has no currentSrc. Use only the single manifest bound
        // to this trusted menu event, never arbitrary media on the page.
        const surface=(globalThis as {resolveSurface?:(el:Element|null,id:number)=>
            {url:string;kind:'hls'|'dash'}|undefined}).resolveSurface?.(target,id);
        if(surface)return { scoped:true,requireVod:true,playerSrc:surface.url,
            sources:[surface.url],manifests:[surface] };
        if (location.protocol==='https:' && /(^|\.)redgifs\.com$/.test(location.hostname)) {
            const helpers=globalThis as {
                resolveRedTile?:(target:Element|null,id:number)=>{clip:string;duration?:number;protectedMedia:boolean}|undefined;
                clipPlaylists?:()=>string[];
            };
            const tile=helpers.resolveRedTile?.(target,id);
            if (tile) {
                if(tile.protectedMedia) return { error:'This player uses protected or live media.' };
                return { tile:true,clip:tile.clip,details:{ duration:tile.duration },sources:helpers.clipPlaylists?.() || [] };
            }
        }
        if(/(^|\.)(?:bbc\.com|bbc\.co\.uk)$/.test(location.hostname)) {
            const clip=(globalThis as { resolveArticle?:(element:Element|null,id:number)=>string|undefined })
                .resolveArticle?.(target,id);
            if(clip)return { request:{ site:'bbc',id:clip },playerSrc:'bbc/'+clip,scoped:true,sources:[] };
        }
        const hit = (globalThis as { resolveWebVideo?: (element: Element | null,id:number,expected:string) =>
            { video: HTMLVideoElement; src:string; feedId?:string; mime?:string; bbcId?:string; dimensions?:MediaDetails } | undefined })
            .resolveWebVideo?.(target,id,expected);
        if (hit?.bbcId && /(^|\.)(?:bbc\.com|bbc\.co\.uk|bbci\.co\.uk)$/.test(location.hostname) &&
            !hit.video.isConnected && !hit.video.mediaKeys && !hit.video.srcObject &&
            (!expected || expected===hit.src) && (!hit.video.currentSrc || hit.video.currentSrc===hit.src)) {
            return { request:{ site:'bbc',id:hit.bbcId },playerSrc:'bbc/'+hit.bbcId,scoped:true,sources:[] };
        }
        if(hit?.dimensions && !hit.video.isConnected && !hit.video.mediaKeys && !hit.video.srcObject &&
            (!expected || expected===hit.src) && (!hit.video.currentSrc || hit.video.currentSrc===hit.src)) {
            return { src:hit.src,playerSrc:hit.src,mime:hit.mime,scoped:true,details:hit.dimensions };
        }
        player = hit?.video || (target instanceof HTMLVideoElement ? target : target?.closest('video'));
        // Firefox can recognize video under an overlay while returning the
        // overlay element or a component host as the target. Only use the
        // native media URL from this exact frame, never the first video.
        if(!player && expected && /^(?:https:|blob:https:)/.test(expected)) {
            const roots=new Set<Document|ShadowRoot>([document]);
            for(let el=target,i=0;el && i<8;i++) {
                if(el.shadowRoot)roots.add(el.shadowRoot);
                const root=el.getRootNode();
                if(root instanceof ShadowRoot)roots.add(root);
                el=el.parentElement || (root instanceof ShadowRoot ? root.host : null);
            }
            const matches=[...roots].flatMap(root=>[...root.querySelectorAll('video')]).filter(v=>
                v.isConnected && (v.currentSrc || v.src)===expected);
            if(matches.length===1)player=matches[0];
            else if(matches.length>1 && matches.length<=16 && matches.every(v=>!v.mediaKeys && !v.srcObject &&
                !v.error && v.duration!==Infinity && v.videoWidth===matches[0].videoWidth && v.videoHeight===matches[0].videoHeight)) {
                const visible=matches.filter(v=>v.checkVisibility({ checkOpacity:true,checkVisibilityCSS:true }) &&
                    v.getBoundingClientRect().width>0 && v.getBoundingClientRect().height>0);
                if(visible.length===1)player=visible[0];
            }
        }
        if (hit && (!hit.video.isConnected || hit.src !== (hit.video.currentSrc || hit.video.src) ||
            (hit.feedId && hit.feedId!==hit.video.closest('[data-feed-item-id]')?.getAttribute('data-feed-item-id')))) {
            return { error: 'The video changed. Right-click the current video again.' };
        }
    }
    if (!player?.isConnected) return { error: 'The selected player is gone. Right-click the video again.' };
    if (player.mediaKeys) return { error: 'This player uses protected media.' };
    if (player.srcObject) return { error: 'Live video and camera streams are unsupported.' };
    const src = player.currentSrc || player.src;
    if (expected && /^(https?|blob):/.test(expected) && src && src !== expected) {
        return { error: 'The video changed. Right-click the current video again.' };
    }
    if (player.error && !/\.(m3u8|mpd)(?:[?#]|$)/i.test(src)) return { error: 'Start playback and try again.' };
    const details = {
        width: player.videoWidth || undefined, height:player.videoHeight || undefined,
        duration: Number.isFinite(player.duration) && player.duration>0 ? player.duration : undefined
    };
    const redgifs = /(^|\.)redgifs\.com$/.test(location.hostname);
    // A feed can retain the first watch URL while recycling the player.
    // Only consult that URL on a standalone page without a feed container.
    function clipName(video: HTMLVideoElement) {
        if (!redgifs) return;
        const slug=(raw:string)=>{
            if (!/^https?:/.test(raw)) return;
            const u=new URL(raw);
            if (!/(^|\.)redgifs\.com$/.test(u.hostname)) return;
            return u.pathname.match(/\/([a-z0-9]{6,96})(?:[-_.](?:mobile|hd|sd|poster|thumb|silent|\d+p))*\.(?:mp4|webm|webp|avif|jpg|jpeg|png|m3u8)$/i)?.[1];
        };
        const card=video.closest('[data-feed-item-id]');
        const feedId=card?.getAttribute('data-feed-item-id')?.trim();
        if(feedId && /^[a-z0-9]{6,96}$/i.test(feedId)) return feedId;
        const cover=video.closest('.Player')?.querySelector<HTMLImageElement>('img[src]');
        const own=slug(src) || slug(video.poster) || slug(cover?.currentSrc || cover?.src || '');
        if (own) return own;
        let node:Element|null=video.parentElement;
        for(let i=0;node && i<6 && !node.matches('body,main,html');i++,node=node.parentElement) {
            if (node.querySelectorAll('video').length!==1) break;
            const links=new Set([...node.querySelectorAll<HTMLAnchorElement>('a[href*="/watch/"],a[href*="/ifr/"]')]
                .map(a=>/(^|\.)redgifs\.com$/.test(a.hostname) && a.pathname.match(/^\/(?:watch|ifr)\/([a-z0-9]{6,96})\/?$/i)?.[1]).filter(Boolean));
            if (links.size===1) return [...links][0] || undefined;
        }
        if(!card && !video.closest('.previewFeed,.homeFeed,.GifPreview') &&
            document.querySelectorAll('video').length===1) {
            return location.pathname.match(/^\/(?:watch|ifr)\/([a-z0-9]{6,96})\/?$/i)?.[1];
        }
    }
    const clip = clipName(player);
    // Keep a single small JPEG of the selected frame. Never fetch posters,
    // capture the tab, change playback or keep a frame from another player.
    function thumbnail(video:HTMLVideoElement) {
        try {
            if (video.mediaKeys || video.srcObject || video.readyState<2 || !video.videoWidth || !video.videoHeight ||
                video.error || !video.isConnected || video.duration===Infinity ||
                video.closest('.ad-showing,.ad-interrupting,[data-advertisement]'))return;
            const width=192, height=108;
            const canvas=document.createElement('canvas');
            canvas.width=width;
            canvas.height=height;
            const ctx=canvas.getContext('2d',{ alpha:false });
            if(!ctx)return;
            const scale=Math.max(width/video.videoWidth,height/video.videoHeight);
            const w=width/scale,h=height/scale;
            ctx.drawImage(video,(video.videoWidth-w)/2,(video.videoHeight-h)/2,w,h,0,0,width,height);
            const image=canvas.toDataURL('image/jpeg',.74);
            if(image.length<=24576 && image.startsWith('data:image/jpeg;base64,'))return image;
        } catch { /* Cross-origin or unreadable frames keep the play icon. */ }
    }
    const selection = { details, clip, playerSrc:src, thumbnail:previews ? thumbnail(player) : undefined };
    const helpers = globalThis as {
        preparePlayback?: (video: HTMLVideoElement) => string | undefined;
        playerCatalog?: (video:HTMLVideoElement)=>Promise<DeclaredSource[]>;
        siteSources?:(video:HTMLVideoElement)=>Promise<SiteCatalog>;
        publishedMedia?:(video:HTMLVideoElement,observed:string[])=>Promise<DeclaredSource[]>;
        framePlaylists?:()=>NonNullable<PlayerSnapshot['manifests']>;
        surfacePlaylist?:(box:Element)=>NonNullable<PlayerSnapshot['manifests']>[number]|undefined;
        layeredPlayers?:string;
        groupedFormats?:(video:HTMLVideoElement,observed:string[])=>DeclaredSource[];
        regional?:(video:HTMLVideoElement)=>PlayerData;
        videoPlaylists?: () => string[];
        clipPlaylists?: () => string[];
        observedMedia?: () => { url:string; kind:string }[];
    };
    // A processed episode can retain the last episode in Resource Timing.
    // Use only this document route's playlist, even for a hidden MediaSource.
    const box=helpers.layeredPlayers && player.closest(helpers.layeredPlayers);
    const processed=box && src.startsWith('blob:') && (box.querySelector('.video-processing-container canvas') ||
        /(^|\.)anime\.nexus$/.test(location.hostname));
    if(processed && box) {
        if(player.closest('[data-drm],[data-encrypted],.ad-showing,.ad-interrupting,[data-advertisement]')) {
            return { error:'Wait for an unprotected video to start.' };
        }
        const list=helpers.surfacePlaylist?.(box);
        if(list) {
            const key=helpers.preparePlayback?.(player);
            return { ...selection,scoped:true,requireVod:true,manifests:[list],sources:[list.url],
                playback:key?{ key,duration:player.duration }:undefined };
        }
        if(player.duration===Infinity)return { error:'No finished video playlist matched this player.' };
    }
    if(helpers.publishedMedia) {
        const ph=/(^|\.)pornhub\.(?:com|org)$/.test(location.hostname);
        const owner=ph ? player.closest('[data-video-id],[data-video-vkey],a[href]') : null;
        const identity=()=>[owner?.getAttribute('data-video-id'),owner?.getAttribute('data-video-vkey'),
            owner?.getAttribute('href')].join('\n');
        const initial=identity();
        if(ph && player.closest('.mgp_adContainer,.mgp_adVideo,.mgp_adsWrapper,[data-ad-id],.ad-showing,.ad-interrupting,[data-advertisement]')) {
            return { error:'Wait for the main video to start.' };
        }
        const poster=player.poster;
        const observed=[...helpers.framePlaylists?.().map(m=>m.url) || [],
            ...performance.getEntriesByType('resource').slice(-240).map(r=>r.name).filter(u=>u.length<=16384)];
        const alternatives=await helpers.publishedMedia(player,observed).catch(()=>[]);
        if(documentUrl!==location.href || !player.isConnected || poster!==player.poster ||
            (ph && (owner!==player.closest('[data-video-id],[data-video-vkey],a[href]') || initial!==identity())) ||
            src!==(player.currentSrc || player.src) || player.mediaKeys || player.srcObject) {
            return { error:'The video changed. Right-click the current video again.' };
        }
        // Never fall through to the whole document's playlist history for
        // an unrecognized tile or one of several independent players.
        if(ph && !alternatives.length && src.startsWith('blob:') &&
            (player.closest('a[href]') || document.querySelectorAll('video').length>1)) {
            return { error:'Open this video on its own page, start the main video and try again.' };
        }
        if(alternatives.length && player.duration===Infinity) {
            const lists=alternatives.filter(f=>/mpegurl|dash\+xml/.test(f.mime));
            if(lists.length)return { ...selection,catalog:true,scoped:true,requireVod:true,
                alternatives:lists,sources:lists.map(f=>f.url) };
        }
        if(alternatives.length && player.duration!==Infinity) {
            const key=helpers.preparePlayback?.(player);
            return { ...selection,catalog:true,scoped:true,alternatives,sources:alternatives.map(f=>f.url),
                playback:key?{ key,duration:player.duration }:undefined };
        }
    }
    // Some on-demand MediaSource players report Infinity until the final
    // segment is buffered. Only consider playlists with a provable end.
    if (player.duration===Infinity) {
        if (player.closest('[data-ad-id],.ad-showing,.ad-interrupting,[data-advertisement]')) {
            return { error:'Wait for the main video to start.' };
        }
        const manifests=helpers.framePlaylists?.() || [];
        const own=helpers.groupedFormats?.(player,manifests.map(m=>m.url))?.filter(
            f=>/mpegurl|dash\+xml/.test(f.mime)) || [];
        const single=[...document.querySelectorAll('video')].filter(v=>v.currentSrc || v.src).length===1;
        const explicit=/^https?:\/\/.+\.(m3u8|mpd)(?:[?#]|$)/i.test(src) ? [src] : [];
        const observed=single && !own.length && !explicit.length ?
            [...manifests.map(m=>m.url),...performance.getEntriesByType('resource').slice(-160).reverse()
                .map(r=>r.name).filter(s=>s.length<=16384 && /^https?:\/\/.+\.(m3u8|mpd)(?:[?#]|$)/i.test(s))]:[];
        const sources=[...new Set([...explicit,...own.map(f=>f.url),...observed])].filter(
            s=>!/(?:^|[/_.-])(?:adverts?|ads?|preroll|promos?)[/_.-]/i.test(s)).slice(0,8);
        if (!sources.length) return { error:'No finished video playlist was found. Live streams are unsupported.' };
        return { ...selection,scoped:true,requireVod:true,sources,manifests,alternatives:own };
    }
    if(helpers.regional) {
        const data=helpers.regional(player);
        if(data.blocked)return { error:'This player uses restricted media.' };
        if(data.request || data.pairs?.length) {
            const key=helpers.preparePlayback?.(player);
            details.duration ||= data.duration;
            const current=/^https?:/.test(src) && /\.(mp4|m3u8|mpd)(?:[?#]|$)/i.test(src) ? [src] : [];
            // Use only the selected video when multiple players are present.
            const lists=document.querySelectorAll('video').length===1 ? performance.getEntriesByType('resource')
                .map(r=>r.name).filter(s=>s.length<16384 && /^https:/.test(s) && /\.(m3u8|mpd)(?:[?#]|$)/i.test(s))
                .slice(-10).reverse() : [];
            return { ...selection,...data,scoped:true,catalog:true,sources:[...current,...lists],
                playback:key ? { key,duration:player.duration } : undefined };
        }
    }
    const catalogSite=location.protocol==='https:' && /(^|\.)(?:pornhub\.(?:com|org)|redtube\.com(?:\.br)?)$/.test(location.hostname);
    if(catalogSite && !details.duration && /(^|\.)redtube\.com(?:\.br)?$/.test(location.hostname)) {
        const id=player.closest('#redtube-player')?.getAttribute('data-video-id');
        if(id && location.pathname.match(/^\/(\d+)\/?$/)?.[1]===id) {
            const tag=document.querySelector<HTMLMetaElement>('meta[property="video:duration"],meta[property="og:video:duration"],meta[itemprop="duration"]');
            const value=tag?.content?.trim() || '';
            const parts=value.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/i);
            const seconds=parts ? (+parts[1] || 0)*3600+(+parts[2] || 0)*60+(+parts[3] || 0) : Number(value);
            if(seconds>0 && seconds<86400) details.duration=seconds;
        }
    }
    if((catalogSite && helpers.playerCatalog) || helpers.siteSources) {
        const panel=player.closest('[data-video-id]');
        const ownerId=panel?.getAttribute('data-video-id');
        const poster=player.poster;
        const site=await helpers.siteSources?.(player).catch(()=>undefined);
        if(site?.changed)return { error:'The selected post changed. Right-click it again.' };
        if(site?.blocked)return { error:'This player uses protected or live media.' };
        const list=site?.sources ?? (await helpers.playerCatalog?.(player).catch(()=>[])) ?? [];
        if (documentUrl!==location.href || !player.isConnected || (poster && poster!==player.poster) || panel!==player.closest('[data-video-id]') ||
            ownerId!==panel?.getAttribute('data-video-id') || (src && src!==(player.currentSrc || player.src))) {
            return { error:'The video changed. Right-click the current video again.' };
        }
        if(player.mediaKeys || player.srcObject || player.duration===Infinity) return { error:'This player uses protected or live media.' };
        if(list.length || site?.isolated) {
            details.duration ||= site?.duration;
            // The Commons player can show a smaller WebM transcode.
            if(location.hostname==='commons.wikimedia.org' && list.length===1) {
                details.width=list[0].width;
                details.height=list[0].height;
            }
            const key=helpers.preparePlayback?.(player);
            const playback=key ? { key,duration:player.duration } : undefined;
            // The native player can use a local MediaSource or a different
            // rendition. The scoped list owns the advertised resolutions.
            return { ...selection,playback,playerSrc:site?.clipId ? 'tiktok/'+site.clipId : src,scoped:true,catalog:true,alternatives:list,sources:list.map(item=>item.url) };
        }
    }
    const manifests=helpers.framePlaylists?.() || [];
    const parents=()=>processed?[]:[...new Set([...manifests.map(m=>m.url),...performance.getEntriesByType('resource').map(e=>e.name)
        .filter(s=>s.length<=16384 && /^https?:/.test(s) && /\.(?:m3u8|mpd)(?:[?#]|$)/i.test(s)).slice(-24).reverse()])].slice(0,32);
    if(helpers.groupedFormats && !catalogSite && !redgifs) {
        const formats=helpers.groupedFormats(player,parents());
        if(formats.length && (formats.length>1 || src.startsWith('blob:'))) {
            const key=helpers.preparePlayback?.(player);
            return { ...selection,manifests,parents:parents(),catalog:true,scoped:true,alternatives:formats,
                sources:formats.map(f=>f.url),playback:key?{ key,duration:player.duration }:undefined };
        }
    }
    const wrappers:Element[]=[player];
    let outer:Element=player;
    for(let i=0;i<4;i++) {
        const root=outer.getRootNode();
        if(!(root instanceof ShadowRoot)) break;
        outer=root.host;
        if(root.querySelectorAll('video').length===1) wrappers.push(outer);
    }
    const configs=['data-sources','data-setup','data-player-config','data-media-definitions','data-media-definition'];
    const selector=[...configs,'data-hls-url','data-dash-url','data-m3u8','data-mpd'].map(attr=>'['+attr+']').join(',');
    const owner=outer.parentElement?.closest(selector);
    if(owner && !owner.matches('body,html,main') && owner.querySelectorAll('video,shreddit-player').length===1) {
        wrappers.push(owner);
    }
    // Read only source declarations belonging to this player. A quality
    // control elsewhere in a scrolling page may belong to another clip.
    const alternatives:NonNullable<PlayerSnapshot['alternatives']>=[];
    function declare(path:unknown, label:unknown, type:unknown, width?:number, bitrate?:number) {
        if(typeof path!=='string' || !path || path.length>16384 || alternatives.length>=16) return;
        let u:URL;
        try { u=new URL(path,document.baseURI); } catch { return; }
        if(!/^https?:$/.test(u.protocol) || u.username || u.password ||
            (location.protocol==='https:' && u.protocol!=='https:')) return;
        const mime=typeof type==='string' ? type.split(';')[0].toLowerCase() : '';
        if (!/^(video\/|application\/(?:dash\+xml|vnd\.apple\.mpegurl|x-mpegurl))/i.test(mime) &&
            !/\.(?:webm|mp4|m4v|ogv|mov|m3u8|mpd)$/i.test(u.pathname)) return;
        const match=String(label || '').match(/(?:^|[^\d])(?:\d{2,5}x)?(\d{2,4})p?(?:\s|$)/i);
        const h=Number(match?.[1]);
        const height=h>=72 && h<=8640 ? h : undefined;
        const existing=alternatives.find(a=>a.url===u.href);
        if(existing) {
            existing.height ||= height;
            existing.width ||= width;
            existing.bitrate ||= bitrate;
            existing.mime ||= mime;
        }
        else alternatives.push({ url:u.href,height,width,bitrate,mime });
    }
    for (const el of [...player.querySelectorAll<HTMLSourceElement>('source[src],source[data-src]')].slice(0,16)) {
        const label=['height','res','size','data-height','data-res','data-quality','label','data-label','title']
            .map(name=>el.getAttribute(name)).find(v=>v && /\d{2,4}/.test(v));
        declare(el.src || el.getAttribute('data-src'),label,el.type);
    }
    // Reddit's regular MP4 player declares every rendition in a per-post
    // catalog. Its adaptive player declares the master on the outer host.
    const reddit=/(^|\.)reddit\.com$/.test(location.hostname);
    const host=reddit ? outer.closest('shreddit-player') || player.closest('shreddit-player') : undefined;
    if(host) {
        const address=(value:unknown)=>{
            if(typeof value!=='string' || value.length>16384) return;
            try {
                const u=new URL(value,document.baseURI);
                if(u.protocol!=='https:' || u.port || u.username || u.password ||
                    !['v.redd.it','packaged-media.redd.it'].includes(u.hostname)) return;
                const post=u.pathname.match(/^\/([a-z0-9_-]{4,96})(?:\/|$)/i)?.[1];
                if(post) return { u,post };
            } catch { /* Ignore a malformed optional source. */ }
        };
        const master=address(host.getAttribute('src'));
        const current=address(src);
        const post=address(host.closest('shreddit-post')?.getAttribute('content-href'));
        const identity=current?.post || master?.post || post?.post;
        if (identity && [current,master,post].some(a=>a && a.post!==identity)) {
            return { error:'The Reddit post changed. Right-click the video again.' };
        }
        if(identity) {
            // Ignore stale child nodes left over from a previously rendered post.
            alternatives.length=0;
            const packed=host.getAttribute('packaged-media-json');
            if(packed && packed.length<=262144) try {
                const group=JSON.parse(packed)?.playbackMp4s;
                if(Array.isArray(group?.permutations)) for (const item of group.permutations.slice(0,32)) {
                    const source=item?.source;
                    const file=address(source?.url);
                    if (!file || file.post!==identity || file.u.hostname!=='packaged-media.redd.it' ||
                        !/\.mp4$/i.test(file.u.pathname)) continue;
                    const width=Number(source.dimensions?.width);
                    const rate=Number(source.bitrateBps);
                    declare(file.u.href,source.dimensions?.height,'video/mp4',
                        Number.isSafeInteger(width)&&width>0&&width<32768 ? width:undefined,
                        Number.isSafeInteger(rate)&&rate>0&&rate<1e10 ? rate:undefined);
                }
                const length=Number(group?.duration);
                if (!details.duration && length>0 && length<86400) details.duration=length;
            } catch { /* The master and current URL remain available. */ }
            if (current?.u.hostname==='packaged-media.redd.it' && /\.mp4$/i.test(current.u.pathname)) {
                declare(current.u.href,details.height,'video/mp4',details.width);
            }
            const lists=[master,current,...parents().map(address)].flatMap(a=>
                a && a.post===identity && a.u.hostname==='v.redd.it' &&
                /\/(?:HLSPlaylist\.m3u8|DASHPlaylist\.mpd)$/i.test(a.u.pathname) ? [a.u.href]:[]);
            for(const link of new Set(lists)) declare(link,undefined,'');
            if(alternatives.length) {
                return { ...selection,scoped:true,playerSrc:'reddit/'+identity,alternatives,sources:alternatives.map(a=>a.url) };
            }
        }
    }
    const childCount=alternatives.length;
    for(const container of wrappers) {
        if(container!==player && container.shadowRoot) {
            const link=container.getAttribute('src');
            if(link && /\.(?:m3u8|mpd)(?:[?#]|$)/i.test(link)) declare(link,undefined,'');
        }
        for(const key of ['data-hls-url','data-dash-url','data-m3u8','data-mpd']) {
            const link=container.getAttribute(key)?.trim();
            if (link && !/^(?:true|false|null|undefined|1|0)$/i.test(link)) {
                declare(link,undefined,/(?:hls|m3u8)/.test(key)?'application/vnd.apple.mpegurl':'application/dash+xml');
            }
        }
        for(const key of configs) readConfig(container.getAttribute(key));
    }
    function readConfig(data:string|null,exact=false) {
        if(!data || data.length>65536)return;
        try {
            const config=JSON.parse(data);
            const unavailable=(v:Record<string,unknown>)=>v.encrypted || v.drm || v.is_drm || v.isDrm ||
                v.keySystems || v.key_systems || v.contentProtection || v.licenseUrl || v.isVault ||
                v.isLive || v.live || v.is_live || v.need_login || v.need_vip || v.isProtected;
            if(!config || typeof config!=='object' || unavailable(config))return;
            const parsed=config?.sources ?? config?.mediaDefinitions ?? config?.mediaDefinition ?? config;
            if(Array.isArray(parsed)) {
                const items=parsed.slice(0,16).filter(i=>i && typeof i==='object' &&
                    !i.remote && !unavailable(i) && !i.videoOnly && !i.audioOnly && !i.isAd);
                const path=(i:Record<string,unknown>)=>i.src || i.file || i.url || i.videoUrl;
                if(exact && !items.some(i=>{
                    const u=path(i);
                    if(typeof u!=='string' || !u || u.length>16384)return false;
                    try {return new URL(u,document.baseURI).href===src;} catch {return false;}
                }))return;
                for (const item of items) {
                    const type=item.type || (item.format==='hls' ? 'application/vnd.apple.mpegurl' :
                        item.format==='dash' ? 'application/dash+xml' : '');
                    declare(path(item),item.quality || item.height || item.label || item.res,type);
                }
            } else if(!exact && parsed && typeof parsed==='object') {
                for(const [label,path] of Object.entries(parsed).slice(0,16)) if(/^\d{2,4}p?$/i.test(label)) declare(path,label,'');
            }
        } catch { /* A malformed optional list cannot hide the active file. */ }
    }
    // For ordinary embedded JSON insist on an exact match to the selected
    // file. Never scan unrelated scripts or use a list for another player.
    if (/^https?:/.test(src) && !catalogSite && !redgifs && !reddit) {
        let box=outer.parentElement;
        for(let i=0;box && i<3 && !box.matches('main,body,html');i++,box=box.parentElement) {
            if(box.querySelectorAll('video').length!==1)break;
            for(const script of [...box.querySelectorAll(':scope > script[type="application/json"]:not([src])')].slice(0,3)) {
                readConfig(script.textContent,true);
            }
        }
    }
    if (/^https?:/.test(src)) {
        const entry = performance.getEntriesByName(src, 'resource').at(-1) as
            (PerformanceResourceTiming & { contentType?: string }) | undefined;
        const type = entry?.contentType || alternatives.find(s => s.url === src)?.mime;
        // Explicit src overrides old child sources on recycled players.
        // The host may still explicitly declare a playlist for this video.
        const active=alternatives.some(a=>a.url===src);
        const lists=alternatives.slice(childCount).filter(a=>/mpegurl|dash\+xml/i.test(a.mime) ||
            /\.(m3u8|mpd)(?:[?#]|$)/i.test(a.url));
        return { ...selection, src, manifests,parents:parents(), mime: type?.split(';')[0].toLowerCase(),
            alternatives:player.hasAttribute('src') && !active ? lists : alternatives };
    }
    if (src.startsWith('blob:') && new URL(src).origin === location.origin) {
        // An ordinary Blob is readable, a MediaSource handle is not.
        try {
            const response = await fetch(src, { signal: AbortSignal.timeout(5000) });
            const types: Record<string, string> = {
                'video/mp4': 'mp4', 'video/webm': 'webm',
                'video/ogg': 'ogv', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv'
            };
            const ext = types[response.headers.get('Content-Type')?.split(';')[0].toLowerCase() || ''];
            if (response.ok && ext && player.currentSrc === src) {
                // This is an already loaded, local object URL. Keep a
                // snapshot of the clicked Blob until the user confirms.
                const blob=await response.blob();
                if (blob.size && src===player.currentSrc) return { ...selection, local:{ blob, ext } };
            }
        } catch { /* Revoked object URLs and MediaSource handles need a playlist. */ }
    }
    if (!src || !src.startsWith('blob:')) return { error: 'Start the video before downloading.' };
    const key = helpers.preparePlayback?.(player);
    const playback = key ? { key, duration: player.duration } : undefined;
    if(processed && !alternatives.length) {
        // No unambiguous list for this episode. Do not fall through to a
        // different episode in the tab's resource history.
        return { ...selection,scoped:true,playback,sources:[] };
    }
    if (alternatives.length && !redgifs && !/(^|\.)youtube(?:-nocookie)?\.com$/.test(location.hostname)) {
        return { ...selection,playback,alternatives,manifests,parents:parents(),sources:alternatives.map(a=>a.url) };
    }
    const youtube = /(^|\.)youtube(?:-nocookie)?\.com$/.test(location.hostname);
    if (youtube && player.closest('#movie_player, #shorts-player')) {
        const id = location.pathname === '/watch' ? new URL(location.href).searchParams.get('v') :
            location.pathname.match(/^\/(?:shorts|embed)\/([\w-]{11})/)?.[1];
        if (player.closest('.ad-showing, .ad-interrupting')) return { error: 'Wait for the main video to start.' };
        if (id && /^[\w-]{11}$/.test(id)) return { ...selection, playback, youtubeId: id, sources: [], observed:helpers.observedMedia?.() };
    }
    const remembered = helpers.videoPlaylists?.() || [];
    if (remembered.length && catalogSite) {
        return { ...selection, playback, sources: remembered };
    }
    if(redgifs) {
        // Do not fall through to a document-wide list for an infinite feed.
        const candidates=performance.getEntriesByType('resource').map(r=>r.name)
            .filter(s=>s.length<=16384 && /^https:\/\/[\w.-]+\.redgifs\.com\/[^?#]+\.(?:mp4|webm|m3u8)(?:\?|$)/i.test(s));
        return { ...selection,playback,sources:[...new Set([...alternatives.map(a=>a.url),
            ...candidates.slice(-60).reverse(),...(helpers.clipPlaylists?.() || [])])] };
    }
    const players = [...document.querySelectorAll('video')].filter(v => v.currentSrc.startsWith('blob:'));
    if (players.length > 1) {
        // Hidden preloads are not candidates. Without an exact metadata match,
        // require both a single visible player and one unambiguous playlist.
        const visible=players.filter(v=>{
            const r=v.getBoundingClientRect();
            return r.width>0 && r.height>0 && r.right>0 && r.bottom>0 && r.left<innerWidth && r.top<innerHeight &&
                v.checkVisibility({ checkOpacity:true,checkVisibilityCSS:true });
        });
        const lists=parents();
        if(visible.length===1 && visible[0]===player && lists.length===1 && !/(^|\.)tiktok\.com$/.test(location.hostname)) {
            return { ...selection,scoped:true,playback,manifests,sources:lists,requireVod:true };
        }
        return { error: 'Several stream players are open. Open this video on its own page and try again.' };
    }
    const sources=parents().sort((a,b)=>Number(/master|manifest|\.(?:mpd)(?:[?#]|$)/i.test(b))-
        Number(/master|manifest|\.(?:mpd)(?:[?#]|$)/i.test(a)));
    return { ...selection, playback, manifests, sources:sources.slice(0,16) };
}
