// Firefox only, top document, before site listeners. No imports.
(() => {
    const home = () => location.pathname === '/' || /^\/[^/]+\/feed\/?$/.test(location.pathname);

    // Firefox 162/163 bug 2103152. When a MediaSource has no reusable file
    // URL, Firefox can abort menu construction before menus.onShown. Its
    // native menu also consults the player's computed background URL.
    let affected = typeof navigator !== 'undefined' && /Firefox\/16[23]\./.test(navigator.userAgent);
    browser.runtime.getBrowserInfo?.().then(info => {
        affected = /^16[23]\./.test(info.version);
    }).catch(() => { /* The user agent is the fallback on older builds. */ });

    function supplyStreamUrl(video: HTMLVideoElement) {
        // Only reuse this player's Instagram object URL. No remote address,
        // invented URL, replacement player or change to video.src.
        const url = video.currentSrc || video.src;
        if (!/^blob:https:\/\/www\.instagram\.com\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(url)) return;
        const style = video.style;
        const prop = 'background-image';
        const original = video.getAttribute('style');
        const value = style.getPropertyValue(prop);
        const priority = style.getPropertyPriority(prop);
        style.setProperty(prop, 'url("' + url + '")', 'important');
        const applied = style.getPropertyValue(prop);
        const snapshot = video.getAttribute('style');
        // Firefox snapshots the menu during event dispatch. Restore the exact
        // original style on the next task, preserving any intervening site edits.
        window.setTimeout(() => {
            if (video.getAttribute('style') === snapshot) {
                if (original === null) video.removeAttribute('style');
                else video.setAttribute('style', original);
            } else if (style.getPropertyValue(prop) === applied && style.getPropertyPriority(prop) === 'important') {
                style.setProperty(prop, value, priority);
            }
        }, 0);
    }

    function prepareNativeMenu(el: Element, event: MouseEvent) {
        if (!affected || event.shiftKey || event.defaultPrevented || el.matches('img,canvas,audio')) return;
        if (el instanceof HTMLVideoElement) return supplyStreamUrl(el);
        // Firefox also detects videos below transparent interaction layers.
        const { clientX: x, clientY: y } = event;
        const post = el.closest('article') || document.elementsFromPoint(x, y).find(node => node.matches('article'));
        if (!post || el.closest('header,nav,footer,[role="menu"],[data-downloader]')) return;
        const candidates = [...post.querySelectorAll('video')].filter(video => {
            const rect = video.getBoundingClientRect();
            return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom &&
                video.checkVisibility({ checkVisibilityCSS: true });
        });
        if (candidates.length === 1) supplyStreamUrl(candidates[0]);
    }

    window.addEventListener('contextmenu', event => {
        if (event.isTrusted && home() && event.target instanceof Element) {
            prepareNativeMenu(event.target, event);
        }
    }, { capture: true, passive: true });
})();
