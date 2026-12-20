import { maxParts, resolvePath, UnsupportedMedia } from './network';

function unsupported(): never {
    throw new UnsupportedMedia('This DASH layout is unsupported. Use a single, unprotected on-demand video.');
}
function children(node: Element, name: string) {
    return [...node.children].filter(el => el.localName === name);
}
function child(node: Element, name: string): Element | undefined {
    return children(node, name)[0];
}

function seconds(raw: string | null) {
    const m = raw?.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?$/);
    return m ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : NaN;
}
function number(raw: string | null, fallback = 0) {
    if (raw == null) return fallback;
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 0) unsupported();
    return value;
}

function parts(root: Element, period: Element, group: Element, rep: Element, url: string) {
    let base = url;
    for (const node of [root, period, group, rep]) {
        const path = child(node, 'BaseURL')?.textContent?.trim();
        if (path) base = resolvePath(path, base);
    }
    const resolve = (s: string) => resolvePath(s, base);
    // SegmentList entries may inherit initialization or media from a
    // less specific element. A missing URL refers to this representation.
    const levels=[rep,group,period];
    const list=levels.flatMap(node=>children(node,'SegmentList'));
    if (list.length) {
        const init=list.flatMap(node=>children(node,'Initialization'))[0];
        const items=list.map(node=>children(node,'SegmentURL')).find(rows=>rows.length);
        if (!init || !items || items.length>=maxParts)unsupported();
        const part=(tag:Element,link:string,spec:string) => {
            const path=tag.getAttribute(link);
            const file=path ? resolve(path) : base;
            const range=tag.getAttribute(spec);
            if(file===url || (!path && (!range || !child(rep,'BaseURL'))))unsupported();
            if(!range)return file;
            const m=/^(\d+)-(\d+)$/.exec(range);
            if(!m || !Number.isSafeInteger(+m[2]) || +m[2]<+m[1])unsupported();
            return { url:file,start:+m[1],end:+m[2] };
        };
        return [part(init,'sourceURL','range'), ...items.map(x=>part(x,'media','mediaRange'))];
    }
    const templates=levels.flatMap(node=>children(node,'SegmentTemplate'));
    const attr=(name:string)=>templates.find(node=>node.hasAttribute(name))?.getAttribute(name) ?? null;
    if (!templates.length) {
        if (base === url || !child(rep, 'BaseURL') || base.endsWith('/')) unsupported();
        return [base];
    }
    const start = number(attr('startNumber'), 1);
    const end=number(attr('endNumber'),NaN);
    if(Number.isFinite(end) && (end<start || end-start+1>=maxParts))unsupported();
    const media = attr('media') || unsupported();
    const init = attr('initialization') || unsupported();
    function expand(template: string, n: number, time: number) {
        const path = template.replace(/\$(RepresentationID|Bandwidth|Number|Time)(?:%0(\d{1,2})d)?\$/g, (_, k, width) => {
            const value = k === 'RepresentationID' ? rep.getAttribute('id') :
                k === 'Bandwidth' ? rep.getAttribute('bandwidth') : String(k === 'Number' ? n : time);
            return (value || unsupported()).padStart(Number(width || 0), '0');
        });
        if (path.includes('$') || path.length > 4096) unsupported();
        return resolve(path);
    }
    if (!/\$(Number|Time)/.test(media)) unsupported();
    const files = [expand(init, start, 0)];
    let time = 0;
    const append = (count: number, duration: number) => {
        if (!duration || !Number.isSafeInteger(count) || count < 1 || files.length + count > maxParts) unsupported();
        for (let i = 0; i < count; i++) {
            if (!Number.isSafeInteger(time)) unsupported();
            files.push(expand(media, start + files.length - 1, time));
            time += duration;
        }
    };
    const timeline=templates.flatMap(node=>children(node,'SegmentTimeline'))[0];
    const scale=number(attr('timescale'),1);
    const length=seconds(period.getAttribute('duration') || root.getAttribute('mediaPresentationDuration'));
    if(!scale)unsupported();
    if (timeline) {
        const spans=children(timeline,'S');
        for (const [i,s] of spans.entries()) {
            time = number(s.getAttribute('t'), time);
            const d=number(s.getAttribute('d'));
            if(s.getAttribute('r')==='-1') {
                // A bounded VOD run ends at the next explicit timestamp or
                // the period end. Never expand an unbounded live timeline.
                const next=spans[i+1];
                const until=next ? number(next.getAttribute('t'),NaN) :
                    number(attr('presentationTimeOffset'))+Math.round(length*scale);
                if(!Number.isSafeInteger(until) || until<=time || (next && (until-time)%d))unsupported();
                append(Math.ceil((until-time)/d),d);
            } else append(number(s.getAttribute('r'))+1,d);
        }
    } else {
        const d=number(attr('duration'));
        append(Number.isFinite(end)?end-start+1:Math.ceil(length*scale/d),d);
    }
    if (files.length < 2) unsupported();
    return files;
}

