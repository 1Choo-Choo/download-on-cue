// Classic document_start script. No imports, network requests or media history.
(() => {
    if (['www.instagram.com', 'www.threads.com'].includes(location.hostname)) return;
    let affected = /Firefox\/16[23]\./.test(navigator.userAgent);
    browser.runtime.getBrowserInfo?.().then(info => { affected = /^16[23]\./.test(info.version); }).catch(() => {});

    function playerAt(event: MouseEvent) {
        const target = event.composedPath()[0];
        if (target instanceof HTMLVideoElement) return target;
        if (!(target instanceof Element) || target.closest('input,textarea,select,[contenteditable=true],[role=textbox]')) return;
        const { clientX: x, clientY: y } = event;
        // Standard player components often put both the video and its
        // transparent controls in an open shadow root (including Reddit).
        for (const element of event.composedPath()) {
            if (!(element instanceof Element) || !element.shadowRoot) continue;
            if (element.closest('input,textarea,select,[contenteditable=true],[role=textbox]')) return;
            const options=[...element.shadowRoot.querySelectorAll('video')].filter(video=>{
                const r=video.getBoundingClientRect();
                return x>=r.left && x<r.right && y>=r.top && y<r.bottom &&
                    video.checkVisibility({ checkOpacity:true,checkVisibilityCSS:true });
            });
            if(options.length) return options.length===1 ? options[0] : undefined;
        }
        if (!document.querySelector('video')) return;
        const hits = document.elementsFromPoint(x, y);
        const players = hits.filter((el): el is HTMLVideoElement => el instanceof HTMLVideoElement &&
            el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
        if (players.length > 1) return;
        if (players.length === 1) return players[0];
        // pointer-events:none hides the player from elementsFromPoint.
        // Only accept a unique visible video inside the same player wrapper.
        for (const parent of hits.slice(0, 6)) {
            if (parent.matches('body,html,main')) break;
            const videos = [...parent.querySelectorAll('video')];
            if (!videos.length) continue;
            const possible = videos.filter(v => {
                const r = v.getBoundingClientRect();
                return x >= r.left && x < r.right && y >= r.top && y < r.bottom &&
                    v.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
            });
            if (possible.length) return possible.length === 1 ? possible[0] : undefined;
            // Some players render on a layer and translate their <video>
            // outside it. Require one loaded video and a matching player box.
            if (videos.length === 1 && videos[0].readyState >= 1 && videos[0].currentSrc) {
                const box = parent.getBoundingClientRect();
                const media = videos[0].getBoundingClientRect();
                if (box.width >= 100 && box.height >= 60 && Math.abs(box.width - media.width) <= 3 &&
                    Math.abs(box.height - media.height) <= 3 &&
                    videos[0].checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return videos[0];
            }
        }
    }

    function prepare(video: HTMLVideoElement) {
        // Firefox 162/163 may abort all later menu handlers for a MediaSource.
        // Give it this player's own local blob URL for this event only.
        const url = video.currentSrc || video.src;
        const prefix = 'blob:' + location.origin + '/';
        if (!affected || !url.startsWith(prefix) ||
            !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(url.slice(prefix.length))) return;
        const style = video.style, key = 'background-image';
        const original = video.getAttribute('style');
        const value = style.getPropertyValue(key), priority = style.getPropertyPriority(key);
        style.setProperty(key, 'url("' + url + '")', 'important');
        const applied = style.getPropertyValue(key), snapshot = video.getAttribute('style');
        window.setTimeout(() => {
            if (video.getAttribute('style') === snapshot) {
                if (original === null) video.removeAttribute('style');
                else video.setAttribute('style', original);
            } else if (style.getPropertyValue(key) === applied && style.getPropertyPriority(key) === 'important') {
                style.setProperty(key, value, priority);
            }
        }, 0);
    }

    // Explore mounts one moving preview over many stable tiles. Capture
    // the clicked tile before opening Firefox's sidebar can trigger reflow.
    const redgifs=location.protocol==='https:' && /(^|\.)redgifs\.com$/.test(location.hostname);
    type Tile = { clip:string; target:EventTarget|null; element:Element; video?:HTMLVideoElement;
        page:string; targetId?:number; protectedMedia:boolean; duration?:number };
    function redTile(event:MouseEvent):Tile|undefined {
        if (!redgifs) return;
        const target=event.composedPath()[0];
        if (!(target instanceof Element) ||
            target.closest('button,input,textarea,select,[role=button],[contenteditable=true],[role=textbox]')) return;
        const tile=target.closest('.tileItem');
        if (!tile) return;
        const link=target.closest('a[href]');
        const slug=(a:HTMLAnchorElement)=>{
            if (a.protocol!=='https:' || !/(^|\.)redgifs\.com$/.test(a.hostname)) return;
            return a.pathname.match(/^\/(?:watch|ifr)\/([a-z0-9]{6,96})\/?$/i)?.[1].toLowerCase();
        };
        if (link && (!(link instanceof HTMLAnchorElement) || !slug(link))) return;
        if (!link && target!==tile && !target.closest('video,img.thumbnail,.clickArea,.Player')) return;
        const names=new Set([...tile.querySelectorAll<HTMLAnchorElement>('a[href]')].map(slug).filter(Boolean));
        const feed=tile.getAttribute('data-feed-item-id')?.trim().toLowerCase();
        if (feed && /^[a-z0-9]{6,96}$/.test(feed)) names.add(feed);
        const clip=names.size===1 ? [...names][0] : undefined;
        if (!clip || !tile.querySelector('video,img.thumbnail,a[href*="/watch/"],a[href*="/ifr/"]')) return;
        const video=tile.querySelector('video') || undefined;
        return { clip,target:event.target,element:tile,video,page:location.href,
            protectedMedia:!!(video?.mediaKeys || video?.srcObject || video?.duration===Infinity),
            duration:video && Number.isFinite(video.duration) && video.duration>0 ? video.duration : undefined };
    }
    let tileHit:Tile|undefined;
    function resolveTile(target:Element|null,id:number) {
        const t=tileHit;
        if (!t || t.page!==location.href || (t.targetId!=null && t.targetId!==id)) return;
        // A menu probe may have bound this target before the tile or
        // hovering video disappeared. Never look up a replacement player.
        if (t.targetId==null && target && target!==t.target && target!==t.video &&
            target!==t.element && !t.element.contains(target)) return;
        t.targetId=id;
        return { clip:t.clip, duration:t.duration, protectedMedia:t.protectedMedia || !!t.video?.mediaKeys };
    }

    type Hit = { id?:number; bbcId?:string; page:string; mime?:string; dimensions?:{ width:number; height:number; duration:number };
        target: EventTarget | null; video: HTMLVideoElement; src: string; feedId?:string; inner:EventTarget };
    let article:{ page:string;version:string;target:Element;menuId?:number }|undefined;
    let hit: Hit | undefined;
    let timer = 0;
    const reset = () => { clearTimeout(timer); hit = undefined; tileHit=undefined; article=undefined; };
    window.addEventListener('pagehide', reset);
    window.addEventListener('contextmenu', event => {
        if (!event.isTrusted) return;
        reset();
        if (event.altKey || event.shiftKey || event.defaultPrevented) return;
        tileHit=redTile(event);
        if (tileHit) {
            event.stopImmediatePropagation();
            timer=window.setTimeout(reset,60000);
            if(tileHit.video) prepare(tileHit.video);
            return;
        }
        const video = playerAt(event);
        if (!video && event.target instanceof Element && /(^|\.)(?:bbc\.com|bbc\.co\.uk)$/.test(location.hostname)) {
            const bridge=globalThis as { articleClip?:(target:Element)=>string|undefined };
            const id=bridge.articleClip?.(event.target);
            if(id) {
                article={ page:location.href,version:id,target:event.target };
                event.stopImmediatePropagation();
                timer=window.setTimeout(reset,60000);
                return;
            }
        }
        if (!video) return;
        // Leave the browser's default behavior intact, but keep player-specific
        // handlers from cancelling it. Alt + right-click passes through.
        event.stopImmediatePropagation();
        const feedId=/(^|\.)redgifs\.com$/.test(location.hostname) ?
            video.closest('[data-feed-item-id]')?.getAttribute('data-feed-item-id') || undefined : undefined;
        const src=video.currentSrc || video.src;
        // Some responsive layouts discard the very element which opened
        // the menu. Keep its own direct-file dimensions for this gesture only.
        const suffix=/^https:\/\/[^?#]+\.(mp4|webm|mov|ogv|m4v)(?:[?#]|$)/i.test(src);
        const mime=suffix || !src.startsWith('https://') ? undefined : [...video.querySelectorAll('source[type][src]')].slice(0,40)
            .find(s=>(s as HTMLSourceElement).src===src)?.getAttribute('type')?.split(';')[0].trim().toLowerCase();
        const direct=!feedId && !redgifs && !video.mediaKeys && !video.srcObject && !video.error &&
            Number.isFinite(video.duration) && video.duration>0 && video.videoWidth>0 && video.videoHeight>0 &&
            src.length<=16384 && src.startsWith('https://') &&
            (suffix ||
            !!mime && /^video\/(?:mp4|webm|ogg|quicktime)$/.test(mime));
        const dimensions=direct ? { width:video.videoWidth,height:video.videoHeight,duration:video.duration } : undefined;
        // The BBC can discard its media element on a responsive layout change.
        // Capture only its playable version identifier for this trusted gesture.
        let bbcId:string|undefined;
        if (/(^|\.)(?:bbc\.com|bbc\.co\.uk|bbci\.co\.uk)$/.test(location.hostname) &&
            !video.mediaKeys && !video.srcObject && video.duration!==Infinity) {
            const bridge=globalThis as {regional?:(v:HTMLVideoElement)=>{request?:{site:string;id:string}}};
            const request=bridge.regional?.(video).request;
            if (request?.site==='bbc') bbcId=request.id;
        }
        hit = { page:location.href,mime,dimensions,bbcId,target:event.target, video,src,feedId,inner:event.composedPath()[0] };
        timer = window.setTimeout(reset, 60000);
        prepare(video);
    }, { capture: true, passive: true });

    // Only the extension's isolated world can read this callback. It maps a
    // clicked overlay back to its video without inserting attributes in the page.
    function resolve(target:Element|null,id?:number,expected?:string) {
        if(!hit || hit.page!==location.href || (hit.id!==undefined && hit.id!==id))return;
        if(target && (target===hit.target || target===hit.inner || target===hit.video))return hit;
        // getTargetElement can return null for a detached control. Only
        // reconsider the exact native menu ID or its matching source URL.
        if(hit.id!==undefined && hit.id===id || expected && expected===hit.src)return hit;
    }
    function resolveArticle(target:Element|null,id:number) {
        if(!article || article.page!==location.href || (article.menuId!==undefined && article.menuId!==id))return;
        if(target!==article.target && !(target===null && id===article.menuId))return;
        article.menuId=id;
        return article.version;
    }
    Object.assign(globalThis, { resolveWebVideo: resolve, resolveRedTile:resolveTile,resolveArticle });
    browser.runtime.onMessage.addListener((message, sender) => {
        if (message?.type !== 'web-player-probe' || sender.id !== browser.runtime.id ||
            !Number.isInteger(message.targetId)) return;
        let target:Element|null=null;
        try { target=browser.menus.getTargetElement(message.targetId) || null; } catch { /* Detached preview. */ }
        if (resolveArticle(target,message.targetId))return Promise.resolve(true);
        if (resolveTile(target,message.targetId)) return Promise.resolve(true);
        const candidate=resolve(target,message.targetId);
        if(candidate)candidate.id=message.targetId;
        return Promise.resolve(!!candidate?.video.isConnected);
    });
})();
