import { readableSize } from '../../stream/labels';
import { regionalOptions } from './regional';
import { prepareOptions, type Option } from './options';
import type { Card } from '../../shared/panel';
import type { VideoJob } from '../../shared/web-video';
import { getVideoPreferences } from '../../shared/video-preferences';
import { combineChoices, publicTracks } from '../../stream/youtube';
import { StreamDeclined, UnsupportedMedia, VideoError } from '../../stream/network';
import { transfer } from '../../stream/transfer';

interface Entry {
    job: VideoJob;
    card: Card;
    controller: AbortController;
    options: Option[];
    targetHeight: number;
    manualSidebar?: boolean;
    reviewUntil?: number;
}

// Keep the provider's ranking for Best, unknown heights and equal-quality
// encodings. A target is only a starting selection, never a filter.
function setOptions(entry:Entry,options:Option[]) {
    const { card,targetHeight }=entry;
    entry.options=options;
    card.options=options.map(o=>o.label);
    card.initialIndex=0;
    if (!(targetHeight>0)) return;
    let below=0,above=Infinity;
    for (const [index,option] of options.entries()) {
        const { value }=option;
        const height=option.height ?? ('height' in value ? value.height : 'blob' in value ? entry.job.details?.height : undefined);
        if (!height || height<=0 || height>32768 || !Number.isInteger(height)) continue;
        if (height<=targetHeight && height>below) {
            below=height;
            card.initialIndex=index;
        } else if (!below && height>targetHeight && height<above) {
            above=height;
            card.initialIndex=index;
        }
    }
}
const queue = new Map<string,Entry>();
// Send the JPEG once per panel connection. Progress updates only need
// the text and progress bar. A newly opened sidebar gets its own preview.
const panels = new Map<browser.runtime.Port,WeakSet<Card>>();
let lastBadge = '';
// Firefox can suspend an MV3 event page between selection and confirmation.
// Keep the existing anonymous transfer summary active during a bounded review
// window too. Never serialize URLs, filenames, thumbnails or media into storage.
const reviewPeriod = 10 * 60 * 1000;
let timer: number | undefined;
let lastActive=0, lastWaiting=0;
function summary() {
    const now=Date.now();
    let expired=false, waiting=0;
    const progress:(number|null)[]=[];
    for (const entry of queue.values()) {
        if (entry.card.state==='running') progress.push(entry.card.ratio ?? null);
        else if (entry.reviewUntil!==undefined) {
            if (now<entry.reviewUntil) waiting++;
            else {
                entry.controller.abort();
                queue.delete(entry.card.id);
                expired=true;
            }
        }
    }
    // publish also updates the summary when the outstanding count changes.
    if (expired) return publish();
    void browser.storage.session.set({ videoTransfers:{ count:progress.length, updated:now, waiting, progress } }).catch(()=>{});
}
function monitor(active:number,waiting:number) {
    if (!browser.storage?.session || (active===lastActive && waiting===lastWaiting)) return;
    lastActive=active;
    lastWaiting=waiting;
    if (active || waiting) {
        timer ??= window.setInterval(summary,10000);
        summary();
    } else if (timer!==undefined) {
        clearInterval(timer);
        timer=undefined;
        void browser.storage.session.remove('videoTransfers').catch(()=>{});
    }
}
function publish() {
    const list = [...queue.values()].reverse().map(x=>x.card);
    for (const [panel,shown] of panels) {
        try {
            panel.postMessage(list.map(card=>{
                if (!card.thumbnail) return card;
                if (shown.has(card)) return { ...card,thumbnail:undefined };
                shown.add(card);
                return card;
            }));
        } catch { panels.delete(panel); }
    }
    const count = list.filter(c=>c.state==='running').length;
    let unseen=0;
    for (const entry of queue.values()) {
        const state=entry.card.state;
        if (!panels.size && (state==='ready' || state==='failed' || state==='checking')) {
            entry.reviewUntil ??= Date.now()+reviewPeriod;
            unseen++;
        } else delete entry.reviewUntil;
    }
    monitor(count,unseen);
    const waiting=panels.size ? 0 : list.filter(c=>c.state==='ready' && queue.get(c.id)?.manualSidebar).length;
    const badge = count ? String(count) : list.some(c=>c.state==='failed') ? '!' : waiting ? String(waiting) : '';
    if (lastBadge!==badge && browser.action?.setBadgeText) {
        lastBadge = badge;
        void browser.action.setBadgeText({ text:badge });
    }
}
function remove(entry:Entry) {
    entry.controller.abort();
    queue.delete(entry.card.id);
    publish();
}
function settle(entry:Entry, state:Card['state'], status:string) {
    delete entry.card.draftTitle;
    Object.assign(entry.card,{ state,status,ratio:undefined,record:false,options:[] });
    entry.options=[];
    entry.job={ title:'',sources:[] };
    publish();
}
async function run(entry:Entry, index:number, title:string, prompt:boolean) {
    const { job,card,controller:{ signal } } = entry;
    if (card.state!=='ready' && card.state!=='failed') return;
    if (index===-1 ? !card.record : !entry.options[index]) return;
    const source = index===-1 ? null : entry.options[index].value;
    if (index>=0) card.initialIndex=index;
    card.ask=prompt;
    delete card.draftTitle;
    card.selection=card.options[index];
    card.state='running';
    card.title=title.trim().slice(0,180) || card.title;
    card.status=source===null ? 'Starting playback…' : 'Starting download…';
    card.record=false;
    card.ratio=undefined;
    publish();
    const update = (status:string,ratio?:number) => {
        if (signal.aborted) return;
        Object.assign(card,{ status,ratio });
        publish();
    };
    try {
        const savedBytes=await transfer(job,source,signal,update,card.title,prompt);
        if (!signal.aborted && savedBytes && savedBytes>0) {
            const label=card.selection?.split(' · ').slice(0,-1) || [];
            if (label.length && /(?:iB| B|unknown)$/.test(label.at(-1)!)) label.pop();
            card.selection=[...label,readableSize(savedBytes)].join(' · ');
        }
        if (!signal.aborted) settle(entry,'saved','Video saved in Firefox Downloads.');
    } catch(e) {
        if (signal.aborted) return;
        const message = e instanceof VideoError ? e.message : e instanceof DOMException && e.name==='QuotaExceededError' ?
            'Firefox ran out of temporary storage.' : 'The server denied access or the format is unsupported. Try again on the video page.';
        if (source===null || e instanceof UnsupportedMedia) return settle(entry,'failed',message);
        if (e instanceof StreamDeclined) {
            // The server declined this delivery method. Keep independent
            // file and playlist choices, without offering the same request again.
            job.pairs=job.pairs?.filter(p=>!p.sabr);
            setOptions(entry,entry.options.filter(({ value })=>!('sabr' in value) || !value.sabr));
        }
        delete card.selection;
        const status = e instanceof StreamDeclined && entry.options.length ?
            message+' Choose a remaining file or playlist.' : message;
        Object.assign(card,{ state:'failed',status,ratio:undefined,record:!!job.playback });
        publish();
    }
}

