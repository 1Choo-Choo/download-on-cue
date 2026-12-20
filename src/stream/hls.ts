import { resolvePath, UnsupportedMedia, VideoError } from './network';
import { resolution } from './labels';
import type { MediaDetails } from '../shared/web-video';

export function validateHls(text: string) {
    if (!text.trimStart().startsWith('#EXTM3U')) throw new VideoError('The server did not return an HLS playlist.');
    if (/^\s*#EXT-X-(?:SESSION-)?KEY:/im.test(text)) throw new UnsupportedMedia('Encrypted playlists are unsupported.');
    if (!/^#EXT-X-STREAM-INF:/im.test(text) && !/^#EXT-X-ENDLIST\s*$/im.test(text)) {
        throw new UnsupportedMedia('Live or unfinished playlists are unsupported.');
    }
}

interface Variant extends MediaDetails {
    key:string;
    url:string;
    line:number;
    end:number;
    audio?:string;
}
function attribute(line:string,name:string) {
    const fields=line.slice(line.indexOf(':')+1).matchAll(/(?:^|,)\s*([\w-]+)=("[^"]*"|[^,]*)/g);
    for (const [,k,v] of fields) if(k===name) return v.trim().replace(/^"|"$/g,'');
}
// Resolve only substitutions explicitly declared by this playlist. Child
// playlists get no access to master values until they declare an IMPORT.
export function expandHls(text:string,root:string,parent?:ReadonlyMap<string,string>) {
    validateHls(text);
    const variables=new Map<string,string>();
    if (!text.includes('#EXT-X-DEFINE:') && !text.includes('{$')) return { text,variables };
    const invalid=():never=>{throw new VideoError('This playlist has invalid variable definitions.');};
    let remaining=1048576;
    const master=/^#EXT-X-STREAM-INF:/m.test(text);
    const lines=text.split(/\r?\n/).map(line=>{
        if(line.startsWith('#EXT-X-DEFINE:')) {
            const name=attribute(line,'NAME'),query=attribute(line,'QUERYPARAM'),imported=attribute(line,'IMPORT');
            const key=name ?? query ?? imported ?? '';
            if([name,query,imported].filter(k=>k!==undefined).length!==1 || !/^[\w-]{1,128}$/.test(key) ||
                variables.has(key) || variables.size>=64 || imported!==undefined && master)invalid();
            let value=attribute(line,'VALUE');
            if(query!==undefined) {
                const raw=new URL(root).search.slice(1).split('&').find(s=>s.startsWith(query+'='));
                if(!raw)return invalid();
                try { value=decodeURIComponent(raw.slice(query.length+1)); } catch { return invalid(); }
            } else if(imported!==undefined)value=parent?.get(imported);
            if(value===undefined || value.length>16384 || /["\p{Cc}]|\{\$/u.test(value))return invalid();
            variables.set(key,value);
            return '';
        }
        if(line.startsWith('#') && !line.startsWith('#EXT-X-'))return line;
        const replaced=line.replace(/\{\$([\w-]+)\}/g,(_,name)=>{
            const value=variables.get(name);
            if(value===undefined || (remaining-=value.length)<0)return invalid();
            return value;
        });
        if(replaced.includes('{$') || (!line.startsWith('#') && replaced.trimStart().startsWith('#')))invalid();
        return replaced;
    });
    const expanded=lines.join('\n');
    if(expanded.length>1048576)invalid();
    validateHls(expanded);
    return { text:expanded,variables };
}

function parse(lines:string[],root:string) {
    const variants:Variant[]=[];
    for (let i=0;i<lines.length;i++) {
        const line=lines[i].trim();
        if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
        let j=i+1;
        while (j<lines.length && !lines[j].trim()) j++;
        if (!lines[j] || lines[j].trim().startsWith('#') || variants.length>=96) {
            throw new VideoError('Unsupported HLS variant list.');
        }
        const raw=lines[j].trim();
        const url=resolvePath(raw,root);
        const size=attribute(line,'RESOLUTION')?.match(/^(\d+)x(\d+)$/i);
        const label=attribute(line,'NAME') || attribute(line,'VIDEO');
        const named=label?.match(/(?:^|[^\d])(?:(\d{2,5})x)?(\d{2,4})p(?:\d\d)?(?:\b|_)/i);
        const bitrate=Number(attribute(line,'AVERAGE-BANDWIDTH')) || Number(attribute(line,'BANDWIDTH')) || undefined;
        variants.push({ key:line+'\n'+raw,url,line:i,end:j,bitrate,audio:attribute(line,'AUDIO'),
            ...size ? { width:Number(size[1]),height:Number(size[2]) } :
                named ? { height:Number(named[2]),width:Number(named[1]) || undefined } : resolution(url) });
        i=j;
    }
    return variants;
}
export function hlsVariants(text:string,root:string) {
    validateHls(text);
    const list=parse(text.split(/\r?\n/),root);
    const videos=list.filter(v=>{
        const codecs=attribute(v.key.split('\n')[0],'CODECS');
        return !codecs || codecs.split(',').some(c=>! /^(mp4a|ac-3|ec-3|opus|flac|alac)(?:\.|$)/i.test(c.trim()));
    });
    if(list.length && !videos.length)throw new UnsupportedMedia('This playlist only contains audio.');
    return videos;
}

// Keep the master URL and the selected audio group so relative paths and
// separate soundtracks still work. Never substitute the new default variant.
export function selectHls(text:string,root:string,key:string) {
    validateHls(text);
    const lines=text.split(/\r?\n/);
    const variants=parse(lines,root);
    const selected=variants.find(v=>v.key===key);
    if (!selected) throw new VideoError('This quality changed. Right-click the video again.');
    for (const v of variants) if (v!==selected) {
        lines[v.line]='';
        lines[v.end]='';
    }
    return lines.filter(line=>!line.startsWith('#EXT-X-MEDIA:') ||
        attribute(line,'TYPE')!=='AUDIO' || attribute(line,'GROUP-ID')===selected.audio).join('\n');
}

export function hlsDuration(text:string) {
    if(!/^#EXT-X-ENDLIST\s*$/im.test(text)) return;
    let duration=0;
    for (const [,value] of text.matchAll(/^#EXTINF:([\d.]+)/gmi)) duration+=Number(value);
    return Number.isFinite(duration) && duration>0 ? duration : undefined;
}

// Static byte-range playlists can describe every byte in a fragmented MP4.
// Only a single, gapless file starting at its initialization box qualifies
// for the one-file path. Other valid layouts stay with the HLS demuxer.
export function rangeLayout(text:string, root:string) {
    if (!/^#EXT-X-BYTERANGE:/m.test(text)) return;
    validateHls(text);
    let bytes=0, maps=0, parts=0, initBytes=0, end=0, last='', pending:string|undefined;
    let contiguous=!/^#EXT-X-(?:DISCONTINUITY|GAP|STREAM-INF|I-FRAMES-ONLY|START|PART)\b/m.test(text);
    function add(raw:string, spec:string) {
        const range=/^(\d+)(?:@(\d+))?$/.exec(spec);
        if (!range || !raw) return false;
        const url=resolvePath(raw,root);
        const count=Number(range[1]);
        const offset=range[2]!==undefined ? Number(range[2]) : last===url ? end : NaN;
        if (!count || !Number.isSafeInteger(count+offset) || !Number.isSafeInteger(bytes+count)) return false;
        if (offset!==bytes || (last && last!==url)) contiguous=false;
        bytes+=count;
        last=url;
        end=offset+count;
        return true;
    }
    for (const value of text.split(/\r?\n/)) {
        const line=value.trim();
        if (line.startsWith('#EXT-X-MAP:')) {
            if (pending || !add(attribute(line,'URI') || '', attribute(line,'BYTERANGE') || '')) return;
            if (++maps>1 || parts) contiguous=false;
            initBytes=bytes;
        } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
            if (pending) return;
            pending=line.slice(line.indexOf(':')+1).trim();
        } else if (line && !line.startsWith('#')) {
            if (!pending || !add(line,pending) || ++parts>4000) return;
            pending=undefined;
        }
    }
    if (!parts || pending) return;
    const single=maps===1 && contiguous && /\.(?:m4s|mp4|cmfv)$/i.test(new URL(last).pathname);
    return { bytes,initBytes,track:single ? { url:last,bytes } : undefined };
}
