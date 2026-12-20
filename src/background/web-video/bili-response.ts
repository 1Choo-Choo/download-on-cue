import { biliTracks, domain, mainlandId, numericId } from '../../shared/player-data';

export function matchPlayback(raw:string,documentUrl:string) {
    try {
        const request=new URL(raw),page=new URL(documentUrl);
        const id=mainlandId(page);
        if(!id || page.protocol!=='https:' || page.port || !domain(page.hostname,'bilibili.com') ||
            request.origin!=='https://api.bilibili.com' || !/^\/x\/player\/(?:wbi\/)?playurl$/.test(request.pathname))return;
        const cid=request.searchParams.get('cid');
        const bvid=request.searchParams.get('bvid');
        const aid=request.searchParams.get('avid') || request.searchParams.get('aid');
        if(!cid || !numericId.test(cid) || (id.startsWith('av') ? aid!==id.slice(2) : bvid && bvid!==id))return;
        const part=page.searchParams.get('p') || '1';
        if(!numericId.test(part) || Number(part)>10000)return;
        return { id,cid,part,origin:page.origin };
    } catch { return; }
}

// Only the built-in player on a matching Bilibili watch page can supply
// a playback response. The stream passes through unchanged. Never retain
// the API request URL, headers, other response fields, or video bytes.
export function observeBili(d:browser.webRequest._OnBeforeRequestDetails) {
    if(d.incognito || d.tabId<0 || d.frameId<0 || d.method!=='GET' || !d.documentUrl)return;
    const selected=matchPlayback(d.url,d.documentUrl);
    if(!selected)return;
    let filter:browser.webRequest.StreamFilter;
    try {filter=browser.webRequest.filterResponseData(d.requestId);} catch {return;}
    let size=0,text='';
    const decoder=new TextDecoder();
    filter.ondata=e=>{
        filter.write(e.data);
        size+=e.data.byteLength;
        if(size>2*1024*1024) {
            text='';
            filter.disconnect();
            return;
        }
        text+=decoder.decode(e.data,{ stream:true });
    };
    filter.onerror=()=>{text='';};
    filter.onstop=()=>{
        filter.close();
        try {
            const json=JSON.parse(text+decoder.decode());
            if(json.code!==0 || !json.data || (json.data.cid && String(json.data.cid)!==selected.cid))return;
            const parsed=biliTracks(json.data);
            if(!parsed.pairs?.length || parsed.blocked)return;
            void browser.tabs.sendMessage(d.tabId,{ type:'bili-renditions',...selected,
                duration:parsed.duration,pairs:parsed.pairs },{ frameId:d.frameId }).catch(()=>{});
        } catch { /* The page still received the original response. */ }
        finally {text='';}
    };
}
export function registerBili() {
    browser.webRequest.onBeforeRequest.addListener(observeBili,
        { urls:['https://api.bilibili.com/x/player/playurl*','https://api.bilibili.com/x/player/wbi/playurl*'],
            types:['xmlhttprequest'] },['blocking']);
}
