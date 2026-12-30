const assert = require('assert');
const cp = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function walkJsFiles(dir, out) {
  const entries = fs.readdirSync(dir);
  for (const name of entries) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walkJsFiles(full, out);
    else if (name.endsWith('.js')) out.push(full);
  }
  return out;
}

function scanSourceForViolations(source, opts) {
  const issues = [];
  const checkComments = opts && opts.checkComments;
  let codeOnly = '';
  let i = 0;
  const len = source.length;
  let prevNonWs = '';

  function canStartRegex(ch) {
    return !ch || '([{:;,=!?&|+-*~%^<>'.indexOf(ch) !== -1;
  }

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === '/' && next === '/') {
      if (checkComments) issues.push('line comment at offset ' + i);
      while (i < len && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      if (checkComments) issues.push('block comment at offset ' + i);
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      codeOnly += ' ';
      i++;
      while (i < len && source[i] !== quote) {
        if (source[i] === '\\') i += 2;
        else i++;
      }
      i++;
      prevNonWs = 'S';
      continue;
    }
    if (ch === '`') {
      issues.push('template literal at offset ' + i);
      i++;
      continue;
    }
    if (ch === '/' && canStartRegex(prevNonWs)) {
      codeOnly += ' ';
      i++;
      let inClass = false;
      while (i < len) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === '[') inClass = true;
        else if (source[i] === ']') inClass = false;
        else if (source[i] === '/' && !inClass) {
          i++;
          break;
        }
        i++;
      }
      while (i < len && /[a-z]/i.test(source[i])) i++;
      prevNonWs = 'R';
      continue;
    }
    if (ch === '\u2014') {
      issues.push('em dash at offset ' + i);
    }
    codeOnly += ch;
    if (!/\s/.test(ch)) prevNonWs = ch;
    i++;
  }

  if (source.indexOf('\u2014') !== -1) {
    issues.push('em dash found in file');
  }

  const forbidden = [
    [/\blet\b/, 'ES6 let'],
    [/\bconst\b/, 'ES6 const'],
    [/=>/, 'ES6 arrow function'],
    [/\bclass\b/, 'ES6 class'],
    [/\basync\b/, 'ES8 async'],
    [/\bawait\b/, 'ES8 await'],
    [/\bPromise\b/, 'Promise'],
    [/Object\.assign\b/, 'Object.assign'],
    [/\.find\s*\(/, 'Array.prototype.find'],
    [/\.includes\s*\(/, 'Array/String.prototype.includes'],
    [/\.startsWith\s*\(/, 'String.prototype.startsWith'],
    [/\.endsWith\s*\(/, 'String.prototype.endsWith'],
    [/Array\.from\b/, 'Array.from'],
    [/Buffer\.from\b/, 'Buffer.from'],
    [/ConsolePanel\.log\b/, 'ConsolePanel.log']
  ];

  for (const [re, label] of forbidden) {
    if (re.test(codeOnly)) issues.push(label);
  }
  return issues;
}

function makeMockProc(pid) {
  const proc = new EventEmitter();
  proc.pid = pid || 9999;
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.stdin = new EventEmitter();
  proc.stdin.destroyed = false;
  proc.stdin.written = [];
  proc.stdin.ended = false;
  proc.stdin.write = (chunk) => {
    proc.stdin.written.push(String(chunk));
    if (typeof proc.stdin.onWrite === 'function') {
      proc.stdin.onWrite(String(chunk));
    }
    return true;
  };
  proc.stdin.end = () => {
    proc.stdin.ended = true;
    proc.stdin.destroyed = true;
  };
  proc.killedSignals = [];
  proc.kill = (sig) => {
    proc.killedSignals.push(sig || 'SIGTERM');
  };
  return proc;
}

function makeBaseContext(overrides) {
  const storage = {};
  const listeners = {};
  const cepListeners = {};
  const logs = [];
  const win = {
    App: null,
    addEventListener(ev, fn) {
      listeners[ev] = listeners[ev] || [];
      listeners[ev].push(fn);
    },
    __adobe_cep__: {
      addEventListener(ev, fn) {
        cepListeners[ev] = cepListeners[ev] || [];
        cepListeners[ev].push(fn);
      }
    },
    location: { href: 'file:///Users/test/AMVerge/index.html' }
  };
  const ctx = {
    window: win,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null),
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: (k) => { delete storage[k]; }
    },
    process: { env: {}, platform: 'darwin', pid: 12345 },
    require,
    Buffer,
    console,
    dbg(level, source, msg) { logs.push({ level, source, msg }); },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    _storage: storage,
    _listeners: listeners,
    _cepListeners: cepListeners,
    _logs: logs
  };
  if (overrides) {
    Object.assign(ctx, overrides);
  }
  vm.createContext(ctx);
  return ctx;
}

function loadScript(ctx, relPath, transform) {
  const full = path.join(ROOT, relPath);
  let src = fs.readFileSync(full, 'utf8');
  if (transform) src = transform(src);
  vm.runInContext(src, ctx, { filename: relPath });
}

function testNodeSyntaxCheckAllJs() {
  const files = walkJsFiles(path.join(ROOT, 'AMVerge', 'js'), []);
  assert.ok(files.length >= 20, 'Expected at least 20 JS files');
  for (const file of files) {
    const res = cp.spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.strictEqual(res.status, 0, 'Syntax check failed for ' + file + ': ' + (res.stderr || ''));
  }
}

function testStrictEs5AndNoComments() {
  const strictFiles = [
    'AMVerge/js/utils/scoutHandler.js',
    'AMVerge/js/utils/scoutStore.js',
    'AMVerge/js/components/scoutPanel.js',
    'AMVerge/js/components/aiInstallModal.js'
  ];
  for (const rel of strictFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const issues = scanSourceForViolations(src, { checkComments: true });
    assert.deepStrictEqual(issues, [], 'ES5/comment violations in ' + rel + ': ' + issues.join(', '));
  }

  const emDashCheckFiles = [
    'AMVerge/js/utils/fileSystem.js',
    'AMVerge/jsx/host.jsx',
    'AMVerge/js/main.js'
  ];
  for (const rel of emDashCheckFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.strictEqual(src.indexOf('\u2014'), -1, 'Em dash found in ' + rel);
  }

  const hostSrc = fs.readFileSync(path.join(ROOT, 'AMVerge/jsx/host.jsx'), 'utf8');
  assert.strictEqual(/\beval\s*\(/.test(hostSrc), false, 'Raw eval() must not exist in host.jsx');
}

function testFileSystemFixes() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'amverge-scout-fs-'));
  const roaming = path.join(tmpRoot, 'roaming');
  const appDir = path.join(roaming, 'app.amverge');
  const episodesDir = path.join(tmpRoot, 'custom_data', 'episodes_storage');
  fs.mkdirSync(appDir, { recursive: true });
  fs.mkdirSync(episodesDir, { recursive: true });
  fs.writeFileSync(
    path.join(appDir, 'paths.json'),
    JSON.stringify({ episodes_storage_dir: episodesDir }),
    'utf8'
  );

  const winCalls = [];
  const winSpawnCalls = [];
  const winCtx = makeBaseContext({
    process: { env: { APPDATA: roaming }, platform: 'win32', pid: 100 }
  });
  winCtx.window.App = { settings: { appEpisodesPath: '' } };
  loadScript(winCtx, 'AMVerge/js/utils/fileSystem.js');
  const winFs = winCtx.window.FileSystem;

  assert.strictEqual(winFs.isWindows(), true);
  assert.strictEqual(
    winFs.fileUrl('D:\\AMVerge #1\\scene?cover.jpg'),
    'file:///D:/AMVerge%20%231/scene%3Fcover.jpg'
  );
  assert.strictEqual(
    winFs.fileUrl('\\\\NAS\\Anime\\ep1.mp4'),
    'file://NAS/Anime/ep1.mp4'
  );
  assert.strictEqual(
    winFs.fileUrl('\\\\NAS\\Anime #1\\ep?2.mp4'),
    'file://NAS/Anime%20%231/ep%3F2.mp4'
  );
  assert.strictEqual(
    winFs.fileUrl('/Users/fir4s/anime #1?ep=2.mp4'),
    'file:///Users/fir4s/anime%20%231%3Fep=2.mp4'
  );

  const expectedDerived = path.join(path.dirname(episodesDir), 'amverge-scene-scout');
  assert.strictEqual(winFs.getSceneScoutDir(), expectedDerived);
  const winEnv = winFs.getAppProcessEnv();
  assert.strictEqual(winEnv.AMVERGE_SCENE_SCOUT_DIR, expectedDerived);

  const manualRoot = path.join(tmpRoot, 'manual_root');
  const manualNested = path.join(manualRoot, 'episodes_storage');
  fs.mkdirSync(manualNested, { recursive: true });
  winCtx.window.App.settings.appEpisodesPath = manualRoot;
  assert.strictEqual(winFs.getSceneScoutDir(), path.join(manualRoot, 'amverge-scene-scout'));

  winFs.childProcess = {
    execFileSync(cmd, args) {
      winCalls.push({ cmd, args });
      return 'C:\\Anime\\日本語.mp4\n';
    },
    spawn(cmd, args) {
      winSpawnCalls.push({ cmd, args });
      return { unref() {} };
    }
  };

  assert.strictEqual(winFs.chooseFile("Pick 'video'"), 'C:\\Anime\\日本語.mp4');
  assert.strictEqual(winFs.chooseFolder('Pick folder'), 'C:\\Anime\\日本語.mp4');
  assert.strictEqual(winFs.openFileDialog({ title: 'Open' }), 'C:\\Anime\\日本語.mp4');
  assert.strictEqual(winFs.saveFileDialog({ title: 'Save', defaultName: 'x.scoutdb' }), 'C:\\Anime\\日本語.mp4');
  assert.strictEqual(winCalls.length, 4);
  for (const call of winCalls) {
    assert.strictEqual(call.cmd, 'powershell.exe');
    const script = call.args[call.args.length - 1];
    assert.ok(script.indexOf('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8') !== -1);
    assert.ok(script.indexOf('$top.Dispose()') !== -1);
  }

  assert.strictEqual(winFs.revealInExplorer('C:/Anime//ep1.mp4'), true);
  assert.strictEqual(winSpawnCalls[0].cmd, 'explorer.exe');
  assert.strictEqual(winSpawnCalls[0].args[0], '/select,' + path.normalize('C:/Anime//ep1.mp4'));

  assert.strictEqual(winFs.openFolder('C:/AMVerge/amverge-scene-scout'), true);
  assert.strictEqual(winSpawnCalls[1].cmd, 'explorer.exe');
  assert.deepStrictEqual(Array.from(winSpawnCalls[1].args), [path.normalize('C:/AMVerge/amverge-scene-scout')]);

  const macCalls = [];
  const macSpawnCalls = [];
  const macCtx = makeBaseContext({
    process: { env: {}, platform: 'darwin', pid: 101 }
  });
  macCtx.window.App = { settings: { appEpisodesPath: '' } };
  loadScript(macCtx, 'AMVerge/js/utils/fileSystem.js');
  const macFs = macCtx.window.FileSystem;
  macFs.readAppPaths = () => null;

  assert.strictEqual(macFs.isWindows(), false);
  const standaloneMac = macFs.getSceneScoutDir();
  assert.ok(standaloneMac.indexOf('amverge-scene-scout') !== -1);

  macFs.childProcess = {
    execFileSync(cmd, args) {
      macCalls.push({ cmd, args });
      return '/Users/test/file.mp4\n';
    },
    spawn(cmd, args) {
      macSpawnCalls.push({ cmd, args });
      return { unref() {} };
    }
  };

  const maliciousTitle = 'Select "file" \\ $(touch /tmp/pwn)';
  const maliciousDefault = 'db"\\.scoutdb';
  macFs.openFileDialog({ title: maliciousTitle });
  macFs.openFolderDialog(maliciousTitle);
  macFs.saveFileDialog({ title: maliciousTitle, defaultName: maliciousDefault });

  assert.strictEqual(macCalls.length, 3);
  for (const call of macCalls) {
    assert.strictEqual(call.cmd, 'osascript');
    assert.strictEqual(call.args[0], '-e');
    assert.ok(call.args[1].indexOf('on run argv') !== -1);
    assert.strictEqual(call.args[1].indexOf(maliciousTitle), -1);
    assert.strictEqual(call.args[2], '--');
    assert.strictEqual(call.args[3], maliciousTitle);
  }
  assert.strictEqual(macCalls[2].args[4], maliciousDefault);

  assert.strictEqual(macFs.revealInExplorer('/Users/test/a.mp4'), true);
  assert.strictEqual(macSpawnCalls[0].cmd, 'open');
  assert.deepStrictEqual(Array.from(macSpawnCalls[0].args), ['-R', '/Users/test/a.mp4']);

  assert.strictEqual(macFs.openFolder('/Users/test/amverge-scene-scout'), true);
  assert.strictEqual(macSpawnCalls[1].cmd, 'open');
  assert.deepStrictEqual(Array.from(macSpawnCalls[1].args), ['/Users/test/amverge-scene-scout']);

  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

