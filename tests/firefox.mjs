import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { BlobReader, ZipReader, Uint8ArrayWriter } from "@zip.js/zip.js";
const filename = path.resolve(process.argv[2] || "dist/firefox");
process.chdir(import.meta.dirname);
fs.mkdirSync("../dist",{recursive:true});
const profile = fs.mkdtempSync(path.resolve("../dist/fx-")), folder = path.join(profile, "downloads");
fs.mkdirSync(folder);
const testMenu = process.argv.includes("--menu") ? await import("./menu.mjs") : null;
const site=process.argv.includes('--site-stream') ? await import('./site-stream.mjs') : null;
const prefs = { ...(site?await site.localSite(profile):{}), ...(process.argv.includes('--extraction') ? {'media.volume_scale':'0.0'} : {}), ...(process.argv.includes('--youtube-menu') ? {'media.volume_scale':'0.0'} : {}), ...(process.argv.includes('--no-detection') ? {'media.contextmenu.video-overlay-detection':false} : {}), ...(testMenu ? await testMenu.prefs() : {}), "browser.download.folderList": 2, "browser.download.dir": folder, "browser.download.useDownloadDir": true, "browser.download.alwaysOpenPanel": false, "browser.shell.checkDefaultBrowser": false, "browser.startup.page": 0, "browser.aboutwelcome.enabled": false, "browser.startup.homepage_override.mstone": "ignore", "datareporting.policy.dataSubmissionEnabled": false, "browser.download.manager.showWhenStarting": false, "browser.download.always_ask_before_handling_new_types": false, "browser.helperApps.neverAsk.saveToDisk": "application/zip,application/octet-stream,video/mp4,image/jpeg" };
fs.writeFileSync(path.join(profile, "user.js"), Object.entries(prefs).map(([k, v]) => 'user_pref("' + k + '", ' + JSON.stringify(v) + ");").join("\n"));
const ff = spawn(process.env.FIREFOX_BIN || "C:/Program Files/Mozilla Firefox/firefox.exe", [...(testMenu ? ["-marionette"] : []), "-headless", "-no-remote", "-profile", profile, "--remote-debugging-port", "0", "about:blank"], { env: testMenu ? {...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1"} : process.env, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
const timeout = setTimeout(() => {
  ff.kill();
  process.exit(1);
}, 180e3);
let ws, id = 0, context, wait = /* @__PURE__ */ new Map(), responses = [], requests = [];
const cmd = (method, params = {}) => new Promise((resolve, reject) => {
  wait.set(++id, { resolve, reject, method });
  ws.send(JSON.stringify({ id, method, params }));
});
const run = async (expression) => (await cmd("script.evaluate", { expression, target: { context }, awaitPromise: true })).result?.value;
const origin = "https://www.instagram.com";
const pic = "https://cdn.example.invalid/photo.jpg", vid = "https://cdn.example.invalid/movie.mp4";
const image = { pk: "201", media_type: 1, image_versions2: { candidates: [{ url: pic, width: 160, height: 120 }] } };
const video = { pk: "202", media_type: 2, video_versions: [{ url: vid, width: 160, height: 120 }] };
const data = { owner: { username: "frank" }, taken_at: 1698e6, caption: { text: "Test caption" } };
const like = fs.readFileSync("../src/constants.ts", "utf8").match(/likeIconSelector = .path\[d="([^"]+)/)[1];
const div = (s, n) => "<div>".repeat(n) + s + "</div>".repeat(n);
const buttons = div('<svg><path d="' + like + '"></path></svg>', 6);
const feed = '<article><a id="permalink" target="_blank" href="/frank/reel/B/"><time></time></a>' + buttons + "</article>";
let html = feed, fail = false, delayMovie = false;
async function serve(p) {
  const { request, url } = p.request;
  const u = new URL(url);
  const send = (type, bytes, statusCode = 200) => cmd("network.provideResponse", { request, statusCode, headers: [{ name: "Content-Type", value: { type: "string", value: type } }, { name: "Access-Control-Allow-Origin", value: { type: "string", value: "*" } }], body: { type: "base64", value: Buffer.from(bytes).toString("base64") } });
  if (process.argv.includes('--extraction')) {
    if (u.hostname==='www.youtube.com'||u.hostname==='www.pornhub.com') {
      if(u.pathname==='/youtubei/v1/player') return send('application/json','{"playabilityStatus":{"status":"LOGIN_REQUIRED"}}');
      return send('text/html',html);
    }
    if (u.hostname==='fixtures.phncdn.com') {
      if(u.pathname.endsWith('master.m3u8')) return send('application/vnd.apple.mpegurl','#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=240000,RESOLUTION=160x120\nindex-v1-a1.m3u8?h=local&e=1&f=2\n');
      if(u.pathname.endsWith('.m3u8')) return send('application/vnd.apple.mpegurl',fs.readFileSync('web/main.m3u8'));
      return send('video/mp2t',fs.readFileSync('web/main0.mpegts'));
    }
  }
  if (url === vid + "?large") return send("video/mp4", Buffer.alloc(4*1024*1024,7));
  if (url === vid + "?short") return send("video/mp4", "short", 206);
  if (url === vid + "?unavailable") return send("text/plain", "Media unavailable", 503);
  if (url === vid + "?old") return send("text/plain", "Expired", 403);
  if (u.pathname === "/api/graphql") {
    const edges = [{ node: { media: { ...video, ...data, user:{username:"cached"}, code:"G" } } }];
    return send("application/json", JSON.stringify({data:{xdt_api__v1__clips__home__connection_v2:{edges}}}));
  }
  if (delayMovie && url === vid) {
    await sleep(1100);
    return send("video/mp4", fs.readFileSync("fixture.mp4")).catch(()=>{});
  }
  if (url === pic || url === vid) return send(url === pic ? "image/jpeg" : "video/mp4", fs.readFileSync(url === pic ? "fixture.jpg" : "fixture.mp4"));
  if (u.origin !== origin) return cmd("network.continueRequest", { request });
  const m = u.pathname.match(/\/media\/(\d+)\/info/);
  if (m) {
    requests.push(m[1]);
    console.log("media", m[1], fail);
    const item = { ...data, ...m[1] === "1" ? video : m[1] === "2" ? { carousel_media: [image, video] } : m[1] === "3" ? image : m[1] === "5" ? {carousel_media:[image,{}]} : video, pk: m[1], code: "ABCDEFG"[Number(m[1])] };
    return send("application/json", JSON.stringify(fail ? { status: "fail" } : { status: "ok", items: [item] }));
  }
  return send("text/html", '<!doctype html><html><body><script type="application/json">{"X-IG-App-ID":"12345"}<\/script>' + html + "</body></html>");
}
try {
  const port = await new Promise((resolve, reject) => {
    ff.stderr.on("data", (d) => {
      const m = String(d).match(/ws:\/\/[^:]+:(\d+)/);
      if (m) resolve(m[1]);
      else if (String(d).includes("Error")) console.log(String(d).slice(0, 200));
    });
    ff.once("exit", () => reject(Error("Firefox exited")));
  });
  const driver = testMenu ? await testMenu.start(prefs["marionette.port"]) : null;
  ws = new WebSocket(driver ? driver.session.capabilities.webSocketUrl : "ws://127.0.0.1:" + port + "/session");
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });
  ws.onmessage = ({ data: data2 }) => {
    const r = JSON.parse(data2);
    if (r.id) {
      const q = wait.get(r.id);
      wait.delete(r.id);
      if (r.error) q.reject(Error(q.method + ": " + r.message));
      else q.resolve(r.result);
      return;
    }
    const p = r.params;
    if (r.method === "network.beforeRequestSent" && p.isBlocked) serve(p).catch(console.error);
    if (r.method === "log.entryAdded" && p.level === "error") console.log("page error", p.text?.replace(/https?:\S+/g, "[url]").slice(-210));
    if (r.method === "browsingContext.userPromptOpened") {
      responses.push(p.message);
      console.log(p.message);
      cmd("browsingContext.handleUserPrompt", { context: p.context, accept: true }).catch(() => {
      });
    }
  };
  const session = driver ? driver.session : await cmd("session.new", { capabilities: { alwaysMatch: { unhandledPromptBehavior: "ignore" } } });
  console.log(session.capabilities.browserVersion, folder);
  await cmd("session.subscribe", { events: ["log.entryAdded", "browsingContext.userPromptOpened", "network.beforeRequestSent"] });
  // A new headless Windows profile can report a null initial browsing
  // context before the first content process is ready. Require a real tab.
  for (let i=0;i<20 && !context;i++) {
    context = (await cmd("browsingContext.getTree")).contexts.find(t=>t.context)?.context;
    if (!context) await sleep(150);
  }
  if (!context) {
    const fresh=await cmd("browsingContext.create",{type:"tab",background:false});
    context=fresh.context;
    if(!context)throw Error("Firefox did not create a usable test tab");
    await cmd("browsingContext.activate",{context});
  }
  if (process.argv.includes('--visible-peer')) {
    const first = path.join(profile, 'plain-menu');
    fs.mkdirSync(first);
    fs.writeFileSync(path.join(first,'manifest.json'),JSON.stringify({
      manifest_version:3, name:'Earlier plain menu',version:'1.0',
      permissions:['menus'],background:{scripts:['first.js']},
      browser_specific_settings:{gecko:{id:'earlier-menu@example.invalid'}}
    }));
    fs.writeFileSync(path.join(first,'first.js'),
      'browser.runtime.onInstalled.addListener(()=>browser.menus.create({id:"plain",title:"Earlier plain menu",contexts:["all"]}));');
    await cmd('webExtension.install',{extensionData:{type:'path',path:first}});
    await sleep(800);
  }
  async function installPeer() {
    // An ordinary extension filtering its menu by media URL, installed first.
    const peer = path.join(profile, 'menu-peer');
    fs.mkdirSync(peer);
    fs.writeFileSync(path.join(peer,'manifest.json'),JSON.stringify({
      manifest_version:3, name:'Local menu compatibility fixture',version:'1.0',
      permissions:['menus'],background:{scripts:['peer.js']},
      browser_specific_settings:{gecko:{id:'local-menu-test@example.invalid'}}
    }));
    fs.writeFileSync(path.join(peer,'peer.js'),
      'browser.runtime.onInstalled.addListener(()=>browser.menus.create({id:"filter",title:"Photo tools",contexts:["all"]'+
      (process.argv.includes('--unfiltered')?'':',targetUrlPatterns:["https://*/*"]')+'}));');
    await cmd("webExtension.install",{extensionData:{type:"path",path:peer}});
    await sleep(800);
  }
  if (process.argv.includes('--peer') && !process.argv.includes('--late')) await installPeer();
  let target=filename;
  if (process.argv.includes('--extraction')) {
    const {withTracks}=await import('./extraction.mjs');
    target=await withTracks(filename,profile);
  }
  const addon = await cmd("webExtension.install", { extensionData: { type: "path", path: target } });
  console.log("loaded", addon);
  await sleep(900);
  if (process.argv.includes('--late')) await installPeer();
  await cmd("network.addIntercept", { phases: ["beforeRequestSent"], urlPatterns: [{ type: "pattern", hostname: "www.instagram.com" }, { type: "pattern", hostname: "cdn.example.invalid" }] });
  if (process.argv.includes('--extraction')) await cmd('network.addIntercept',{phases:['beforeRequestSent'],urlPatterns:['www.youtube.com','www.pornhub.com','fixtures.googlevideo.com','fixtures.phncdn.com'].map(hostname=>({type:'pattern',hostname}))});
  async function waitForButton(route) {
    for (let i = 0; i < 24; i++) {
      if (await run('!!document.querySelector(".download-btn svg path")')) return;
      await sleep(250);
    }
    throw Error("No button on " + route + " " + await run('document.title+" "+document.querySelectorAll("article").length'));
  }
  async function go(route, markup) {
    html = markup;
    await cmd("browsingContext.navigate", { url: origin + route, context, wait: "complete" });
    await waitForButton(route);
  }
  const click = async (cls = "download") => run('document.querySelector(".' + cls + '-btn").click()');
  const files = () => fs.readdirSync(folder).filter((f) => !f.endsWith(".part") && fs.statSync(path.join(folder, f)).size > 0);
  async function save(ext, cls, twice = false) {
    let old = files();
    if (twice) {
      await run('document.querySelector(".' + cls + '-btn").click(); document.querySelector(".' + cls + '-btn").click()');
    } else await click(cls);
    for (let i = 0; i < (ext === '.zip' ? 220 : 40); i++) {
      const next = files().find((f) => !old.includes(f) && f.endsWith(ext));
      if (next) {
        console.log("saved", next);
        if (ext !== ".zip") assert.deepEqual(fs.readFileSync(path.join(folder, next)), fs.readFileSync("fixture" + (ext === ".jpeg" ? ".jpg" : ext)));
        if (twice) {
          await sleep(850);
          assert.equal(files().length, old.length + 1, "Double click must save exactly one file");
        }
        return next;
      }
      await sleep(200);
    }
    throw Error("no " + ext + " in " + files() + " " + await run('Array.from(document.querySelectorAll("[role=status]"),s=>s.textContent).join(" | ")'));
  }
  if (process.argv.includes('--icons')) {
    await go('/',feed);
    const {checkIcons} = await import('./action-icons.mjs');
    await checkIcons({cmd,context,run});
  } else if (process.argv.includes('--format-matrix')) {
    const {matrix}=await import('./format-matrix.mjs');
    await matrix(run);
  } else if (process.argv.includes('--bench')) {
    for (const count of [25,100]) {
      await go('/',feed.repeat(count));
      const result=await run(`(async()=>{
        const t=performance.now();
        let passes=0;
        const observer=new MutationObserver(()=>passes++);
        observer.observe(document.body,{childList:true,subtree:true});
        document.body.insertAdjacentHTML('beforeend',${JSON.stringify(feed)});
        while(document.querySelectorAll('.download-btn').length < ${count+1} && performance.now()-t<2000) await new Promise(r=>setTimeout(r,10));
        const elapsed=performance.now()-t;
        await new Promise(r=>setTimeout(r,250));
        return JSON.stringify({buttons:document.querySelectorAll('[data-downloader]').length,passes,elapsed});
      })()`);
      console.log(count,result);
    }
  } else if (testMenu && process.argv.includes('--web')) {
    const {checkWeb} = await import('./web-menu.mjs');
    await checkWeb({cmd,run,context,folder,files,driver,markup:value=>{html=value;}});
  } else if (testMenu) {
    await testMenu.check({cmd, run, context, folder, go, files, feed, buttons, requests, driver});
  } else {
  await go("/", feed);
  fail = true;
  await click();
  await sleep(700);
  assert.match(await run('document.querySelector("[role=status]")?.textContent'),/No downloadable media/);
  fail = false;
  await save(".mp4", "download", true);
  assert.deepEqual(requests, ["1", "1"]);
  // The same single video can arrive without a carousel field in the feed
  // and with an explicit null in the new tab's embedded post.
  const feedTab = context;
  const reel = { ...data, ...video, code: "B", pk: "1", carousel_media: null };
  html = '<script type="application/json">' + JSON.stringify({items:[reel]}) +
    '</script><main role="main"><video></video><section>' + buttons + '</section></main>';
  await run('document.querySelector("#permalink").click()');
  for (let i = 0; i < 24; i++) {
    const tabs = (await cmd("browsingContext.getTree")).contexts;
    const tab = tabs.find(t => t.url === origin + "/frank/reel/B/");
    if (tab) { context = tab.context; break; }
    await sleep(200);
  }
  assert.notEqual(context, feedTab, "Feed permalink must open a new tab");
  await cmd("browsingContext.activate", { context });
  await waitForButton("Reel in new tab");
  const reelZip = await save(".zip", "zip");
  const archive = new ZipReader(new BlobReader(new Blob([fs.readFileSync(path.join(folder, reelZip))])), { useWebWorkers: false });
  const [caption, movie] = await archive.getEntries();
  assert.equal(caption.filename, "caption.txt");
  assert.ok(movie.filename.endsWith(".mp4"));
  const zippedBytes = await movie.getData(new Uint8ArrayWriter(), { checkSignature: true });
  await archive.close();
  const direct = await save(".mp4");
  assert.deepEqual(fs.readFileSync(path.join(folder, direct)), Buffer.from(zippedBytes));
  assert.deepEqual(requests, ["1", "1"], "No lookup needed when the Reel is embedded");
  await cmd("browsingContext.close", { context });
  context = feedTab;
  await cmd("browsingContext.activate", { context });
  const post = '<section><main role="main"><article><section>' + buttons + '</section><li style="display:block" class="test"></li></article></main></section>';
  await go("/p/C/?img_index=2", post);
  const slide = await save(".mp4");
  assert.match(slide, /^frank-202_2-/);
  const zip = await save(".zip", "zip", true);
  const reader = new ZipReader(new BlobReader(new Blob([fs.readFileSync(path.join(folder, zip))])), { useWebWorkers: false });
  const entries = await reader.getEntries();
  assert.deepEqual(entries.map((e) => path.extname(e.filename)), [".txt", ".jpg", ".mp4"]);
  for (const entry of entries) {
    const expected = entry.filename === "caption.txt" ? Buffer.from("Test caption") : fs.readFileSync("fixture" + path.extname(entry.filename));
    const content = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true });
    assert.deepEqual(Buffer.from(content), expected);
  }
  await reader.close();
  await run('history.pushState(null,"","/p/C/?img_index=1")');
  await save(".jpg");
  await click("newtab");
  await sleep(500);
  const opened = (await cmd("browsingContext.getTree")).contexts.find((c) => c.url === pic);
  assert.ok(opened);
  await cmd("browsingContext.close", { context: opened.context });
  await cmd("browsingContext.activate", { context });
  const plain = post.replace(/<li.*li>/, "").replace(/<\/?article>/g, "") + '<div role="dialog"></div>';
  async function expectFailure(cls, pattern) {
    const before = files();
    await click(cls);
    const status = 'document.querySelector("[data-downloader-notice][data-error] [role=status]")?.textContent';
    for (let i = 0; i < 25 && !(await run(status)); i++) await sleep(150);
    const message = await run(status);
    console.log('Nonblocking error',message);
    assert.match(message || "", pattern);
    await sleep(400);
    assert.deepEqual(files(), before);
  }
  const dots = '<div><button aria-current="false"></button><button aria-current="step"></button></div>';
  const first = dots.replace('false','true').replace('step','false');
  await go("/", feed.replace('/frank/reel/B/', '/p/C/').replace('<article>', '<article>' + dots) +
    feed.replace('/frank/reel/B/', '/p/F/').replace('<article>', '<article>' + first));
  assert.match(await save(".mp4"), /^frank-202_2-/);
  await run('document.querySelector("article").remove()');
  assert.match(await save(".jpg"), /^frank-201_1-/);
  await go("/p/C/?img_index=1", post.replace('<article>', '<article>' + dots));
  assert.match(await save(".mp4"), /^frank-202_2-/);
  await run('document.querySelector("[aria-current=step]").removeAttribute("aria-current");history.pushState(null,"","/p/C/?img_index=9")');
  await expectFailure("download", /slide/i);
  const recycled = '<li class="slide" style="width:100px;height:100px;transform:translateX(100px)"><video></video></li>';
  await go("/p/C/?img_index=1", post.replace('<article>', '<article>' + recycled));
  assert.match(await save(".mp4"), /^frank-202_2-/);
  await run('document.querySelector("article").insertAdjacentHTML("afterbegin", ' + JSON.stringify(first) + ')');
  await expectFailure("download", /settle/);
  await go("/p/F/?img_index=1", post);
  await save(".jpg");
  await expectFailure("zip", /Slide 2/);
  const truncated = {...data,code:"C",carousel_media:[image,{...video,video_versions:[{url:vid+"?short"}]}]};
  await go("/p/C/?img_index=2", '<script type="application/json">' + JSON.stringify(truncated) + '</script>' + post);
  await expectFailure("download", /part of the file/);
  await expectFailure("zip", /Slide 2/);
  const expired = {...reel,video_versions:[{url:vid+"?old"}]};
  await go("/frank/reel/B/", '<script type="application/json">' + JSON.stringify(expired) + '</script>' + plain);
  await expectFailure("download", /expired/);
  await save(".mp4");
  await save(".zip", "zip");
  await go("/p/D/", plain);
  await save(".jpg");
  await go("/reel/E/", plain);
  await save(".zip", "zip");
  await save(".mp4");
  await go("/reels/E/", div("<video></video>" + div(buttons, 2), 2));
  await save(".mp4");
  await go("/reels/G/", div("<video></video>" + div(buttons, 2), 2));
  assert.equal(await run('fetch("/api/graphql",{method:"POST"}).then(r=>r.json()).then(r=>!!r.data)'), true);
  await sleep(500);
  assert.match(await save(".mp4"), /^cached-/);
  const story = (d) => '<script type="application/json">' + JSON.stringify(d) + "<\/script>" + div("<section>" + div("<svg><circle></circle></svg>", 4) + "</section>", 7);
  const user = { username: "frank" };
  await go("/stories/frank/", story({ xdt_api__v1__feed__reels_media: { reels_media: [{ user: { username: "other" }, items: [image] }, { id: "51", user, items: [{ ...data, ...video }] }] } }));
  await save(".mp4");
  await go("/stories/highlights/71/", story({ xdt_api__v1__feed__reels_media__connection: { edges: [{ node: { user, id: "highlight:99", items: [video] } }, { node: { user, id: "highlight:71", items: [{ ...data, ...image }] } }] } }));
  await save(".jpg");
  await go("/frank/", '<section><main><div><header><div></div><section><div><svg><circle></circle></svg></div></section><img src="' + pic + '"></header></div></main></section>');
  await save(".jpg");
  assert.equal(await run('!!document.querySelector(".zip-btn")'), false, "No ZIP for an avatar");
  async function until(expression, label) {
    for (let i=0;i<40;i++) {
      if (await run(expression)) return;
      await sleep(100);
    }
    throw Error("Timed out waiting for " + label + ' ' + await run('document.querySelector("[data-downloader-notice]")?.textContent'));
  }
  async function key(selector, value) {
    await run('document.querySelector(' + JSON.stringify(selector) + ').focus()');
    assert.ok(await run('document.activeElement.matches(' + JSON.stringify(selector) + ')'), selector);
    await cmd('input.performActions', {context, actions:[{type:'key', id:'keyboard',
      actions:[{type:'keyDown',value},{type:'keyUp',value}]}]});
  }
  await go('/', '<article><section role="toolbar"><button aria-label="Like"></button></section></article>');
  assert.equal(await run('document.querySelectorAll("[data-downloader]").length'),3);
  await go("/",feed.repeat(100));
  await until('document.querySelectorAll("[data-downloader]").length===300','100 posts');
  await run('document.body.insertAdjacentHTML("beforeend",'+JSON.stringify(feed)+')');
  await until('document.querySelectorAll("[data-downloader]").length===303','101 posts');
  const temporary = {...reel, video_versions:[{url:vid+'?unavailable'}]};
  await go('/frank/reel/B/', '<script type="application/json">'+JSON.stringify(temporary)+'</script>'+plain);
  await expectFailure('download',/unavailable/);
  const prior=files();
  await key('[data-downloader-notice] button','\uE006');
  await until('document.querySelector("[role=status]")?.textContent==="Download started"','fresh link retry');
  await sleep(500);
  assert.equal(files().length,prior.length+1);
  assert.equal(requests.at(-1),'1');
  console.log('Retry with fresh metadata, semantic toolbar and 101 posts passed');
  const start = Date.now();
  await go("/", feed.repeat(25));
  await until('document.querySelectorAll("button[data-downloader]").length===75', '25 posts');
  console.log("25 posts to 75 actions including navigation and polling", Date.now()-start, "ms");
  assert.ok(await run('Array.from(document.querySelectorAll("[data-downloader]")).every(b=>b.type==="button" && b.title===b.getAttribute("aria-label"))'));
  await run('document.body.insertAdjacentHTML("beforeend",'+JSON.stringify(feed)+')');
  await until('document.querySelectorAll("[data-downloader]").length===78','feed insert');
  await run('document.documentElement.style.colorScheme="dark"');
  await until('document.querySelector(".download-btn").style.color==="white"','dark scheme');
  await run('document.documentElement.style.colorScheme="light"');
  await until('document.querySelector(".download-btn").style.color==="black"','light scheme');
  await run('history.pushState(null,"","/explore/")');
  await until('!document.querySelector("[data-downloader]")','route cleanup');
  await run('history.back()');
  await until('document.querySelectorAll("[data-downloader]").length===78','feed restored');
  await sleep(450);
  assert.equal(await run('document.querySelectorAll("[data-downloader]").length'),78);
  await go("/p/C/?img_index=2", post);
  const previous = files();
  await key('.download-btn','\uE006');
  await until('document.querySelector("[role=status]")?.textContent==="Download started"','keyboard save');
  await sleep(450);
  assert.ok(files().some(f=>!previous.includes(f) && f.endsWith('.mp4')));
  const beforeCancel = files();
  delayMovie = true;
  await key('.zip-btn',' ');
  await until('Array.from(document.querySelectorAll("[role=status]")).some(el=>el.textContent.includes("2 of 2"))','ZIP progress');
  assert.equal(await run('document.querySelector(".zip-btn").getAttribute("aria-busy")'), 'true');
  await key('[aria-label="Cancel ZIP"]','\uE006');
  await until('Array.from(document.querySelectorAll("[role=status]")).some(el=>el.textContent==="ZIP cancelled")','cancel');
  assert.ok(await run('!document.querySelector(".zip-btn").hasAttribute("aria-busy")'));
  delayMovie = false;
  await sleep(1300);
  assert.deepEqual(files(), beforeCancel);
  const retried = await save(".zip","zip");
  assert.ok(retried);
  await key('.newtab-btn',' ');
  await sleep(600);
  const tab = (await cmd("browsingContext.getTree")).contexts.find(t => t.url===vid);
  assert.ok(tab, "keyboard open in new tab");
  await cmd("browsingContext.close",{context:tab.context});
  await cmd("browsingContext.activate",{context});
  console.log("Keyboard activation, progress, cancel, retry and navigation passed");

  const large = {...data,code:'H',carousel_media:Array.from({length:8},(_,i)=>({
    pk:String(i+1),media_type:2,video_versions:[{url:vid+'?large'}]
  }))};
  await go('/p/H/?img_index=1', '<script type="application/json">'+JSON.stringify(large)+'</script>'+post);
  await run('window.totals=[]; new MutationObserver(()=>window.totals.push(document.querySelector("[role=status]")?.textContent || "")).observe(document.body,{subtree:true,childList:true})');
  const bigZip=await save('.zip','zip');
  const bigReader = new ZipReader(new BlobReader(new Blob([fs.readFileSync(path.join(folder,bigZip))])),{useWebWorkers:false});
  const bigFiles=(await bigReader.getEntries()).filter(e=>e.filename.endsWith('.mp4'));
  assert.equal(bigFiles.length,8);
  for(const entry of bigFiles){
    assert.equal(entry.uncompressedSize,4194304);
    const bytes=await entry.getData(new Uint8ArrayWriter(),{checkSignature:true});
    assert.equal(bytes[bytes.length-1],7);
  }
  await bigReader.close();
  assert.ok(await run('window.totals.some(t=>t.includes("32.0 MiB"))'));
  console.log('32 MiB ZIP, byte progress and 8 integrity checks passed');
  // BiDi cannot navigate to a privileged popup URL. Exercise the built
  // popup and sync storage in a disposable copy that opens it on startup.
  await cmd('webExtension.uninstall',{extension:addon.extension});
  await cmd('browsingContext.navigate',{context,url:'about:blank',wait:'complete'});
  const harness=path.join(profile,'popup-test');
  fs.cpSync('../dist/firefox',harness,{recursive:true});
  fs.appendFileSync(path.join(harness,'background/firefox.js'),
    '\n browser.runtime.onInstalled.addListener(()=>setTimeout(()=>browser.tabs.create({url:browser.runtime.getURL("popup/index.html")}),600));\n');
  fs.copyFileSync('popup.mjs', path.join(harness,'popup','test.js'));
  fs.appendFileSync(path.join(harness,'popup','index.html'), '<script src="test.js" type="module"></script>');
  await cmd('webExtension.install',{extensionData:{type:'path',path:harness}});
  const main = context;
  let popup;
  for (let i=0;i<30 && !popup;i++) {
    await sleep(150);
    popup=(await cmd('browsingContext.getTree')).contexts.find(t=>t.url.includes('/popup/index.html'))?.context;
  }
  assert.ok(popup,'Popup test tab');
  async function waitPopup(hash) {
    for (let i=0; i<140; i++) {
      const url = (await cmd('browsingContext.getTree')).contexts.find(t => t.context === popup)?.url;
      if (url?.endsWith(hash)) return;
      if (url?.includes('#failed-')) throw Error(url.split('#')[1]);
      await sleep(100);
    }
    throw Error("Popup did not confirm " + hash);
  }
  await waitPopup('#ready');
  const ids = ['setting_show_zip_download_icon','setting_show_open_in_new_tab_icon','setting_enable_video_controls',
    'setting_enable_explore_video_clickthrough','setting_format_use_indexing','setting_format_replace_jpeg_with_jpg','setting_enable_datetime_format'];
  const off = new Set();
  const toggle = async id => {
    const step = '#toggle-'+ids.indexOf(id)+'-'+(off.has(id)?'on':'off');
    if (off.has(id)) off.delete(id); else off.add(id);
    await run('history.replaceState(null,"",'+JSON.stringify(step)+')');
    await waitPopup(step);
  };
  context=main;
  await cmd('browsingContext.activate',{context});
  await go('/',feed.replace('<article>', '<article><div data-visualcompletion="ignore-late-mutation"><video></video><div role="group" style="clip-path:inset(3px)"></div></div>'));
  await until('document.querySelector("video").controls','native controls');
  for (const [id,cls] of [['setting_show_zip_download_icon','zip'],['setting_show_open_in_new_tab_icon','newtab']]) {
    await toggle(id);
    await until('!document.querySelector(".'+cls+'-btn")','hide '+cls);
    await toggle(id);
    await until('document.querySelectorAll("[data-downloader]").length===3','restore '+cls);
  }
  await toggle('setting_enable_video_controls');
  await until('!document.querySelector("video").controls && document.querySelector("[role=group]").style.clipPath==="inset(3px)"','restore site styles');
  await toggle('setting_enable_video_controls');
  await until('document.querySelector("video").controls','restore controls');
  await run('history.pushState(null,"","/explore/");document.body.innerHTML=\'<a href="/p/C/"><video></video></a>\'');
  await until('document.querySelector("video").dataset.enableExploreNav==="true"','Explore navigation');
  await toggle('setting_enable_explore_video_clickthrough');
  await until('!document.querySelector("video").dataset.enableExploreNav','disable Explore navigation');
  await toggle('setting_enable_explore_video_clickthrough');
  await until('document.querySelector("video").dataset.enableExploreNav==="true"','enable Explore navigation');
  await go('/p/C/?img_index=1',post);
  for (const id of ids.slice(4)) await toggle(id);
  const custom = await save('.jpeg');
  assert.match(custom, /^frank-201-1698000000.*\.jpeg$/);
  for (const id of ids.slice(4)) await toggle(id);
  const restored = await save('.jpg');
  assert.match(restored, /^frank-201_1-\d{8}_\d{6}/);
  const setOptions = async step => {
    await run('history.replaceState(null,"",'+JSON.stringify(step)+')');
    await waitPopup(step);
    await sleep(300);
  };
  async function shortcut(letter) {
    const keys=['\uE00A','\uE008',letter];
    await cmd('input.performActions',{context,actions:[{type:'key',id:'keyboard',
      actions:[...keys.map(value=>({type:'keyDown',value})),...keys.reverse().map(value=>({type:'keyUp',value}))]}]});
  }
  const previousTotal=files().length;
  await shortcut('d');
  await sleep(350);
  assert.equal(files().length, previousTotal);
  await setOptions('#customize');
  await run('document.body.insertAdjacentHTML("beforeend", "<textarea></textarea>");document.querySelector("textarea").focus()');
  await shortcut('d');
  await sleep(400);
  assert.equal(files().length, previousTotal,"Never download while typing");
  await run('document.querySelector("textarea").blur();document.querySelector(".download-btn").focus()');
  await shortcut('d');
  await sleep(650);
  assert.ok(files().includes('frank-01-POST.jpg'), "Shortcut and custom filename "+files());
  assert.deepEqual(fs.readFileSync(path.join(folder,'frank-01-POST.jpg')), fs.readFileSync('fixture.jpg'));
  await shortcut('z');
  await sleep(850);
  const noCaption='frank-POST.zip';
  assert.ok(files().includes(noCaption), "ZIP shortcut "+files());
  const customization = new ZipReader(new BlobReader(new Blob([fs.readFileSync(path.join(folder,noCaption))])),{useWebWorkers:false});
  const contents = await customization.getEntries();
  assert.deepEqual(contents.map(e=>e.filename),['01-frank-01-POST.jpg','02-frank-02-POST.mp4']);
  for (const entry of contents) {
    const extracted = await entry.getData(new Uint8ArrayWriter(),{checkSignature:true});
    assert.deepEqual(Buffer.from(extracted),fs.readFileSync("fixture"+path.extname(entry.filename)));
  }
  await customization.close();
  const lower = {...reel,video_versions:[{url:vid+'?unavailable',width:640,height:480},...video.video_versions]};
  const embedded = '<script type="application/json">' + JSON.stringify(lower) + '</script>' + plain;
  await go('/frank/reel/B/', embedded);
  assert.equal(await save('.mp4'),'frank-REEL.mp4');
  assert.match(await run('document.querySelector("[role=status]").textContent'),/Lower resolution/);
  const lowerZip=await save('.zip','zip');
  assert.equal(lowerZip,'frank-REEL.zip');
  assert.match(await run('document.querySelector("[role=status]").textContent'),/Lower resolution/);
  const smallerZip = new ZipReader(new BlobReader(new Blob([fs.readFileSync(path.join(folder,lowerZip))])),{useWebWorkers:false});
  const [reduced] = await smallerZip.getEntries();
  assert.equal(reduced.filename, 'frank-REEL.mp4');
  assert.deepEqual(Buffer.from(await reduced.getData(new Uint8ArrayWriter(),{checkSignature:true})),fs.readFileSync('fixture.mp4'));
  await smallerZip.close();
  await setOptions('#reset');
  await expectFailure('download',/unavailable/);
  await go('/p/C/?img_index=2',post);
  assert.match(await save('.mp4'),/^frank-202_2-/);
  const resetFile=await save('.zip','zip');
  const restoredZip = new ZipReader(new BlobReader(new Blob([fs.readFileSync(path.join(folder,resetFile))])),{useWebWorkers:false});
  assert.equal((await restoredZip.getEntries())[0].filename,'caption.txt');
  await restoredZip.close();
  console.log('Preview, index, captions, protected typing, both shortcuts, quality fallback and reset passed');
  await cmd('browsingContext.close',{context:popup});
  console.log('Popup, filename settings, live icon settings, native control restoration and Explore passed');

  }
  assert.deepEqual(responses, [], "No blocking alerts allowed");
  console.log("done", responses);
} finally {
  clearTimeout(timeout);
  if (ws?.readyState === 1) {
    await Promise.race([cmd("browser.close").catch(() => {
    }), sleep(2e3)]);
    ws.close();
  }
  await sleep(700);
  if (ff.exitCode === null) ff.kill();
  site?.stopSite();
}
