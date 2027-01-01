const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function makeElement(tag) {
  const classes = new Set();
  return {
    tag,
    style: {},
    dataset: {},
    children: [],
    _classes: classes,
    className: '',
    innerHTML: '',
    textContent: '',
    disabled: false,
    value: '',
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      toggle: (name, force) => {
        if (force === undefined ? !classes.has(name) : force) classes.add(name);
        else classes.delete(name);
      },
      contains: (name) => classes.has(name)
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    removeAttribute() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { width: 100, height: 100 }; }
  };
}

function makeContext() {
  const elements = {};
  const document = {
    hidden: false,
    getElementById(id) {
      if (!elements[id]) elements[id] = makeElement(id);
      return elements[id];
    },
    createElement(tag) {
      return makeElement(tag);
    },
    addEventListener() {}
  };
  const window = {
    App: null,
    addEventListener() {},
    setTimeout,
    clearTimeout,
    location: { href: 'file:///C:/AMVerge/index.html' },
    StorageManager: {
      loadHistory: () => [],
      saveHistory() {},
      getItem: (_key, fallback) => fallback,
      setItem() {},
      loadSettings: () => ({}),
      saveSettings() {},
      removeItem() {}
    }
  };
  const context = {
    window,
    document,
    process: { env: {}, platform: 'win32' },
    require,
    console,
    dbg() {},
    escHtmlLog: (value) => String(value),
    $: { writeln() {} },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (fn) => fn()
  };
  vm.createContext(context);
  return context;
}

function load(context, relative, transform) {
  const filename = path.join(ROOT, relative);
  let source = fs.readFileSync(filename, 'utf8');
  if (transform) source = transform(source);
  vm.runInContext(source, context, { filename: relative });
}

function tempDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), name));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value), 'utf8');
}

function testFileSystemDiscovery() {
  const context = makeContext();
  const root = tempDir('amverge-fs-');
  const appData = path.join(root, 'roaming', 'app.amverge');
  const episodes = path.join(root, 'moved', 'episodes_storage');
  const config = path.join(root, 'moved-ai', 'config');
  const hf = path.join(root, 'moved-ai', 'hf-cache');
  const runtime = path.join(root, 'moved-ai', 'runtime');
  const python = path.join(runtime, 'pyenv', 'Scripts', 'python.exe');
  fs.mkdirSync(episodes, { recursive: true });
  fs.mkdirSync(path.dirname(python), { recursive: true });
  fs.writeFileSync(python, '');
  writeJson(path.join(appData, 'paths.json'), {
    runtime_dir: runtime,
    ai_config_dir: config,
    hf_home_dir: hf,
    episodes_storage_dir: episodes,
    scene_scout_dir: path.join(root, 'moved', 'amverge-scene-scout')
  });
  context.process.env.APPDATA = path.join(root, 'roaming');
  context.window.App = { settings: { appRuntimePath: '', appEpisodesPath: '' } };
  load(context, 'AMVerge/js/utils/fileSystem.js');
  const fileSystem = context.window.FileSystem;
  assert.strictEqual(fileSystem.getAppEpisodesStorageDir(), episodes);
  assert.strictEqual(fileSystem.getAppAiPython(), python);
  const env = fileSystem.getAppProcessEnv();
  assert.strictEqual(env.AMVERGE_CONFIG_DIR, config);
  assert.strictEqual(env.HF_HOME, hf);
  assert.strictEqual(env.AMVERGE_SCENE_SCOUT_DIR, path.join(root, 'moved', 'amverge-scene-scout'));
  assert.strictEqual(env.PYTHONUTF8, '1');

  const manual = path.join(root, 'manual-episodes');
  fs.mkdirSync(manual, { recursive: true });
  context.window.App.settings.appEpisodesPath = manual;
  assert.strictEqual(fileSystem.getAppEpisodesStorageDir(), manual);
  context.window.App.settings.appRuntimePath = runtime;
  assert.strictEqual(fileSystem.getRuntimeRoots()[0], runtime);

  const legacyRoot = path.join(root, 'legacy-ai');
  writeJson(path.join(appData, 'paths.json'), { ai_config_dir: null, hf_home_dir: null });
  fs.writeFileSync(path.join(appData, 'ai_storage_path.txt'), legacyRoot);
  const legacyPaths = fileSystem.readAppPaths();
  assert.strictEqual(legacyPaths.ai_config_dir, path.join(legacyRoot, 'config'));
  assert.strictEqual(legacyPaths.hf_home_dir, path.join(legacyRoot, 'hf-cache'));
  assert.strictEqual(legacyPaths.runtime_dir, path.join(legacyRoot, 'runtime'));
  assert.strictEqual(
    fileSystem.fileUrl('D:\\AMVerge #1\\scene?cover.jpg'),
    'file:///D:/AMVerge%20%231/scene%3Fcover.jpg'
  );
}

function testWebpManifestSync() {
  const context = makeContext();
  const root = tempDir('amverge-webp-');
  const episodeDir = path.join(root, 'episodes_storage', 'episode_1');
  const scenesDir = path.join(episodeDir, 'scenes');
  fs.mkdirSync(scenesDir, { recursive: true });
  const sourceVideo = path.join(root, 'source.mkv');
  const webp = path.join(scenesDir, 'scene_hash.webp');
  const poster = path.join(scenesDir, 'scene_hash.jpg');
  fs.writeFileSync(webp, 'webp');
  fs.writeFileSync(poster, 'jpg');
  const manifest = {
    source: {
      videoPath: sourceVideo,
      importMethod: 'webp_files',
      sceneDetectionMethod: 'keyframe_detection'
    },
    summary: { sceneCount: 2 },
    scenes: [
      { scene_index: 0, start_sec: 10, end_sec: 12.5, duration_sec: 2.5 },
      { scene_index: 1, start_sec: 20, end_sec: 23, duration_sec: 3 }
    ]
  };
  const manifestPath = path.join(episodeDir, 'manifest.json');
  writeJson(manifestPath, manifest);
  writeJson(path.join(episodeDir, 'sync_preview.json'), {
    previews: [{
      scene_index: 0,
      preview_webp_path: webp,
      preview_poster_path: poster
    }]
  });

  let loaded = null;
  context.window.App = {
    settings: { historyLimit: 10 },
    _activeSource: 'app',
    _currentScenes: [],
    _currentVideo: null,
    _currentOutputDir: null,
    switchTab() {}
  };
  context.window.ClipsPanel = {
    loadScenes(scenes) {
      loaded = scenes;
      context.window.App._currentScenes = scenes;
    }
  };
  context.window.ImportPanel = { hide() {} };
  context.window.showToast = () => {};
  load(context, 'AMVerge/js/utils/fileSystem.js');
  load(context, 'AMVerge/js/components/historyPanel.js');
  const ok = context.window.HistoryPanel.loadItem(manifestPath, episodeDir, { silentToast: true });
  assert.strictEqual(ok, true);
  assert.strictEqual(loaded.length, 2);
  assert.strictEqual(loaded[0].source_range, true);
  assert.strictEqual(loaded[0].clip_path, null);
  assert.strictEqual(loaded[0].path, '');
  assert.strictEqual(loaded[0].thumbnail, poster);
  assert.strictEqual(loaded[0].preview_webp_path, webp);
  assert.strictEqual(loaded[0].original_path, sourceVideo);
  assert.strictEqual(loaded[1].source_range, true);

  context.window.PreviewProxy = { reset() {} };
  load(context, 'AMVerge/js/components/clipsPanel.js');
  const webpTile = context.window.ClipsPanel._buildTile(loaded[0], 0);
  assert.strictEqual(webpTile._classes.has('is-pending-reencode'), false);
  const pendingTile = context.window.ClipsPanel._buildTile({
    scene_index: 2,
    start_sec: 0,
    end_sec: 1,
    path: '',
    clip_path: null,
    source_range: false,
    thumbnail: ''
  }, 2);
  assert.strictEqual(pendingTile._classes.has('is-pending-reencode'), true);

  manifest.source.importMethod = 'video_files';
  writeJson(manifestPath, manifest);
  loaded = null;
  context.window.HistoryPanel.loadItem(manifestPath, episodeDir, { silentToast: true });
  assert.strictEqual(context.window.App._currentScenes[0].source_range, false);
}

