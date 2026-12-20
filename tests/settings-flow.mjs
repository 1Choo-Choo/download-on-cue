// node tests/firefox.mjs dist/firefox --menu --web --settings-flow
// Use the installed extension and the driver's loopback files, including for ZIP builds.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

async function until(label,read) {
    for(let i=0;i<70;i++){
        const value=await read();
        if(value)return value;
        await sleep(100);
    }
    assert.fail('Timed out waiting for '+label);
}

export async function checkSettingsFlow({cmd,run,context,folder,choose,go,tree,panel,ui}) {
    const page=target=>async expression=>{
        const result=await cmd('script.evaluate',{expression,target:{context:target},awaitPromise:true});
        if(result.type==='exception')throw Error(result.exceptionDetails.text+' in '+expression);
        return result.result.value;
    };
    const click=(act,selector)=>act('document.querySelector('+JSON.stringify(selector)+').click()');
    const settings=async act=>{
        await click(act,'#settings');
        await until('compact Videos settings',()=>act('!!document.querySelector("main.compact #setting_web_quality")').catch(()=>false));
        assert.equal(await act('document.querySelector("#tab-videos").ariaSelected'),'true');
        assert.equal(await act('document.querySelector("#videos-settings").hidden'),false);
        assert.equal(await act('document.querySelector("#back-to-queue").hash'),'#popup');
    };
    // Drive the controls. Storage is read only for independent verification.
    const set=async (act,key,value)=>{
        const id='setting_web_'+key;
        const element='document.getElementById('+JSON.stringify(id)+')';
        const next=JSON.stringify(value);
        if(typeof value==='boolean'){
            assert.equal(await act(element+'.checked'),!value);
            await click(act,'#'+id);
        }else{
            await act(`(()=>{
                const field=${element};
                field.focus();
                field.value=${next};
                field.dispatchEvent(new Event(field.tagName==='SELECT'?'change':'input',{bubbles:true}));
                field.blur();
            })()`);
        }
        const prop=typeof value==='boolean'?'checked':'value';
        await until(id+' to be saved',()=>act(`(async()=>{
            const field=${element};
            return !field.disabled && field.${prop}===${next} &&
                (await browser.storage.sync.get(field.id))[field.id]===${next};
        })()`));
    };
    const values=async act=>JSON.parse(await act(`JSON.stringify([...document.querySelectorAll('#videos-settings input,#videos-settings select')]
        .map(el=>el.type==='checkbox'?el.checked:el.value))`));
    const sidebar=()=>ui('return SidebarController.isOpen;');
    const empty=()=>assert.deepEqual(fs.readdirSync(folder),[],'Wait for explicit confirmation before saving');
    await go();
    await run(`document.body.innerHTML='<video width="240" height="160" controls muted preload="auto">'+
        '<source src="/large240.mp4" label="240p" type="video/mp4">'+
        '<source src="/bili720.mp4" label="720p" type="video/mp4"></video>'`);
    await until('the local player',()=>run('document.querySelector("video").readyState>=2'));

    const first=await panel('#popup');
    const compact=page(first.context);
    await settings(compact);
    assert.deepEqual(await values(compact),['best','',false,true,true]);
    const optionsURL=await compact('browser.runtime.getURL(browser.runtime.getManifest().options_ui.page)');
    await click(compact,'#open-settings');
    const options=await until('the registered options tab',async()=>(await tree()).find(t=>t.url===optionsURL));
    const full=page(options.context);
    await until('full settings',()=>full('!!document.querySelector("main.full #setting_web_quality")'));
    assert.deepEqual(JSON.parse(await full(`JSON.stringify([...document.querySelectorAll('section[role=region]')]
        .filter(s=>s.getClientRects().length).map(s=>s.id))`)),['videos-settings','instagram-settings','backup-settings']);
    assert.equal(await full('document.querySelector("footer a.github")?.href'),
        'https://github.com/1Choo-Choo/download-on-cue');
    assert.equal(await full('document.querySelector("footer a.github")?.textContent'),'Download on Cue on GitHub');
    assert.deepEqual(await values(full),await values(compact));
    const heights=await full('JSON.stringify([...document.querySelectorAll("#setting_web_quality option")].map(o=>o.value))');
    assert.deepEqual(JSON.parse(heights),['best','2160','1440','1080','720','480','360']);
    for(const quality of ['2160','1440','360'])await set(full,'quality',quality);
    await set(full,'folder','QA clips');
    await set(full,'ask',true);
    await set(compact,'sidebar',false);
    await set(compact,'previews',false);
    const defaults=['360','QA clips',true,false,false];
    await until('changes to reach both settings views',async()=>[await values(full),await values(compact)]
        .every(row=>JSON.stringify(row)===JSON.stringify(defaults)));
    console.log('Full options, compact settings and synchronized values passed');

    // Close every extension tab before the menu gesture. No panel, messages
    // or storage polling should keep the event page awake during this wait.
    for(const tab of [options,first])await cmd('browsingContext.close',{context:tab.context});
    await cmd('browsingContext.activate',{context});
    assert.equal(await sidebar(),false);
    await choose(110,70);
    assert.equal(await sidebar(),false);
    assert.ok(!(await tree()).some(t=>t.url.startsWith('moz-extension:')));
    const idleSeconds=process.argv.includes('--settings-quick')?1:35;
    console.log('Waiting',idleSeconds,'seconds with the sidebar and both settings views closed');
    await sleep(idleSeconds*1000);
    assert.equal(await sidebar(),false);
    empty();

    const active=await panel('#popup');
    const act=page(active.context);
    const ready=()=>act('document.querySelector("article")?.dataset.state==="ready"');
    console.log('Reopened panel',await act('document.querySelector("article")?.dataset.state ?? document.querySelector("#empty h2")?.textContent'));
    await until('the queued selection after '+idleSeconds+' seconds without a panel',ready);
    const card=await act('document.querySelector("article").id');
    const snapshot=async()=>JSON.parse(await act(`(()=>{
        const item=document.querySelector('article');
        return JSON.stringify([item.id,item.querySelector('input').value,item.querySelector('select').selectedIndex,
            item.querySelector('.prompt input').checked,item.querySelector('.thumbnail').hasAttribute('src')]);
    })()`));
    const choices=JSON.parse(await act('JSON.stringify([...document.querySelectorAll("article option")].map(o=>o.text))'));
    assert.equal(choices.length,2);
    assert.match(choices[0],/^720p · MP4/);
    assert.match(choices[1],/^240p · MP4/);
    assert.deepEqual((await snapshot()).slice(2),[1,true,false]);
    console.log('Queued selection survived. Up to 360p chose 240p, Ask was checked and no thumbnail was supplied');

    await act(`(()=>{
        const item=document.querySelector('article');
        const title=item.querySelector('input'),quality=item.querySelector('select');
        title.value='Edited sample';
        title.dispatchEvent(new Event('input',{bubbles:true}));
        quality.selectedIndex=0;
        quality.dispatchEvent(new Event('change',{bubbles:true}));
        item.querySelector('.prompt input').click();
    })()`);
    const edits=[card,'Edited sample',0,false,false];
    assert.deepEqual(await snapshot(),edits);
    await settings(act);
    assert.deepEqual(await values(act),defaults);
    await until('the waiting-item badge',()=>act('browser.action.getBadgeText({}).then(text=>text==="1")'));
    await set(act,'sidebar',true);
    await set(act,'previews',true);
    await set(act,'folder','');
    await click(act,'#back-to-queue');
    await until('the same queue after Settings',()=>ready().catch(()=>false));
    assert.equal(await act('location.hash'),'#popup');
    assert.deepEqual(await snapshot(),edits);
    await until('the badge to clear',()=>act('browser.action.getBadgeText({}).then(text=>text==="")'));
    empty();
    await click(act,'article .primary');
    await until('the edited download',()=>act('document.querySelector("article").dataset.state==="saved"'));
    const saved=path.join(folder,'QA clips','Edited sample.mp4');
    assert.deepEqual(fs.readFileSync(saved),fs.readFileSync('web/bili720.mp4'));
    assert.deepEqual(fs.readdirSync(folder),['QA clips']);
    assert.deepEqual(fs.readdirSync(path.dirname(saved)),['Edited sample.mp4']);
    console.log('Back to queue kept name, quality and Ask overrides. Original folder and exact 720p file verified');

    await choose(110,70);
    await until('automatic sidebar',sidebar);
    await until('a new queued card',ready);
    assert.notEqual(await act('document.querySelector("article").id'),card);
    await until('the new local thumbnail',()=>act(`(()=>{
        const img=document.querySelector('article .thumbnail');
        return !img.hidden && img.src.startsWith('data:image/jpeg;base64,') && img.naturalWidth===192 && img.naturalHeight===108;
    })()`));
    assert.deepEqual((await snapshot()).slice(2),[1,true,true]);
    assert.equal(await act('document.querySelectorAll("article .thumbnail[src]").length'),1);
    assert.deepEqual(fs.readdirSync(folder),['QA clips']);
    console.log('The next native selection opened the sidebar with a new 192×108 preview and unmodified defaults');
}
