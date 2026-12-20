// This file is injected only into the temporary UI test copy of the popup.
// Use the test tab's fragment to coordinate without privileged WebDriver access.
const ids = ['setting_show_zip_download_icon', 'setting_show_open_in_new_tab_icon',
    'setting_enable_video_controls', 'setting_enable_explore_video_clickthrough',
    'setting_format_use_indexing', 'setting_format_replace_jpeg_with_jpg', 'setting_enable_datetime_format'];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function check() {
    await sleep(600);
    const project = document.querySelector('a.github');
    if (project?.href !== 'https://github.com/1Choo-Choo/download-on-cue' ||
        project.target !== '_blank' || !project.relList.contains('noreferrer')) throw Error('project link');
    if (![...document.querySelectorAll('input')].every(el => el.labels.length > 0)) throw Error('label');
    if (!document.getElementById(ids[0])?.checked) throw Error('missing default '+document.querySelectorAll('input').length);
    const tab = async name => {
        const control=document.getElementById('tab-'+name);
        control.click();
        await sleep(50);
        if(control.getAttribute('aria-selected')!=='true' || !document.getElementById(name+'-settings').getClientRects().length) throw Error('tab '+name);
    };
    if (document.getElementById('tab-instagram')?.getAttribute('aria-selected')!=='true') throw Error('Instagram entry');
    const extras = document.querySelector('details.download-options');
    if (!extras || extras.open) throw Error('advanced settings must start closed');
    extras.open = true;
    if (extras.querySelector('.menu-check, #feed-report') || /right-click report/i.test(extras.textContent)) {
        throw Error('unexpected diagnostic controls');
    }
    if (!document.getElementById('setting_include_caption').checked ||
        document.getElementById('setting_quality_fallback').checked ||
        document.getElementById('setting_download_key').value || document.getElementById('setting_zip_key').value) throw Error('new defaults');
    const container = document.querySelector('main');
    container.style.width = '320px';
    if ([...container.querySelectorAll('input, select')].some(input =>
        input.getBoundingClientRect().right > container.getBoundingClientRect().right + 1)) throw Error('width');
    container.style.removeProperty('width');
    if (document.getElementById('preview-missing').textContent!=='12345_2.jpg') throw Error('missing fields preview');
    await tab('videos');
    const field=document.getElementById('setting_web_folder');
    const quality=document.getElementById('setting_web_quality');
    if (field.value || quality.value!=='best' || document.getElementById('setting_web_ask').checked ||
        !document.getElementById('setting_web_sidebar').checked || !document.getElementById('setting_web_previews').checked) throw Error('web defaults');
    field.focus();
    field.value='../unsafe';
    field.dispatchEvent(new Event('input',{bubbles:true}));
    await sleep(260);
    if (field.getAttribute('aria-invalid')!=='true' || (await browser.storage.sync.get(field.id))[field.id]) throw Error('folder validation');
    field.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    await sleep(60);
    if (field.value!=='' || field.getAttribute('aria-invalid')==='true') throw Error('undo field');
    quality.value='720';
    quality.dispatchEvent(new Event('change',{bubbles:true}));
    await sleep(130);
    await tab('backup');
    let exported;
    const capture = e => {
        const a=e.target.closest('a[download]');
        if (a) { e.preventDefault(); exported=fetch(a.href).then(r=>r.json()); }
    };
    document.addEventListener('click',capture);
    document.getElementById('export-settings').click();
    for(let i=0; i<20 && !exported;i++) await sleep(50);
    const settings=await exported;
    document.removeEventListener('click',capture);
    if (settings?.format!=='download-on-cue-settings-2' || settings.settings.setting_web_quality!=='720' ||
        Object.keys(settings.settings).length!==18 || 'setting_enable_threads' in settings.settings) throw Error('export');
    const restore = async name => {
        const file=document.getElementById('backup-file');
        const transfer=new DataTransfer();
        settings.settings.setting_format_filename=name;
        transfer.items.add(new File([JSON.stringify(settings)],'copy.json',{type:'application/json'}));
        file.files=transfer.files;
        file.dispatchEvent(new Event('change',{bubbles:true}));
        await sleep(200);
        if (!document.querySelector('#apply-settings') || document.getElementById('filename-format').value===name) throw Error('review import');
        document.querySelector('#apply-settings').click();
        await sleep(200);
        if (document.getElementById('filename-format').value!==name ||
            (await browser.storage.sync.get('setting_format_filename')).setting_format_filename!==name) throw Error('restore');
    };
    const original = settings.settings.setting_format_filename;
    await restore('backup-{id}');
    // Import a previous-release file. It must not touch any of the five web defaults.
    settings.format='instagram-downloader-settings-1';
    for(const key of Object.keys(settings.settings)) if(key.startsWith('setting_web_'))delete settings.settings[key];
    await restore(original);
    const savedQuality=async ()=>(await browser.storage.sync.get(quality.id))[quality.id];
    if (await savedQuality()!=='720') throw Error('legacy file changed video settings');
    for (const action of ['cancel','apply']) {
        document.getElementById('reset-settings').click();
        await sleep(140);
        if (!document.getElementById('apply-settings') || await savedQuality()!=='720') throw Error('reset review');
        document.getElementById(action+'-settings').click();
        await sleep(160);
        const wanted=action==='cancel'?'720':'best';
        if (await savedQuality()!==wanted || quality.value!==wanted) throw Error(action+' reset');
    }
    await tab('instagram');
    location.hash = 'ready';
    let previous = '';
    for (;;) {
        await sleep(75);
        const [tab] = await browser.tabs.query({url:'https://www.instagram.com/*'});
        if (!tab?.url) continue;
        const step = new URL(tab.url).hash;
        if (!step || step === previous) continue;
        if (step === '#customize' || step === '#reset') {
            previous = step;
            const configure = step === '#customize';
            if (configure) {
                const field = document.getElementById('filename-format');
                field.focus();
                field.value = '{username}-{index}-{type}';
                field.dispatchEvent(new Event('input',{bubbles:true}));
                await sleep(150);
                if (document.getElementById('preview-slide').textContent !== 'example-02-POST.jpg' ||
                    document.getElementById('preview-reel').textContent !== 'example-REEL.mp4') throw Error('filename preview');
            } else document.getElementById('reset-formats').click();
            for (const id of ['setting_include_caption','setting_quality_fallback']) {
                const input = document.getElementById(id);
                input.click();
                for (let i=0;i<25 && input.disabled;i++) await sleep(40);
            }
            for (const [id, letter] of [['setting_download_key','D'],['setting_zip_key','Z']]) {
                const input=document.getElementById(id);
                input.value=configure?letter:'';
                input.dispatchEvent(new Event('change',{bubbles:true}));
                await sleep(120);
            }
            const stored=await browser.storage.sync.get(null);
            if (stored.setting_include_caption === configure || stored.setting_quality_fallback !== configure ||
                stored.setting_download_key !== (configure?'D':'') || stored.setting_zip_key !== (configure?'Z':'') ||
                stored.setting_format_filename !== (configure?'{username}-{index}-{type}':'{username}-{id}-{datetime}')) throw Error('preferences');
            location.hash=step;
            continue;
        }
        const [, index, state] = step.match(/^#toggle-(\d+)-(on|off)$/) || [];
        if (!ids[index]) continue;
        previous = step;
        const input = document.getElementById(ids[index]);
        input.focus();
        if (document.activeElement !== input) throw Error('focus');
        input.click();
        for (let i=0;i<25 && input.disabled;i++) await sleep(40);
        const value = (await browser.storage.sync.get(input.id))[input.id];
        if (input.checked !== (state === 'on') || input.checked !== value) throw Error('setting');
        location.hash = step;
    }
}

check().catch(error => { location.hash = 'failed-' + error.message; });