function testSourceRangeImportArguments() {
  const context = makeContext();
  const sourceVideo = 'D:\\Library\\source.mkv';
  const scenes = [
    { scene_index: 0, start_sec: 10, end_sec: 12.5, source_range: true, original_path: sourceVideo, path: '', clip_path: null },
    { scene_index: 1, start_sec: 20, end_sec: 23, source_range: true, original_path: sourceVideo, path: '', clip_path: null }
  ];
  const scripts = [];
  context.window.__adobe_cep__ = {
    evalScript(script, done) {
      scripts.push(script);
      done('{"ok":true}');
    }
  };
  context.window.ClipsPanel = { getSelectedScenes: () => scenes };
  context.window.showToast = () => {};
  context.window.addEventListener = (event, done) => {
    if (event === 'DOMContentLoaded') done();
  };
  load(context, 'AMVerge/js/main.js', (source) => source.replace('App.init();', ''));
  context.window.App.switchTab = () => {};
  context.window.App._currentVideo = sourceVideo;
  context.window.App.importSelectedToAE();
  assert.strictEqual(scripts.length, 2);
  assert.ok(scripts[0].includes(',10,2.5,0)'));
  assert.ok(scripts[1].includes(',20,3,2.5)'));
}

function testExtendScriptTrimming() {
  const context = makeContext();
  const layers = [];
  function CompItem() {}
  function FolderItem() {}
  function FootageItem() {}
  const comp = new CompItem();
  comp.width = 1920;
  comp.height = 1080;
  comp.layers = {
    add() {
      const layer = {
        property() {
          return { setValue() {} };
        }
      };
      layers.push(layer);
      return layer;
    }
  };
  const folder = new FolderItem();
  const footage = new FootageItem();
  footage.width = 1920;
  footage.height = 1080;
  context.CompItem = CompItem;
  context.FolderItem = FolderItem;
  context.FootageItem = FootageItem;
  context.File = function (filePath) {
    this.exists = true;
    this.fsName = filePath;
  };
  context.File.encode = (value) => value;
  context.ImportOptions = function () {};
  context.app = {
    project: {
      activeItem: comp,
      numItems: 0,
      items: {
        addFolder: () => folder,
        addComp: () => comp
      },
      item() { return null; },
      importFile: () => footage
    }
  };
  load(context, 'AMVerge/jsx/host.jsx');
  context.importClipToAE('D:\\source.mkv', 'scene 1', false, false, 0, 10, 2.5, 0);
  context.importClipToAE('D:\\source.mkv', 'scene 2', false, true, 2.5, 20, 3, 2.5);
  assert.strictEqual(layers[0].startTime, -10);
  assert.strictEqual(layers[0].inPoint, 0);
  assert.strictEqual(layers[0].outPoint, 2.5);
  assert.strictEqual(layers[1].startTime, -17.5);
  assert.strictEqual(layers[1].inPoint, 2.5);
  assert.strictEqual(layers[1].outPoint, 5.5);
}

function testSetupAndRuntime() {
  const context = makeContext();
  const calls = [];
  context.window.App = { settings: { pythonPath: '' } };
  context.window.FileSystem = {
    path,
    getAppAiPython: () => null,
    getAppProcessEnv: () => ({}),
    fileExists: () => false,
    childProcess: {
      spawnSync(command, args) {
        if (command === 'py' && args[0] === '-3.12') return { stdout: 'Python 3.12.8', stderr: '' };
        return { stdout: 'Python 3.10.9', stderr: '' };
      },
      execFileSync(command, args) {
        calls.push({ command, args });
        return '1.3.4';
      }
    }
  };
  context.window.AmvergeRuntime = {
    install(opts, callbacks) {
      calls.push({ install: opts });
      callbacks.onDone(true, 'ok');
    }
  };
  load(context, 'AMVerge/js/components/toolsSetup.js');
  const setup = context.window.ToolsSetup;
  const resolved = setup._resolvePythonCandidate();
  assert.strictEqual(resolved.cmd, 'py');
  assert.deepStrictEqual(Array.from(resolved.args), ['-3.12']);
  setup._addTimer = () => {};
  setup._markCheck = () => {};
  setup._checkAmverge();
  assert.ok(calls[0].args.includes('import importlib.metadata as m; print(m.version("amverge"))'));
  setup._showStep = () => {};
  setup._addTimer = (fn) => fn();
  const fill = context.document.getElementById('setupProgressFill');
  setup._checkState = { amverge: false, ffmpeg: false };
  context.window.AmvergeRuntime.install = (opts, callbacks) => {
    calls.push({ install: opts });
    assert.strictEqual(fill.style.width, '2%');
    callbacks.onStage('Installing AI packages and PyTorch...');
    assert.strictEqual(context.document.getElementById('setupStatusText').textContent, 'Installing AI packages and PyTorch...');
    callbacks.onDone(true, 'ok');
  };
  context.window.AmvergeRuntime.installFfmpeg = (callbacks) => {
    calls.push({ installFfmpeg: true });
    assert.strictEqual(fill.style.width, '52%');
    callbacks.onStage('Extracting FFmpeg...');
    assert.strictEqual(context.document.getElementById('setupStatusText').textContent, 'Extracting FFmpeg...');
    callbacks.onDone(true, 'ok');
  };
  setup.installAmverge((ok) => { finished = ok; });
  assert.strictEqual(finished, true);
  assert.strictEqual(fill.style.width, '100%');
  assert.deepStrictEqual(Array.from(calls[1].install.extras), ['edge']);
  assert.strictEqual(calls[calls.length - 1].installFfmpeg, true);

  const runtimeContext = makeContext();
  const runtimeDir = tempDir('amverge-runtime-');
  runtimeContext.window.FileSystem = {
    path,
    getExtensionRoot: () => runtimeDir,
    getRuntimeRoots: () => [runtimeDir],
    getAppProcessEnv: () => ({}),
    getHomeDir: () => runtimeDir,
    fileExists: () => false,
    createFolder() {},
    childProcess: {}
  };
  load(runtimeContext, 'AMVerge/js/utils/amvergeRuntime.js');
  const runtime = runtimeContext.window.AmvergeRuntime;
  runtime.pythonVersionOf = () => '3.12';
  runtime.hasNelux = () => false;
  runtime.isEditableCheckout = () => false;
  let installArgs = null;
  runtime._run = (_command, args, _env, _line, onClose) => {
    installArgs = args;
    onClose(0, '');
  };
  let installOk = false;
  runtime.install({ extras: ['edge'], gpu: false }, {
    onDone(ok) { installOk = ok; }
  });
  assert.strictEqual(installOk, true);
  assert.ok(installArgs.includes('amverge[edge]'));
  assert.strictEqual(installArgs.includes('torch'), false);
  assert.strictEqual(installArgs.includes('torchvision'), false);
}

