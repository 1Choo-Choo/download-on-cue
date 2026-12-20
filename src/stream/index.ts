import type { Card } from '../shared/panel';

const popup = location.hash==='#popup';
const sidebar = location.hash==='#sidebar';
document.documentElement.classList.toggle('popup',popup);
document.documentElement.classList.toggle('sidebar',sidebar);
const side=document.getElementById('side')!;
side.hidden=sidebar;
side.onclick=()=>void browser.sidebarAction.open();
document.getElementById('folder')!.onclick=()=>void browser.downloads.showDefaultFolder();
const settings=document.getElementById('settings') as HTMLAnchorElement;
settings.href='../popup/index.html?from='+(popup?'popup':'sidebar');
const list=document.getElementById('cards')!;
const template=document.querySelector('template')!;
const port=browser.runtime.connect({ name:'video-panel' });
function command(type:string,id?:string,extra?:object) { port.postMessage({ type,id,...extra }); }

// Only save fields the user touched, and only when leaving for Settings.
// A second panel may be editing a different field on the same job.
const drafts=new WeakMap<Element,{ title?:string;quality?:string;prompt?:boolean }>();
settings.onclick=()=>{
    for (const node of list.children) {
        const draft=drafts.get(node);
        if (draft) command('draft',node.id,draft);
    }
};

function durationText(seconds?:number) {
    if (!seconds || !Number.isFinite(seconds) || seconds<0) return '';
    const minutes=Math.floor(seconds/60);
    const hours=Math.floor(minutes/60);
    const two=(n:number)=>String(n).padStart(2,'0');
    return (hours ? hours+':' : '')+two(minutes%60)+':'+two(Math.floor(seconds%60));
}

function preview(img:HTMLImageElement, data?:string) {
    // Only the JPEG captured for this card can replace its play glyph.
    // No poster URLs, redecoding on progress updates or broken-image flashes.
    if (img.hasAttribute('src') || !data || data.length>24576 || !data.startsWith('data:image/jpeg;base64,')) return;
    img.onload=()=>{ img.hidden=false; };
    img.onerror=()=>{ img.hidden=true; };
    img.src=data;
}

function details(card:Card) {
    if (card.selection) return card.selection;
    if (card.state!=='ready' || !card.options.length) return '';
    if (card.options.length===1) return '1 option';
    const qualities=new Set(card.options.map(option=>option.split(' · ',1)[0]));
    return card.options.length+(qualities.size===card.options.length ? ' qualities' : ' options');
}

// The native select cannot wrap long format labels. Measure in the same
// font, reserving space for the dropdown arrow, and repeat only clipped labels.
function qualityNote(select:HTMLSelectElement) {
    if (!select.clientWidth) return;
    const note=select.closest('article')!.querySelector<HTMLElement>('.quality-note')!;
    note.textContent=select.value;
    note.classList.remove('wrap');
    if (note.scrollWidth>note.clientWidth) note.classList.add('wrap');
}
window.addEventListener('resize',()=>list.querySelectorAll('select').forEach(qualityNote));

function show(card:Card) {
    let node=document.getElementById(card.id);
    if (!node) {
        node=template.content.firstElementChild!.cloneNode(true) as HTMLElement;
        node.id=card.id;
        list.prepend(node);
    }
    const get=(selector:string)=>node!.querySelector<HTMLElement>(selector)!;
    const select=node.querySelector('select')!;
    const title=node.querySelector('input')!;
    const ask=node.querySelector<HTMLInputElement>('input[type=checkbox]')!;
    // Checking cards have no preferences yet. Apply them on first display
    // of the controls and keep local edits as other cards report progress.
    if (!node.dataset.state || node.dataset.state==='checking') ask.checked=card.ask;
    const progress=node.querySelector('progress')!;
    const running=card.state==='running' || card.state==='checking';
    node.dataset.state=card.state;
    preview(node.querySelector<HTMLImageElement>('.thumbnail')!,card.thumbnail);
    get('h2').textContent=card.title;
    get('.host').textContent=card.host;
    const detail=details(card);
    get('.details').textContent=(detail && card.host ? ' · ' : '')+detail;
    get('small').textContent=durationText(card.duration);
    // Keep the routine ready announcement for screen readers. Warnings,
    // recording guidance and transfer messages always remain visible.
    get('.activity').classList.toggle('quiet',card.state==='ready' &&
        (card.status==='Choose a source or quality.' || card.status==='Ready to download.'));
    const status=get('[role=status]');
    const message=card.status+(running && card.ratio!=null ?
        ' · '+Math.min(100,Math.max(0,Math.floor(card.ratio*100)))+'%' : '');
    if (status.textContent!==message) status.textContent=message;
    progress.hidden=!running;
    if (card.ratio==null) progress.removeAttribute('value');
    else progress.value=card.ratio;
    get('.close').hidden=running;
    get('.cancel').hidden=!running;
    get('.rec').hidden=!card.record;
    const form=get('.form');
    const wasHidden=form.hidden;
    form.hidden=running || !card.options.length;
    // Recording-only cards hide the quality form. Keep the same checkbox
    // reachable beside the remaining action, including after a declined stream.
    if (card.record && !card.options.length && form.contains(ask)) get('.record').before(get('.prompt'));
    if (select.options.length!==card.options.length || card.options.some((v,i)=>select.options[i].text!==v)) {
        const previous=select.value;
        select.replaceChildren(...card.options.map(s=>new Option(s)));
        if (previous && card.options.includes(previous)) select.value=previous;
        else if (card.options.length) select.selectedIndex=card.initialIndex;
        if (!title.value) title.value=card.draftTitle ?? card.title;
    }
    const describe=()=>{
        if (!form.hidden && (wasHidden || select.title!==select.value)) qualityNote(select);
        select.title=select.value;
        get('.estimate').hidden=!select.value.includes('≈');
    };
    if (running || (!card.options.length && !card.record)) drafts.delete(node);
    const edit=(field:{title:string}|{prompt:boolean}|{quality:string})=>drafts.set(node!,{ ...drafts.get(node!),...field });
    title.oninput=()=>edit({ title:title.value });
    ask.onchange=()=>edit({ prompt:ask.checked });
    select.onchange=()=>{ describe();edit({ quality:select.value }); };
    describe();
    const start=(index:number)=>command('start',card.id,{ index,title:title.value,prompt:ask.checked });
    get('.primary').onclick=()=>start(select.selectedIndex);
    get('.record').onclick=()=>start(-1);
    get('.cancel').onclick=()=>command('cancel',card.id);
    get('.close').onclick=()=>command('remove',card.id);
}
port.onMessage.addListener(message=>{
    const cards=message as Card[];
    for (const node of [...list.children]) if (!cards.some(c=>c.id===node.id)) node.remove();
    document.getElementById('empty')!.hidden=!!cards.length;
    for (const card of [...cards].reverse()) show(card);
});
// The popup and sidebar only display requests made through the native menu.
if (popup) void browser.tabs.query({ active:true,currentWindow:true }).then(([tab])=>{
    if (tab?.url && /^https?:\/\/www\.(instagram|threads)\.com\//.test(tab.url)) {
        location.replace('../popup/index.html');
    }
});