function testScoutStorePathNormalization() {
  const winCtx = makeBaseContext({
    process: { env: {}, platform: 'win32', pid: 200 }
  });
  winCtx.window.FileSystem = { isWindows: () => true };
  loadScript(winCtx, 'AMVerge/js/utils/scoutStore.js');
  const store = winCtx.window.ScoutStore;

  assert.strictEqual(store.normPath('C:\\Anime\\JJK.scoutdb\\'), 'c:/anime/jjk.scoutdb');
  assert.strictEqual(store.samePath('C:\\Anime\\JJK.scoutdb', 'c:/anime/jjk.scoutdb'), true);

  assert.strictEqual(store.toggleSelectedDatabase('C:\\Anime\\JJK.scoutdb'), true);
  assert.strictEqual(store.isSelectedDatabase('c:/anime/jjk.scoutdb'), true);
  assert.strictEqual(store.toggleSelectedDatabase('c:/anime/jjk.scoutdb'), false);
  assert.strictEqual(store.get().selectedDatabases.length, 0);

  store.setSelectedDatabases(['C:\\Anime\\A.scoutdb', 'c:/anime/a.scoutdb', 'D:\\B.scoutdb']);
  assert.strictEqual(store.get().selectedDatabases.length, 2);

  assert.strictEqual(store.toggleExpandedDatabase('C:\\Anime\\A.scoutdb'), true);
  assert.strictEqual(store.isDatabaseExpanded('c:/anime/a.scoutdb'), true);
  assert.strictEqual(store.toggleExpandedDatabase('c:/anime/a.scoutdb'), false);

  assert.strictEqual(store.toggleHiddenVideo('D:\\Vids\\Ep01.mkv'), true);
  assert.strictEqual(store.isVideoHidden('d:/vids/ep01.mkv'), true);
  assert.strictEqual(store.toggleHiddenVideo('d:/vids/ep01.mkv'), false);

  store.addExternalPath('E:\\Ext\\One.scoutdb');
  store.addExternalPath('e:/ext/one.scoutdb');
  assert.strictEqual(store.get().externalPaths.length, 1);

  store.setDisplayName('E:\\Ext\\One.scoutdb', 'My Anime');
  assert.strictEqual(store.getDisplayName({ path: 'e:/ext/one.scoutdb', name: 'One' }), 'My Anime');

  store.unloadPath('e:/ext/one.scoutdb');
  assert.strictEqual(store.get().externalPaths.length, 0);
  assert.strictEqual(store.isPathUnloaded('E:\\Ext\\One.scoutdb'), true);

  store.clear();
  assert.strictEqual(store.get().selectedDatabases.length, 0);
  assert.strictEqual(winCtx.localStorage.getItem('amverge_scout_v1'), null);

  const macCtx = makeBaseContext({
    process: { env: {}, platform: 'darwin', pid: 201 }
  });
  macCtx.window.FileSystem = { isWindows: () => false };
  loadScript(macCtx, 'AMVerge/js/utils/scoutStore.js');
  const macStore = macCtx.window.ScoutStore;
  assert.strictEqual(macStore.samePath('/Users/A/db.scoutdb', '/Users/a/db.scoutdb'), false);
  assert.strictEqual(macStore.samePath('/Users/A/db.scoutdb/', '/Users/A/db.scoutdb'), true);
}

