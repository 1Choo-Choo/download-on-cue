import { jsonValue } from '../../shared/player-data';

// Some embeds use literal JS settings instead of JSON. Read a deliberately
// small data grammar. Reject expressions, property lookups, functions,
// interpolation and computed keys, including in seemingly unrelated fields.
export function literal(text:string,start:number) {
    const limit=Math.min(text.length,start+262144);
    let pos=start,remaining=12000;
    const whitespace=/\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//y;
    const ident=/[A-Za-z_$][\w$]*|\d+/y;
    const scalar=/(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?)/iy;
    const reject=():never=>{throw new SyntaxError();};
    function take(re:RegExp) {
        re.lastIndex=pos;
        const token=re.exec(text);
        if(!token)return '';
        pos=re.lastIndex;
        if(pos>limit)reject();
        return token[0];
    }
    function space() {
        while(take(whitespace)){ /* whitespace and comments between tokens */ }
    }
    function string() {
        const quote=text[pos++];
        let value='';
        while(pos<limit) {
            const c=text[pos++];
            if(c===quote)return value;
            if(c==='\n' || c==='\r')reject();
            if(c!=='\\'){value+=c;continue;}
            const escape=text[pos++];
            if(escape==='x' || escape==='u') {
                const n=escape==='x'?2:4;
                const hex=text.slice(pos,pos+n);
                if(hex.length!==n || /[^a-f\d]/i.test(hex))reject();
                value+=String.fromCharCode(parseInt(hex,16));
                pos+=n;
            } else if(escape==="'" || escape==='"' || escape==='/' || escape==='\\')value+=escape;
            else if('bfnrt'.includes(escape))value+=JSON.parse('"\\'+escape+'"');
            else reject();
        }
        return reject();
    }
    const quoted=()=>text[pos]==='"' || text[pos]==="'";
    function read(depth:number):unknown {
        if(depth>48 || --remaining<0 || pos>=limit)reject();
        space();
        if(quoted())return string();
        // A missing optional field in an inline hydration object is a
        // placeholder. Never resolve the name or accept a JS expression.
        if(text.startsWith('undefined',pos)){pos+=9;return null;}
        const char=text[pos];
        if(char!=='{' && char!=='[')return JSON.parse(take(scalar));
        const closing=char==='{'?'}':']';
        const result=char==='{'?Object.create(null):[];
        pos++;
        space();
        while(text[pos]!==closing) {
            if(char==='{') {
                const key=quoted()?string():take(ident);
                space();
                if(!key || key==='__proto__' || Object.hasOwn(result,key) || text[pos++]!==':')reject();
                result[key]=read(depth+1);
            } else result.push(read(depth+1));
            space();
            if(text[pos]===closing)break;
            if(text[pos++]!==',')reject();
            space();
        }
        pos++;
        return result;
    }
    try {
        const data=read(0);
        space();
        return { data,end:pos };
    } catch { /* Not a static literal. */ }
}

export function attributeSettings(raw:string) {
    if(raw.length>131072)return;
    let text=raw.trim();
    if(/^%(?:5b|7b)/i.test(text)) {
        try {text=decodeURIComponent(text);} catch {return;}
    }
    if(!text.startsWith('{') && !text.startsWith('['))return;
    try {return JSON.parse(text);} catch {
        const result=literal(text,0);
        if(result?.end===text.length)return result.data;
    }
}

// App Router embeds JSON model records inside a JSON-encoded text packet.
// Accept complete data records only. References, module instructions,
// binary rows, split packets and JS expressions are never interpreted.
export function* nextSettings(text:string) {
    if(text.length>2097152)return;
    const packet=/^\s*self\.__next_f\.push\(\s*(\[[\s\S]*\])\s*\)\s*;?\s*$/.exec(text);
    if(!packet)return;
    let data;
    try {data=JSON.parse(packet[1]);} catch {return;}
    if(!Array.isArray(data) || data.length!==2 || data[0]!==1 || typeof data[1]!=='string')return;
    for(const line of data[1].split('\n',256)) {
        const start=/^[a-f0-9]{1,12}:(?=[[{])/i.exec(line);
        if(!start || !/source|rendition|qualities|stream|playback|variants|encoding|formats|hls|dash|mp4|webm|mpd|m3u8|videoUrl/i.test(line))continue;
        let value;
        try {value=JSON.parse(line.slice(start[0].length));} catch {continue;}
        yield value;
    }
}

// Keep playlist items separate. Only arrays explicitly assigned to a
// sources property describe renditions of a single video.
export function* inlineSettings(text:string) {
    if(text.length>2097152)return;
    if(/^\s*self\.__next_f\.push\(/.test(text)) {
        yield* nextSettings(text);
        return;
    }
    const starts=/["'\x60]|\/\/|\/\*|\b(?:setup\s*\(|(?:videojs|flowplayer)\s*\(\s*['"][\w#.-]{1,128}['"]\s*,|(?:playerConfig|videoConfig|playerOptions|videoOptions|playerData|videoData|playerSettings|jwConfig|initials|__PLAYER_CONFIG__|__INITIAL_STATE__|__PRELOADED_STATE__|__APOLLO_STATE__|__NEXT_DATA__|__NUXT__|(videoSources|mediaSources|sources))\s*=)\s*(JSON\.parse\s*\(\s*)?(?=[{['"])/gi;
    let attempts=0,m;
    while((m=starts.exec(text))) {
        // Ignore commented-out settings and examples quoted as text.
        const token=m[0];
        if(token==='//') {
            while(starts.lastIndex<text.length && !/[\r\n]/.test(text[starts.lastIndex]))starts.lastIndex++;
            continue;
        }
        if(token==='/*') {
            const end=text.indexOf('*/',starts.lastIndex);
            if(end<0)return;
            starts.lastIndex=end+2;
            continue;
        }
        if(token.length===1) {
            while(starts.lastIndex<text.length) {
                const c=text[starts.lastIndex++];
                if(c===token)break;
                if(c==='\\')starts.lastIndex++;
            }
            continue;
        }
        if(++attempts>5)return;
        const from=starts.lastIndex;
        if(m[2] && !/['"]/.test(text[from]))continue;
        const read=literal(text,from);
        let data=read?.data;
        if(!read) {
            // Large hydration states must be strict JSON.
            if(m[2] || text.length-from<262144)continue;
            data=jsonValue(text,from);
        } else {
            starts.lastIndex=read.end;
            if(m[2]) {
                if(typeof data!=='string' || text[read.end]!==')')continue;
                try {data=JSON.parse(data);} catch {continue;}
            }
            const rest=text.slice(read.end+(m[2]?1:0)).trimStart();
            if(!token.includes('=') && !/^[),]/.test(rest))continue;
            if(rest && !/^[),;}]/.test(rest))continue;
        }
        if(!data || typeof data!=='object')continue;
        yield m[1] ? { sources:data } : data;
    }
}
