// Isolated writer stress test. The process's RSS is not Firefox's memory use.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
const compiled = await build({entryPoints:['src/background/archive.ts'],format:'esm',write:false,bundle:true});
const {connectArchive} = await import('data:text/javascript;base64,'+Buffer.from(compiled.outputFiles[0].contents).toString('base64'));
let peak=0;
const start=process.memoryUsage.rss();
const sample=()=>{ peak=Math.max(peak,process.memoryUsage.rss()); };
const timer=setInterval(sample,10);
async function test(count,cancel=false) {
    const event=()=>({addListener(fn){this.fire=fn;}});
    let output, added=0;
    const port={name:'zip',sender:{tab:{id:1},url:'https://www.instagram.com/p/Test/'},
        onMessage:event(),onDisconnect:event(),disconnect(){this.onDisconnect.fire();},
        postMessage(reply){if(reply.blob) output=reply.blob;else added++;}};
    connectArchive(port);
    const part=new Blob([new Uint8Array(4*1024*1024)]);
    for(let i=0;i<count;i++) {
        const writing=port.onMessage.fire({name:i+'.bin', data:part});
        if(cancel && i===count-1) port.disconnect();
        await writing;
        sample();
    }
    if(cancel) {
        assert.equal(output,undefined);
        assert.equal(added,count-1);
    } else {
        await port.onMessage.fire({finish:true});
        assert.ok(output.size>=count*part.size);
        assert.equal(added,count);
        port.disconnect();
    }
    sample();
}
try {
    await test(16);
    console.log('64 MiB archive, observed RSS increase (MiB)',Math.ceil((peak-start)/1048576));
    await wait(100);
    await Promise.all([test(6,true),test(6)]);
    console.log('Simultaneous writers, disconnect on final entry and second writer completion passed');
} finally {clearInterval(timer);}