async function supplement(entry:Entry) {
    const { job,controller:{ signal } }=entry;
    if (!job.youtubeId || job.sources.length || job.pairs?.some(p=>!p.sabr && p.height>360)) return;
    try {
        const direct=await publicTracks(job.youtubeId,signal,job.playback?.duration);
        if (signal.aborted) return;
        const choices=combineChoices({ pairs:job.pairs || [],sources:job.sources },direct);
        job.pairs=choices.pairs;
        job.sources=choices.sources;
    } catch { /* Keep all formats already observed for this video. */ }
}

export async function openStream(job: VideoJob) {
    const id=crypto.randomUUID();
    const card:Card = { id,title:job.title,host:job.host||'',videoId:job.youtubeId,duration:job.details?.duration || job.playback?.duration,
        state:'checking',status:'Checking media…',record:false,options:[],initialIndex:0,ask:false };
    const preview=job.thumbnail;
    if (preview && preview.length<=24576 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(preview)) {
        card.thumbnail=preview;
    }
    delete job.thumbnail;
    const entry:Entry={ job,card,controller:new AbortController(),options:[],targetHeight:0 };
    for (const old of queue.values()) {
        if (old.card.state==='running') continue;
        if (queue.size>=16 || (job.pageKey && job.pageKey===old.job.pageKey && (old.card.state==='ready' || old.card.state==='failed'))) remove(old);
    }
    queue.set(id,entry);
    publish();
    if (job.error) return settle(entry,'failed',job.error);
    const signal=entry.controller.signal;
    try {
        const prefs=await getVideoPreferences();
        signal.throwIfAborted();
        card.ask=prefs.setting_web_ask;
        entry.manualSidebar=!prefs.setting_web_sidebar;
        job.folder=prefs.setting_web_folder;
        entry.targetHeight=prefs.setting_web_quality==='best' ? 0 : Number(prefs.setting_web_quality);
        if (job.youtubeId) await supplement(entry);
        else if (job.request || job.pairs?.length) await regionalOptions(job,signal);
        signal.throwIfAborted();
        const choices=await prepareOptions(job,signal);
        signal.throwIfAborted();
        card.duration ||= choices.find(c=>c.duration)?.duration;
        setOptions(entry,choices);
    } catch(e) {
        if (signal.aborted) return;
        const message=e instanceof VideoError ? e.message : 'Unable to read video details. Right-click the video again.';
        if(job.playback && !(e instanceof UnsupportedMedia)) {
            Object.assign(card,{ state:'failed',status:message,record:true });
            return publish();
        }
        return settle(entry,'failed',message);
    }
    card.record = !entry.options.length && !!job.playback;
    if (!entry.options.length && !card.record) return settle(entry,'failed','No supported source. Start playback and right-click the video again.');
    card.state='ready';
    const formats=job.pairs?.length || 0;
    const streams=job.pairs?.filter(p=>p.sabr).length || 0;
    card.status = card.record ? 'No direct file was available.' :
        streams ? (formats>streams ? (formats-streams)+' direct · ' : '')+streams+
            (streams===1 ? ' stream' : ' streams')+' · YouTube may decline stream downloads.' :
        entry.options.length>1 ? 'Choose a source or quality.' : 'Ready to download.';
    publish();
}