async function testCliCandidateFallback() {
  const context = makeContext();
  const commands = [];
  context.window.FileSystem = {
    fs: {},
    path,
    createFolder() {},
    getAppProcessEnv: () => ({}),
    childProcess: {
      spawn(command) {
        commands.push(command);
        const proc = new EventEmitter();
        proc.stdout = new EventEmitter();
        proc.stderr = new EventEmitter();
        if (command === 'amverge') {
          setImmediate(() => proc.emit('error', { code: 'ENOENT', message: 'missing' }));
        } else {
          setImmediate(() => {
            proc.stdout.emit('data', JSON.stringify({ scenes: [] }));
            proc.emit('close', 0);
          });
        }
        return proc;
      }
    }
  };
  load(context, 'AMVerge/js/utils/amvergeHandler.js');
  let completed = false;
  let failed = null;
  context.window.AmvergeHandler.detect('video.mp4', tempDir('amverge-cli-'), {
    method: 'keyframe',
    cli: [
      { command: 'amverge', prefix: [] },
      { command: 'python', prefix: ['-m', 'amverge'] }
    ]
  }, {
    onComplete: () => { completed = true; },
    onError: (error) => { failed = error; }
  });
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(failed, null);
  assert.strictEqual(completed, true);
  assert.deepStrictEqual(commands, ['amverge', 'python']);
}

