import assert from 'node:assert/strict';
import fs from 'node:fs';

// Render actual controls from the local feed fixture. No live page or account is needed.
export async function checkIcons({cmd,context,run}) {
    for (const theme of ['dark', 'light']) {
        const color = theme === 'dark' ? 'white' : 'black';
        const result = await run(`(async () => {
            document.documentElement.style.colorScheme = '${theme}';
            for (let i=0; i<50; i++) {
                const actions = ['download','zip'].map(name=>document.querySelector('.'+name+'-btn'));
                if (actions.every(button=>button?.style.color==='${color}')) {
                    return JSON.stringify(actions.map(button=>{
                        const svg=button.querySelector('svg');
                        const {width,height}=svg.getBoundingClientRect();
                        return [button.getAttribute('aria-label'),width,height,svg.getAttribute('aria-hidden'),
                            svg.getAttribute('focusable'),svg.getBBox().width>15,svg.getBBox().height>15];
                    }));
                }
                await new Promise(resolve=>setTimeout(resolve,50));
            }
        })()`);
        assert.deepEqual(JSON.parse(result), ['Download','Download ZIP'].map(
            title=>[title,20,20,'true','false',true,true]), theme+' action buttons');
    }

    // Magnify the SVGs for visual inspection along with a pair at normal size.
    const ready = await run(`(async()=>{
        const box=document.createElement('div');
        box.style.cssText='position:fixed;inset:0 auto auto 0;display:flex;z-index:2147483647';
        for(const dark of [false,true]){
            const panel=document.createElement('div');
            panel.style.cssText='display:flex;align-items:center;justify-content:center;gap:6px;width:262px;height:116px;background:'+(dark?'#15161a;color:white':'white;color:black');
            for(const [name,label] of [['download','Download'],['zip','Download ZIP']]){
                const item=document.createElement('div');
                item.style.cssText='display:grid;justify-items:center;gap:12px;width:118px;font:600 13px system-ui';
                const svg=document.querySelector('.'+name+'-btn svg').cloneNode(true);
                const large=svg.cloneNode(true);
                large.setAttribute('width','48');
                large.setAttribute('height','48');
                const caption=document.createElement('div');
                caption.style.cssText='display:flex;align-items:center;gap:6px';
                caption.append(svg,label);
                item.append(large,caption);
                panel.append(item);
            }
            box.append(panel);
        }
        document.body.append(box);
        await document.fonts.ready;
        return true;
    })()`);
    assert.equal(ready,true);
    const {data}=await cmd('browsingContext.captureScreenshot',
        {context,clip:{type:'box',x:0,y:0,width:524,height:116}});
    fs.writeFileSync('../dist/action-icons.png',Buffer.from(data,'base64'));
    console.log('Light and dark Download and ZIP controls passed');
}