export function connectStream(port:browser.runtime.Port) {
    if (port.name!=='video-panel') return false;
    if (port.sender?.id!==browser.runtime.id || port.sender.url?.split('#')[0]!==browser.runtime.getURL('stream/index.html')) {
        port.disconnect();
        return true;
    }
    panels.set(port,new WeakSet());
    port.onDisconnect.addListener(()=>{
        if (panels.delete(port) && !panels.size) publish();
    });
    port.onMessage.addListener(message=>{
        const m=message as {type:string;id:string;index:number;title:string;prompt?:boolean;quality?:string};
        const entry=queue.get(m?.id);
        if (!entry) return;
        if (m.type==='draft') {
            // Navigation replaces the panel. Keep only the edits submitted by
            // that panel, for this job, without writing titles to storage.
            const { card }=entry;
            if ((card.state!=='ready' && card.state!=='failed') || (!card.options.length && !card.record)) return;
            if (typeof m.prompt==='boolean') card.ask=m.prompt;
            if (!card.options.length) return;
            if (typeof m.title==='string') card.draftTitle=m.title.slice(0,180);
            const index=typeof m.quality==='string' ? card.options.indexOf(m.quality) : -1;
            if (index>=0) card.initialIndex=index;
        } else if (m.type==='cancel') {
            entry.controller.abort();
            settle(entry,'cancelled','Download cancelled.');
        } else if (m.type==='remove' && entry.card.state!=='running') remove(entry);
        else if (m.type==='start' && Number.isInteger(m.index) && typeof m.title==='string') {
            void run(entry,m.index,m.title,typeof m.prompt==='boolean' ? m.prompt : entry.card.ask);
        }
    });
    publish();
    return true;
}

export function forgetPlayer(tabId:number) {
    // A closed source invalidates only the optional recording offer. It
    // must never cancel a transfer or discard a selectable direct file.
    let changed=false;
    for (const entry of queue.values()) {
        if (entry.job.playback?.tabId !== tabId) continue;
        delete entry.job.playback;
        if (!entry.card.record) continue;
        entry.card.record=false;
        if (!entry.options.length && entry.card.state==='ready') {
            entry.card.state='cancelled';
            entry.card.status='The player closed. Reopen the video to record playback.';
        }
        changed=true;
    }
    if (changed) publish();
}