async function testHoverVideoHiddenUntilFrame() {
  const context = makeContext();
  const body = makeElement('body');
  body.children = [];
  body.appendChild = (c) => { c.parentNode = body; body.children.push(c); return c; };
  body.removeChild = (c) => { const i = body.children.indexOf(c); if (i !== -1) body.children.splice(i, 1); c.parentNode = null; return c; };
  const grid = makeElement('div');

  function makeEl(tag) {
    const el = makeElement(tag);
    el.children = [];
    el.parentNode = null;
    el.dataset = {};
    el._classes = new Set();
    el._listeners = {};
    el._attrs = {};
    el.classList = {
      add(...names) { names.forEach((n) => el._classes.add(n)); },
      remove(...names) { names.forEach((n) => el._classes.delete(n)); },
      toggle(n, on) { if (on) el._classes.add(n); else el._classes.delete(n); },
      contains(n) { return el._classes.has(n); }
    };
    el.setAttribute = (k, val) => { el._attrs[k] = val; };
    el.getAttribute = (k) => el._attrs[k];
    el.removeAttribute = (k) => { delete el._attrs[k]; };
    el.appendChild = (c) => { c.parentNode = el; el.children.push(c); return c; };
    el.removeChild = (c) => { const i = el.children.indexOf(c); if (i !== -1) el.children.splice(i, 1); c.parentNode = null; return c; };
    el.insertBefore = (c, r) => { const i = el.children.indexOf(r); if (i === -1) return el.appendChild(c); c.parentNode = el; el.children.splice(i, 0, c); return c; };
    el.addEventListener = (t, fn) => { (el._listeners[t] = el._listeners[t] || []).push(fn); };
    el.dispatch = (t) => { (el._listeners[t] || []).forEach((fn) => fn()); };
    Object.defineProperty(el, 'className', {
      get() { return Array.from(el._classes).join(' '); },
      set(v) { el._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
    });
    if (String(tag).toLowerCase() === 'video') {
      Object.defineProperty(el, 'src', {
        get() { return el._src || ''; },
        set(v) { el._src = v; el._attrs.src = v; }
      });
      el.readyState = 0;
      el.play = () => Promise.resolve();
      el.pause = () => {};
      el.load = () => {};
    }
    return el;
  }

  const doc = {
    body,
    getElementById(id) { return id === 'clipsGrid' ? grid : null; },
    createElement: makeEl,
    createDocumentFragment() { const f = makeEl('fragment'); f.nodeType = 11; return f; }
  };

  context.window.document = doc;
  context.document = doc;
  context.window.FileSystem = {
    path,
    fs,
    fileUrl: (p) => 'file:///' + String(p).replace(/\\/g, '/'),
    fileExists: () => true
  };
  context.window.PreviewProxy = {
    reset() {}, cached: () => null, isPending: () => false,
    request(clip, cb) { cb(clip); }
  };

  load(context, 'AMVerge/js/components/clipsPanel.js');
  const panel = context.window.ClipsPanel;
  panel.app = { settings: {} };

  const scene = (i) => ({ scene_index: i, start_sec: i * 5, end_sec: i * 5 + 5, clip_path: 'D:\\clips\\scene_' + i + '.mp4', thumbnail: '' });
  const tileA = panel._buildTile(scene(0), 0);
  const tileB = panel._buildTile(scene(1), 1);

  tileA.getBoundingClientRect = () => ({ left: 120, top: 340, width: 200, height: 112 });
  tileB.getBoundingClientRect = () => ({ left: 340, top: 340, width: 200, height: 112 });

  const video = panel._getHoverVideo();

  const live = () => video._classes.has('clip-hover-live');
  const parked = () => video._classes.has('clip-hover-parked');

  assert.ok(parked() && !live(), 'the shared video starts parked and invisible');

  tileA.dispatch('mouseenter');
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.strictEqual(video.parentNode, body, 'the video lives on body, never inside the tile');
  assert.deepStrictEqual(
    { left: video.style.left, top: video.style.top, width: video.style.width, height: video.style.height },
    { left: '120px', top: '340px', width: '200px', height: '112px' },
    'it is positioned over the tile from its bounding rect'
  );
  assert.ok(!live(), 'it stays invisible before any frame decodes, so a failed decode shows the thumbnail instead of black');

  video.readyState = 4;
  video.dispatch('loadeddata');
  assert.ok(live(), 'loadeddata makes it visible');

  tileA.getBoundingClientRect = () => ({ left: 100, top: 340, width: 200, height: 112 });
  panel._hoverOwner.position();
  assert.strictEqual(video.style.left, '100px', 'scroll repositioning follows the tile');

  tileA.dispatch('mouseleave');
  assert.ok(parked() && !live(), 'leaving parks it and clears the visible state');
  assert.strictEqual(panel._hoverOwner, null, 'the owner is released');
  assert.strictEqual(video.parentNode, body, 'parking never reparents it');

  tileB.dispatch('mouseenter');
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.strictEqual(video.parentNode, body, 'the next hover keeps it on body');
  assert.strictEqual(video.style.left, '340px', 'and moves it over the new tile');
  assert.ok(!live(), 'a new source starts invisible again');

  video.readyState = 4;
  video.dispatch('loadeddata');
  assert.ok(live(), 'and shows once its own frame lands');

  tileB.dispatch('mouseenter');
  await new Promise((resolve) => setTimeout(resolve, 260));
  assert.strictEqual(video.parentNode, body, 're-hovering the same tile still never reparents it');
  assert.strictEqual(video.style.left, '340px', 'and stays positioned over it');
  assert.strictEqual(video._attrs.src, 'file:///D:/clips/scene_1.mp4', 'without resetting the source');

  panel._stopSharedHover();
  assert.ok(parked() && !live(), 'stop clears both states');
}

async function testDetectHeartbeatDuringSilentImport() {
  const context = makeContext();
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();

  // the heartbeat is a repeating timer, so drive it by hand and let the test
  // own the clearing. a real interval here keeps the event loop alive forever
  const ticks = [];
  context.setInterval = (fn) => {
    ticks.push(fn);
    return ticks.length;
  };
  context.clearInterval = () => {};

  let spawnedArgs = null;
  context.window.FileSystem = {
    path,
    getTempDir: () => os.tmpdir(),
    getAppProcessEnv: () => ({}),
    createFolder() {},
    childProcess: {
      spawn: (_cmd, args) => {
        spawnedArgs = args;
        return proc;
      }
    }
  };
  load(context, 'AMVerge/js/utils/amvergeHandler.js');
  const handler = context.window.AmvergeHandler;

  // the warmup spawns --help once, and the mock returns the same emitter, so
  // give the warmup its own process to keep the two runs separate
  const warmProc = new EventEmitter();
  warmProc.stdout = new EventEmitter();
  warmProc.stderr = new EventEmitter();
  let spawnCount = 0;
  context.window.FileSystem.childProcess.spawn = (_cmd, args) => {
    spawnCount += 1;
    spawnedArgs = args;
    return spawnCount === 1 ? warmProc : proc;
  };

  handler.warmup({ cli: { command: 'python', prefix: ['-m', 'amverge'] } });
  assert.ok(spawnedArgs && spawnedArgs.indexOf('--help') !== -1, 'warmup asks the CLI for --help, which pays the whole import graph');
  handler.warmup({ cli: { command: 'python', prefix: ['-m', 'amverge'] } });
  assert.strictEqual(spawnCount, 1, 'a second warmup does not spawn again');
  warmProc.emit('close', 0);
  assert.strictEqual(handler._warmed, true, 'warmup marks itself done when the CLI exits');

  const reports = [];
  handler.detect(path.join(os.tmpdir(), 'episode.mkv'), path.join(tempDir('amverge-heartbeat-'), 'out'), {
    method: 'keyframe',
    cli: { command: 'python', prefix: ['-m', 'amverge'] }
  }, {
    onProgress: (pct, msg) => reports.push({ pct, msg })
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.strictEqual(reports.length, 1, 'one report on spawn, not a stream');
  assert.ok(/Loading detector/.test(reports[0].msg), 'the label names the real phase, got ' + reports[0].msg);
  assert.strictEqual(ticks.length, 1, 'exactly one heartbeat timer per run');

  const tick = ticks[0];
  const beforeTick = reports.length;
  tick();
  assert.strictEqual(reports.length, beforeTick + 1, 'a tick reports while the CLI is still silent');
  assert.ok(/\ds$/.test(reports[reports.length - 1].msg), 'the tick appends elapsed seconds, got ' + reports[reports.length - 1].msg);
  assert.strictEqual(reports[reports.length - 1].pct, 3, 'the tick holds the detect base rather than inventing progress');

  proc.stderr.emit('data', 'PROGRESS|4|Decoding...\n');
  assert.strictEqual(handler._hbTimer, null, 'real progress stops the heartbeat');
  const afterProgress = reports.length;
  tick();
  assert.strictEqual(reports.length, afterProgress, 'no further ticks after real progress');

  handler._startHeartbeat('Loading detector...', 'detect');
  assert.ok(handler._hbTimer, 'heartbeat restarts for a new run');
  proc.emit('close', 0);
  assert.strictEqual(handler._hbTimer, null, 'a closed run stops the heartbeat so the modal cannot keep ticking');

  handler._stopHeartbeat();
  handler._onProgress = null;
}

async function testDetectProgressIsMonotonic() {
  const tempRoot = os.tmpdir();
  const tempDrive = path.parse(tempRoot).root.replace(/[\\/]/g, '').toUpperCase();
  const otherRoot = (tempDrive === 'D' ? 'E' : 'D') + ':' + path.sep;

  function run(sourcePath, staged) {
    const context = makeContext();
    const proc = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    context.window.FileSystem = {
      path,
      getTempDir: () => tempRoot,
      getAppProcessEnv: () => ({}),
      createFolder() {},
      // only what _prepareInput touches: a small source and a copy that
      // completes, so the staging branch is entered without touching a disk
      fs: staged ? {
        statSync: () => ({ isFile: () => true, size: 8 }),
        copyFile: (_src, _dest, done) => done(null)
      } : null,
      childProcess: { spawn: () => proc }
    };
    load(context, 'AMVerge/js/utils/amvergeHandler.js');
    const reports = [];
    context.window.AmvergeHandler.detect(sourcePath, path.join(tempDir('amverge-progress-out-'), 'out'), {
      method: 'keyframe',
      cli: { command: 'python', prefix: ['-m', 'amverge'] }
    }, {
      onProgress: (pct, msg) => reports.push({ pct, msg })
    });
    return { proc, reports };
  }

  // same drive as temp: no staging copy, so the run opens at the detect base
  const local = run(path.join(tempRoot, 'episode.mkv'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(local.reports.map((r) => r.pct), [3]);

  // the CLI's 0 is the detect base, so it holds rather than resetting, and
  // its own 0-100 is stretched across the rest of the scale
  local.proc.stderr.emit('data', 'PROGRESS|0|Decoding...\n');
  local.proc.stderr.emit('data', 'PROGRESS|50|Detecting...\n');
  local.proc.stderr.emit('data', 'PROGRESS|100|Finalizing...\n');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepStrictEqual(local.reports.map((r) => r.pct), [3, 3, 51.5, 100]);
  assert.strictEqual(local.reports[2].msg, 'Detecting...');

  // cross-drive source: the staging bump is the same point on the scale as the
  // detect base, so the bar no longer climbs to 2 and drops back to 0
  const staged = run(path.join(otherRoot, 'Library', 'episode.mkv'), true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(staged.reports[0].msg, 'Staging video on fast drive...');
  assert.strictEqual(staged.reports[0].pct, staged.reports[1].pct);
}

async function testProxyResetDefersDiskWork() {
  const context = makeContext();
  const dir = path.join(tempDir('amverge-proxy-'), 'ep');
  const clip = path.join(dir, 'scene_0000.mp4');
  const scenes = [];
  for (let i = 0; i < 30; i++) {
    scenes.push({ scene_index: i, clip_path: path.join(dir, 'scene_' + String(i).padStart(4, '0') + '.mp4'), clip_mode: 'lossless' });
  }
  let stats = 0;
  let readdirs = 0;
  context.window.FileSystem = {
    path,
    fileExists: () => { stats++; return true; },
    fs: {
      statSync: () => { stats++; return { isFile: () => true, size: 0 }; },
      readdirSync: () => { readdirs++; return []; }
    },
    getAppProcessEnv: () => ({}),
    childProcess: { spawn: () => { throw new Error('no spawn in this test'); } }
  };
  load(context, 'AMVerge/js/utils/previewProxy.js');
  const proxy = context.window.PreviewProxy;
  proxy.reset(scenes, { _resolveCliCandidates: () => [] });
  assert.strictEqual(stats, 0, 'reset must not touch the disk before returning');
  assert.strictEqual(readdirs, 0);
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.ok(stats >= 30, 'every clip is classified after the deferred pass');
  assert.ok(readdirs <= 2, 'one folder is listed once, not once per clip');
  assert.strictEqual(proxy._clips.length, 30);
  assert.strictEqual(proxy._serveOriginals, true, 'no binaries means originals are served');
}

async function testProxyResetFindsDiskProxies() {
  const context = makeContext();
  const dir = path.join(tempDir('amverge-proxy2-'), 'ep');
  const scenes = [];
  const onDisk = {};
  for (let i = 0; i < 5; i++) {
    const p = path.join(dir, 'scene_' + String(i).padStart(4, '0') + '.mp4');
    scenes.push({ scene_index: i, clip_path: p, clip_mode: 'lossless' });
    if (i < 3) {
      const proxyPath = p.replace(/\.mp4$/, '.x264_480p30.preview.mp4');
      onDisk[proxyPath] = 8;
    }
  }
  context.window.FileSystem = {
    path,
    fileExists: () => true,
    fs: {
      statSync: (p) => {
        if (onDisk[p]) return { isFile: () => true, size: onDisk[p] };
        const err = new Error('ENOENT');
        err.code = 'ENOENT';
        throw err;
      },
      readdirSync: () => Object.keys(onDisk).map((p) => path.basename(p))
    },
    getAppProcessEnv: () => ({}),
    childProcess: { spawn: () => { throw new Error('no spawn in this test'); } }
  };
  load(context, 'AMVerge/js/utils/previewProxy.js');
  const proxy = context.window.PreviewProxy;
  proxy.reset(scenes, { _resolveCliCandidates: () => [] });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.deepStrictEqual(proxy._clips.length, 5);
  assert.strictEqual(proxy._cache[scenes[0].clip_path], scenes[0].clip_path.replace(/\.mp4$/, '.x264_480p30.preview.mp4'));
  assert.strictEqual(proxy.cached(scenes[0].clip_path), scenes[0].clip_path.replace(/\.mp4$/, '.x264_480p30.preview.mp4'));
  assert.strictEqual(proxy._playable[scenes[0].clip_path], false);
  assert.strictEqual(proxy._cache[scenes[4].clip_path], undefined, 'no proxy, not reencode: left for probing');
}

async function testAllDiskProxiesStayCachedWithoutServeOriginals() {
  const context = makeContext();
  const dir = path.join(tempDir('amv-allcached-'), 'ep');
  fs.mkdirSync(dir, { recursive: true });
  const scenes = [];
  for (let i = 0; i < 4; i++) {
    const clip = path.join(dir, 'clip_' + String(i).padStart(4, '0') + '.mp4');
    const proxyPath = path.join(dir, 'clip_' + String(i).padStart(4, '0') + '.x264_480p30.preview.mp4');
    fs.writeFileSync(clip, 'hevc10');
    fs.writeFileSync(proxyPath, 'h264');
    scenes.push({ scene_index: i, clip_path: clip, clip_mode: 'lossless' });
  }
  context.window.FileSystem = {
    path,
    fs,
    fileExists: (p) => fs.existsSync(p),
    getAppProcessEnv: () => ({}),
    childProcess: {
      spawnSync: () => ({ status: 1 }),
      spawn: () => { throw new Error('no probe needed when proxies exist'); }
    }
  };
  load(context, 'AMVerge/js/utils/previewProxy.js');
  const proxy = context.window.PreviewProxy;
  proxy.reset(scenes, { _resolveCliCandidates: () => [] });
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.strictEqual(proxy._serveOriginals, false);
  for (let i = 0; i < scenes.length; i++) {
    const expected = scenes[i].clip_path.replace(/\.mp4$/, '.x264_480p30.preview.mp4');
    assert.strictEqual(proxy.cached(scenes[i].clip_path), expected);
    let cbResult = '';
    proxy.request(scenes[i].clip_path, (p) => { cbResult = p; }, true);
    assert.strictEqual(cbResult, expected);
  }
}

async function testUrgentProxyBuildsForUnplayableClip() {
  async function run(codec, pixFmt) {
    const context = makeContext();
    const dir = path.join(tempDir('amv-urgent-'), 'ep');
    fs.mkdirSync(dir, { recursive: true });
    const clip = path.join(dir, 'scene_0000.mp4');
    fs.writeFileSync(clip, 'x');
    const ffmpeg = path.join(dir, 'ffmpeg.exe');
    const ffprobe = path.join(dir, 'ffprobe.exe');
    fs.writeFileSync(ffmpeg, '');
    fs.writeFileSync(ffprobe, '');

    const spawned = [];
    context.window.FileSystem = {
      path,
      fs,
      fileExists: (p) => fs.existsSync(p),
      createFolder() {},
      getAppProcessEnv: () => ({}),
      childProcess: {
        spawnSync: () => ({ status: 1 }),
        spawn(cmd, args) {
          spawned.push(path.basename(cmd));
          const proc = new EventEmitter();
          proc.stdout = new EventEmitter();
          proc.stderr = new EventEmitter();
          if (path.basename(cmd) === 'ffprobe.exe') {
            setImmediate(() => {
              proc.stdout.emit('data', JSON.stringify({ streams: [{ codec_name: codec, pix_fmt: pixFmt }] }));
              proc.emit('close', 0);
            });
          } else {
            const tmp = args[args.length - 1];
            setImmediate(() => {
              fs.writeFileSync(tmp, 'proxy');
              proc.emit('close', 0);
            });
          }
          return proc;
        }
      }
    };
    load(context, 'AMVerge/js/utils/previewProxy.js');
    const proxy = context.window.PreviewProxy;
    proxy._ffprobe = ffprobe;
    proxy._ffmpeg = ffmpeg;
    proxy._canProbe = true;
    proxy._clips = [clip];
    proxy._known[clip] = true;
    proxy._byNormPath[proxy._norm(clip)] = clip;
    proxy._episode = 1;

    const resolved = [];
    proxy.request(clip, (p) => resolved.push(p), true);
    await new Promise((resolve) => setTimeout(resolve, 150));
    return { spawned, resolved, proxy, clip };
  }

  const hevc = await run('hevc', 'yuv420p10le');
  assert.strictEqual(hevc.proxy._playable[hevc.clip], false, 'HEVC 10-bit is not playable in CEP');
  assert.ok(hevc.spawned.includes('ffmpeg.exe'), 'an urgent hover on HEVC builds a proxy');
  assert.strictEqual(path.basename(hevc.resolved[0]), 'scene_0000.x264_480p30.preview.mp4');
  assert.strictEqual(hevc.proxy.isPending(hevc.clip), false);

  const h264 = await run('h264', 'yuv420p');
  assert.strictEqual(h264.proxy._playable[h264.clip], true);
  assert.strictEqual(h264.spawned.includes('ffmpeg.exe'), false, 'H.264 plays as-is, no encode');
  assert.strictEqual(h264.resolved[0], h264.clip);
}

async function testForeignPreviewProxyIsProbedBeforeUse() {
  async function run(plantedCodec, plantedPix, expectTrusted) {
    const context = makeContext();
    const dir = path.join(tempDir('amv-foreign-'), 'ep');
    fs.mkdirSync(dir, { recursive: true });
    const clip = path.join(dir, 'scene_0011.merged.ec627113b4495d2f.mp4');
    fs.writeFileSync(clip, 'x');
    const planted = path.join(dir, 'scene_0011.merged.ec627113b4495d2f.preview.mp4');
    fs.writeFileSync(planted, '10bit hevc wearing a proxy name');

    const ffmpeg = path.join(dir, 'ffmpeg.exe');
    const ffprobe = path.join(dir, 'ffprobe.exe');
    fs.writeFileSync(ffmpeg, '');
    fs.writeFileSync(ffprobe, '');

    const spawned = [];
    context.window.FileSystem = {
      path,
      fs,
      fileExists: (p) => fs.existsSync(p),
      createFolder() {},
      getAppProcessEnv: () => ({}),
      childProcess: {
        spawnSync: () => ({ status: 1 }),
        spawn(cmd, args) {
          spawned.push(path.basename(cmd));
          const proc = new EventEmitter();
          proc.stdout = new EventEmitter();
          proc.stderr = new EventEmitter();
          if (path.basename(cmd) === 'ffprobe.exe') {
            const target = args[args.length - 1];
            const isPlanted = target === planted;
            setImmediate(() => {
              proc.stdout.emit('data', JSON.stringify({
                streams: [{ codec_name: isPlanted ? plantedCodec : 'hevc', pix_fmt: isPlanted ? plantedPix : 'yuv420p10le' }]
              }));
              proc.emit('close', 0);
            });
          } else {
            const tmp = args[args.length - 1];
            setImmediate(() => {
              fs.writeFileSync(tmp, 'proxy');
              proc.emit('close', 0);
            });
          }
          return proc;
        }
      }
    };
    load(context, 'AMVerge/js/utils/previewProxy.js');
    const proxy = context.window.PreviewProxy;
    proxy._ffprobe = ffprobe;
    proxy._ffmpeg = ffmpeg;
    proxy._canProbe = true;
    proxy._clips = [clip];
    proxy._known[clip] = true;
    proxy._byNormPath[proxy._norm(clip)] = clip;
    proxy._episode = 1;

    const resolved = [];
    proxy.request(clip, (p) => resolved.push(p), true);
    await new Promise((resolve) => setTimeout(resolve, 250));
    return { spawned, resolved, proxy, clip, planted };
  }

  const bad = await run('hevc', 'yuv420p10le', false);
  assert.notStrictEqual(bad.proxy.cached(bad.clip), bad.planted, 'a 10-bit HEVC file in the proxy slot is never served');
  assert.strictEqual(bad.proxy._cache[bad.clip].indexOf('x264_480p30') !== -1, true, 'the cache holds a real x264 proxy instead');
  assert.strictEqual(fs.existsSync(bad.planted), false, 'the unplayable file is deleted so the encoder can replace it');
  assert.ok(bad.spawned.includes('ffmpeg.exe'), 'a real x264 proxy is built in its place');
  assert.strictEqual(path.basename(bad.resolved[0]), 'scene_0011.merged.ec627113b4495d2f.x264_480p30.preview.mp4');

  const good = await run('h264', 'yuv420p', true);
  assert.strictEqual(good.resolved[0], good.planted, 'a playable foreign proxy is used as-is');
  assert.strictEqual(good.spawned.includes('ffmpeg.exe'), false, 'without re-encoding it');

  const own = await run('hevc', 'yuv420p10le', true);
  const ownProxy = path.join(path.dirname(own.clip), 'scene_0011.merged.ec627113b4495d2f.x264_480p30.preview.mp4');
  fs.writeFileSync(ownProxy, 'ours');
  assert.strictEqual(own.proxy.cached(own.clip), ownProxy, 'a proxy we encoded ourselves is trusted without a probe');
}

async function testGridVirtualizesTiles() {
  const context = makeContext();
  const ROW_H = 100;

  function makeEl(tag) {
    const el = {
      tagName: tag.toUpperCase(),
      children: [],
      dataset: {},
      style: {},
      parentNode: null,
      _classes: new Set(),
      _attrs: {},
      clientHeight: 300,
      scrollTop: 0,
      classList: {
        add(...names) { names.forEach((n) => el._classes.add(n)); },
        remove(...names) { names.forEach((n) => el._classes.delete(n)); },
        toggle(n, on) { if (on) el._classes.add(n); else el._classes.delete(n); },
        contains(n) { return el._classes.has(n); }
      },
      setAttribute(k, v) { el._attrs[k] = v; },
      getAttribute(k) { return el._attrs[k]; },
      removeAttribute(k) { delete el._attrs[k]; },
      appendChild(c) {
        if (c.nodeType === 11) {
          while (c.children.length) el.appendChild(c.children.shift());
          return c;
        }
        if (c.parentNode) c.parentNode.removeChild(c);
        c.parentNode = el;
        el.children.push(c);
        return c;
      },
      insertBefore(c, ref) {
        const i = el.children.indexOf(ref);
        if (i === -1) return el.appendChild(c);
        c.parentNode = el;
        el.children.splice(i, 0, c);
        return c;
      },
      removeChild(c) {
        const i = el.children.indexOf(c);
        if (i !== -1) el.children.splice(i, 1);
        c.parentNode = null;
        return c;
      },
      replaceChild(next, prev) {
        const i = el.children.indexOf(prev);
        if (i !== -1) el.children.splice(i, 1, next);
        next.parentNode = el;
        prev.parentNode = null;
        return prev;
      },
      contains(c) { return el === c || el.children.includes(c); },
      addEventListener(type, fn) {
        if (!el._listeners) el._listeners = {};
        if (!el._listeners[type]) el._listeners[type] = [];
        el._listeners[type].push(fn);
      },
      dispatch(type) {
        const list = el._listeners && el._listeners[type] ? el._listeners[type] : [];
        list.forEach((fn) => fn());
      },
      querySelector() { return null; },
      querySelectorAll() { return []; }
    };
    Object.defineProperty(el, 'offsetTop', {
      get() {
        const p = el.parentNode;
        if (!p) return 0;
        const i = p.children.indexOf(el);
        return i < 0 ? 0 : i * ROW_H;
      },
      configurable: true
    });
    Object.defineProperty(el, 'offsetHeight', { get: () => ROW_H, configurable: true });
    Object.defineProperty(el, 'className', {
      get() { return Array.from(el._classes).join(' '); },
      set(v) { el._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
    });
    return el;
  }

  const grid = makeEl('div');
  Object.defineProperty(grid, 'parentElement', { value: null, writable: true });
  const scroller = makeEl('div');
  scroller.appendChild(grid);
  grid.parentElement = scroller;

  Object.defineProperty(grid, 'innerHTML', {
    set(v) { if (v === '') grid.children.length = 0; },
    get() { return ''; }
  });
  for (let i = 0; i < 200; i++) {
    const ph = makeEl('div');
    ph.dataset.index = String(i);
    grid.appendChild(ph);
  }

  const doc = {
    body: makeEl('body'),
    getElementById(id) { return id === 'clipsGrid' ? grid : null; },
    createElement: makeEl,
    createDocumentFragment() {
      const f = makeEl('fragment');
      f.nodeType = 11;
      return f;
    }
  };
  context.window.document = doc;
  context.window.FileSystem = {
    path,
    fs,
    fileUrl: (p) => 'file:///' + String(p).replace(/\\/g, '/'),
    fileExists: () => true
  };
  context.document = doc;
  context.window.addEventListener = () => {};

  load(context, 'AMVerge/js/components/clipsPanel.js');
  const panel = context.window.ClipsPanel;
  panel.app = { settings: {} };

  const scenes = [];
  for (let i = 0; i < 200; i++) {
    scenes.push({ scene_index: i, start_sec: i * 5, end_sec: i * 5 + 5, clip_path: 'D:\\clips\\scene_' + i + '.mp4', thumbnail: '' });
  }

  panel.loadScenes(scenes);
  await new Promise((resolve) => setTimeout(resolve, 250));

  const builtCount = () => grid.children.filter((c) => c._attrs['data-built'] === '1').length;
  const first = builtCount();
  assert.ok(first > 0, 'some tiles materialize');
  assert.ok(first < 60, 'only the viewport plus overscan is built, got ' + first);
  assert.strictEqual(grid.children.length, 200, 'the grid keeps every placeholder for scrollbar height');

  const before = first;
  scroller.scrollTop = 5000;
  scroller.dispatch('scroll');
  await new Promise((resolve) => setTimeout(resolve, 300));

  const after = builtCount();
  assert.ok(after > before, 'scrolling materializes more tiles');
  const visibleIdx = panel._visibleIdx;
  assert.ok(visibleIdx && visibleIdx.first >= 40, 'visible window moved down with the scroll');
}

async function testPackCheckAvoidsPython() {
  const context = makeContext();
  const runtimeDir = path.join(tempDir('amverge-pack-'), 'pyenv');
  const python = path.join(runtimeDir, 'Scripts', 'python.exe');
  const sitePackages = path.join(runtimeDir, 'Lib', 'site-packages');
  fs.mkdirSync(path.dirname(python), { recursive: true });
  fs.writeFileSync(python, '');
  for (const name of ['torch', 'cv2', 'spandrel', 'torchvision']) {
    fs.mkdirSync(path.join(sitePackages, name), { recursive: true });
  }
  let spawned = 0;
  context.window.FileSystem = {
    path,
    fs,
    fileExists: (p) => fs.existsSync(p),
    getAppProcessEnv: () => ({}),
    childProcess: {
      spawnSync: () => { spawned++; throw new Error('must not launch python'); },
      spawn: () => { throw new Error('no spawn'); }
    }
  };
  context.window.AmvergeRuntime = {
    runtimeDir: () => runtimeDir,
    pythonIn: (dir) => path.join(dir, 'Scripts', 'python.exe')
  };
  load(context, 'AMVerge/js/utils/aiToolsHandler.js');
  const ai = context.window.AiToolsHandler;

  assert.strictEqual(ai.checkPackInstalled('upscale'), true);
  assert.strictEqual(ai.checkPackInstalled('depth'), true);
  assert.strictEqual(spawned, 0, 'pack checks must not start an interpreter');

  fs.rmSync(path.join(sitePackages, 'spandrel'), { recursive: true, force: true });
  assert.strictEqual(ai.checkPackInstalled('upscale'), true, 'a fresh result is cached');
  ai.invalidatePackCache();
  assert.strictEqual(ai.checkPackInstalled('upscale'), false, 'invalidated check sees the removed module');
  assert.strictEqual(ai.checkPackInstalled('depth'), true);

  ai.invalidatePackCache();
  fs.rmSync(path.join(sitePackages, 'torch'), { recursive: true, force: true });
  assert.strictEqual(ai.checkPackInstalled('depth'), false, 'torch is required by both packs');
  assert.strictEqual(spawned, 0);
}

async function testHistorySyncSkipsUnchangedFolder() {
  const context = makeContext();
  const baseDir = path.join(tempDir('amverge-hist-'), 'episodes');
  const epDir = path.join(baseDir, 'ep1');
  fs.mkdirSync(epDir, { recursive: true });
  writeJson(path.join(epDir, 'manifest.json'), {
    source: { videoPath: 'D:\\Library\\ep1.mkv', sceneDetectionMethod: 'keyframe' },
    scenes: [{ scene_index: 0 }],
    createdAtUnix: 1700000000
  });
  let listings = 0;
  let manifestStats = 0;
  const realStat = fs.statSync;
  context.window.FileSystem = {
    path,
    fs: {
      readdirSync: (p) => { listings++; return fs.readdirSync(p); },
      statSync: (p) => { if (/manifest\.json$/.test(p)) manifestStats++; return realStat(p); },
      readFileSync: fs.readFileSync
    },
    os,
    fileExists: (p) => fs.existsSync(p),
    readFile: (p) => fs.readFileSync(p, 'utf8'),
    getHomeDir: () => tempDir('amverge-hist-home-'),
    getAppEpisodesStorageDir: () => baseDir
  };
  context.window.StorageManager.loadHistory = () => [];
  load(context, 'AMVerge/js/components/historyPanel.js');
  const history = context.window.HistoryPanel;

  history.syncFromDesktopApp();
  assert.strictEqual(history._appEpisodes.length, 1);
  assert.strictEqual(listings, 1);
  const statsAfterFirst = manifestStats;

  history.syncFromDesktopApp();
  history.syncFromDesktopApp();
  assert.strictEqual(listings, 1, 'an unchanged folder is not relisted');
  assert.strictEqual(manifestStats, statsAfterFirst, 'an unchanged folder is not re-stat per episode');

  const ep2 = path.join(baseDir, 'ep2');
  fs.mkdirSync(ep2, { recursive: true });
  writeJson(path.join(ep2, 'manifest.json'), {
    source: { videoPath: 'D:\\Library\\ep2.mkv' },
    scenes: [{ scene_index: 0 }],
    createdAtUnix: 1700000001
  });
  const future = Date.now() / 1000 + 10;
  fs.utimesSync(baseDir, future, future);
  history.syncFromDesktopApp();
  assert.strictEqual(listings, 2, 'a new episode folder triggers a rescan');
  assert.strictEqual(history._appEpisodes.length, 2);
}

function testRuntimeCancellation() {
  const context = makeContext();
  const runtimeDir = tempDir('amverge-cancel-');
  const proc = new EventEmitter();
  proc.pid = 4321;
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  let killed = '';
  context.window.FileSystem = {
    path,
    getExtensionRoot: () => runtimeDir,
    getRuntimeRoots: () => [runtimeDir],
    getAppProcessEnv: () => ({}),
    getHomeDir: () => runtimeDir,
    fileExists: () => false,
    createFolder() {},
    childProcess: {
      spawn: () => proc,
      execSync: (command) => { killed = command; }
    }
  };
  load(context, 'AMVerge/js/utils/amvergeRuntime.js');
  const runtime = context.window.AmvergeRuntime;
  runtime.pythonVersionOf = () => '3.12';
  runtime.hasNelux = () => false;
  runtime.isEditableCheckout = () => false;
  let completed = false;
  runtime.install({ extras: ['edge'], gpu: false }, {
    onDone: () => { completed = true; }
  });
  runtime.cancel();
  proc.emit('close', 1);
  assert.ok(killed.includes('taskkill /F /T /PID 4321'));
  assert.strictEqual(completed, false);
}

function testBatchInstallerGuards() {
  const source = fs.readFileSync(path.join(ROOT, 'tools', 'build.js'), 'utf8');
  assert.ok(source.includes('STAGE_DIR'));
  assert.ok(source.includes('goto fail'));
  assert.ok(source.includes('exit /b 1'));
  assert.ok(source.includes(String.raw`C:\\Program Files\\Common Files\\Adobe`));
  assert.strictEqual(source.includes(String.raw`C:\\Program Files (x86)\\Common Files\\Adobe`), false);
}

function testPremiereSelection() {
  const context = makeContext();
  const clipItem = {
    name: 'Sukuna.mp4',
    getMediaPath: () => 'D:\\Videos\\Sukuna.mp4'
  };
  const trackClip = {
    name: 'Sukuna.mp4',
    mediaType: 'Video',
    duration: { seconds: 36.28 },
    projectItem: clipItem
  };
  context.BridgeTalk = { appName: 'premierepro' };
  context.ProjectItemType = { BIN: 2 };
  context.app = {
    project: {
      rootItem: { children: { numItems: 0 } },
      activeSequence: {
        name: 'Edit_AMV',
        getSelection: () => [trackClip]
      }
    }
  };
  load(context, 'AMVerge/jsx/host.jsx');
  const raw = context.getSelectedLayerInfo();
  const parsed = JSON.parse(raw);
  assert.strictEqual(parsed.ok, true);
  assert.strictEqual(parsed.filePath, 'D:\\Videos\\Sukuna.mp4');
  assert.strictEqual(parsed.layerIndex, 1);
  assert.strictEqual(parsed.layerName, 'Sukuna.mp4');
}

function testResolveHostToolsPanelGuards() {
  const context = makeContext();
  const evalCalls = [];
  let depthRunSource = null;
  const props = {};
  context.document.documentElement = {
    attrs: {},
    style: {
      setProperty(k, v) { props[k] = v; },
      removeProperty(k) { delete props[k]; }
    },
    setAttribute(k, v) { this.attrs[k] = v; }
  };
  context.window.__adobe_cep__ = {
    getHostEnvironment: () => JSON.stringify({ appId: 'RESOLVE', appName: 'DaVinci Resolve' }),
    evalScript(script, cb) {
      evalCalls.push(script);
      if (cb) cb('{"ok":false,"message":"Unsupported host call"}');
    }
  };
  context.window.FileSystem = {
    path,
    fileExists: () => true,
    createFolder() {},
    getHomeDir: () => os.tmpdir(),
    getFileName: (p) => path.basename(p)
  };
  context.window.AiToolsHandler = {
    checkPackInstalled: () => true,
    invalidatePackCache() {},
    uniqueOutputPath: () => 'D:\\Videos\\ClipA_depth.mp4',
    runDepthMap(src, out, _opts, cbs) {
      depthRunSource = src;
      if (cbs && cbs.onComplete) cbs.onComplete(out);
    }
  };
  context.window.showToast = () => {};
  context.window.addEventListener = (event, done) => {
    if (event === 'DOMContentLoaded') done();
  };
  load(context, 'AMVerge/js/main.js', (source) => source.replace('App.init();', ''));
  load(context, 'AMVerge/js/components/toolsPanel.js');

  assert.strictEqual(context.window.App.isResolveHost(), true);
  assert.strictEqual(context.window.App.isPremiereHost(), false);
  assert.strictEqual(context.window.App.getHostDisplayName(), 'DaVinci Resolve');
  assert.strictEqual(context.window.App.getHostShortName(), 'Resolve');

  const tools = context.window.ToolsPanel;
  tools.onLayerSelectionChanged({
    ok: true,
    filePath: 'D:\\Videos\\ClipA.mp4',
    layerIndex: 1,
    layerName: 'ClipA.mp4'
  });
  assert.strictEqual(context.document.getElementById('toolsInputPath').value, 'ClipA.mp4');
  assert.strictEqual(tools._shouldRenderFromAe(), false);
  tools.run();
  assert.strictEqual(evalCalls.length, 0);
  assert.strictEqual(depthRunSource, 'D:\\Videos\\ClipA.mp4');

  context.window.__adobe_cep__.getHostEnvironment = () => JSON.stringify({ appId: 'AEFT', appName: 'After Effects' });
  assert.strictEqual(context.window.App.isResolveHost(), false);
  tools.onLayerSelectionChanged({
    ok: true,
    filePath: 'D:\\Videos\\ClipB.mp4',
    layerIndex: 2,
    layerName: 'ClipB.mp4'
  });
  assert.strictEqual(context.document.getElementById('toolsInputPath').value, 'Layer #2 (ClipB.mp4)');
  assert.strictEqual(tools._shouldRenderFromAe(), true);
}

function testAccentContrastAndCepFallbacks() {
  const context = makeContext();
  const inlineProps = {};
  context.document.documentElement = {
    style: {
      setProperty(k, v) { inlineProps[k] = v; },
      removeProperty(k) { delete inlineProps[k]; }
    }
  };
  context.window.addEventListener = (event, done) => {
    if (event === 'DOMContentLoaded') done();
  };
  load(context, 'AMVerge/js/main.js', (source) => source.replace('App.init();', ''));
  const app = context.window.App;

  app.applyAccentColor('#22c55e', '#001a00');
  assert.strictEqual(inlineProps['--accent-contrast'], '#0b0f0d');
  assert.strictEqual(inlineProps['--bg-accent'], '#001a00');

  app.applyAccentColor('#1d4ed8', '#001028');
  assert.strictEqual(inlineProps['--accent-contrast'], '#ffffff');
  assert.strictEqual(inlineProps['--bg-accent'], '#001028');

  const baseCss = fs.readFileSync(path.join(ROOT, 'AMVerge/css/base.css'), 'utf8');
  assert.ok(baseCss.includes('--accent-contrast:'));
  assert.strictEqual(baseCss.includes('html[data-theme="light"]'), false);

  for (const rel of ['AMVerge/css/console.css', 'AMVerge/css/history.css', 'AMVerge/css/setup.css']) {
    const css = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(css.includes('@supports not (inset: 0)'), 'missing @supports fallback in ' + rel);
    assert.ok(css.includes('> * + *'), 'missing > * + * fallback in ' + rel);
  }
  const commonCss = fs.readFileSync(path.join(ROOT, 'AMVerge/css/common.css'), 'utf8');
  assert.ok(/max-width:\s*100%;\s*max-width:\s*min\(100%,\s*420px\);/.test(commonCss));
}

function testToolsSetupHideCancelsInFlightProbes() {
  const context = makeContext();
  const execCalls = [];
  const pending = [];
  context.window.App = { settings: { pythonPath: '' } };
  context.window.FileSystem = {
    path,
    getAppAiPython: () => null,
    getPortableFfmpeg: () => null,
    fileExists: () => false,
    childProcess: {
      execFile(cmd, args, _opts, cb) {
        execCalls.push({ cmd, args });
        pending.push(cb);
      }
    }
  };
  load(context, 'AMVerge/js/components/toolsSetup.js');
  const setup = context.window.ToolsSetup;
  setup._addTimer = (fn) => fn();
  setup.runCheck();
  assert.strictEqual(execCalls.length, 1);
  assert.strictEqual(pending.length, 1);

  setup.hide();
  pending.shift()(null, 'Python 3.12.8', '');
  assert.strictEqual(execCalls.length, 1);
  assert.strictEqual(setup._checkState.python, false);
}

const tests = [
  testFileSystemDiscovery,
  testWebpManifestSync,
  testSourceRangeImportArguments,
  testExtendScriptTrimming,
  testPremiereSelection,
  testResolveHostToolsPanelGuards,
  testAccentContrastAndCepFallbacks,
  testToolsSetupHideCancelsInFlightProbes,
  testSetupAndRuntime,
  testCliCandidateFallback,
  testDetectProgressIsMonotonic,
  testDetectHeartbeatDuringSilentImport,
  testHoverVideoHiddenUntilFrame,
  testProxyResetDefersDiskWork,
  testProxyResetFindsDiskProxies,
  testAllDiskProxiesStayCachedWithoutServeOriginals,
  testUrgentProxyBuildsForUnplayableClip,
  testForeignPreviewProxyIsProbedBeforeUse,
  testGridVirtualizesTiles,
  testPackCheckAvoidsPython,
  testHistorySyncSkipsUnchangedFolder,
  testRuntimeCancellation,
  testBatchInstallerGuards
];

(async () => {
  for (const test of tests) {
    await test();
    process.stdout.write(`PASS ${test.name}\n`);
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).then(() => {
  // a failed assertion sets the code but never forces exit, so one leaked handle
  // from an earlier test would hang the run instead of showing the red line
  process.exit(process.exitCode || 0);
});
