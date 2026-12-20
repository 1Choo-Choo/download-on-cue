export interface Card {
    id:string;
    title:string;
    host:string;
    state:'checking'|'ready'|'running'|'saved'|'failed'|'cancelled';
    status:string;
    ratio?:number;
    options:string[];
    initialIndex:number;
    ask:boolean;
    draftTitle?:string;
    selection?:string;
    record:boolean;
    duration?:number;
    videoId?:string;
    thumbnail?:string;
}