function dashDocument(xml: string) {
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) unsupported();
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const root = doc.documentElement;
    if (root.localName !== 'MPD' || root.getAttribute('type') === 'dynamic' ||
        doc.getElementsByTagNameNS('*', 'ContentProtection').length || children(root, 'Period').length !== 1) unsupported();
    const period = child(root, 'Period')!;
    const groups = children(period, 'AdaptationSet');
    function options(kind:'audio'|'video') {
        return groups.flatMap((group,g)=>children(group,'Representation').flatMap((rep,r)=>{
            // Trick play representations contain only seek thumbnails or keyframes.
            const descriptors=[group,rep].flatMap(n=>[...children(n,'EssentialProperty'),...children(n,'SupplementalProperty')]);
            if(descriptors.some(d=>/trickmode|thumbnail/i.test(d.getAttribute('schemeIdUri') || '')))return [];
            const roles=[group,rep].flatMap(n=>children(n,'Role')).map(n=>n.getAttribute('value'));
            const priority=roles.includes('main')?1:roles.some(r=>r==='commentary' || r==='description')?-1:0;
            const attr=(name:string)=>rep.getAttribute(name) || group.getAttribute(name);
            const mime=attr('mimeType')?.split(';')[0].trim().toLowerCase();
            const codec=attr('codecs') || '';
            const compatible=kind==='video' ? /^(avc[13]|hvc1|hev1|av01)\b/i : /^mp4a\b/i;
            const webm=mime===kind+'/webm';
            if(!webm && (mime ? mime!==kind+'/mp4' : attr('contentType')!==kind || !compatible.test(codec)))return [];
            if(webm && codec && !(kind==='video'?/^(vp8|vp9|vp08|vp09|av01)\b/i:/^(opus|vorbis)\b/i).test(codec))return [];
            const height=Number(attr('height')) || undefined;
            const width=Number(attr('width')) || undefined;
            const bitrate=Number(attr('bandwidth')) || 0;
            const key=JSON.stringify([g,r,rep.getAttribute('id'),width,height,bitrate,webm]);
            return [{ group,rep,height,width,bitrate,key,priority,webm }];
        })).sort((a,b)=>b.priority-a.priority || b.bitrate-a.bitrate);
    }
    const sound=options('audio');
    const needsSound=groups.some(group => group.getAttribute('contentType') === 'audio' ||
        [group, ...group.children].some(node => node.getAttribute('mimeType')?.startsWith('audio/')));
    // A manifest can mix MP4/AAC and WebM/Opus. Never mux an arbitrary
    // soundtrack from the other format or offer an inadvertently silent copy.
    const videos=options('video').map(v=>({ ...v,audio:sound.find(a=>a.webm===v.webm) }))
        .filter(v=>v.audio || !needsSound);
    if (!videos.length || videos.length>96) unsupported();
    const duration=seconds(period.getAttribute('duration') || root.getAttribute('mediaPresentationDuration'));
    return { root,period,videos,duration };
}

export function dashVariants(xml:string,url?:string) {
    const { root,period,videos,duration }=dashDocument(xml);
    return videos.map(({ group,rep,height,width,bitrate,key,webm,audio })=>{
        // Only a full-file BaseURL is evidence that this manifest describes
        // a selected video. A shared segment or initialization file is not.
        let file:string|undefined;
        if(url && child(rep,'BaseURL') && ![period,group,rep].some(el=>
            child(el,'SegmentList') || child(el,'SegmentTemplate'))) {
            const part=parts(root,period,group,rep,url)[0];
            if(typeof part==='string')file=part;
        }
        return { height,width,key,file,webm,duration:duration || undefined,
            bitrate:bitrate && (!audio || audio.bitrate) ? bitrate+(audio?.bitrate || 0) : undefined };
    });
}

export function dashPlan(xml: string, url: string, key?:string) {
    const { root,period,videos }=dashDocument(xml);
    const video=key ? videos.find(v=>v.key===key) : videos[0];
    if (!video) unsupported();
    return {
        webm:video.webm,
        video:parts(root,period,video.group,video.rep,url),
        audio:video.audio && parts(root,period,video.audio.group,video.audio.rep,url)
    };
}
