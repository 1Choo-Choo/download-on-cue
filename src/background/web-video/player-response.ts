import { domain } from '../../shared/player-data';
import { publishedSite, sourceGroups, type Site } from '../../shared/published-sources';

const routes=[
    'https://*.weibo.com/ajax/statuses/show*','https://*.weibo.com/tv/api/component*',
    'https://*.weibo.com/ajax/feed/*','https://*.weibo.cn/statuses/show*',
    ...['vk.com','vk.ru','vkvideo.ru'].flatMap(host=>['/al_video.php*','/method/video.get*','/video_ext.php*']
        .map(path=>'https://*.'+host+path)),
    ...['rednote.com','xiaohongshu.com'].map(host=>'https://*.'+host+'/api/sns/web/v1/feed*'),
    'https://*.dzen.ru/video/api/*','https://frontend.vh.yandex.ru/player/*',
    'https://*.rutube.ru/api/play/options/*',
    'https://*.video.qq.com/getvinfo*','https://*.video.qq.com/proxyhttp*','https://*.l.qq.com/vinfo_proxy*'
];

// Only playback endpoints already requested by their own site. No new
// network requests or request body/header access. Do not follow redirects.
export function playerRoute(raw:string,documentUrl:string) {
    let u:URL,page:URL;
    try {u=new URL(raw);page=new URL(documentUrl);} catch {return;}
    if([u,page].some(x=>x.protocol!=='https:' || x.username || x.password || x.port))return;
    const site=publishedSite(page.hostname);
    const h=u.hostname,path=u.pathname;
    if(site==='weibo' && (domain(h,'weibo.com') || domain(h,'weibo.cn')) &&
        /^\/(?:ajax\/statuses\/show|tv\/api\/component|statuses\/show|ajax\/feed\/(?:hottimeline|friendstimeline|profilegroups))\/?$/.test(path))return site;
    if(site==='vk' && publishedSite(h)===site &&
        (/^\/(?:al_video|video_ext)\.php$/.test(path) || /^\/method\/video\.get(?:ById)?\/?$/.test(path)))return site;
    if(site==='rednote' && (domain(h,'rednote.com') || domain(h,'xiaohongshu.com')) &&
        /^\/api\/sns\/web\/v1\/feed\/?$/.test(path))return site;
    if(site==='dzen' && (domain(h,'dzen.ru') && /^\/video\/api\/(?:v\d+\/)?(?:video|player|watch|stream|videos)\b/.test(path) ||
        h==='frontend.vh.yandex.ru' && /^\/player\/[\w-]+\/?$/.test(path)))return site;
    if(site==='rutube' && domain(h,'rutube.ru') && /^\/api\/play\/options\/[a-f\d]{32}\/?$/i.test(path) &&
        !u.searchParams.has('p'))return site;
    if(site==='qq' && domain(h,'l.qq.com') && path==='/vinfo_proxy')return site;
    if(site==='qq' && domain(h,'video.qq.com') && /^\/(?:getvinfo|proxyhttp)\/?$/.test(path))return site;
}

export function playerJson(site:Site,body:string) {
    if(body.length>2097152)return [];
    let text=body.trim();
    if(site==='vk' && text.startsWith('<!--'))text=text.slice(4).trimStart();
    if(site==='qq')text=text.replace(/^(?:QZOutputJson|var\s+QZOutputJson)\s*=\s*/,'').replace(/;\s*$/,'');
    if(!text.startsWith('{') && !text.startsWith('['))return [];
    try {
        const data=JSON.parse(text);
        if(!data || data.error || data.success===false || data.is_adult || data.need_login)return [];
        const groups=sourceGroups(site,[data]).slice(0,16);
        let remaining=196608;
        return groups.filter(group=>(remaining-=JSON.stringify(group).length)>0);
    } catch {return [];}
}

export function observePlayerData(d:browser.webRequest._OnBeforeRequestDetails) {
    if(d.incognito || d.tabId<0 || d.frameId<0 || !d.documentUrl || (d.method!=='GET' && d.method!=='POST'))return;
    const site=playerRoute(d.url,d.documentUrl);
    if(!site)return;
    const page=d.documentUrl.split('#')[0];
    let filter:browser.webRequest.StreamFilter;
    try {filter=browser.webRequest.filterResponseData(d.requestId);} catch {return;}
    let bytes=0,body='';
    const decoder=new TextDecoder();
    filter.ondata=event=>{
        filter.write(event.data);
        bytes+=event.data.byteLength;
        if(bytes>2097152){body='';filter.disconnect();return;}
        body+=decoder.decode(event.data,{ stream:true });
    };
    filter.onerror=()=>{body='';};
    filter.onstop=()=>{
        filter.close();
        const groups=playerJson(site,body+decoder.decode());
        body='';
        if(!groups.length)return;
        void browser.tabs.sendMessage(d.tabId,{ type:'published-video-groups',page,groups },
            { frameId:d.frameId }).catch(()=>{ /* The player tab has closed. */ });
    };
}

export function registerPlayerData() {
    browser.webRequest.onBeforeRequest.addListener(observePlayerData,
        { urls:routes,types:['xmlhttprequest'] },['blocking']);
}