async function testScoutHandlerMockedDaemonAndCli() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amverge-scout-h-'));
  const spawned = [];
  const syncKills = [];
  let spawnBehavior = null;
  let ffprobeBehavior = null;

  const ctx = makeBaseContext({
    process: { env: { EXISTING: '1' }, platform: 'win32', pid: 555 }
  });
  ctx.window.App = {
    _resolveCliCandidates: () => [
      { command: 'amverge-missing', prefix: [] },
      { command: 'python-cli', prefix: ['-m', 'amverge'] }
    ],
    _resolvePython: () => path.join(tmpDir, 'venv', 'bin', 'python')
  };
  ctx.window.FileSystem = {
    fs,
    path,
    os,
    isWindows: () => true,
    fileExists: (p) => fs.existsSync(p),
    getSceneScoutDir: () => path.join(tmpDir, 'scout-root'),
    getAppProcessEnv: () => ({ AMVERGE_CONFIG_DIR: '/cfg', AMVERGE_SCENE_SCOUT_DIR: path.join(tmpDir, 'scout-root') }),
    findFfmpeg: () => 'portable-ffmpeg',
    findFfprobe: () => 'portable-ffprobe',
    childProcess: {
      spawn(cmd, args, opts) {
        const proc = makeMockProc(1000 + spawned.length);
        const rec = { cmd, args, opts, proc };
        spawned.push(rec);
        if (spawnBehavior) spawnBehavior(rec);
        return proc;
      },
      execFile(cmd, args, opts, cb) {
        if (ffprobeBehavior) return ffprobeBehavior(cmd, args, opts, cb);
        cb(new Error('ffprobe failed'), '');
      },
      execFileSync(cmd, args, opts) {
        syncKills.push({ cmd, args, opts });
        return '';
      }
    }
  };

  loadScript(ctx, 'AMVerge/js/utils/scoutHandler.js');
  const handler = ctx.window.ScoutHandler;

  assert.ok(ctx._cepListeners['com.adobe.csxs.events.ExtensionUnload'] && ctx._cepListeners['com.adobe.csxs.events.ExtensionUnload'].length === 1);
  assert.ok(ctx._listeners['beforeunload'] && ctx._listeners['beforeunload'].length === 1);

  {
    spawned.length = 0;
    spawnBehavior = (rec) => {
      if (rec.args.indexOf('daemon') !== -1) {
        return;
      }
    };
    let addErr = null;
    let addRes = null;
    handler.addVideo({
      videoPath: '/v/ep1.mp4',
      database: '/db/a.scoutdb',
      detector: 'keyframe_detection'
    }, (err, res) => {
      addErr = err;
      addRes = res;
    });
    assert.strictEqual(spawned.length, 1);
    handler.abort();
    assert.ok(addErr, 'Cancel must produce error');
    assert.strictEqual(addRes, undefined);
    assert.strictEqual(handler.isCanceledError(addErr), true);
    assert.strictEqual(addErr.code, 'CANCELED');
    assert.strictEqual(spawned.filter((r) => r.args.indexOf('add') !== -1).length, 0, 'Cancel must NEVER trigger one-shot CLI fallback');
  }

  {
    spawned.length = 0;
    spawnBehavior = (rec) => {
      if (rec.args.indexOf('daemon') !== -1) {
        rec.proc.stdin.onWrite = (raw) => {
          const sent = JSON.parse(raw.trim());
          if (sent.action === 'shutdown') return;
          setImmediate(() => {
            rec.proc.stdout.emit('data', JSON.stringify({ id: sent.id, status: 'error', error: 'Database v3 needs upgrade', schemaStatus: 'needs_upgrade' }) + '\n');
          });
        };
      }
    };
    const searchErr = await new Promise((resolve) => {
      handler.search({ query: 'sword', databases: ['/db/a.scoutdb'] }, (err) => resolve(err));
    });
    assert.ok(searchErr);
    assert.strictEqual(searchErr.code, 'CLI_ERROR');
    assert.strictEqual(searchErr.schemaStatus, 'needs_upgrade');
    assert.strictEqual(spawned.filter((r) => r.args.indexOf('search') !== -1).length, 0, 'Daemon status:error must NOT trigger CLI retry');

    const addErr = await new Promise((resolve) => {
      handler.addVideo({ videoPath: '/v/ep2.mp4', database: '/db/a.scoutdb' }, (err) => resolve(err));
    });
    assert.ok(addErr);
    assert.strictEqual(addErr.code, 'CLI_ERROR');
    assert.strictEqual(spawned.filter((r) => r.args.indexOf('add') !== -1).length, 0, 'Daemon add status:error must NOT trigger CLI retry');

    const daemonRec = spawned[0];
    daemonRec.proc.emit('exit', 0);
    daemonRec.proc.emit('close', 0);
    let unloadedCb = false;
    handler.unloadModel((err) => {
      assert.strictEqual(err, null);
      unloadedCb = true;
    });
    assert.strictEqual(unloadedCb, true);
  }

  {
    spawned.length = 0;
    spawnBehavior = (rec) => {
      if (rec.args.indexOf('daemon') !== -1) {
        setImmediate(() => {
          rec.proc.emit('error', { code: 'ENOENT', message: 'spawn ENOENT' });
        });
        return;
      }
      if (rec.cmd === 'amverge-missing') {
        setImmediate(() => {
          rec.proc.emit('error', { code: 'ENOENT', message: 'spawn ENOENT' });
        });
        return;
      }
      if (rec.args.indexOf('search') !== -1) {
        setImmediate(() => {
          const payload = Buffer.from(JSON.stringify({
            results: [{ videoPath: '/anime/日本語_🔥.mp4', score: 0.91 }],
            flow: null
          }), 'utf8');
          const splitAt = payload.indexOf(0xe6) + 2;
          rec.proc.stdout.emit('data', payload.slice(0, splitAt));
          rec.proc.stdout.emit('data', payload.slice(splitAt));
          rec.proc.emit('close', 0);
        });
      }
    };

    const res = await new Promise((resolve, reject) => {
      handler.search({
        query: '-dark',
        databases: ['/db/a.scoutdb'],
        similarThreshold: 0.85
      }, (err, out) => (err ? reject(err) : resolve(out)));
    });
    assert.strictEqual(res.results.length, 1);
    assert.strictEqual(res.results[0].videoPath, '/anime/日本語_🔥.mp4');
    assert.strictEqual(res.results[0].videoPath.indexOf('\uFFFD'), -1);

    const cliRec = spawned.find((r) => r.cmd === 'python-cli' && r.args.indexOf('search') !== -1);
    assert.ok(cliRec, 'Expected ENOENT candidate fallback to python-cli');
    assert.strictEqual(cliRec.opts.env.AMVERGE_CONFIG_DIR, '/cfg');
    const simIdx = cliRec.args.indexOf('--similar-threshold');
    assert.ok(simIdx !== -1 && cliRec.args[simIdx + 1] === '0.85');
    const ddIdx = cliRec.args.indexOf('--');
    assert.ok(ddIdx !== -1 && cliRec.args[ddIdx + 1] === '-dark', 'Expected -- immediately before -dark query');
    assert.ok(cliRec.args.indexOf('--json') < ddIdx, '--json must precede --');
  }

  {
    spawned.length = 0;
    spawnBehavior = (rec) => {
      if (rec.cmd === 'amverge-missing') {
        setImmediate(() => rec.proc.emit('error', { code: 'ENOENT', message: 'ENOENT' }));
        return;
      }
      setImmediate(() => {
        if (rec.args.indexOf('delete') !== -1) {
          rec.proc.stdout.emit('data', JSON.stringify({ deleted: false, name: 'missing' }));
          rec.proc.emit('close', 0);
        } else if (rec.args.indexOf('delete-video') !== -1) {
          rec.proc.stdout.emit('data', JSON.stringify({ deleted: false, id: 99 }));
          rec.proc.emit('close', 0);
        } else if (rec.args.indexOf('open') !== -1) {
          rec.proc.stdout.emit('data', JSON.stringify({
            error: 'Legacy v3 database requires upgrade',
            schemaStatus: 'needs_upgrade',
            path: '/db/v3.scoutdb'
          }));
          rec.proc.emit('close', 1);
        }
      });
    };

    const delDbErr = await new Promise((resolve) => handler.deleteDatabase('missing', (err) => resolve(err)));
    assert.ok(delDbErr && delDbErr.code === 'CLI_ERROR');
    assert.strictEqual(delDbErr.info.deleted, false);

    const delVidErr = await new Promise((resolve) => handler.deleteVideo('/db/a.scoutdb', 99, (err) => resolve(err)));
    assert.ok(delVidErr && delVidErr.code === 'CLI_ERROR');
    assert.strictEqual(delVidErr.info.deleted, false);

    const openErr = await new Promise((resolve) => handler.openDatabase('/db/v3.scoutdb', (err) => resolve(err)));
    assert.ok(openErr);
    assert.strictEqual(openErr.schemaStatus, 'needs_upgrade');
    assert.strictEqual(openErr.info.path, '/db/v3.scoutdb');
  }

  {
    spawned.length = 0;
    spawnBehavior = (rec) => {
      if (rec.cmd === 'amverge-missing') {
        setImmediate(() => rec.proc.emit('error', { code: 'ENOENT', message: 'ENOENT' }));
        return;
      }
      setImmediate(() => {
        rec.proc.stdout.emit('data', JSON.stringify({ database: { path: '-dark' }, videos: [], deleted: true, relinked: 1 }));
        rec.proc.emit('close', 0);
      });
    };

    const calls = [
      (cb) => handler.databaseInfo('-dark', cb),
      (cb) => handler.createDatabase('-dark', cb),
      (cb) => handler.deleteDatabase('-dark', cb),
      (cb) => handler.openDatabase('-dark', cb),
      (cb) => handler.upgradeDatabase('-dark', false, cb),
      (cb) => handler.listVideos('-dark', cb),
      (cb) => handler.deleteVideo('-dark', 7, cb),
      (cb) => handler.relinkDatabase('-dark', ['-dir1', '-dir2'], false, cb)
    ];

    for (const invoke of calls) {
      spawned.length = 0;
      const err = await new Promise((resolve) => invoke((e) => resolve(e)));
      assert.strictEqual(err, null);
      const rec = spawned.find((r) => r.cmd === 'python-cli');
      assert.ok(rec, 'Expected python-cli spawn');
      const ddIdx = rec.args.indexOf('--');
      assert.ok(ddIdx !== -1, 'Expected -- separator in args: ' + rec.args.join(' '));
      assert.ok(rec.args.indexOf('--json') !== -1 && rec.args.indexOf('--json') < ddIdx, '--json must precede --');
      assert.ok(rec.args.indexOf('--root') !== -1 && rec.args.indexOf('--root') < ddIdx, '--root must precede --');
      assert.strictEqual(rec.args[ddIdx + 1], '-dark', 'Leading-hyphen positional arg must follow --');
    }

    const relinkRec = spawned.find((r) => r.cmd === 'python-cli');
    const relinkDd = relinkRec.args.indexOf('--');
    assert.ok(relinkRec.args.indexOf('--no-verify-hash') !== -1 && relinkRec.args.indexOf('--no-verify-hash') < relinkDd);
    assert.strictEqual(relinkRec.args[relinkDd + 2], '-dir1');
    assert.strictEqual(relinkRec.args[relinkDd + 3], '-dir2');
  }

  {
    spawned.length = 0;
    let activeAddProc = null;
    let bgThumbProc = null;
    spawnBehavior = (rec) => {
      if (rec.args.indexOf('daemon') !== -1) {
        setImmediate(() => rec.proc.emit('error', { code: 'ENOENT', message: 'ENOENT' }));
        return;
      }
      if (rec.cmd === 'amverge-missing') {
        setImmediate(() => rec.proc.emit('error', { code: 'ENOENT', message: 'ENOENT' }));
        return;
      }
      if (rec.args.indexOf('add') !== -1) {
        activeAddProc = rec.proc;
      } else if (rec.args.indexOf('generate-thumbnails') !== -1) {
        bgThumbProc = rec.proc;
      }
    };

    let addResultErr = null;
    handler.addVideo({ videoPath: '/v/long.mp4', database: '/db/a.scoutdb' }, (err) => {
      addResultErr = err;
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(activeAddProc, 'Expected active CLI add process');

    let thumbDone = false;
    handler.generateThumbnails('/db/a.scoutdb', { missingOnly: true, trackActive: false }, () => {
      thumbDone = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(bgThumbProc, 'Expected background thumbnail process');

    handler.abort();
    activeAddProc.emit('close', 1);
    bgThumbProc.stdout.emit('data', '{"done":true,"generated":5}\n');
    bgThumbProc.emit('close', 0);

    assert.ok(addResultErr && handler.isCanceledError(addResultErr), 'abort() must still cancel active add process even after background generateThumbnails started');
    assert.strictEqual(thumbDone, true);
  }

  {
    spawned.length = 0;
    let daemonProc = null;
    spawnBehavior = (rec) => {
      if (rec.args.indexOf('daemon') !== -1) {
        daemonProc = rec.proc;
      }
    };
    const searchProg = [];
    const addProg = [];
    let searchRes = null;
    let addRes = null;

    handler.search({
      query: 'sky',
      databases: ['/db/a.scoutdb'],
      onProgress: (p) => searchProg.push(p)
    }, (_err, res) => { searchRes = res; });

    handler.addVideo({
      videoPath: '/v/日本語.mp4',
      database: '/db/a.scoutdb',
      onProgress: (p) => addProg.push(p)
    }, (_err, res) => { addRes = res; });

    assert.ok(daemonProc);
    assert.strictEqual(daemonProc.stdin.written.length, 2);
    const req1 = JSON.parse(daemonProc.stdin.written[0]);
    const req2 = JSON.parse(daemonProc.stdin.written[1]);

    daemonProc.stderr.emit('data', Buffer.from('PROGR', 'utf8'));
    daemonProc.stderr.emit('data', Buffer.from('ESS|42.6|detecting\n', 'utf8'));
    assert.strictEqual(searchProg.length, 0, 'stderr PROGRESS| must not broadcast to search requests');
    assert.strictEqual(addProg.length, 1);
    assert.strictEqual(addProg[0].done, 43);

    const utf8Line = Buffer.from(JSON.stringify({ id: req1.id, status: 'ok', results: [{ videoPath: '/v/桜.mp4' }] }) + '\n', 'utf8');
    const mid = utf8Line.indexOf(0xe6) + 1;
    daemonProc.stdout.emit('data', utf8Line.slice(0, mid));
    daemonProc.stdout.emit('data', utf8Line.slice(mid));
    daemonProc.stdout.emit('data', JSON.stringify({ id: req2.id, status: 'ok', done: true, scenes: 3 }) + '\n');

    assert.strictEqual(searchRes.results[0].videoPath, '/v/桜.mp4');
    assert.strictEqual(addRes.scenes, 3);

    syncKills.length = 0;
    ctx._cepListeners['com.adobe.csxs.events.ExtensionUnload'][0]();
    assert.strictEqual(daemonProc.stdin.ended, true);
    assert.ok(syncKills.some((k) => k.cmd === 'taskkill' && k.args.indexOf(String(daemonProc.pid)) !== -1));
  }

  {
    spawned.length = 0;
    let addedPayload = null;
    ffprobeBehavior = (_cmd, _args, _opts, cb) => cb(new Error('probe failed'), '');
    spawnBehavior = (rec) => {
      if (rec.args.indexOf('daemon') !== -1) {
        rec.proc.stdin.onWrite = (raw) => {
          const msg = JSON.parse(raw.trim());
          if (msg.action === 'shutdown') return;
          addedPayload = msg;
          setImmediate(() => {
            rec.proc.stdout.emit('data', JSON.stringify({ id: msg.id, status: 'ok', done: true, scenes: 1 }) + '\n');
          });
        };
      }
    };
    const res = await new Promise((resolve, reject) => {
      handler.addVideo({
        videoPath: '/v/single.mp4',
        database: '/db/a.scoutdb',
        detector: 'single_scene'
      }, (err, out) => (err ? reject(err) : resolve(out)));
    });
    assert.strictEqual(res.scenes, 1);
    assert.deepStrictEqual(addedPayload.scenes, [[0, 60000]]);
    handler.unloadModel();
  }

  {
    spawned.length = 0;
    let capturedScenesFile = null;
    let scenesFileExistedDuringRun = false;
    spawnBehavior = (rec) => {
      if (rec.args.indexOf('daemon') !== -1 || rec.cmd === 'amverge-missing') {
        setImmediate(() => rec.proc.emit('error', { code: 'ENOENT', message: 'ENOENT' }));
        return;
      }
      if (rec.args.indexOf('add') !== -1) {
        const sIdx = rec.args.indexOf('--scenes-json');
        assert.ok(sIdx !== -1, 'Expected --scenes-json in CLI add fallback');
        capturedScenesFile = rec.args[sIdx + 1];
        scenesFileExistedDuringRun = fs.existsSync(capturedScenesFile);
        assert.ok(capturedScenesFile.indexOf('amverge_scout_scenes_555_') !== -1, 'Temp scenes file must include PID');
        setImmediate(() => {
          rec.proc.stdout.emit('data', '{"done":true,"scenes":2}\n');
          rec.proc.emit('close', 0);
        });
      }
    };
    const cliAddRes = await new Promise((resolve, reject) => {
      handler.addVideo({
        videoPath: '/v/precut.mp4',
        database: '/db/a.scoutdb',
        scenes: [[0, 1000], [1000, 2500]]
      }, (err, out) => (err ? reject(err) : resolve(out)));
    });
    assert.strictEqual(cliAddRes.scenes, 2);
    assert.strictEqual(scenesFileExistedDuringRun, true);
    assert.strictEqual(fs.existsSync(capturedScenesFile), false, 'Temp scenes file must be cleaned up after CLI add');
  }

  {
    const pyBin = path.join(tmpDir, 'venv', 'bin', 'python');
    const sitePkg = path.join(tmpDir, 'venv', 'lib', 'python3.12', 'site-packages');
    fs.mkdirSync(path.dirname(pyBin), { recursive: true });
    fs.writeFileSync(pyBin, '', 'utf8');
    for (const mod of ['torch', 'transformers', 'PIL', 'cv2']) {
      fs.mkdirSync(path.join(sitePkg, mod), { recursive: true });
    }
    spawned.length = 0;
    const fastOk = await new Promise((resolve) => handler.checkPackInstalled('scout', (_e, ok) => resolve(ok)));
    assert.strictEqual(fastOk, true);
    assert.strictEqual(spawned.length, 0, 'Fast site-packages stat must not spawn python');

    fs.rmSync(path.join(sitePkg, 'transformers'), { recursive: true, force: true });
    spawnBehavior = (rec) => {
      setImmediate(() => {
        rec.proc.stdout.emit('data', 'OK\n');
        rec.proc.emit('close', 0);
      });
    };
    const fallbackOk = await new Promise((resolve) => handler.checkPackInstalled('scout', (_e, ok) => resolve(ok)));
    assert.strictEqual(fallbackOk, true);
    assert.strictEqual(spawned.length, 1);
    assert.ok(spawned[0].args[1].indexOf('importlib.util') !== -1);
    assert.strictEqual(spawned[0].opts.env.AMVERGE_CONFIG_DIR, '/cfg');
  }

  {
    spawned.length = 0;
    spawnBehavior = (rec) => {
      if (rec.cmd === 'portable-ffmpeg') {
        setImmediate(() => {
          rec.proc.stdout.emit('data', Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
          rec.proc.emit('close', 0);
        });
      }
    };
    const thumb = await new Promise((resolve) => handler.extractThumbnailMemory('/v/a.mp4', 12.5, (_e, url) => resolve(url)));
    assert.ok(thumb && thumb.indexOf('data:image/jpeg;base64,') === 0);
    assert.strictEqual(spawned[0].args[0], '-nostdin');
    assert.deepStrictEqual(Array.from(spawned[0].opts.stdio), ['ignore', 'pipe', 'ignore']);
    assert.strictEqual(spawned[0].opts.env.AMVERGE_CONFIG_DIR, '/cfg');
  }

  fs.rmSync(tmpDir, { recursive: true, force: true });
}

function testHostJsxExtendScript() {
  let pwned = false;
  const importedFiles = [];
  const createdLayers = [];
  const projectItems = [];

  function CompItem() {}
  function FolderItem(name) { this.name = name; }
  function FootageItem(fsName, opts) {
    opts = opts || {};
    this.name = path.basename(fsName);
    this.width = opts.width != null ? opts.width : 1920;
    this.height = opts.height != null ? opts.height : 1080;
    this.duration = opts.duration != null ? opts.duration : 10.0;
    this.frameDuration = opts.frameDuration != null ? opts.frameDuration : (1 / 24);
    this.hasVideo = opts.hasVideo !== undefined ? opts.hasVideo : true;
    this.footageMissing = !!opts.footageMissing;
    this.mainSource = { file: { fsName: fsName } };
    this.parentFolder = null;
  }

  const existingFilesLower = {
    'd:\\anime\\日本語 #1 100%.mp4': true,
    'd:\\anime\\ep2.mp4': true,
    'd:\\anime\\audio_only.wav': true
  };

  function MockFile(p) {
    let raw = String(p || '');
    if (raw.indexOf('ENCODED:') === 0) raw = raw.slice(8);
    this.fsName = raw;
    this.exists = !!existingFilesLower[raw.toLowerCase()];
  }
  MockFile.encode = function (p) {
    return 'ENCODED:' + p;
  };

  function MockImportOptions(file) {
    this.file = file;
    this.sequence = true;
  }

  const comp = new CompItem();
  comp.width = 1920;
  comp.height = 1080;
  comp.time = 5.0;
  comp.selectedLayers = [{ inPoint: 2.0, outPoint: 5.0 }];
  comp.layers = {
    add(footage) {
      const layer = {
        footage,
        scaled: false,
        scaleValue: null,
        property(name) {
          if (name === 'Scale') {
            return {
              setValue(val) {
                layer.scaled = true;
                layer.scaleValue = val;
              }
            };
          }
          return null;
        }
      };
      createdLayers.push(layer);
      return layer;
    }
  };

  const missingItem = new FootageItem('d:/anime/ep2.mp4', { footageMissing: true });
  const validExistingItem = new FootageItem('d:/anime/ep2.mp4', { footageMissing: false, duration: 12.0 });
  projectItems.push(missingItem, validExistingItem);

  let undoDepth = 0;
  const ctx = {
    JSON: undefined,
    $: { os: 'Windows 11', writeln() {} },
    CompItem,
    FolderItem,
    FootageItem,
    File: MockFile,
    ImportOptions: MockImportOptions,
    pwnedFlag() { pwned = true; },
    app: {
      beginUndoGroup() { undoDepth++; },
      endUndoGroup() { undoDepth--; },
      project: {
        activeItem: comp,
        get numItems() { return projectItems.length; },
        item(idx) { return projectItems[idx - 1] || null; },
        items: {
          addFolder(name) {
            const f = new FolderItem(name);
            projectItems.push(f);
            return f;
          },
          addComp() { return comp; }
        },
        importFile(opts) {
          importedFiles.push(opts);
          const isAudio = opts.file.fsName.indexOf('.wav') !== -1;
          const item = new FootageItem(opts.file.fsName, {
            duration: 8.0,
            frameDuration: 1 / 24,
            hasVideo: !isAudio,
            width: isAudio ? 0 : 1280,
            height: isAudio ? 0 : 720
          });
          projectItems.push(item);
          return item;
        }
      }
    }
  };
  vm.createContext(ctx);
  loadScript(ctx, 'AMVerge/jsx/host.jsx');

  const parsed = ctx.amvergeParseJson('{"a":[1,-2.5,true,false,null],"s":"hi\\n\\"\\u0041\\""}');
  assert.strictEqual(parsed.a[0], 1);
  assert.strictEqual(parsed.a[1], -2.5);
  assert.strictEqual(parsed.a[2], true);
  assert.strictEqual(parsed.a[3], false);
  assert.strictEqual(parsed.a[4], null);
  assert.strictEqual(parsed.s, 'hi\n"A"');

  assert.throws(() => ctx.amvergeParseJson('(function(){ pwnedFlag(); return {}; })()'));
  assert.strictEqual(pwned, false);

  const uriPath = 'amverge_uri:' + encodeURIComponent('D:\\Anime\\日本語 #1 100%.mp4');
  const uriName = 'amverge_uri:' + encodeURIComponent('Clip #1 日本語');
  const r1 = JSON.parse(ctx.importClipToAE(uriPath, uriName, true, false, 0, 1.01, 20.0, 0));
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r1.filePath, 'D:\\Anime\\日本語 #1 100%.mp4');
  assert.strictEqual(r1.name, 'Clip #1 日本語');
  assert.strictEqual(importedFiles[0].sequence, false, 'importOptions.sequence must be false');
  const l1 = createdLayers[0];
  assert.ok(Math.abs(l1.startTime - (-1.0)) < 1e-6, 'sourceIn must snap to 24fps frame boundary');
  assert.ok(Math.abs(l1.outPoint - 7.0) < 1e-6, 'outPoint must clamp to footage.duration (8.0 - 1.0 = 7.0)');
  assert.strictEqual(l1.scaled, true);

  const rAudio = JSON.parse(ctx.importClipToAE('D:\\Anime\\audio_only.wav', 'Audio', true, false, 0, 0, 2, 0));
  assert.strictEqual(rAudio.ok, true);
  assert.strictEqual(createdLayers[1].scaled, false, 'hasVideo === false must not scale');

  const prevImportCount = importedFiles.length;
  const rDedup = JSON.parse(ctx.importClipToAE('D:\\Anime\\EP2.MP4', 'Dedup', false, false, 0, 0, 2, 0));
  assert.strictEqual(rDedup.ok, true);
  assert.strictEqual(importedFiles.length, prevImportCount, 'Windows case-insensitive dedup must reuse non-missing footage');
  assert.strictEqual(createdLayers[2].footage, validExistingItem);

  createdLayers.length = 0;
  const batchPayload = JSON.stringify({
    mode: 'playhead',
    autoScale: false,
    clips: [
      { filePath: uriPath, layerName: 'c1', sourceIn: 0, sourceDuration: 2.0 },
      { filePath: 'D:\\Anime\\missing.mp4', layerName: 'c2', sourceIn: 0, sourceDuration: 2.0 },
      { filePath: 'D:\\Anime\\ep2.mp4', layerName: 'c3', sourceIn: 0, sourceDuration: 3.0 }
    ]
  });
  const batchRes = JSON.parse(ctx.importScenesBatchToAE(batchPayload));
  assert.strictEqual(batchRes.ok, false);
  assert.strictEqual(batchRes.imported, 2);
  assert.strictEqual(batchRes.failed, 1);
  assert.strictEqual(undoDepth, 0);
  assert.strictEqual(createdLayers.length, 2);
  assert.strictEqual(createdLayers[0].inPoint, 5.0);
  assert.strictEqual(createdLayers[0].outPoint, 7.0);
  assert.strictEqual(createdLayers[1].inPoint, 7.0, 'cursor must NOT advance on failed clip 2');
  assert.strictEqual(createdLayers[1].outPoint, 10.0);

  createdLayers.length = 0;
  const spanShortRes = JSON.parse(ctx.importScenesBatchToAE(JSON.stringify({
    mode: 'span_selected',
    autoScale: false,
    clips: [{ filePath: 'D:\\Anime\\ep2.mp4', layerName: 'short', sourceIn: 0, sourceDuration: 1.5 }]
  })));
  assert.strictEqual(spanShortRes.ok, true);
  assert.strictEqual(createdLayers[0].inPoint, 2.0);
  assert.strictEqual(createdLayers[0].outPoint, 3.5, '1-clip span_selected must not stretch past scene duration');

  createdLayers.length = 0;
  const spanMultiRes = JSON.parse(ctx.importScenesBatchToAE(JSON.stringify({
    mode: 'span_selected',
    autoScale: false,
    clips: [
      { filePath: 'D:\\Anime\\ep2.mp4', layerName: 'm1', sourceIn: 0, sourceDuration: 4.0 },
      { filePath: 'D:\\Anime\\ep2.mp4', layerName: 'm2', sourceIn: 4.0, sourceDuration: 4.0 }
    ]
  })));
  assert.strictEqual(spanMultiRes.ok, true);
  assert.strictEqual(spanMultiRes.imported, 2);
  assert.strictEqual(createdLayers[0].inPoint, 2.0);
  assert.strictEqual(createdLayers[0].outPoint, 3.5);
  assert.strictEqual(createdLayers[1].inPoint, 3.5);
  assert.strictEqual(createdLayers[1].outPoint, 5.0);

  const pproTicksLog = [];
  const sharedPproItem = {
    type: 1,
    name: 'ep2.mp4',
    _in: { ticks: '100' },
    _out: { ticks: '900' },
    getMediaPath: () => 'D:\\Anime\\ep2.mp4',
    getInPoint: () => sharedPproItem._in,
    getOutPoint: () => sharedPproItem._out,
    setInPoint: (t) => { pproTicksLog.push(['in', t]); sharedPproItem._in = { ticks: t }; },
    setOutPoint: (t) => { pproTicksLog.push(['out', t]); sharedPproItem._out = { ticks: t }; }
  };
  const pproCtx = {
    JSON: undefined,
    BridgeTalk: { appName: 'premierepro' },
    ProjectItemType: { BIN: 2 },
    $: { os: 'Windows 11', writeln() {} },
    File: MockFile,
    app: {
      project: {
        rootItem: {
          children: {
            numItems: 1,
            0: sharedPproItem
          },
          createBin: () => ({ type: 2, name: 'AMVerge Clips', children: { numItems: 0 } })
        },
        activeSequence: {
          getPlayerPosition: () => ({ seconds: 0 }),
          videoTracks: {
            numTracks: 1,
            0: { overwriteClip() {} }
          }
        }
      }
    }
  };
  vm.createContext(pproCtx);
  loadScript(pproCtx, 'AMVerge/jsx/host.jsx');
  const pproRes = JSON.parse(pproCtx.importScenesBatchToAE(JSON.stringify({
    mode: 'playhead',
    clips: [
      { filePath: 'D:\\Anime\\ep2.mp4', layerName: 'scene_0', sourceIn: 1, sourceDuration: 2 },
      { filePath: 'D:\\Anime\\ep2.mp4', layerName: 'scene_1', sourceIn: 5, sourceDuration: 2 }
    ]
  })));
  assert.strictEqual(pproRes.ok, true);
  assert.strictEqual(pproRes.imported, 2);
  assert.strictEqual(sharedPproItem.name, 'ep2.mp4', 'Premiere shared projectItem.name must not be overwritten');
  assert.strictEqual(sharedPproItem._in.ticks, '100', 'Premiere shared projectItem inPoint must be restored');
  assert.strictEqual(sharedPproItem._out.ticks, '900', 'Premiere shared projectItem outPoint must be restored');
}

function testMainFactoryResetAndAiInstallModal() {
  function makeNode(tag) {
    const classes = new Set();
    const node = {
      tag,
      style: {},
      children: [],
      _text: '',
      get firstChild() { return this.children[0] || null; },
      get textContent() {
        if (this.children.length) return this.children.map((c) => c.textContent).join('');
        return this._text;
      },
      set textContent(v) {
        this.children = [];
        this._text = String(v);
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx !== -1) this.children.splice(idx, 1);
      },
      classList: {
        add(name) { classes.add(name); },
        remove(name) { classes.delete(name); },
        toggle(name, force) {
          if (force === undefined ? !classes.has(name) : force) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name)
      },
      setAttribute() {},
      addEventListener() {}
    };
    return node;
  }

  const elements = {};
  const noteEl = makeNode('p');
  const dlEl = makeNode('dd');
  const overlayA = makeNode('span');
  const overlayB = makeNode('div');
  const bodyEl = makeNode('body');

  const ctx = makeBaseContext();
  ctx.document = {
    body: bodyEl,
    documentElement: { style: { setProperty() {} } },
    getElementById(id) {
      if (id === 'aiInstallDownload') return null;
      if (!elements[id]) elements[id] = makeNode(id);
      return elements[id];
    },
    createElement: (tag) => makeNode(tag),
    createTextNode: (txt) => ({ tag: '#text', textContent: String(txt), children: [] }),
    querySelector(sel) {
      if (sel === '#aiInstallConfirm .aid-note') return noteEl;
      if (sel === '#aiInstallConfirm .aid-facts dd') return dlEl;
      return null;
    },
    querySelectorAll(sel) {
      if (sel.indexOf('.clip-time') !== -1) return [overlayA, overlayB];
      return [];
    },
    addEventListener() {}
  };

  let unloaded = false;
  let unloadOpts = null;
  let storeCleared = false;
  let scoutReset = false;
  let scoutSynced = false;
  let setupShown = false;

  ctx.window.StorageManager = {
    removeItem() {},
    saveSettings() {},
    loadSettings: () => ({}),
    getItem: (_k, d) => d,
    setItem() {}
  };
  ctx.window.ScoutHandler = { unloadModel: (opts) => { unloaded = true; unloadOpts = opts; } };
  ctx.window.ScoutStore = { clear: () => { storeCleared = true; } };
  ctx.window.ScoutPanel = {
    resetState: () => { scoutReset = true; },
    syncVisibility: () => { scoutSynced = true; }
  };
  ctx.window.ToolsSetup = { show: () => { setupShown = true; }, _resolvedPython: 'x' };
  ctx.window.AmvergeRuntime = { runtimeDir: () => '/rt' };
  ctx.window.FileSystem = { getAppAiPython: () => null };
  ctx.window.addEventListener = (ev, fn) => {
    if (ev === 'DOMContentLoaded') fn();
  };

  loadScript(ctx, 'AMVerge/js/components/aiInstallModal.js');
  loadScript(ctx, 'AMVerge/js/main.js', (src) => src.replace('App.init();', ''));
  ctx.window.showToast = () => {};

  const modal = ctx.window.AiInstallModal;
  modal.openRuntimeJob({
    title: 'Install Scene Scout',
    lede: 'Install <strong>Scene Scout</strong> (<img onerror=alert(1)>).',
    downloadText: '~3.5 GB (SigLIP 2 + PyTorch + OpenCV)',
    note: 'Shared runtime note.'
  });
  const ledeNode = elements.aiInstallLede;
  assert.strictEqual(ledeNode.textContent.indexOf('<strong>'), -1, 'Literal <strong> must never appear in textContent');
  assert.ok(ledeNode.children.some((c) => c.tag === 'strong' && c.textContent === 'Scene Scout'));
  assert.strictEqual(dlEl.textContent, '~3.5 GB (SigLIP 2 + PyTorch + OpenCV)');

  modal.open();
  assert.strictEqual(elements.aiInstallTitle.textContent, 'AI Scene Detection');
  assert.strictEqual(dlEl.textContent, '~2.7 GB (includes PyTorch)');
  assert.ok(ledeNode.children.some((c) => c.tag === 'strong' && c.textContent === 'TransNetV2'));

  const app = ctx.window.App;
  app.settings.sceneScoutEnabled = false;
  app.settings.scoutComputeDevice = 'cuda:0';
  app.executeFactoryReset();

  assert.strictEqual(unloaded, true);
  assert.strictEqual(unloadOpts && unloadOpts.force, true);
  assert.strictEqual(storeCleared, true);
  assert.strictEqual(scoutReset, true);
  assert.strictEqual(scoutSynced, true);
  assert.strictEqual(setupShown, true);
  assert.strictEqual(app.settings.sceneScoutEnabled, true);
  assert.strictEqual(app.settings.scoutComputeDevice, 'auto');
  assert.strictEqual(app.settings.scoutIndexingQuality, 'balanced');
  assert.strictEqual(app.settings.scoutAutoUpgradeDatabases, true);
  assert.strictEqual(app.settings.scoutBackupBeforeUpgrade, true);

  app.applyTimestampVisibility(false);
  assert.strictEqual(bodyEl.classList.contains('hide-clip-timestamps'), true);
  assert.strictEqual(overlayA.style.display, 'none');
  assert.strictEqual(overlayB.style.display, 'none');
  app.applyTimestampVisibility(true);
  assert.strictEqual(bodyEl.classList.contains('hide-clip-timestamps'), false);
  assert.strictEqual(overlayA.style.display, '');
}

function testScoutStoreParitySettingsAndHelpers() {
  const winCtx = makeBaseContext({
    process: { env: {}, platform: 'win32', pid: 220 }
  });
  winCtx.window.FileSystem = { isWindows: () => true };
  loadScript(winCtx, 'AMVerge/js/utils/scoutStore.js');
  const store = winCtx.window.ScoutStore;

  const initSettings = store.getSettings();
  assert.strictEqual(initSettings, store.get().settings);
  assert.strictEqual(initSettings.similarThreshold, 0.90);
  assert.strictEqual(initSettings.lastIndexDetection, 'keyframe_detection');
  assert.deepStrictEqual(Array.from(initSettings.startSubjects), []);
  assert.strictEqual(initSettings.includeUnclear, false);

  store.updateSettings({ similarThreshold: 0.12 });
  assert.strictEqual(store.getSettings().similarThreshold, 0.50);
  store.updateSettings({ similarThreshold: 1.45 });
  assert.strictEqual(store.getSettings().similarThreshold, 0.99);
  store.updateSettings({ similarThreshold: '0.82' });
  assert.strictEqual(store.getSettings().similarThreshold, 0.82);
  store.updateSettings({ similarThreshold: 'invalid' });
  assert.strictEqual(store.getSettings().similarThreshold, 0.90);

  store.updateSettings({ lastIndexDetection: 'transnetv2_gpu' });
  assert.strictEqual(store.getSettings().lastIndexDetection, 'transnetv2_gpu');
  store.updateSettings({ lastIndexDetection: 'single_scene' });
  assert.strictEqual(store.getSettings().lastIndexDetection, 'single_scene');
  store.updateSettings({ lastIndexDetection: 'unknown_mode' });
  assert.strictEqual(store.getSettings().lastIndexDetection, 'keyframe_detection');

  store.updateSettings({
    startSubjects: ['right', 'down-left', 'still', 'unclear', 'bogus', 'right', 99],
    includeUnclear: 1
  });
  assert.deepStrictEqual(Array.from(store.getSettings().startSubjects), ['right', 'down-left', 'still', 'unclear']);
  assert.strictEqual(store.getSettings().includeUnclear, true);

  store.setVideosHidden(['C:\\Anime\\Ep01.mp4', 'c:/anime/ep01.mp4', 'C:\\Anime\\Ep02.mp4'], true);
  assert.strictEqual(store.get().hiddenVideos.length, 2);
  assert.strictEqual(store.isVideoHidden('c:/anime/ep01.mp4'), true);
  assert.strictEqual(store.isVideoHidden('c:/anime/ep02.mp4'), true);

  store.setVideosHidden(['c:/anime/ep01.mp4'], false);
  assert.strictEqual(store.isVideoHidden('C:\\Anime\\Ep01.mp4'), false);
  assert.strictEqual(store.isVideoHidden('C:\\Anime\\Ep02.mp4'), true);

  store.setVideosHidden(['C:\\Anime\\Ep02.mp4'], false);
  assert.strictEqual(store.get().hiddenVideos.length, 0);

  store.addExternalPath('E:\\Ext\\Keep.scoutdb');
  store.unloadPath('C:\\Root\\Local.scoutdb');
  assert.strictEqual(store.isPathUnloaded('c:/root/local.scoutdb'), true);
  assert.strictEqual(store.get().externalPaths.length, 1);

  assert.strictEqual(store.restorePath('c:/root/local.scoutdb'), true);
  assert.strictEqual(store.isPathUnloaded('C:\\Root\\Local.scoutdb'), false);
  assert.strictEqual(store.get().externalPaths.length, 1);
  assert.strictEqual(store.restorePath('C:\\Root\\Local.scoutdb'), false);

  const hydratedCtx = makeBaseContext({
    process: { env: {}, platform: 'darwin', pid: 221 }
  });
  hydratedCtx.window.FileSystem = { isWindows: () => false };
  hydratedCtx.localStorage.setItem('amverge_scout_v1', JSON.stringify({
    settings: {
      similarThreshold: 0.25,
      lastIndexDetection: 'bad_val',
      startSubjects: ['up-right', 'invalid', 'up-right', 'left'],
      includeUnclear: true
    }
  }));
  loadScript(hydratedCtx, 'AMVerge/js/utils/scoutStore.js');
  const hydrated = hydratedCtx.window.ScoutStore.getSettings();
  assert.strictEqual(hydrated.similarThreshold, 0.50);
  assert.strictEqual(hydrated.lastIndexDetection, 'keyframe_detection');
  assert.deepStrictEqual(Array.from(hydrated.startSubjects), ['up-right', 'left']);
  assert.strictEqual(hydrated.includeUnclear, true);
}

async function testScoutHandlerParityApi() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amverge-scout-p-'));
  const scoutRoot = path.join(tmpDir, 'scout-root');
  const spawned = [];
  let spawnBehavior = null;

  const ctx = makeBaseContext({
    process: { env: {}, platform: 'darwin', pid: 666 }
  });
  ctx.window.App = {
    _resolveCliCandidates: () => [
      { command: 'amverge', prefix: [] }
    ]
  };
  ctx.window.FileSystem = {
    fs,
    path,
    os,
    isWindows: () => false,
    fileExists: (p) => fs.existsSync(p),
    getSceneScoutDir: () => scoutRoot,
    getAppProcessEnv: () => ({ AMVERGE_SCENE_SCOUT_DIR: scoutRoot }),
    childProcess: {
      spawn(cmd, args, opts) {
        const proc = makeMockProc(2000 + spawned.length);
        const rec = { cmd, args, opts, proc };
        spawned.push(rec);
        if (spawnBehavior) spawnBehavior(rec);
        return proc;
      }
    }
  };

  loadScript(ctx, 'AMVerge/js/utils/scoutHandler.js');
  const handler = ctx.window.ScoutHandler;

  assert.strictEqual(handler.getRoot(), scoutRoot);
  assert.strictEqual(handler.isDaemonRunning(), false);
  assert.strictEqual(handler.isBusy(), false);

  const initialSnap = handler.getDaemonState();
  assert.strictEqual(initialSnap.running, false);
  assert.strictEqual(initialSnap.loaded, false);
  assert.strictEqual(initialSnap.standby, false);
  assert.strictEqual(initialSnap.loading, false);
  assert.strictEqual(initialSnap.device, 'auto');
  assert.strictEqual(initialSnap.backend, null);
  assert.strictEqual(initialSnap.deviceName, null);
  assert.deepStrictEqual(Array.from(initialSnap.decodeBackends), []);
  initialSnap.running = true;
  initialSnap.decodeBackends.push('mutated');
  assert.strictEqual(handler.getDaemonState().running, false);
  assert.strictEqual(handler.getDaemonState().decodeBackends.length, 0);

  const stoppedStatus = await new Promise((resolve, reject) => {
    handler.daemonStatus((err, st) => (err ? reject(err) : resolve(st)));
  });
  assert.strictEqual(spawned.length, 0, 'daemonStatus must NOT spawn daemon when stopped');
  assert.strictEqual(stoppedStatus.running, false);
  assert.strictEqual(stoppedStatus.backend, null);
  assert.strictEqual(stoppedStatus.deviceName, null);
  assert.deepStrictEqual(Array.from(stoppedStatus.decodeBackends), []);

  const stoppedStandby = await new Promise((resolve, reject) => {
    handler.standbyModel((err, res) => (err ? reject(err) : resolve(res)));
  });
  assert.strictEqual(stoppedStandby.state, 'unloaded');
  const stoppedActivate = await new Promise((resolve, reject) => {
    handler.activateModel((err, res) => (err ? reject(err) : resolve(res)));
  });
  assert.strictEqual(stoppedActivate.state, 'unloaded');
  assert.strictEqual(spawned.length, 0, 'standbyModel/activateModel must NOT spawn daemon when stopped');

  const events = [];
  let unsubEvents = 0;
  const unsub1 = handler.onDaemonStateChange((st) => { events.push(st); });
  const unsub2 = handler.onDaemonStateChange(() => { unsubEvents++; });
  const unsubThrow = handler.onDaemonStateChange(() => { throw new Error('listener boom'); });

  let statusReqCount = 0;
  let standbyReply = 'busy';
  let holdAddReply = null;
  spawnBehavior = (rec) => {
    if (rec.args.indexOf('daemon') !== -1) {
      rec.proc.stdin.onWrite = (raw) => {
        const msg = JSON.parse(raw.trim());
        if (msg.action === 'shutdown') return;
        if (msg.action === 'search') {
          setImmediate(() => {
            rec.proc.stdout.emit('data', JSON.stringify({ id: msg.id, status: 'progress', stage: 'loading_model', done: 25, total: 100 }) + '\n');
            rec.proc.stdout.emit('data', JSON.stringify({ id: msg.id, status: 'ok', results: [], flow: null }) + '\n');
          });
        } else if (msg.action === 'status') {
          statusReqCount++;
          setImmediate(() => {
            rec.proc.stdout.emit('data', JSON.stringify({
              id: msg.id,
              status: 'ok',
              loaded: true,
              standby: false,
              device: 'cuda:0',
              backend: 'cuda',
              device_name: 'NVIDIA RTX 4090',
              decode_backends: ['nvdec', 'ffmpeg']
            }) + '\n');
          });
        } else if (msg.action === 'standby') {
          const replyState = standbyReply;
          setImmediate(() => {
            rec.proc.stdout.emit('data', JSON.stringify({ id: msg.id, status: 'ok', state: replyState }) + '\n');
          });
        } else if (msg.action === 'activate') {
          setImmediate(() => {
            rec.proc.stdout.emit('data', JSON.stringify({ id: msg.id, status: 'ok', state: 'active' }) + '\n');
          });
        } else if (msg.action === 'add') {
          holdAddReply = () => {
            rec.proc.stdout.emit('data', JSON.stringify({ id: msg.id, status: 'ok', done: true, scenes: 1 }) + '\n');
          };
        }
      };
    }
  };

  await new Promise((resolve, reject) => {
    handler.search({ query: 'rain', databases: ['/db/a.scoutdb'], device: 'cuda:0' }, (err, res) => (err ? reject(err) : resolve(res)));
  });
  await new Promise((r) => setTimeout(r, 25));

  assert.strictEqual(spawned.length, 1);
  assert.strictEqual(handler.isDaemonRunning(), true);
  assert.strictEqual(statusReqCount, 1, 'Expected automatic one-time daemonStatus refresh after first model load');
  assert.ok(events.some((e) => e.running === true && e.loaded === false && e.device === 'cuda:0'));
  assert.ok(events.some((e) => e.running === true && e.loading === true));
  assert.ok(events.some((e) => e.running === true && e.loaded === true && e.loading === false));
  const afterLoad = handler.getDaemonState();
  assert.strictEqual(afterLoad.running, true);
  assert.strictEqual(afterLoad.loaded, true);
  assert.strictEqual(afterLoad.standby, false);
  assert.strictEqual(afterLoad.loading, false);
  assert.strictEqual(afterLoad.backend, 'cuda');
  assert.strictEqual(afterLoad.deviceName, 'NVIDIA RTX 4090');
  assert.deepStrictEqual(Array.from(afterLoad.decodeBackends), ['nvdec', 'ffmpeg']);

  unsub2();
  unsubThrow();
  const prevUnsubCount = unsubEvents;

  await new Promise((resolve, reject) => {
    handler.search({ query: 'sky', databases: ['/db/a.scoutdb'], device: 'cuda:0' }, (err, res) => (err ? reject(err) : resolve(res)));
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(statusReqCount, 1, 'Second search must not spam redundant status refresh');

  const liveStatus = await new Promise((resolve, reject) => {
    handler.daemonStatus((err, st) => (err ? reject(err) : resolve(st)));
  });
  assert.strictEqual(spawned.length, 1, 'daemonStatus must reuse existing cuda:0 daemon without respawning');
  assert.strictEqual(liveStatus.running, true);
  assert.strictEqual(liveStatus.deviceName, 'NVIDIA RTX 4090');
  assert.deepStrictEqual(Array.from(liveStatus.decodeBackends), ['nvdec', 'ffmpeg']);

  standbyReply = 'busy';
  const busyStandbyRes = await new Promise((resolve, reject) => {
    handler.standbyModel((err, res) => (err ? reject(err) : resolve(res)));
  });
  assert.strictEqual(busyStandbyRes.state, 'busy');
  assert.strictEqual(handler.getDaemonState().standby, false);

  standbyReply = 'standby';
  const standbyRes = await new Promise((resolve, reject) => {
    handler.standbyModel((err, res) => (err ? reject(err) : resolve(res)));
  });
  assert.strictEqual(standbyRes.state, 'standby');
  assert.strictEqual(handler.getDaemonState().standby, true);
  assert.strictEqual(events[events.length - 1].standby, true);
  assert.strictEqual(unsubEvents, prevUnsubCount, 'Unsubscribed listener must not receive further events');

  const activateRes = await new Promise((resolve, reject) => {
    handler.activateModel((err, res) => (err ? reject(err) : resolve(res)));
  });
  assert.strictEqual(activateRes.state, 'active');
  assert.strictEqual(handler.getDaemonState().standby, false);
  assert.strictEqual(handler.getDaemonState().loaded, true);

  let addCbErr = null;
  handler.addVideo({ videoPath: '/v/busy.mp4', database: '/db/a.scoutdb', device: 'cuda:0' }, (err) => { addCbErr = err; });
  assert.strictEqual(handler.isBusy(), true);
  assert.ok(holdAddReply);

  const busyUnloadErr = await new Promise((resolve) => {
    handler.unloadModel((err) => resolve(err));
  });
  assert.ok(busyUnloadErr);
  assert.strictEqual(busyUnloadErr.code, 'BUSY');
  assert.strictEqual(handler.isDaemonRunning(), true, 'BUSY unloadModel must keep daemon running');

  const forceUnloadRes = await new Promise((resolve, reject) => {
    handler.unloadModel({ force: true }, (err, res) => (err ? reject(err) : resolve(res)));
  });
  assert.strictEqual(forceUnloadRes.state, 'unloaded');
  assert.strictEqual(handler.isBusy(), false);
  assert.strictEqual(handler.isDaemonRunning(), false);
  assert.ok(addCbErr);
  assert.strictEqual(handler.getDaemonState().running, false);
  assert.strictEqual(handler.getDaemonState().backend, null);

  await new Promise((resolve, reject) => {
    handler.search({ query: 'exit-test', databases: ['/db/a.scoutdb'], device: 'cuda:0' }, (err, res) => (err ? reject(err) : resolve(res)));
  });
  assert.strictEqual(handler.isDaemonRunning(), true);
  const daemonRec2 = spawned[spawned.length - 1];
  daemonRec2.proc.emit('exit', 1);
  assert.strictEqual(handler.isDaemonRunning(), false);
  assert.strictEqual(handler.getDaemonState().running, false);
  assert.strictEqual(events[events.length - 1].running, false);
  daemonRec2.proc.emit('close', 1);
  unsub1();

  spawned.length = 0;
  let motionProc = null;
  spawnBehavior = (rec) => {
    if (rec.args.indexOf('motion') !== -1) {
      motionProc = rec.proc;
    }
  };
  const motionProg = [];
  let motionDoneRes = null;
  handler.backfillMotion('/db/a.scoutdb', {
    trackActive: true,
    onProgress: (p) => motionProg.push(p)
  }, (err, res) => {
    assert.strictEqual(err, null);
    motionDoneRes = res;
  });
  assert.ok(motionProc);
  assert.strictEqual(handler.isBusy(), true);
  assert.deepStrictEqual(
    Array.from(spawned[0].args),
    ['scout', 'motion', '--db', '/db/a.scoutdb', '--root', scoutRoot, '--json']
  );
  motionProc.stdout.emit('data', '{"stage":"motion","done":5,"total":20}\n');
  motionProc.stdout.emit('data', '{"done":true,"scenes":20,"database":"/db/a.scoutdb"}\n');
  motionProc.emit('close', 0);
  assert.strictEqual(handler.isBusy(), false);
  assert.strictEqual(motionProg.length, 1);
  assert.strictEqual(motionProg[0].stage, 'motion');
  assert.strictEqual(motionProg[0].done, 5);
  assert.strictEqual(motionProg[0].total, 20);
  assert.strictEqual(motionDoneRes.scenes, 20);

  spawned.length = 0;
  spawnBehavior = (rec) => {
    if (rec.args.indexOf('clip-motion') !== -1) {
      setImmediate(() => {
        rec.proc.stdout.emit('data', JSON.stringify({
          motion: {
            start: { subject: 'right', camera: 'pan-left', speed: 'fast' },
            end: { subject: 'still', camera: 'static', speed: 'slow' }
          }
        }));
        rec.proc.emit('close', 0);
      });
    }
  };
  const clipMotionRes = await new Promise((resolve, reject) => {
    handler.clipMotion('-clip.mp4', { startMs: 1200.4, endMs: 4500.6 }, (err, m) => (err ? reject(err) : resolve(m)));
  });
  assert.deepStrictEqual(
    Array.from(spawned[0].args),
    ['scout', 'clip-motion', '--start-ms', '1200', '--end-ms', '4501', '--json', '--', '-clip.mp4']
  );
  assert.strictEqual(clipMotionRes.start.subject, 'right');
  assert.strictEqual(clipMotionRes.end.camera, 'static');

  spawned.length = 0;
  const emptyClipRes = await new Promise((resolve, reject) => {
    handler.clipMotion('', (err, m) => (err ? reject(err) : resolve(m)));
  });
  assert.strictEqual(emptyClipRes, null);
  assert.strictEqual(spawned.length, 0);

  fs.rmSync(tmpDir, { recursive: true, force: true });
}

function testMainSaveSettingsScoutParity() {
  const elements = {};
  function getOrCreate(id) {
    if (!elements[id]) {
      elements[id] = {
        value: '',
        checked: false,
        style: {},
        classList: { toggle() {}, add() {}, remove() {}, contains: () => false }
      };
    }
    return elements[id];
  }

  const savedSnapshots = [];
  let autoUpgradeCalls = 0;

  const ctx = makeBaseContext();
  ctx.document = {
    body: { classList: { toggle() {} } },
    documentElement: { style: { setProperty() {} } },
    getElementById: (id) => getOrCreate(id),
    querySelectorAll: () => [],
    addEventListener() {}
  };
  ctx.window.StorageManager = {
    saveSettings: (s) => { savedSnapshots.push(JSON.parse(JSON.stringify(s))); },
    loadSettings: () => ({}),
    removeItem() {},
    getItem: (_k, d) => d,
    setItem() {}
  };
  ctx.window.ScoutPanel = {
    onAutoUpgradeEnabled: () => { autoUpgradeCalls++; }
  };
  ctx.window.addEventListener = (ev, fn) => {
    if (ev === 'DOMContentLoaded') fn();
  };

  loadScript(ctx, 'AMVerge/js/main.js', (src) => src.replace('App.init();', ''));
  const app = ctx.window.App;

  getOrCreate('settingsPythonPath').value = '';
  getOrCreate('settingsOutputDir').value = '';
  getOrCreate('settingsAppRuntimePath').value = '';
  getOrCreate('settingsAppEpisodesPath').value = '';
  getOrCreate('settingsDetectionMethod').value = 'keyframe_detection';
  getOrCreate('settingsLayerPrefix').value = 'AMVerge_';
  getOrCreate('settingsAutoScale').checked = true;
  getOrCreate('settingsShowTimestamps').checked = true;
  getOrCreate('settingsSyncTheme').checked = false;
  getOrCreate('settingsMaxCacheGB').value = '20';

  app.settings.scoutAutoUpgradeDatabases = false;
  getOrCreate('settingsScoutAutoUpgrade').checked = true;
  getOrCreate('settingsScoutBackupUpgrade').checked = false;

  app.saveSettings();
  assert.strictEqual(app.settings.scoutAutoUpgradeDatabases, true);
  assert.strictEqual(app.settings.scoutBackupBeforeUpgrade, false);
  assert.strictEqual(savedSnapshots.length, 1);
  assert.strictEqual(savedSnapshots[0].scoutAutoUpgradeDatabases, true);
  assert.strictEqual(savedSnapshots[0].scoutBackupBeforeUpgrade, false);
  assert.strictEqual(autoUpgradeCalls, 1, 'Expected onAutoUpgradeEnabled on false -> true transition');

  app.saveSettings();
  assert.strictEqual(autoUpgradeCalls, 1, 'Must NOT re-trigger onAutoUpgradeEnabled on true -> true');

  getOrCreate('settingsScoutAutoUpgrade').checked = false;
  app.saveSettings();
  assert.strictEqual(app.settings.scoutAutoUpgradeDatabases, false);
  assert.strictEqual(autoUpgradeCalls, 1);
}

function makeScoutPanelDomContext(platform) {
  const elements = {};
  const toasts = [];
  function makeEl(id) {
    const classes = new Set();
    const attrs = {};
    return {
      id,
      style: {},
      dataset: {},
      children: [],
      options: [],
      value: '',
      checked: false,
      disabled: false,
      innerHTML: '',
      textContent: '',
      title: '',
      src: '',
      paused: false,
      classList: {
        add(...names) { names.forEach((n) => classes.add(n)); },
        remove(...names) { names.forEach((n) => classes.delete(n)); },
        toggle(name, force) {
          if (force === undefined ? !classes.has(name) : force) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name)
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
      removeAttribute(k) {
        delete attrs[k];
        if (k === 'src') this.src = '';
      },
      appendChild(c) { this.children.push(c); return c; },
      insertBefore(c) { this.children.push(c); return c; },
      addEventListener() {},
      removeEventListener() {},
      focus() {},
      select() {},
      pause() { this.paused = true; },
      load() {},
      querySelector() { return null; },
      querySelectorAll() { return []; },
      getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; }
    };
  }
  const ctx = makeBaseContext({
    process: { env: {}, platform: platform || 'darwin', pid: 777 }
  });
  ctx.document = {
    body: makeEl('body'),
    documentElement: makeEl('html'),
    getElementById(id) {
      if (!elements[id]) elements[id] = makeEl(id);
      return elements[id];
    },
    createElement: (tag) => makeEl(tag),
    querySelectorAll: () => [],
    addEventListener() {}
  };
  ctx.window.document = ctx.document;
  ctx.window.showToast = (msg, type) => { toasts.push({ msg, type }); };
  ctx.window.getComputedStyle = () => ({ getPropertyValue: () => '' });
  ctx.window.FileSystem = {
    fs,
    path,
    os,
    isWindows: () => (platform === 'win32'),
    fileExists: () => true,
    fileUrl: (p) => 'file:///' + String(p).replace(/\\/g, '/').replace(/^\/+/, '')
  };
  ctx._elements = elements;
  ctx._toasts = toasts;
  return ctx;
}

function testScoutPanelDeleteRecreateAndHybridZero() {
  const ctx = makeScoutPanelDomContext('darwin');
  const rootDir = '/tmp/scout-root';
  const dbPath = path.join(rootDir, 'JJK.scoutdb');
  let diskDbs = [];

  ctx.window.ScoutHandler = {
    getRoot: () => rootDir,
    listDatabases(cb) { cb(null, diskDbs.slice()); },
    createDatabase(target, cb) {
      const db = { path: dbPath, name: target, videoCount: 0, sceneCount: 0, schemaStatus: 'ready' };
      diskDbs = [db];
      cb(null, db);
    },
    deleteDatabase(_p, cb) {
      diskDbs = [];
      cb(null, { deleted: true });
    },
    isBusy: () => false,
    getDaemonState: () => ({ running: false, loaded: false, standby: false, loading: false, device: 'auto', backend: null, deviceName: null, decodeBackends: [] })
  };

  loadScript(ctx, 'AMVerge/js/utils/scoutStore.js');
  loadScript(ctx, 'AMVerge/js/components/scoutPanel.js');

  const store = ctx.window.ScoutStore;
  const panel = ctx.window.ScoutPanel;

  ctx.document.getElementById('scoutNewDbName').value = 'JJK';
  panel.confirmCreateDb();
  assert.strictEqual(store.isPathUnloaded(dbPath), false);
  assert.strictEqual(store.isSelectedDatabase(dbPath), true);
  assert.ok(ctx.document.getElementById('scoutDbList').innerHTML.indexOf('JJK') !== -1);

  store.toggleExpandedDatabase(dbPath);
  store.setDisplayName(dbPath, 'JJK Custom');
  panel.deleteDb(dbPath, 'JJK');
  panel.executeConfirmAction();

  assert.strictEqual(store.isPathUnloaded(dbPath), false, 'Deleting a DB from disk must NOT persist it in unloadedPaths');
  assert.strictEqual(store.isSelectedDatabase(dbPath), false);
  assert.strictEqual(store.isDatabaseExpanded(dbPath), false);
  assert.strictEqual(store.get().externalPaths.length, 0);

  store.unloadPath(dbPath);
  assert.strictEqual(store.isPathUnloaded(dbPath), true);
  ctx.document.getElementById('scoutNewDbName').value = 'JJK';
  panel.confirmCreateDb();
  assert.strictEqual(store.isPathUnloaded(dbPath), false, 'confirmCreateDb must restorePath even for default-root DBs');
  assert.ok(ctx.document.getElementById('scoutDbList').innerHTML.indexOf('JJK') !== -1, 'Recreated collection must be visible in sidebar');

  ctx.window.FileSystem.openFileDialog = () => '/tmp/ref.png';
  ctx.document.getElementById('scoutSearchInput').value = 'sword fight';
  panel.pickReferenceImage();
  panel.setHybridWeight('0');
  assert.strictEqual(store.getSettings().hybridTextWeight, 0);
  panel._syncRefImgUI();
  assert.strictEqual(ctx.document.getElementById('scoutHybridSlider').value, 0, 'Hybrid slider 0 must NOT snap to 50');

  panel.setHybridWeight('100');
  assert.strictEqual(store.getSettings().hybridTextWeight, 1);
  panel._syncRefImgUI();
  assert.strictEqual(ctx.document.getElementById('scoutHybridSlider').value, 100);

  panel.setHybridWeight('not-a-number');
  assert.strictEqual(store.getSettings().hybridTextWeight, 0.5);
}

async function testScoutBusyDuringSearchAndConcurrentIndexGuard() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amverge-scout-busy-'));
  const scoutRoot = path.join(tmpDir, 'scout-root');
  const spawned = [];
  let holdDaemonSearch = null;
  let holdCliSearch = null;
  let daemonFailsTransport = false;

  const ctx = makeScoutPanelDomContext('darwin');
  ctx.window.App = {
    settings: { scoutComputeDevice: 'cuda:0', scoutIndexingQuality: 'balanced' },
    _resolveCliCandidates: () => [{ command: 'amverge', prefix: [] }]
  };
  ctx.window.FileSystem.getSceneScoutDir = () => scoutRoot;
  ctx.window.FileSystem.getAppProcessEnv = () => ({ AMVERGE_SCENE_SCOUT_DIR: scoutRoot });
  ctx.window.FileSystem.childProcess = {
    spawn(cmd, args, opts) {
      const proc = makeMockProc(3000 + spawned.length);
      const rec = { cmd, args, opts, proc };
      spawned.push(rec);
      if (args.indexOf('daemon') !== -1) {
        if (daemonFailsTransport) {
          setImmediate(() => proc.emit('error', { code: 'ENOENT', message: 'ENOENT' }));
        } else {
          proc.stdin.onWrite = (raw) => {
            const msg = JSON.parse(raw.trim());
            if (msg.action === 'shutdown') return;
            if (msg.action === 'search') {
              holdDaemonSearch = () => {
                proc.stdout.emit('data', JSON.stringify({ id: msg.id, status: 'ok', results: [], flow: null }) + '\n');
              };
            } else if (msg.action === 'status') {
              setImmediate(() => {
                proc.stdout.emit('data', JSON.stringify({
                  id: msg.id, status: 'ok', loaded: true, standby: false,
                  device: 'cuda:0', backend: 'cuda', device_name: 'RTX 4090', decode_backends: ['nvdec']
                }) + '\n');
              });
            } else if (msg.action === 'standby') {
              setImmediate(() => {
                proc.stdout.emit('data', JSON.stringify({ id: msg.id, status: 'ok', state: 'standby' }) + '\n');
              });
            }
          };
        }
      } else if (args.indexOf('search') !== -1) {
        holdCliSearch = () => {
          proc.stdout.emit('data', JSON.stringify({ results: [], flow: null }));
          proc.emit('close', 0);
        };
      }
      return proc;
    }
  };

  loadScript(ctx, 'AMVerge/js/utils/scoutStore.js');
  loadScript(ctx, 'AMVerge/js/utils/scoutHandler.js');
  loadScript(ctx, 'AMVerge/js/components/scoutPanel.js');

  const handler = ctx.window.ScoutHandler;
  const panel = ctx.window.ScoutPanel;

  let firstSearchDone = false;
  handler.search({ query: 'warmup', databases: ['/db/a.scoutdb'], device: 'cuda:0' }, () => { firstSearchDone = true; });
  assert.strictEqual(handler.isBusy(), true, 'isBusy() must be true while daemon search is pending');

  const midSearchUnloadErr = await new Promise((resolve) => handler.unloadModel((err) => resolve(err)));
  assert.ok(midSearchUnloadErr && midSearchUnloadErr.code === 'BUSY', 'unloadModel must reject with BUSY during search');

  holdDaemonSearch();
  await new Promise((r) => setTimeout(r, 25));
  assert.strictEqual(firstSearchDone, true);
  assert.strictEqual(handler.isBusy(), false);
  assert.strictEqual(handler.getDaemonState().loaded, true);

  let standbyCalls = 0;
  const origStandby = handler.standbyModel.bind(handler);
  handler.standbyModel = (cb) => {
    standbyCalls++;
    return origStandby(cb);
  };

  let secondSearchDone = false;
  holdDaemonSearch = null;
  handler.search({ query: 'mid-tab-switch', databases: ['/db/a.scoutdb'], device: 'cuda:0' }, () => { secondSearchDone = true; });
  assert.strictEqual(handler.isBusy(), true);
  panel.onDeactivate();
  assert.strictEqual(standbyCalls, 0, 'onDeactivate must NOT call standbyModel while search is in flight');

  holdDaemonSearch();
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(secondSearchDone, true);
  assert.strictEqual(handler.isBusy(), false);

  panel.onDeactivate();
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(standbyCalls, 1, 'onDeactivate should standby once search finishes');

  handler.unloadModel({ force: true });

  daemonFailsTransport = true;
  let cliSearchDone = false;
  handler.search({ query: 'cli-fallback', databases: ['/db/a.scoutdb'], device: 'cuda:0' }, () => { cliSearchDone = true; });
  await new Promise((r) => setTimeout(r, 25));
  assert.ok(holdCliSearch, 'Expected CLI search fallback process');
  assert.strictEqual(handler.isBusy(), true, 'isBusy() must be true while CLI fallback search is running');
  holdCliSearch();
  await new Promise((r) => setTimeout(r, 15));
  assert.strictEqual(cliSearchDone, true);
  assert.strictEqual(handler.isBusy(), false);

  let addCalls = 0;
  let finishFirstAdd = null;
  ctx.window.ScoutHandler.addVideo = (_params, cb) => {
    addCalls++;
    finishFirstAdd = () => cb(null, { done: true });
  };
  ctx.window.ScoutHandler.listDatabases = (cb) => cb(null, [{ path: '/db/a.scoutdb', name: 'A', schemaStatus: 'ready' }]);
  ctx.window.ScoutHandler.isBusy = () => addCalls > 0 && finishFirstAdd !== null;
  ctx.document.getElementById('scoutAddDbSelect').value = '/db/a.scoutdb';
  ctx.document.getElementById('scoutAddDetectorSelect').value = 'keyframe_detection';
  panel.openAddEpisodesModal('/db/a.scoutdb', ['/v/ep1.mp4']);
  ctx.document.getElementById('scoutAddDbSelect').value = '/db/a.scoutdb';
  panel.confirmAddEpisodes();
  assert.strictEqual(addCalls, 1);

  ctx._toasts.length = 0;
  panel.confirmAddEpisodes();
  assert.strictEqual(addCalls, 1, 'confirmAddEpisodes must block concurrent indexing');
  assert.ok(ctx._toasts.some((t) => t.type === 'error' && t.msg.indexOf('Wait for the current Scene Scout job') !== -1));

  const doneFn = finishFirstAdd;
  finishFirstAdd = null;
  doneFn();

  fs.rmSync(tmpDir, { recursive: true, force: true });
}

function testSettingsUpgradeWarningAndScoutResetState() {
  const settingsEls = {};
  function getSettingsEl(id) {
    if (!settingsEls[id]) settingsEls[id] = { checked: true, style: {} };
    return settingsEls[id];
  }
  let saveCalls = 0;
  const settingsCtx = makeBaseContext({ process: { env: {}, platform: 'darwin', pid: 888 } });
  settingsCtx.document = {
    getElementById: (id) => getSettingsEl(id),
    querySelectorAll: () => []
  };
  settingsCtx.window.App = {
    settings: { sceneScoutEnabled: true, scoutAutoUpgradeDatabases: true, scoutBackupBeforeUpgrade: true },
    saveSettings: () => { saveCalls++; }
  };
  loadScript(settingsCtx, 'AMVerge/js/components/settingsPanel.js');
  const sp = settingsCtx.window.SettingsPanel;
  sp.syncScoutSettings({ sceneScoutEnabled: true, scoutAutoUpgradeDatabases: true, scoutBackupBeforeUpgrade: true });
  assert.strictEqual(getSettingsEl('settingsScoutNoBackupWarn').style.display, 'none');
  getSettingsEl('settingsScoutBackupUpgrade').checked = false;
  sp.onScoutUpgradeSettingChange();
  assert.strictEqual(getSettingsEl('settingsScoutNoBackupWarn').style.display, '');
  assert.strictEqual(saveCalls, 1);

  const panelCtx = makeScoutPanelDomContext('darwin');
  const rootDir = '/tmp/scout-reset';
  const dbPath = path.join(rootDir, 'Show.scoutdb');
  const sampleHit = {
    database: dbPath,
    videoPath: '/tmp/ep1.mp4',
    sceneIndex: 0,
    startMs: 1000,
    endMs: 3000,
    score: 0.92,
    motion: {
      start: { subject: 'right', camera: 'pan-left', speed: 'fast' },
      end: { subject: 'still', camera: 'static', speed: 'slow' }
    }
  };
  let popoverUnloads = 0;
  let popoverBusy = false;
  panelCtx.window.App = { settings: { scoutComputeDevice: 'auto', scoutIndexingQuality: 'balanced' } };
  panelCtx.window.StorageManager = { saveSettings() {} };
  panelCtx.window.ScoutHandler = {
    getRoot: () => rootDir,
    listDatabases(cb) { cb(null, [{ path: dbPath, name: 'Show', videoCount: 1, sceneCount: 1, schemaStatus: 'ready' }]); },
    search(_params, cb) { cb(null, { results: [sampleHit], flow: null }); },
    unloadModel(cb) { popoverUnloads++; if (cb) cb(null); },
    isBusy: () => popoverBusy,
    getDaemonState: () => ({ running: false, loaded: false, standby: false, loading: false, device: 'auto', backend: null, deviceName: null, decodeBackends: [] })
  };

  loadScript(panelCtx, 'AMVerge/js/utils/scoutStore.js');
  loadScript(panelCtx, 'AMVerge/js/components/scoutPanel.js');
  const store = panelCtx.window.ScoutStore;
  const panel = panelCtx.window.ScoutPanel;

  panel.setIndexingQuality('thorough');
  assert.strictEqual(panelCtx.window.App.settings.scoutIndexingQuality, 'thorough');
  panel.setComputeDevice('cuda:0');
  assert.strictEqual(panelCtx.window.App.settings.scoutComputeDevice, 'cuda:0');
  assert.strictEqual(popoverUnloads, 1);
  popoverBusy = true;
  panel.setComputeDevice('cpu');
  assert.strictEqual(popoverUnloads, 1, 'setComputeDevice must not unload while busy');
  popoverBusy = false;

  store.setSelectedDatabases([dbPath]);
  store.setHeroDismissed(true);
  panel.refreshDatabases();

  panelCtx.window.FileSystem.openFileDialog = () => '/tmp/ref.png';
  panelCtx.document.getElementById('scoutSearchInput').value = 'rain';
  panel.pickReferenceImage();
  panel.runSearch();
  const gridHtml = panelCtx.document.getElementById('scoutResultsGrid').innerHTML;
  assert.ok(gridHtml.indexOf('Starts: moving right, fast') !== -1, 'Motion info must stay in hover tooltip title');
  assert.strictEqual(gridHtml.indexOf('scout-hit-motion'), -1, 'Card motion badge must not render');

  panel.onHitClick({}, 0, 'scoutResultsGrid');
  assert.strictEqual(panelCtx.document.getElementById('scoutSelCount').textContent, '1 selected');
  assert.strictEqual(panelCtx.document.getElementById('scoutSelectionBar').style.display, 'flex');

  panel.setFlowClip({ path: '/tmp/flow.mp4', startMs: 0, endMs: 2000 });
  panel.setDbFilter('Sho');

  store.clear();
  panel.resetState();

  assert.strictEqual(panelCtx.document.getElementById('scoutResultsGrid').innerHTML, '');
  assert.strictEqual(panelCtx.document.getElementById('scoutFlowResultsGrid').innerHTML, '');
  assert.strictEqual(panelCtx.document.getElementById('scoutSelectionBar').style.display, 'none');
  assert.strictEqual(panelCtx.document.getElementById('scoutSelCount').textContent, '0 selected');
  assert.strictEqual(panelCtx.document.getElementById('scoutRefImgBar').style.display, 'none');
  assert.strictEqual(panelCtx.document.getElementById('scoutHybridWrap').style.display, 'none');
  assert.strictEqual(panelCtx.document.getElementById('scoutSearchInput').value, '');
  assert.strictEqual(panelCtx.document.getElementById('scoutFlowQueryInput').value, '');
  assert.strictEqual(panelCtx.document.getElementById('scoutDbFilterInput').value, '');
  assert.strictEqual(panelCtx.document.getElementById('scoutFlowClipName').textContent, 'No clip selected');
  assert.strictEqual(panelCtx.document.getElementById('scoutFlowVideo').style.display, 'none');
  assert.strictEqual(panelCtx.document.getElementById('scoutFlowPlaceholder').style.display, '');
  assert.strictEqual(panelCtx.document.getElementById('scoutHeroView').style.display, '');
  assert.strictEqual(panelCtx.document.getElementById('scoutActiveView').style.display, 'none');

  panelCtx._toasts.length = 0;
  panel.runFlowSearch();
  assert.ok(panelCtx._toasts.some((t) => t.msg === 'Pick a reference clip first.'), '_flowFrom must be cleared by resetState');

  const scoutHtml = fs.readFileSync(path.join(ROOT, 'AMVerge/tabs/scout.html'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(ROOT, 'AMVerge/index.html'), 'utf8');
  const scoutCss = fs.readFileSync(path.join(ROOT, 'AMVerge/css/scout.css'), 'utf8');
  const settingsHtml = fs.readFileSync(path.join(ROOT, 'AMVerge/tabs/settings.html'), 'utf8');
  for (const gone of ['scoutMemPill', 'scoutPopStandbyBtn', 'scoutDedupWrap', 'scoutMotionFilterBtn', 'scoutMotionFilterBar', 'scoutFlowMotionBar', 'scoutDbCtxMotion', 'scoutDbCtxThumbs', 'scoutDbCtxToggleAll', '<defs>', 'icon-scout-pencil']) {
    assert.strictEqual(scoutHtml.indexOf(gone), -1, 'Removed control/markup must not remain in scout.html: ' + gone);
  }
  for (const sym of ['icon-scout-plus', 'icon-scout-eye', 'icon-scout-eye-slash', 'icon-scout-dots']) {
    assert.ok(indexHtml.indexOf('id="' + sym + '"') !== -1, 'Expected central sprite symbol in index.html: ' + sym);
  }
  for (const goneSetting of ['settingsScoutQuality', 'settingsScoutDevice', 'settingsScoutOpenFolderBtn']) {
    assert.strictEqual(settingsHtml.indexOf(goneSetting), -1, 'Duplicated Scout setting must not remain in settings.html: ' + goneSetting);
  }
  assert.ok(scoutCss.indexOf('@supports not (inset: 0)') !== -1, 'Expected AE 2020 flex-gap fallback in scout.css');
  assert.strictEqual(scoutCss.indexOf('scoutMemPulse'), -1);
  assert.strictEqual(scoutCss.indexOf('linear-gradient(145deg'), -1);
}

async function testDownloadingModelProgressAndDaemonState() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amverge-scout-dl-'));
  try {
  const scoutRoot = path.join(tmpDir, 'scout-root');
  const spawned = [];
  let onDaemonMsg = null;

  const ctx = makeScoutPanelDomContext('darwin');
  ctx.window.App = {
    settings: { scoutComputeDevice: 'cuda:0', scoutIndexingQuality: 'balanced' },
    _resolveCliCandidates: () => [{ command: 'amverge', prefix: [] }]
  };
  ctx.window.FileSystem.getSceneScoutDir = () => scoutRoot;
  ctx.window.FileSystem.getAppProcessEnv = () => ({ AMVERGE_SCENE_SCOUT_DIR: scoutRoot });
  ctx.window.FileSystem.childProcess = {
    spawn(cmd, args, opts) {
      const proc = makeMockProc(4000 + spawned.length);
      const rec = { cmd, args, opts, proc };
      spawned.push(rec);
      if (args.indexOf('daemon') !== -1) {
        proc.stdin.onWrite = (raw) => {
          const msg = JSON.parse(raw.trim());
          if (msg.action === 'shutdown') return;
          if (msg.action === 'status') {
            setImmediate(() => {
              proc.stdout.emit('data', JSON.stringify({
                id: msg.id,
                status: 'ok',
                loaded: true,
                standby: false,
                device: 'cuda:0',
                backend: 'cuda',
                device_name: 'RTX 4090',
                decode_backends: ['nvdec']
              }) + '\n');
            });
            return;
          }
          if (typeof onDaemonMsg === 'function') onDaemonMsg(rec, msg);
        };
      }
      return proc;
    }
  };

  loadScript(ctx, 'AMVerge/js/utils/scoutStore.js');
  loadScript(ctx, 'AMVerge/js/utils/scoutHandler.js');

  const handler = ctx.window.ScoutHandler;
  const stateEvents = [];
  const unsub = handler.onDaemonStateChange((st) => stateEvents.push(st));

  const searchStages = [];
  let searchProc = null;
  let searchMsgId = null;
  onDaemonMsg = (rec, msg) => {
    if (msg.action === 'search') {
      searchProc = rec.proc;
      searchMsgId = msg.id;
    }
  };

  const searchDone = new Promise((resolve, reject) => {
    handler.search({
      query: 'rain',
      databases: ['/db/a.scoutdb'],
      device: 'cuda:0',
      onProgress: (p) => searchStages.push(p)
    }, (err, res) => (err ? reject(err) : resolve(res)));
  });

  assert.ok(searchProc && searchMsgId != null);
  searchProc.stdout.emit('data', JSON.stringify({ id: searchMsgId, status: 'progress', stage: 'loading_model', done: 0, total: 100 }) + '\n');
  assert.strictEqual(handler.getDaemonState().loaded, false);
  assert.strictEqual(handler.getDaemonState().loading, true);

  searchProc.stdout.emit('data', JSON.stringify({ id: searchMsgId, status: 'progress', stage: 'downloading_model', done: 0, total: 100 }) + '\n');
  assert.strictEqual(handler.getDaemonState().loaded, false, 'downloading_model 0% must NOT flip loaded to true');
  assert.strictEqual(handler.getDaemonState().loading, true, 'downloading_model 0% must keep loading true');

  searchProc.stdout.emit('data', JSON.stringify({ id: searchMsgId, status: 'progress', stage: 'downloading_model', done: 45, total: 100 }) + '\n');
  assert.strictEqual(handler.getDaemonState().loaded, false, 'downloading_model 45% must NOT flip loaded to true');
  assert.strictEqual(handler.getDaemonState().loading, true, 'downloading_model 45% must keep loading true');

  searchProc.stdout.emit('data', JSON.stringify({ id: searchMsgId, status: 'progress', stage: 'downloading_model', done: 100, total: 100 }) + '\n');
  assert.strictEqual(handler.getDaemonState().loaded, false, 'downloading_model 100% must NOT flip loaded to true');
  assert.strictEqual(handler.getDaemonState().loading, true, 'downloading_model 100% must keep loading true');

  searchProc.stdout.emit('data', JSON.stringify({ id: searchMsgId, status: 'progress', stage: 'loading_model', done: 70, total: 100 }) + '\n');
  assert.strictEqual(handler.getDaemonState().loaded, false);
  assert.strictEqual(handler.getDaemonState().loading, true);
  assert.strictEqual(stateEvents.some((e) => e.loaded === true), false, 'loaded must NEVER emit true during model download/load');

  searchProc.stdout.emit('data', JSON.stringify({ id: searchMsgId, status: 'ok', results: [], flow: null }) + '\n');
  await searchDone;
  assert.strictEqual(handler.getDaemonState().loaded, true);
  assert.strictEqual(handler.getDaemonState().loading, false);
  assert.strictEqual(searchStages.filter((p) => p.stage === 'downloading_model').length, 3);

  handler.unloadModel({ force: true });
  stateEvents.length = 0;

  let addProc = null;
  let addMsgId = null;
  onDaemonMsg = (rec, msg) => {
    if (msg.action === 'add') {
      addProc = rec.proc;
      addMsgId = msg.id;
    }
  };
  const addDone = new Promise((resolve, reject) => {
    handler.addVideo({
      videoPath: '/v/ep1.mp4',
      database: '/db/a.scoutdb',
      device: 'cuda:0'
    }, (err, res) => (err ? reject(err) : resolve(res)));
  });

  assert.ok(addProc && addMsgId != null);
  addProc.stdout.emit('data', JSON.stringify({ id: addMsgId, status: 'progress', stage: 'downloading_model', done: 20, total: 100 }) + '\n');
  assert.strictEqual(handler.getDaemonState().loaded, false, 'First-event downloading_model must keep loaded false');
  assert.strictEqual(handler.getDaemonState().loading, true, 'First-event downloading_model must set loading true');

  addProc.stdout.emit('data', JSON.stringify({ id: addMsgId, status: 'progress', stage: 'downloading_model', done: 80, total: 100 }) + '\n');
  assert.strictEqual(handler.getDaemonState().loaded, false);
  assert.strictEqual(handler.getDaemonState().loading, true);

  addProc.stdout.emit('data', JSON.stringify({ id: addMsgId, status: 'progress', stage: 'embedding', done: 1, total: 10 }) + '\n');
  assert.strictEqual(handler.getDaemonState().loaded, true, 'embedding stage after loading must mark model loaded');
  assert.strictEqual(handler.getDaemonState().loading, false);

  addProc.stdout.emit('data', JSON.stringify({ id: addMsgId, status: 'ok', done: true, scenes: 10 }) + '\n');
  await addDone;

  handler.unloadModel({ force: true });

  let errProc = null;
  let errMsgId = null;
  onDaemonMsg = (rec, msg) => {
    if (msg.action === 'search') {
      errProc = rec.proc;
      errMsgId = msg.id;
    }
  };
  const errPromise = new Promise((resolve) => {
    handler.search({ query: 'fail', databases: ['/db/a.scoutdb'], device: 'cuda:0' }, (err) => resolve(err));
  });
  errProc.stdout.emit('data', JSON.stringify({ id: errMsgId, status: 'progress', stage: 'downloading_model', done: 30, total: 100 }) + '\n');
  assert.strictEqual(handler.getDaemonState().loaded, false);
  assert.strictEqual(handler.getDaemonState().loading, true);
  errProc.stdout.emit('data', JSON.stringify({ id: errMsgId, status: 'error', error: 'download failed' }) + '\n');
  const dlErr = await errPromise;
  assert.ok(dlErr);
  assert.strictEqual(handler.getDaemonState().loaded, false, 'Error during downloading_model must keep loaded false');
  assert.strictEqual(handler.getDaemonState().loading, false, 'Error during downloading_model must clear loading');

  unsub();
  handler.unloadModel({ force: true });

  const panelCtx = makeScoutPanelDomContext('darwin');
  const dbPath = '/tmp/scout-dl/Show.scoutdb';
  let capturedSearchProgress = null;
  let capturedAddProgress = null;
  let finishAddCb = null;

  panelCtx.window.App = { settings: { scoutComputeDevice: 'auto', scoutIndexingQuality: 'balanced' } };
  panelCtx.window.StorageManager = { saveSettings() {} };
  panelCtx.window.ScoutHandler = {
    getRoot: () => '/tmp/scout-dl',
    listDatabases(cb) { cb(null, [{ path: dbPath, name: 'Show', videoCount: 1, sceneCount: 1, schemaStatus: 'ready' }]); },
    search(params, _cb) { capturedSearchProgress = params.onProgress; },
    addVideo(params, cb) {
      capturedAddProgress = params.onProgress;
      finishAddCb = cb;
    },
    isBusy: () => false,
    getDaemonState: () => ({ running: false, loaded: false, standby: false, loading: false, device: 'auto', backend: null, deviceName: null, decodeBackends: [] })
  };

  loadScript(panelCtx, 'AMVerge/js/utils/scoutStore.js');
  loadScript(panelCtx, 'AMVerge/js/components/scoutPanel.js');

  const store = panelCtx.window.ScoutStore;
  const panel = panelCtx.window.ScoutPanel;
  store.setSelectedDatabases([dbPath]);
  store.setHeroDismissed(true);
  panel.refreshDatabases();

  panelCtx.document.getElementById('scoutSearchInput').value = 'sunset';
  panel.runSearch();
  assert.strictEqual(typeof capturedSearchProgress, 'function');

  const searchGrid = panelCtx.document.getElementById('scoutResultsGrid');
  capturedSearchProgress({ stage: 'downloading_model', done: 0, total: 100 });
  assert.ok(searchGrid.innerHTML.indexOf('Downloading AI model (~4.5 GB)...') !== -1);
  assert.strictEqual(searchGrid.innerHTML.indexOf('downloading_model'), -1);
  assert.strictEqual(searchGrid.innerHTML.indexOf('animation:none'), -1);

  capturedSearchProgress({ stage: 'downloading_model', done: 42, total: 100 });
  assert.ok(searchGrid.innerHTML.indexOf('Downloading AI model (42%)...') !== -1);
  assert.ok(searchGrid.innerHTML.indexOf('width:42%') !== -1);
  assert.ok(searchGrid.innerHTML.indexOf('animation:none') !== -1);
  assert.strictEqual(searchGrid.innerHTML.indexOf('downloading_model'), -1);

  capturedSearchProgress({ stage: 'downloading_model', done: 150, total: 100 });
  assert.ok(searchGrid.innerHTML.indexOf('Downloading AI model (100%)...') !== -1);
  assert.ok(searchGrid.innerHTML.indexOf('width:100%') !== -1);

  for (const bad of [
    { stage: 'downloading_model', done: -5, total: 100 },
    { stage: 'downloading_model', done: NaN, total: 100 },
    { stage: 'downloading_model', done: 50, total: 0 },
    { stage: 'downloading_model' }
  ]) {
    capturedSearchProgress(bad);
    assert.ok(searchGrid.innerHTML.indexOf('Downloading AI model (~4.5 GB)...') !== -1);
    assert.strictEqual(searchGrid.innerHTML.indexOf('NaN'), -1);
    assert.strictEqual(searchGrid.innerHTML.indexOf('downloading_model'), -1);
    assert.strictEqual(searchGrid.innerHTML.indexOf('animation:none'), -1);
  }

  capturedSearchProgress({ stage: 'loading_model', done: 60, total: 100 });
  assert.ok(searchGrid.innerHTML.indexOf('Loading AI model...') !== -1);
  assert.ok(searchGrid.innerHTML.indexOf('Warming up SigLIP 2 (once per session)') !== -1);
  assert.strictEqual(searchGrid.innerHTML.indexOf('animation:none'), -1);

  const liveTitle = { textContent: '' };
  const liveSub = { textContent: '' };
  const liveFill = { style: {} };
  const liveCard = {
    querySelector(sel) {
      if (sel === '.scout-loading-title') return liveTitle;
      if (sel === '.scout-loading-sub') return liveSub;
      if (sel === '.scout-loading-bar-fill') return liveFill;
      return null;
    }
  };
  const origQuerySelector = searchGrid.querySelector;
  searchGrid.querySelector = (sel) => (sel === '.scout-loading-card' ? liveCard : null);
  capturedSearchProgress({ stage: 'downloading_model', done: 67, total: 100 });
  assert.strictEqual(liveTitle.textContent, 'Downloading AI model (67%)...');
  assert.strictEqual(liveFill.style.left, '0');
  assert.strictEqual(liveFill.style.width, '67%');
  assert.strictEqual(liveFill.style.animation, 'none');
  capturedSearchProgress({ stage: 'loading_model', done: 10, total: 100 });
  assert.strictEqual(liveTitle.textContent, 'Loading AI model...');
  assert.strictEqual(liveFill.style.left, '');
  assert.strictEqual(liveFill.style.width, '');
  assert.strictEqual(liveFill.style.animation, '');
  searchGrid.querySelector = origQuerySelector;

  capturedSearchProgress = null;
  panel.setFlowClip({ path: '/tmp/ref.mp4', startMs: 0, endMs: 2000 });
  assert.strictEqual(typeof capturedSearchProgress, 'function');

  const flowGrid = panelCtx.document.getElementById('scoutFlowResultsGrid');
  capturedSearchProgress({ stage: 'downloading_model', done: 0, total: 100 });
  assert.ok(flowGrid.innerHTML.indexOf('Downloading AI model (~4.5 GB)...') !== -1);
  assert.strictEqual(flowGrid.innerHTML.indexOf('downloading_model'), -1);

  capturedSearchProgress({ stage: 'downloading_model', done: 63, total: 100 });
  assert.ok(flowGrid.innerHTML.indexOf('Downloading AI model (63%)...') !== -1);
  assert.ok(flowGrid.innerHTML.indexOf('width:63%') !== -1);
  assert.strictEqual(flowGrid.innerHTML.indexOf('downloading_model'), -1);

  capturedSearchProgress({ stage: 'downloading_model', done: NaN, total: NaN });
  assert.ok(flowGrid.innerHTML.indexOf('Downloading AI model (~4.5 GB)...') !== -1);
  assert.strictEqual(flowGrid.innerHTML.indexOf('NaN'), -1);

  capturedSearchProgress({ stage: 'loading_model', done: 50, total: 100 });
  assert.ok(flowGrid.innerHTML.indexOf('Loading AI model...') !== -1);
  assert.strictEqual(flowGrid.innerHTML.indexOf('animation:none'), -1);

  panelCtx.document.getElementById('scoutAddDbSelect').value = dbPath;
  panelCtx.document.getElementById('scoutAddDetectorSelect').value = 'keyframe_detection';
  panel.openAddEpisodesModal(dbPath, ['/v/ep1.mp4']);
  panelCtx.document.getElementById('scoutAddDbSelect').value = dbPath;
  panel.confirmAddEpisodes();
  assert.strictEqual(typeof capturedAddProgress, 'function');

  const progLabel = panelCtx.document.getElementById('scoutProgressLabel');
  const progPct = panelCtx.document.getElementById('scoutProgressPct');
  const progFill = panelCtx.document.getElementById('scoutProgressFill');

  capturedAddProgress({ stage: 'downloading_model', done: 0, total: 100 });
  assert.strictEqual(progLabel.textContent, 'Downloading AI model (~4.5 GB)...');
  assert.strictEqual(progLabel.textContent.indexOf('downloading_model'), -1);
  assert.strictEqual(progPct.textContent, '0%');
  assert.strictEqual(progFill.style.width, '0%');

  capturedAddProgress({ stage: 'downloading_model', done: 58, total: 100 });
  assert.strictEqual(progLabel.textContent, 'Downloading AI model (58%)...');
  assert.strictEqual(progLabel.textContent.indexOf('downloading_model'), -1);
  assert.strictEqual(progPct.textContent, '58%');
  assert.strictEqual(progFill.style.width, '58%');

  capturedAddProgress({ stage: 'downloading_model', done: 200, total: 100 });
  assert.strictEqual(progLabel.textContent, 'Downloading AI model (100%)...');
  assert.strictEqual(progPct.textContent, '100%');
  assert.strictEqual(progFill.style.width, '100%');

  for (const bad of [
    { stage: 'downloading_model', done: -10, total: 100 },
    { stage: 'downloading_model', done: NaN, total: 100 },
    { stage: 'downloading_model', done: 50, total: 0 },
    { stage: 'downloading_model' }
  ]) {
    capturedAddProgress(bad);
    assert.strictEqual(progLabel.textContent, 'Downloading AI model (~4.5 GB)...');
    assert.strictEqual(progLabel.textContent.indexOf('downloading_model'), -1);
    assert.strictEqual(progPct.textContent, '0%');
    assert.strictEqual(progFill.style.width, '0%');
  }

  capturedAddProgress({ stage: 'loading_model', done: 40, total: 100 });
  assert.strictEqual(progLabel.textContent, 'Loading AI model...');
  assert.strictEqual(progLabel.textContent.indexOf('loading_model'), -1);
  assert.strictEqual(progPct.textContent, '40%');
  assert.strictEqual(progFill.style.width, '40%');

  capturedAddProgress({ stage: 'embedding', done: 3, total: 10 });
  assert.strictEqual(progLabel.textContent, '[1/1] ep1.mp4 - embedding');
  assert.strictEqual(progPct.textContent, '30%');
  assert.strictEqual(progFill.style.width, '30%');

  finishAddCb(null, { done: true });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const tests = [
  testNodeSyntaxCheckAllJs,
  testStrictEs5AndNoComments,
  testFileSystemFixes,
  testScoutStorePathNormalization,
  testScoutStoreParitySettingsAndHelpers,
  testScoutHandlerMockedDaemonAndCli,
  testScoutHandlerParityApi,
  testHostJsxExtendScript,
  testMainFactoryResetAndAiInstallModal,
  testMainSaveSettingsScoutParity,
  testScoutPanelDeleteRecreateAndHybridZero,
  testScoutBusyDuringSearchAndConcurrentIndexGuard,
  testSettingsUpgradeWarningAndScoutResetState,
  testDownloadingModelProgressAndDaemonState
];

let totalPassed = 0;
let finishedAll = false;

process.on('beforeExit', () => {
  if (!finishedAll && !process.exitCode) {
    console.error('FAIL: Event loop drained before all tests completed (' + totalPassed + '/' + tests.length + ')');
    process.exitCode = 1;
  }
});

(async () => {
  for (const fn of tests) {
    await fn();
    totalPassed++;
    process.stdout.write('PASS ' + fn.name + '\n');
  }
  finishedAll = true;
  process.stdout.write('TOTAL PASS: ' + totalPassed + '/' + tests.length + '\n');
})().catch((err) => {
  console.error('FAIL:', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
