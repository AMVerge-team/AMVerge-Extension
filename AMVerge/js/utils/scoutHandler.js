(function () {
  var _daemon = null;
  var _activeProc = null;
  var _activeOp = null;
  var _activeCliSearches = [];
  var _daemonSkipCount = 0;
  var _tmpSeq = 0;

  function _makeIdleDaemonState() {
    return {
      running: false,
      loaded: false,
      standby: false,
      loading: false,
      device: 'auto',
      backend: null,
      deviceName: null,
      decodeBackends: []
    };
  }

  var _daemonState = _makeIdleDaemonState();
  var _daemonListeners = [];

  function _cloneDaemonState(st) {
    var s = st || _daemonState;
    return {
      running: !!s.running,
      loaded: !!s.loaded,
      standby: !!s.standby,
      loading: !!s.loading,
      device: s.device || 'auto',
      backend: s.backend || null,
      deviceName: s.deviceName || null,
      decodeBackends: Array.isArray(s.decodeBackends) ? s.decodeBackends.slice() : []
    };
  }

  function _sameStringList(a, b) {
    var la = Array.isArray(a) ? a : [];
    var lb = Array.isArray(b) ? b : [];
    if (la.length !== lb.length) return false;
    for (var i = 0; i < la.length; i++) {
      if (la[i] !== lb[i]) return false;
    }
    return true;
  }

  function _sameDaemonState(a, b) {
    return a.running === b.running &&
      a.loaded === b.loaded &&
      a.standby === b.standby &&
      a.loading === b.loading &&
      a.device === b.device &&
      a.backend === b.backend &&
      a.deviceName === b.deviceName &&
      _sameStringList(a.decodeBackends, b.decodeBackends);
  }

  function _emitDaemonState(patch) {
    var prev = _cloneDaemonState(_daemonState);
    if (patch && typeof patch === 'object') {
      if (patch.hasOwnProperty('running')) _daemonState.running = !!patch.running;
      if (patch.hasOwnProperty('loaded')) _daemonState.loaded = !!patch.loaded;
      if (patch.hasOwnProperty('standby')) _daemonState.standby = !!patch.standby;
      if (patch.hasOwnProperty('loading')) _daemonState.loading = !!patch.loading;
      if (patch.hasOwnProperty('device')) _daemonState.device = patch.device || 'auto';
      if (patch.hasOwnProperty('backend')) _daemonState.backend = patch.backend != null ? patch.backend : null;
      if (patch.hasOwnProperty('deviceName')) _daemonState.deviceName = patch.deviceName != null ? patch.deviceName : null;
      if (patch.hasOwnProperty('decodeBackends')) {
        _daemonState.decodeBackends = Array.isArray(patch.decodeBackends) ? patch.decodeBackends.slice() : [];
      }
    }
    if (_sameDaemonState(prev, _daemonState)) return;
    var snap = _cloneDaemonState(_daemonState);
    var list = _daemonListeners.slice();
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](_cloneDaemonState(snap));
      } catch (e) {
        _log('warn', 'Daemon state listener error: ' + (e && e.message ? e.message : e));
      }
    }
  }

  function _isDaemonRunning() {
    return !!(_daemon && _daemon.proc && !_daemon.exited && !_daemon.proc._scoutExited);
  }

  function _hasPendingModelAction() {
    if (!_daemon || !_daemon.pending) return false;
    var keys = Object.keys(_daemon.pending);
    for (var i = 0; i < keys.length; i++) {
      var req = _daemon.pending[keys[i]];
      if (req && req.isModelAction) return true;
    }
    return false;
  }

  function _removeCliSearch(proc) {
    if (!proc) return;
    var idx = _activeCliSearches.indexOf(proc);
    if (idx !== -1) _activeCliSearches.splice(idx, 1);
  }

  function _cancelCliSearches(sync) {
    if (!_activeCliSearches.length) return;
    var list = _activeCliSearches.slice();
    _activeCliSearches = [];
    for (var i = 0; i < list.length; i++) {
      list[i]._scoutCanceled = true;
      _killProcTree(list[i], !!sync);
    }
  }

  function _isBusy() {
    return !!(_activeOp || _activeProc || _activeCliSearches.length > 0 || _hasPendingModelAction());
  }

  function _scheduleStatusRefresh(state) {
    if (!state || state.statusFetched || state.statusTimer) return;
    state.statusTimer = setTimeout(function () {
      state.statusTimer = null;
      if (_daemon !== state || state.exited || state.statusFetched) return;
      state.statusFetched = true;
      if (window.ScoutHandler && typeof window.ScoutHandler.daemonStatus === 'function') {
        window.ScoutHandler.daemonStatus();
      }
    }, 0);
    if (state.statusTimer && state.statusTimer.unref) state.statusTimer.unref();
  }

  var _thumbCache = {};
  var _thumbCacheKeys = [];
  var _THUMB_CACHE_MAX = 300;
  var _thumbQueue = [];
  var _thumbActive = 0;
  var _THUMB_CONCURRENCY = 2;

  var DEFAULT_CLI_TIMEOUT_MS = 60000;
  var DEFAULT_SEARCH_TIMEOUT_MS = 180000;
  var DEFAULT_INDEX_TIMEOUT_MS = 600000;
  var THUMB_TIMEOUT_MS = 15000;
  var FFPROBE_TIMEOUT_MS = 15000;
  var PACK_CHECK_TIMEOUT_MS = 15000;
  var FALLBACK_SINGLE_SCENE_MS = 60000;

  function _log(level, msg) {
    if (typeof dbg === 'function') {
      dbg(level || 'debug', 'Scout', msg);
    }
  }

  function _makeError(message, code, extra) {
    var err = new Error(message || 'Scene Scout error');
    err.code = code || 'CLI_ERROR';
    if (extra) {
      for (var k in extra) {
        if (extra.hasOwnProperty(k)) err[k] = extra[k];
      }
    }
    return err;
  }

  function _isWindows() {
    if (window.FileSystem && typeof window.FileSystem.isWindows === 'function') {
      return window.FileSystem.isWindows();
    }
    return typeof process !== 'undefined' && process.platform === 'win32';
  }

  function _getCliCandidates() {
    var list = [];
    if (window.App && typeof window.App._resolveCliCandidates === 'function') {
      var raw = window.App._resolveCliCandidates();
      if (Array.isArray(raw)) {
        for (var i = 0; i < raw.length; i++) {
          if (raw[i] && raw[i].command) {
            list.push({
              command: raw[i].command,
              prefix: raw[i].prefix || raw[i].argsPrefix || []
            });
          }
        }
      }
    } else if (window.App && typeof window.App._resolveCli === 'function') {
      var single = window.App._resolveCli();
      if (single && single.command) {
        list.push({
          command: single.command,
          prefix: single.prefix || single.argsPrefix || []
        });
      }
    }
    if (!list.length) {
      list.push({ command: 'amverge', prefix: [] });
      list.push({ command: 'python', prefix: ['-m', 'amverge'] });
    }
    return list;
  }

  function _getRoot() {
    if (window.FileSystem && typeof window.FileSystem.getSceneScoutDir === 'function') {
      return window.FileSystem.getSceneScoutDir();
    }
    return '';
  }

  function _copyEnv(src) {
    var out = {};
    if (!src) return out;
    for (var k in src) {
      if (src.hasOwnProperty(k)) out[k] = src[k];
    }
    return out;
  }

  function _buildEnv(device) {
    var env = window.FileSystem && typeof window.FileSystem.getAppProcessEnv === 'function'
      ? window.FileSystem.getAppProcessEnv()
      : _copyEnv(typeof process !== 'undefined' ? process.env : {});
    delete env.PYTHONHOME;
    env.AMVERGE_CALLER_APP = 'amverge-extension';
    if (device && device !== 'auto') {
      env.AMVERGE_AI_DEVICE = device;
    } else {
      delete env.AMVERGE_AI_DEVICE;
    }
    return env;
  }

  function _trackProcExit(proc) {
    if (!proc) return;
    proc._scoutExited = false;
    proc.on('exit', function () { proc._scoutExited = true; });
    proc.on('close', function () { proc._scoutExited = true; });
  }

  function _killProcTree(proc, sync) {
    if (!proc || !proc.pid || proc._scoutExited) return;
    var cp = window.FileSystem && window.FileSystem.childProcess;
    try {
      if (_isWindows()) {
        if (!cp) return;
        if (sync && typeof cp.execFileSync === 'function') {
          cp.execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
            timeout: 2000,
            windowsHide: true
          });
        } else if (typeof cp.spawn === 'function') {
          var k = cp.spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore'
          });
          if (k && typeof k.on === 'function') k.on('error', function () {});
        }
      } else {
        var sig = sync ? 'SIGKILL' : 'SIGTERM';
        if (proc._scoutDetached && typeof process !== 'undefined' && typeof process.kill === 'function') {
          try {
            process.kill(-proc.pid, sig);
            return;
          } catch (eGrp) {}
        }
        if (typeof proc.kill === 'function') {
          proc.kill(sig);
        } else if (typeof process !== 'undefined' && typeof process.kill === 'function') {
          process.kill(proc.pid, sig);
        }
      }
    } catch (e) {
      _log('warn', 'Failed to kill process tree: ' + (e && e.message ? e.message : e));
    }
  }

  function _asciiJson(obj) {
    return JSON.stringify(obj).replace(/[\u0080-\uffff]/g, function (ch) {
      return '\\u' + ('0000' + ch.charCodeAt(0).toString(16)).slice(-4);
    });
  }

  function _parseJsonLoose(text) {
    var trimmed = (text || '').trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed);
    } catch (e) {
      var lines = trimmed.split(/\r?\n/);
      for (var i = lines.length - 1; i >= 0; i--) {
        var line = lines[i].trim();
        if (line.charAt(0) === '{') {
          try { return JSON.parse(line); } catch (e2) {}
        }
      }
      return null;
    }
  }

  function _isEnoent(err) {
    if (!err) return false;
    return err.code === 'ENOENT' || String(err.message || '').indexOf('ENOENT') !== -1;
  }

  function _createTextCollector() {
    var chunks = [];
    var hasBuf = false;
    return {
      push: function (chunk) {
        if (chunk == null) return;
        if (typeof Buffer !== 'undefined' && Buffer.isBuffer(chunk)) {
          hasBuf = true;
          chunks.push(chunk);
        } else {
          chunks.push(String(chunk));
        }
      },
      text: function () {
        if (!chunks.length) return '';
        if (!hasBuf) return chunks.join('');
        var out = '';
        var bufRun = [];
        for (var i = 0; i < chunks.length; i++) {
          if (typeof Buffer !== 'undefined' && Buffer.isBuffer(chunks[i])) {
            bufRun.push(chunks[i]);
          } else {
            if (bufRun.length) {
              out += Buffer.concat(bufRun).toString('utf8');
              bufRun = [];
            }
            out += chunks[i];
          }
        }
        if (bufRun.length) out += Buffer.concat(bufRun).toString('utf8');
        return out;
      }
    };
  }

  function _createLineReader(onLine) {
    var rawBuf = null;
    var strBuf = '';

    function feedString(s) {
      strBuf += s;
      var idx;
      while ((idx = strBuf.indexOf('\n')) !== -1) {
        onLine(strBuf.slice(0, idx));
        strBuf = strBuf.slice(idx + 1);
      }
    }

    return {
      push: function (chunk) {
        if (chunk == null) return;
        if (typeof Buffer !== 'undefined' && Buffer.isBuffer(chunk)) {
          rawBuf = rawBuf ? Buffer.concat([rawBuf, chunk]) : chunk;
          var start = 0;
          for (var i = 0; i < rawBuf.length; i++) {
            if (rawBuf[i] === 10) {
              var line = rawBuf.slice(start, i).toString('utf8');
              if (strBuf) {
                line = strBuf + line;
                strBuf = '';
              }
              onLine(line);
              start = i + 1;
            }
          }
          rawBuf = start > 0 ? rawBuf.slice(start) : rawBuf;
        } else {
          if (rawBuf && rawBuf.length > 0) {
            strBuf += rawBuf.toString('utf8');
            rawBuf = null;
          }
          feedString(String(chunk));
        }
      },
      flush: function () {
        var rest = strBuf;
        strBuf = '';
        if (rawBuf && rawBuf.length > 0) {
          rest += rawBuf.toString('utf8');
          rawBuf = null;
        }
        if (rest) onLine(rest);
      }
    };
  }

  function _isDir(p) {
    try {
      var st = window.FileSystem && window.FileSystem.fs && window.FileSystem.fs.statSync(p);
      return !!(st && st.isDirectory());
    } catch (e) {
      return false;
    }
  }

  function _sitePackagesRoots(pythonPath) {
    var fs = window.FileSystem;
    if (!fs || !fs.fs || !fs.path || !pythonPath) return [];
    var bin = fs.path.dirname(pythonPath);
    var env = fs.path.dirname(bin);
    var roots = [];
    var winRoot = fs.path.join(env, 'Lib', 'site-packages');
    if (_isDir(winRoot)) roots.push(winRoot);
    var lib = fs.path.join(env, 'lib');
    try {
      var names = fs.fs.readdirSync(lib);
      for (var i = 0; i < names.length; i++) {
        if (names[i].indexOf('python') !== 0) continue;
        var cand = fs.path.join(lib, names[i], 'site-packages');
        if (_isDir(cand)) roots.push(cand);
      }
    } catch (e) {}
    return roots;
  }

  function _modulesPresentOnDisk(pythonPath, mods) {
    var fs = window.FileSystem;
    if (!fs || !fs.fs || !fs.path || !pythonPath || !fs.fileExists || !fs.fileExists(pythonPath)) {
      return false;
    }
    var roots = _sitePackagesRoots(pythonPath);
    if (!roots.length) return false;
    for (var i = 0; i < mods.length; i++) {
      var found = false;
      for (var j = 0; j < roots.length && !found; j++) {
        var base = fs.path.join(roots[j], mods[i]);
        if (_isDir(base) || fs.fileExists(base + '.py')) found = true;
      }
      if (!found) return false;
    }
    return true;
  }

  function _resolvePythonExe() {
    if (window.App && typeof window.App._resolvePython === 'function') {
      var p = window.App._resolvePython();
      if (p) return p;
    }
    if (window.AmvergeRuntime && typeof window.AmvergeRuntime.pythonIn === 'function' && typeof window.AmvergeRuntime.runtimeDir === 'function') {
      var rPy = window.AmvergeRuntime.pythonIn(window.AmvergeRuntime.runtimeDir());
      if (rPy) return rPy;
    }
    return 'python';
  }

  function _runCliJson(subArgs, opts, cb) {
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    opts = opts || {};
    var done = typeof cb === 'function' ? cb : function () {};

    var cp = window.FileSystem && window.FileSystem.childProcess;
    if (!cp || typeof cp.spawn !== 'function') {
      return done(_makeError('Node child_process is unavailable.', 'TRANSPORT'));
    }

    var candidates = _getCliCandidates();
    if (!candidates.length) {
      return done(_makeError('AMVerge CLI not found. Check Python / CLI setup in Settings.', 'TRANSPORT'));
    }

    var env = _buildEnv(opts.device);
    var timeoutMs = opts.timeoutMs != null ? opts.timeoutMs : DEFAULT_CLI_TIMEOUT_MS;
    var trackActive = !!opts.trackActive;
    var trackSearch = !!opts.trackSearch;

    function tryCandidate(idx) {
      var cli = candidates[idx];
      var args = cli.prefix.concat(subArgs);
      var spawnOpts = { windowsHide: true, env: env };
      if (!_isWindows()) spawnOpts.detached = true;

      var proc;
      try {
        proc = cp.spawn(cli.command, args, spawnOpts);
      } catch (e) {
        if (_isEnoent(e) && idx + 1 < candidates.length) {
          return tryCandidate(idx + 1);
        }
        return done(_makeError(e && e.message ? e.message : String(e), 'TRANSPORT'));
      }

      _trackProcExit(proc);
      if (spawnOpts.detached) proc._scoutDetached = true;
      if (trackActive) {
        _activeProc = proc;
      }
      if (trackSearch) {
        _activeCliSearches.push(proc);
      }

      var settled = false;
      var timer = null;
      var stdoutCol = _createTextCollector();
      var stderrCol = _createTextCollector();

      function clearTimer() {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      }

      function finish(err, res) {
        if (settled) return;
        settled = true;
        clearTimer();
        if (trackActive && _activeProc === proc) _activeProc = null;
        if (trackSearch) _removeCliSearch(proc);
        done(err, res);
      }

      if (timeoutMs > 0) {
        timer = setTimeout(function () {
          _killProcTree(proc, false);
          finish(_makeError('Scene Scout CLI timed out', 'TIMEOUT'));
        }, timeoutMs);
        if (timer && timer.unref) timer.unref();
      }

      if (proc.stdout) {
        proc.stdout.on('data', function (chunk) {
          stdoutCol.push(chunk);
        });
      }
      if (proc.stderr) {
        proc.stderr.on('data', function (chunk) {
          stderrCol.push(chunk);
          if (opts.onStderr) {
            opts.onStderr(typeof Buffer !== 'undefined' && Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
          }
        });
      }

      proc.on('error', function (err) {
        if (settled) return;
        clearTimer();
        if (trackActive && _activeProc === proc) _activeProc = null;
        if (trackSearch) _removeCliSearch(proc);
        if (_isEnoent(err) && idx + 1 < candidates.length) {
          settled = true;
          return tryCandidate(idx + 1);
        }
        finish(_makeError(err && err.message ? err.message : String(err), 'TRANSPORT'));
      });

      proc.on('close', function (code) {
        if (settled) return;
        if (proc._scoutCanceled) {
          return finish(_makeError('Canceled.', 'CANCELED'));
        }
        var stdout = stdoutCol.text();
        var stderr = stderrCol.text();
        var parsed = _parseJsonLoose(stdout);
        if (parsed && (parsed.error || code !== 0)) {
          var extra = { info: parsed };
          if (parsed.schemaStatus) extra.schemaStatus = parsed.schemaStatus;
          if (parsed.path) extra.path = parsed.path;
          var errMsg = parsed.error || (stderr || stdout || ('CLI exited with code ' + code)).trim();
          return finish(_makeError(errMsg, 'CLI_ERROR', extra));
        }
        if (code !== 0) {
          return finish(_makeError((stderr || stdout || ('CLI exited with code ' + code)).trim(), 'CLI_ERROR'));
        }
        finish(null, parsed || {});
      });
    }

    tryCandidate(0);
  }

  function _runCliJsonl(subArgs, opts, cb) {
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    opts = opts || {};
    var done = typeof cb === 'function' ? cb : function () {};

    var cp = window.FileSystem && window.FileSystem.childProcess;
    if (!cp || typeof cp.spawn !== 'function') {
      return done(_makeError('Node child_process is unavailable.', 'TRANSPORT'));
    }

    var candidates = _getCliCandidates();
    if (!candidates.length) {
      return done(_makeError('AMVerge CLI not found. Check Python / CLI setup in Settings.', 'TRANSPORT'));
    }

    var env = _buildEnv(opts.device);
    var timeoutMs = opts.timeoutMs != null ? opts.timeoutMs : DEFAULT_INDEX_TIMEOUT_MS;
    var trackActive = opts.trackActive === true;

    function tryCandidate(idx) {
      var cli = candidates[idx];
      var args = cli.prefix.concat(subArgs);
      var spawnOpts = { windowsHide: true, env: env };
      if (!_isWindows()) spawnOpts.detached = true;

      var proc;
      try {
        proc = cp.spawn(cli.command, args, spawnOpts);
      } catch (e) {
        if (_isEnoent(e) && idx + 1 < candidates.length) {
          return tryCandidate(idx + 1);
        }
        return done(_makeError(e && e.message ? e.message : String(e), 'TRANSPORT'));
      }

      _trackProcExit(proc);
      if (spawnOpts.detached) proc._scoutDetached = true;
      if (trackActive) {
        _activeProc = proc;
      }

      var settled = false;
      var timer = null;
      var stderrLines = [];
      var lastDone = null;
      var lastErr = null;
      var lastErrObj = null;

      function resetTimer() {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (timeoutMs > 0 && !settled) {
          timer = setTimeout(function () {
            _killProcTree(proc, false);
            finish(_makeError('Scene Scout CLI timed out', 'TIMEOUT'));
          }, timeoutMs);
          if (timer && timer.unref) timer.unref();
        }
      }

      function finish(err, res) {
        if (settled) return;
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (trackActive && _activeProc === proc) _activeProc = null;
        done(err, res);
      }

      resetTimer();

      var stdoutReader = _createLineReader(function (line) {
        var t = line.trim();
        if (!t || t.charAt(0) !== '{') return;
        try {
          var obj = JSON.parse(t);
          if (obj.error) {
            lastErr = obj.error;
            lastErrObj = obj;
          } else if (obj.done === true) {
            lastDone = obj;
          } else if (obj.stage && opts.onProgress) {
            opts.onProgress({
              stage: obj.stage,
              done: obj.done || 0,
              total: obj.total || 0,
              video: opts.video || ''
            });
          }
        } catch (e) {}
      });

      var stderrReader = _createLineReader(function (line) {
        var t = line.trim();
        if (t) {
          stderrLines.push(t);
          if (stderrLines.length > 40) stderrLines.shift();
        }
        if (opts.onProgress) {
          var m = t.match(/^PROGRESS\|(\d+(?:\.\d+)?)\|/);
          if (m) {
            opts.onProgress({
              stage: 'detecting',
              done: Math.round(parseFloat(m[1])),
              total: 100,
              video: opts.video || ''
            });
          }
        }
      });

      if (proc.stdout) {
        proc.stdout.on('data', function (chunk) {
          resetTimer();
          stdoutReader.push(chunk);
        });
      }

      if (proc.stderr) {
        proc.stderr.on('data', function (chunk) {
          resetTimer();
          stderrReader.push(chunk);
        });
      }

      proc.on('error', function (err) {
        if (settled) return;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (trackActive && _activeProc === proc) _activeProc = null;
        if (_isEnoent(err) && idx + 1 < candidates.length) {
          settled = true;
          return tryCandidate(idx + 1);
        }
        finish(_makeError(err && err.message ? err.message : String(err), 'TRANSPORT'));
      });

      proc.on('close', function (code) {
        if (settled) return;
        stdoutReader.flush();
        stderrReader.flush();
        if (proc._scoutCanceled || (opts.op && opts.op.canceled)) {
          return finish(_makeError('Canceled.', 'CANCELED'));
        }
        if (lastErr) {
          var extra = lastErrObj ? { info: lastErrObj } : null;
          if (lastErrObj && lastErrObj.schemaStatus) extra.schemaStatus = lastErrObj.schemaStatus;
          return finish(_makeError(lastErr, 'CLI_ERROR', extra));
        }
        if (code !== 0) {
          var msg = stderrLines.length ? stderrLines.join('\n') : ('CLI exited with code ' + code);
          return finish(_makeError(msg, 'CLI_ERROR'));
        }
        finish(null, lastDone || { done: true });
      });
    }

    tryCandidate(0);
  }

  function _clearPendingTimer(req) {
    if (req && req.timer) {
      clearTimeout(req.timer);
      req.timer = null;
    }
  }

  function _teardownDaemon(reason, immediate, errCode, sync) {
    if (!_daemon) return;
    var d = _daemon;
    _daemon = null;
    if (d.statusTimer) {
      clearTimeout(d.statusTimer);
      d.statusTimer = null;
    }
    var code = errCode || 'TRANSPORT';
    var baseReason = reason || 'Daemon stopped';
    var tail = (d.errTail || '').trim();
    var msg = (code === 'TRANSPORT' && tail)
      ? (baseReason + ' | ' + tail.slice(-300))
      : baseReason;

    try {
      if (d.proc && d.proc.stdin && !d.proc.stdin.destroyed) {
        try { d.proc.stdin.write(_asciiJson({ action: 'shutdown' }) + '\n'); } catch (eW) {}
        try { d.proc.stdin.end(); } catch (eE) {}
      }
    } catch (e) {
      _log('warn', 'Daemon shutdown write failed: ' + (e && e.message ? e.message : e));
    }

    if (d.killTimer) {
      clearTimeout(d.killTimer);
      d.killTimer = null;
    }

    if (immediate) {
      _killProcTree(d.proc, !!sync);
    } else if (d.proc && !d.exited && !d.proc._scoutExited) {
      d.killTimer = setTimeout(function () {
        d.killTimer = null;
        if (d.proc && !d.exited && !d.proc._scoutExited) {
          _killProcTree(d.proc, false);
        }
      }, 2000);
      if (d.killTimer && d.killTimer.unref) d.killTimer.unref();
    }

    _emitDaemonState(_makeIdleDaemonState());

    var keys = Object.keys(d.pending);
    for (var i = 0; i < keys.length; i++) {
      var p = d.pending[keys[i]];
      if (p) {
        _clearPendingTimer(p);
        if (typeof p.cb === 'function') {
          p.cb(_makeError(msg, code));
        }
      }
    }
    d.pending = {};
  }

  function _ensureDaemon(device) {
    var root = _getRoot();
    var dev = device || 'auto';
    if (_daemon && _daemon.proc && !_daemon.exited && !_daemon.proc._scoutExited && _daemon.root === root && _daemon.device === dev) {
      return _daemon;
    }
    if (_daemon) {
      _teardownDaemon('Daemon config changed', false, 'TRANSPORT', false);
    }

    var cp = window.FileSystem && window.FileSystem.childProcess;
    if (!cp || typeof cp.spawn !== 'function') return null;

    var candidates = _getCliCandidates();
    if (!candidates.length) return null;
    var candIdx = _daemonSkipCount % candidates.length;
    var cli = candidates[candIdx];

    var args = cli.prefix.concat(['scout', 'daemon', '--idle-seconds', '300']);
    if (root) args.push('--root', root);
    if (dev && dev !== 'auto') args.push('--device', dev);

    var spawnOpts = { windowsHide: true, env: _buildEnv(dev) };
    if (!_isWindows()) spawnOpts.detached = true;

    var proc;
    try {
      proc = cp.spawn(cli.command, args, spawnOpts);
    } catch (e) {
      if (_isEnoent(e) && candidates.length > 1) _daemonSkipCount++;
      _log('warn', 'Failed to spawn daemon: ' + (e && e.message ? e.message : e));
      return null;
    }

    _trackProcExit(proc);
    if (spawnOpts.detached) proc._scoutDetached = true;

    var state = {
      proc: proc,
      root: root,
      device: dev,
      nextId: 1,
      pending: {},
      errTail: '',
      exited: false,
      killTimer: null,
      statusFetched: false,
      statusTimer: null
    };

    function markExited() {
      state.exited = true;
      if (state.killTimer) {
        clearTimeout(state.killTimer);
        state.killTimer = null;
      }
      if (state.statusTimer) {
        clearTimeout(state.statusTimer);
        state.statusTimer = null;
      }
    }

    if (proc.stdin) {
      proc.stdin.on('error', function (err) {
        _log('warn', 'Daemon stdin error: ' + (err && err.message ? err.message : err));
        if (_daemon === state) _teardownDaemon('Daemon stdin closed', true, 'TRANSPORT', false);
      });
    }

    var stdoutReader = _createLineReader(function (rawLine) {
      var line = rawLine.trim();
      if (!line || line.charAt(0) !== '{') return;
      try {
        var msg = JSON.parse(line);
        var req = msg.id != null ? state.pending[msg.id] : null;
        if (!req) return;
        if (msg.status === 'progress') {
          if (typeof req.resetTimer === 'function') req.resetTimer();
          if (_daemon === state) {
            if (msg.stage === 'loading_model' || msg.stage === 'downloading_model') {
              _emitDaemonState({ running: true, loaded: false, standby: false, loading: true, device: state.device });
            } else if (req.isModelAction && _daemonState.loading) {
              _emitDaemonState({
                running: true,
                loaded: true,
                standby: false,
                loading: false,
                device: state.device
              });
            }
          }
          if (req.onProgress) {
            req.onProgress({
              stage: msg.stage || 'embedding',
              done: msg.done || 0,
              total: msg.total || 0,
              video: req.video || ''
            });
          }
        } else if (msg.status === 'ok') {
          delete state.pending[msg.id];
          _clearPendingTimer(req);
          if (_daemon === state && req.isModelAction) {
            _emitDaemonState({
              running: true,
              loaded: true,
              standby: false,
              loading: false,
              device: state.device
            });
            if (!state.statusFetched) {
              _scheduleStatusRefresh(state);
            }
          }
          req.cb(null, msg);
        } else if (msg.status === 'error') {
          delete state.pending[msg.id];
          _clearPendingTimer(req);
          if (_daemon === state && _daemonState.loading) {
            _emitDaemonState({ loading: false });
          }
          var extra = { info: msg };
          if (msg.schemaStatus) extra.schemaStatus = msg.schemaStatus;
          req.cb(_makeError(msg.error || 'Scene Scout daemon error', 'CLI_ERROR', extra));
        }
      } catch (e) {
        _log('warn', 'Daemon JSON parse error: ' + (e && e.message ? e.message : e));
      }
    });

    var stderrReader = _createLineReader(function (rawLine) {
      var line = rawLine.trim();
      if (line) {
        state.errTail = (state.errTail + line + '\n').slice(-3000);
      }
      var m = line.match(/^PROGRESS\|(\d+(?:\.\d+)?)\|/);
      if (m) {
        var pct = Math.round(parseFloat(m[1]));
        var pKeys = Object.keys(state.pending);
        var targetReq = null;
        var lowestId = Infinity;
        for (var j = 0; j < pKeys.length; j++) {
          var rid = Number(pKeys[j]);
          var r = state.pending[pKeys[j]];
          if (r && r.isIndexing && rid < lowestId) {
            lowestId = rid;
            targetReq = r;
          }
        }
        if (targetReq) {
          if (typeof targetReq.resetTimer === 'function') targetReq.resetTimer();
          if (targetReq.onProgress) {
            targetReq.onProgress({
              stage: 'detecting',
              done: pct,
              total: 100,
              video: targetReq.video || ''
            });
          }
        }
      }
    });

    if (proc.stdout) {
      proc.stdout.on('data', function (chunk) {
        stdoutReader.push(chunk);
      });
    }

    if (proc.stderr) {
      proc.stderr.on('data', function (chunk) {
        stderrReader.push(chunk);
      });
    }

    proc.on('error', function (err) {
      markExited();
      if (_isEnoent(err) && candidates.length > 1) _daemonSkipCount++;
      if (_daemon === state) {
        _teardownDaemon(err && err.message ? err.message : 'Daemon process error', true, 'TRANSPORT', false);
      }
    });

    proc.on('exit', function () {
      markExited();
      if (_daemon === state) {
        _emitDaemonState(_makeIdleDaemonState());
      }
    });

    proc.on('close', function () {
      markExited();
      stdoutReader.flush();
      stderrReader.flush();
      if (_daemon === state) {
        _teardownDaemon('Daemon exited', true, 'TRANSPORT', false);
      }
    });

    _daemon = state;
    _emitDaemonState({
      running: true,
      loaded: false,
      standby: false,
      loading: false,
      device: dev,
      backend: null,
      deviceName: null,
      decodeBackends: []
    });
    return state;
  }

  function _daemonRequest(payload, opts, cb) {
    opts = opts || {};
    var done = typeof cb === 'function' ? cb : function () {};
    var d = opts.noSpawn
      ? (_isDaemonRunning() ? _daemon : null)
      : _ensureDaemon(opts.device);
    if (!d || !d.proc || !d.proc.stdin || d.proc.stdin.destroyed) {
      return done(_makeError('DAEMON_UNAVAILABLE', 'TRANSPORT'));
    }

    var id = d.nextId++;
    payload.id = id;
    var timeoutMs = opts.timeoutMs != null ? opts.timeoutMs : DEFAULT_SEARCH_TIMEOUT_MS;
    var isModelAction = payload.action === 'search' || payload.action === 'add';

    var req = {
      cb: done,
      onProgress: opts.onProgress || null,
      video: opts.video || '',
      isIndexing: !!opts.isIndexing,
      isModelAction: isModelAction,
      timer: null,
      resetTimer: null
    };

    req.resetTimer = function () {
      _clearPendingTimer(req);
      if (timeoutMs > 0) {
        req.timer = setTimeout(function () {
          req.timer = null;
          if (d.pending[id] === req) {
            delete d.pending[id];
            if (_daemon === d && _daemonState.loading) {
              _emitDaemonState({ loading: false });
            }
            done(_makeError('Scene Scout daemon request timed out', 'TIMEOUT'));
          }
        }, timeoutMs);
        if (req.timer && req.timer.unref) req.timer.unref();
      }
    };

    d.pending[id] = req;
    req.resetTimer();

    try {
      d.proc.stdin.write(_asciiJson(payload) + '\n');
    } catch (e) {
      delete d.pending[id];
      _clearPendingTimer(req);
      if (_daemon === d) _teardownDaemon('Daemon stdin write failed', true, 'TRANSPORT', false);
      done(_makeError('DAEMON_UNAVAILABLE', 'TRANSPORT'));
    }
  }

  function _withRoot(args) {
    var root = _getRoot();
    if (root) args.push('--root', root);
    args.push('--json');
    return args;
  }

  function _probeDurationMs(videoPath, cb) {
    var done = typeof cb === 'function' ? cb : function () {};
    var cp = window.FileSystem && window.FileSystem.childProcess;
    if (!cp || typeof cp.execFile !== 'function' || !videoPath) {
      return done(FALLBACK_SINGLE_SCENE_MS);
    }
    var ffprobe = (window.FileSystem && typeof window.FileSystem.findFfprobe === 'function' && window.FileSystem.findFfprobe()) || 'ffprobe';
    var args = ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoPath];
    try {
      cp.execFile(ffprobe, args, {
        windowsHide: true,
        timeout: FFPROBE_TIMEOUT_MS,
        env: _buildEnv()
      }, function (err, stdout) {
        if (err) return done(FALLBACK_SINGLE_SCENE_MS);
        var sec = parseFloat((stdout || '').trim());
        if (!isFinite(sec) || sec <= 0) return done(FALLBACK_SINGLE_SCENE_MS);
        done(Math.round(sec * 1000));
      });
    } catch (e) {
      done(FALLBACK_SINGLE_SCENE_MS);
    }
  }

  function _drainThumbQueue() {
    while (_thumbActive < _THUMB_CONCURRENCY && _thumbQueue.length > 0) {
      var job = _thumbQueue.shift();
      _runThumbJob(job);
    }
  }

  function _runThumbJob(job) {
    _thumbActive++;
    var cp = window.FileSystem && window.FileSystem.childProcess;
    var done = typeof job.cb === 'function' ? job.cb : function () {};

    var settled = false;
    var timer = null;

    function finish(dataUrl) {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      _thumbActive--;
      done(null, dataUrl);
      _drainThumbQueue();
    }

    if (!cp || typeof cp.spawn !== 'function' || !job.videoPath) {
      return finish(null);
    }

    var ffmpeg = (window.FileSystem && typeof window.FileSystem.findFfmpeg === 'function' && window.FileSystem.findFfmpeg()) || 'ffmpeg';
    var args = [
      '-nostdin', '-y', '-ss', String(Math.max(0, job.startSec || 0)),
      '-i', job.videoPath,
      '-frames:v', '1', '-an',
      '-vf', 'scale=-2:240:flags=fast_bilinear',
      '-f', 'image2', '-c:v', 'mjpeg', '-q:v', '5',
      'pipe:1'
    ];

    try {
      var proc = cp.spawn(ffmpeg, args, {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: _buildEnv()
      });
      _trackProcExit(proc);
      var chunks = [];

      timer = setTimeout(function () {
        _killProcTree(proc, false);
        finish(null);
      }, THUMB_TIMEOUT_MS);
      if (timer && timer.unref) timer.unref();

      if (proc.stdout) {
        proc.stdout.on('data', function (c) {
          if (typeof Buffer !== 'undefined' && Buffer.isBuffer(c)) chunks.push(c);
        });
      }
      proc.on('error', function () {
        finish(null);
      });
      proc.on('close', function (code) {
        if (code === 0 && chunks.length > 0) {
          var b64 = Buffer.concat(chunks).toString('base64');
          var dataUrl = 'data:image/jpeg;base64,' + b64;
          _thumbCache[job.key] = dataUrl;
          _thumbCacheKeys.push(job.key);
          if (_thumbCacheKeys.length > _THUMB_CACHE_MAX) {
            var evict = _thumbCacheKeys.shift();
            delete _thumbCache[evict];
          }
          finish(dataUrl);
        } else {
          finish(null);
        }
      });
    } catch (e) {
      finish(null);
    }
  }

  function _cleanupAll() {
    if (_activeOp) {
      _activeOp.canceled = true;
      _activeOp = null;
    }
    _teardownDaemon('Panel closing', true, 'UNLOADED', true);
    if (_activeProc) {
      _activeProc._scoutCanceled = true;
      _killProcTree(_activeProc, true);
      _activeProc = null;
    }
    _cancelCliSearches(true);
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('beforeunload', _cleanupAll);
  }
  try {
    var cepObj = typeof window !== 'undefined' ? (window.__adobe_cep__ || window.__adobe_cep_) : null;
    if (cepObj && typeof cepObj.addEventListener === 'function') {
      cepObj.addEventListener('com.adobe.csxs.events.ExtensionUnload', _cleanupAll);
    }
  } catch (e) {
    _log('debug', 'ExtensionUnload listener setup skipped: ' + (e && e.message ? e.message : e));
  }

  window.ScoutHandler = {
    getRoot: _getRoot,

    getDaemonState: function () {
      return _cloneDaemonState(_daemonState);
    },

    isDaemonRunning: _isDaemonRunning,

    isBusy: _isBusy,

    onDaemonStateChange: function (listener) {
      if (typeof listener !== 'function') {
        return function () {};
      }
      if (_daemonListeners.indexOf(listener) === -1) {
        _daemonListeners.push(listener);
      }
      return function () {
        var idx = _daemonListeners.indexOf(listener);
        if (idx !== -1) _daemonListeners.splice(idx, 1);
      };
    },

    daemonStatus: function (cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      if (!_isDaemonRunning()) {
        var idle = _makeIdleDaemonState();
        _emitDaemonState(idle);
        return done(null, idle);
      }
      var targetDaemon = _daemon;
      _daemonRequest({ action: 'status' }, { noSpawn: true, timeoutMs: 5000 }, function (err, res) {
        if (err) {
          if (!_isDaemonRunning()) {
            var idleNow = _makeIdleDaemonState();
            _emitDaemonState(idleNow);
            return done(null, idleNow);
          }
          return done(err);
        }
        if (targetDaemon && _daemon === targetDaemon) {
          targetDaemon.statusFetched = true;
          if (targetDaemon.statusTimer) {
            clearTimeout(targetDaemon.statusTimer);
            targetDaemon.statusTimer = null;
          }
        }
        var loaded = !!(res && res.loaded);
        var nextState = {
          running: true,
          loaded: loaded,
          standby: !!(res && res.standby),
          loading: _daemonState.loading && !loaded,
          device: (res && res.device) || (targetDaemon && targetDaemon.device) || 'auto',
          backend: (res && res.backend != null) ? res.backend : null,
          deviceName: (res && res.device_name != null)
            ? res.device_name
            : ((res && res.deviceName != null) ? res.deviceName : null),
          decodeBackends: (res && Array.isArray(res.decode_backends))
            ? res.decode_backends.slice()
            : ((res && Array.isArray(res.decodeBackends)) ? res.decodeBackends.slice() : [])
        };
        if (_daemon === targetDaemon && _isDaemonRunning()) {
          _emitDaemonState(nextState);
          return done(null, _cloneDaemonState(_daemonState));
        }
        done(null, _cloneDaemonState(nextState));
      });
    },

    standbyModel: function (cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      if (!_isDaemonRunning()) {
        return done(null, { state: 'unloaded' });
      }
      var targetDaemon = _daemon;
      _daemonRequest({ action: 'standby' }, { noSpawn: true, timeoutMs: 10000 }, function (err, res) {
        if (err) return done(err);
        if (_daemon === targetDaemon && res && res.state === 'standby') {
          _emitDaemonState({ standby: true, loading: false });
        }
        done(null, res || { state: 'standby' });
      });
    },

    activateModel: function (cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      if (!_isDaemonRunning()) {
        return done(null, { state: 'unloaded' });
      }
      var targetDaemon = _daemon;
      _daemonRequest({ action: 'activate' }, { noSpawn: true, timeoutMs: 15000 }, function (err, res) {
        if (err) return done(err);
        if (_daemon === targetDaemon && res && res.state === 'active') {
          _emitDaemonState({ standby: false, loaded: true, loading: false });
        }
        done(null, res || { state: 'active' });
      });
    },

    isCanceledError: function (err) {
      return !!(err && err.code === 'CANCELED');
    },

    checkPackInstalled: function (kind, cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      var mods = kind === 'ml'
        ? ['torch', 'transnetv2_pytorch']
        : ['torch', 'transformers', 'PIL', 'cv2'];
      var py = _resolvePythonExe();

      if (_modulesPresentOnDisk(py, mods)) {
        setTimeout(function () { done(null, true); }, 0);
        return;
      }

      var cp = window.FileSystem && window.FileSystem.childProcess;
      if (!py || !cp || typeof cp.spawn !== 'function') {
        setTimeout(function () { done(null, false); }, 0);
        return;
      }

      var code = 'import importlib.util as u; print("OK" if all(u.find_spec(m) is not None for m in ' + JSON.stringify(mods) + ') else "NO")';
      var proc;
      try {
        proc = cp.spawn(py, ['-c', code], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
          env: _buildEnv()
        });
      } catch (e) {
        setTimeout(function () { done(null, false); }, 0);
        return;
      }

      _trackProcExit(proc);
      var settled = false;
      var outCol = _createTextCollector();
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        _killProcTree(proc, false);
        done(null, false);
      }, PACK_CHECK_TIMEOUT_MS);
      if (timer && timer.unref) timer.unref();

      function finish(ok) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        done(null, !!ok);
      }

      if (proc.stdout) {
        proc.stdout.on('data', function (c) { outCol.push(c); });
      }
      proc.on('error', function () { finish(false); });
      proc.on('close', function (exitCode) {
        finish(exitCode === 0 && outCol.text().indexOf('OK') !== -1);
      });
    },

    listGpuDevices: function (cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      _runCliJson(['gpu', '--json'], { timeoutMs: 20000 }, function (err, res) {
        if (err) return done(null, { devices: [] });
        done(null, res || { devices: [] });
      });
    },

    status: function (cb) {
      _runCliJson(_withRoot(['scout', 'status']), { timeoutMs: 30000 }, cb);
    },

    listDatabases: function (cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      _runCliJson(_withRoot(['scout', 'databases']), { timeoutMs: 30000 }, function (err, r) {
        if (err) return done(err);
        done(null, (r && r.databases) || []);
      });
    },

    databaseInfo: function (dbPath, cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      var args = _withRoot(['scout', 'info']);
      args.push('--', dbPath);
      _runCliJson(args, { timeoutMs: 30000 }, function (err, r) {
        if (err) return done(err);
        done(null, (r && r.database) || null);
      });
    },

    createDatabase: function (name, cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      var args = _withRoot(['scout', 'create']);
      args.push('--', name);
      _runCliJson(args, { timeoutMs: 30000 }, function (err, r) {
        if (err) return done(err);
        done(null, (r && r.database) || null);
      });
    },

    deleteDatabase: function (nameOrPath, cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      var args = _withRoot(['scout', 'delete']);
      args.push('--', nameOrPath);
      _runCliJson(args, { timeoutMs: 30000 }, function (err, r) {
        if (err) return done(err);
        if (r && r.deleted === false) {
          return done(_makeError(r.error || ('Database not found: ' + nameOrPath), 'CLI_ERROR', { info: r }));
        }
        done(null, r || { deleted: true });
      });
    },

    openDatabase: function (dbPath, cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      var args = _withRoot(['scout', 'open']);
      args.push('--', dbPath);
      _runCliJson(args, { timeoutMs: 30000 }, function (err, r) {
        if (err) return done(err);
        done(null, (r && r.database) || null);
      });
    },

    upgradeDatabase: function (dbPath, backup, cb) {
      if (typeof backup === 'function') {
        cb = backup;
        backup = true;
      }
      var args = ['scout', 'upgrade', backup === false ? '--no-backup' : '--backup', '--yes'];
      _withRoot(args);
      args.push('--', dbPath);
      _runCliJson(args, { timeoutMs: 120000 }, cb);
    },

    listVideos: function (dbPath, cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      var args = _withRoot(['scout', 'videos']);
      args.push('--', dbPath);
      _runCliJson(args, { timeoutMs: 30000 }, function (err, r) {
        if (err) return done(err);
        done(null, (r && r.videos) || []);
      });
    },

    deleteVideo: function (dbPath, videoId, cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      var args = ['scout', 'delete-video', '--id', String(videoId)];
      _withRoot(args);
      args.push('--', dbPath);
      _runCliJson(args, { timeoutMs: 30000 }, function (err, r) {
        if (err) return done(err);
        if (r && r.deleted === false) {
          return done(_makeError(r.error || ('Video not found: ' + videoId), 'CLI_ERROR', { info: r }));
        }
        done(null, r || { deleted: true });
      });
    },

    relinkDatabase: function (dbPath, searchDirs, verifyHash, cb) {
      if (typeof verifyHash === 'function') {
        cb = verifyHash;
        verifyHash = true;
      }
      var args = ['scout', 'relink'];
      if (verifyHash === false) args.push('--no-verify-hash');
      _withRoot(args);
      args.push('--', dbPath);
      if (searchDirs && searchDirs.length) args = args.concat(searchDirs);
      _runCliJson(args, { timeoutMs: 300000 }, cb);
    },

    generateThumbnails: function (dbPath, opts, cb) {
      if (typeof opts === 'function') {
        cb = opts;
        opts = {};
      }
      opts = opts || {};
      var args = ['scout', 'generate-thumbnails', '--db', dbPath];
      if (opts.missingOnly) args.push('--missing-only');
      _runCliJsonl(_withRoot(args), {
        onProgress: opts.onProgress,
        trackActive: opts.trackActive === true,
        timeoutMs: opts.timeoutMs != null ? opts.timeoutMs : DEFAULT_INDEX_TIMEOUT_MS
      }, cb);
    },

    backfillMotion: function (dbPath, opts, cb) {
      if (typeof opts === 'function') {
        cb = opts;
        opts = {};
      }
      opts = opts || {};
      var args = ['scout', 'motion', '--db', dbPath];
      _runCliJsonl(_withRoot(args), {
        onProgress: opts.onProgress,
        trackActive: opts.trackActive === true,
        timeoutMs: opts.timeoutMs != null ? opts.timeoutMs : DEFAULT_INDEX_TIMEOUT_MS
      }, cb);
    },

    clipMotion: function (clipPath, opts, cb) {
      if (typeof opts === 'function') {
        cb = opts;
        opts = {};
      }
      opts = opts || {};
      var done = typeof cb === 'function' ? cb : function () {};
      if (!clipPath) {
        return done(null, null);
      }
      var args = ['scout', 'clip-motion'];
      if (opts.startMs !== '' && opts.startMs != null && isFinite(Number(opts.startMs))) {
        args.push('--start-ms', String(Math.round(Number(opts.startMs))));
      }
      if (opts.endMs !== '' && opts.endMs != null && isFinite(Number(opts.endMs))) {
        args.push('--end-ms', String(Math.round(Number(opts.endMs))));
      }
      args.push('--json', '--', clipPath);
      var timeoutMs = opts.timeoutMs != null ? opts.timeoutMs : 15000;
      _runCliJson(args, { timeoutMs: timeoutMs }, function (err, res) {
        if (err) return done(err);
        done(null, (res && res.motion) ? res.motion : null);
      });
    },

    search: function (params, cb) {
      params = params || {};
      var done = typeof cb === 'function' ? cb : function () {};
      var device = params.device || 'auto';
      var hideSimilar = params.hideSimilar !== false;
      var payload = {
        action: 'search',
        query: params.query || '',
        databases: params.databases || [],
        exclude_videos: params.excludeVideos || [],
        top_k: params.topK || 24,
        threshold: params.threshold != null ? params.threshold : -1.0,
        include_thumbnails: params.includeThumbnails !== false,
        skip_edges_ms: params.skipEdgesMs || 0,
        hide_similar: hideSimilar,
        device: device === 'auto' ? null : device
      };
      if (params.image) payload.image = params.image;
      if (params.textWeight != null) payload.text_weight = params.textWeight;
      if (params.videos && params.videos.length) payload.videos = params.videos;
      if (params.similarThreshold != null) payload.similar_threshold = params.similarThreshold;
      if (params.startSubjects && params.startSubjects.length) payload.start_subjects = params.startSubjects;
      if (params.includeUnclear) payload.include_unclear = true;
      if (params.flowFrom) {
        payload.flow_from = {
          path: params.flowFrom.path,
          start_ms: params.flowFrom.startMs != null ? params.flowFrom.startMs : null,
          end_ms: params.flowFrom.endMs != null ? params.flowFrom.endMs : null
        };
      }

      var timeoutMs = params.timeoutMs != null ? params.timeoutMs : DEFAULT_SEARCH_TIMEOUT_MS;
      _daemonRequest(payload, {
        device: device,
        onProgress: params.onProgress,
        timeoutMs: timeoutMs
      }, function (err, res) {
        if (!err) {
          return done(null, { results: (res && res.results) || [], flow: (res && res.flow) || null });
        }
        if (err.code !== 'TRANSPORT') {
          return done(err);
        }

        if (err.message !== 'DAEMON_UNAVAILABLE') {
          _log('warn', 'Daemon search transport error, falling back to CLI: ' + err.message);
        }

        var args = ['scout', 'search'];
        var dbs = params.databases || [];
        for (var i = 0; i < dbs.length; i++) args.push('--db', dbs[i]);
        var vids = params.videos || [];
        for (var j = 0; j < vids.length; j++) args.push('--video', vids[j]);
        var excl = params.excludeVideos || [];
        for (var k = 0; k < excl.length; k++) args.push('--exclude-video', excl[k]);
        if (params.image) args.push('--image', params.image);
        if (params.textWeight != null) args.push('--text-weight', String(params.textWeight));
        args.push('--top-k', String(params.topK || 24));
        if (params.threshold != null && params.threshold >= 0) args.push('--threshold', String(params.threshold));
        if (params.includeThumbnails === false) args.push('--no-thumbnails');
        if (params.skipEdgesMs) args.push('--skip-edges-ms', String(params.skipEdgesMs));
        if (hideSimilar) args.push('--hide-similar');
        if (params.similarThreshold != null) args.push('--similar-threshold', String(params.similarThreshold));
        if (device && device !== 'auto') args.push('--device', device);
        if (params.startSubjects && params.startSubjects.length) {
          for (var s = 0; s < params.startSubjects.length; s++) {
            args.push('--start-subject', params.startSubjects[s]);
          }
        }
        if (params.includeUnclear) args.push('--include-unclear');
        if (params.flowFrom) {
          args.push('--flow-from', params.flowFrom.path);
          if (params.flowFrom.startMs != null) args.push('--flow-start-ms', String(params.flowFrom.startMs));
          if (params.flowFrom.endMs != null) args.push('--flow-end-ms', String(params.flowFrom.endMs));
        }
        _withRoot(args);
        if (params.query) {
          args.push('--', params.query);
        }

        _runCliJson(args, { device: device, timeoutMs: timeoutMs, trackSearch: true }, function (cliErr, cliRes) {
          if (cliErr) return done(cliErr);
          done(null, { results: (cliRes && cliRes.results) || [], flow: (cliRes && cliRes.flow) || null });
        });
      });
    },

    addVideo: function (params, cb) {
      params = params || {};
      var done = typeof cb === 'function' ? cb : function () {};
      var device = params.device || 'auto';
      var detector = params.detector || 'keyframe_detection';
      var quality = params.quality || 'balanced';
      var videoPath = params.videoPath;
      var dbPath = params.database;
      var timeoutMs = params.timeoutMs != null ? params.timeoutMs : DEFAULT_INDEX_TIMEOUT_MS;

      var op = { canceled: false };
      _activeOp = op;

      function runAdd(scenes) {
        if (op.canceled) {
          if (_activeOp === op) _activeOp = null;
          return done(_makeError('Canceled.', 'CANCELED'));
        }

        var payload = {
          action: 'add',
          video: videoPath,
          database: dbPath,
          detector: detector === 'single_scene' ? 'keyframe_detection' : detector,
          indexing_quality: quality,
          device: device === 'auto' ? null : device
        };
        if (scenes) payload.scenes = scenes;
        if (params.mergeShort) payload.merge_short = true;
        if (params.append) payload.append = true;
        if (params.sourceFolder) payload.source_folder = params.sourceFolder;

        _daemonRequest(payload, {
          device: device,
          onProgress: params.onProgress,
          video: videoPath,
          isIndexing: true,
          timeoutMs: timeoutMs
        }, function (err, res) {
          if (!err) {
            if (_activeOp === op) _activeOp = null;
            return done(null, res);
          }
          if (op.canceled || err.code !== 'TRANSPORT') {
            if (_activeOp === op) _activeOp = null;
            return done(op.canceled ? _makeError('Canceled.', 'CANCELED') : err);
          }

          if (err.message !== 'DAEMON_UNAVAILABLE') {
            _log('warn', 'Daemon add transport error, falling back to CLI: ' + err.message);
          }

          var args = ['scout', 'add', '--db', dbPath, '--quality', quality];
          if (detector !== 'single_scene') {
            args.push('--detector', detector);
          }
          if (device && device !== 'auto') args.push('--device', device);
          if (params.mergeShort) args.push('--merge-short');
          if (params.append) args.push('--append');
          if (params.sourceFolder) args.push('--source-folder', params.sourceFolder);

          var tmpFile = null;
          if (scenes && window.FileSystem && window.FileSystem.fs && window.FileSystem.os && window.FileSystem.path) {
            var pid = typeof process !== 'undefined' && process.pid ? process.pid : 0;
            tmpFile = window.FileSystem.path.join(
              window.FileSystem.os.tmpdir(),
              'amverge_scout_scenes_' + pid + '_' + Date.now() + '_' + (++_tmpSeq) + '.json'
            );
            try {
              window.FileSystem.fs.writeFileSync(tmpFile, JSON.stringify(scenes), 'utf8');
              args.push('--scenes-json', tmpFile);
            } catch (writeErr) {
              tmpFile = null;
              if (_activeOp === op) _activeOp = null;
              return done(_makeError('Failed to write scenes file: ' + writeErr.message, 'CLI_ERROR'));
            }
          }

          _withRoot(args);
          args.push('--', videoPath);

          function cleanupTmp() {
            if (tmpFile) {
              try { window.FileSystem.fs.unlinkSync(tmpFile); } catch (e) {
                _log('warn', 'Failed to remove temp scenes file: ' + (e && e.message ? e.message : e));
              }
            }
          }

          _runCliJsonl(args, {
            device: device,
            onProgress: params.onProgress,
            video: videoPath,
            trackActive: true,
            op: op,
            timeoutMs: timeoutMs
          }, function (cliErr, cliRes) {
            cleanupTmp();
            if (_activeOp === op) _activeOp = null;
            if (cliErr) return done(cliErr);
            done(null, cliRes);
          });
        });
      }

      if (params.scenes) {
        runAdd(params.scenes);
      } else if (detector === 'single_scene') {
        _probeDurationMs(videoPath, function (durMs) {
          runAdd([[0, durMs]]);
        });
      } else {
        runAdd(null);
      }
    },

    unloadModel: function (opts, cb) {
      if (typeof opts === 'function') {
        cb = opts;
        opts = {};
      }
      opts = opts || {};
      var done = typeof cb === 'function' ? cb : function () {};
      if (!opts.force && _isBusy()) {
        return done(_makeError('Model is busy with an active job.', 'BUSY'));
      }
      if (opts.force) {
        if (_activeOp) {
          _activeOp.canceled = true;
          _activeOp = null;
        }
        if (_activeProc) {
          _activeProc._scoutCanceled = true;
          _killProcTree(_activeProc, false);
          _activeProc = null;
        }
        _cancelCliSearches(false);
      }
      if (_daemon) {
        _teardownDaemon('Unloaded by user', false, 'UNLOADED', false);
      } else {
        _emitDaemonState(_makeIdleDaemonState());
      }
      done(null, { state: 'unloaded' });
    },

    abort: function () {
      if (_activeOp) {
        _activeOp.canceled = true;
        _activeOp = null;
      }
      if (_activeProc) {
        _activeProc._scoutCanceled = true;
        _killProcTree(_activeProc, false);
        _activeProc = null;
      }
      _cancelCliSearches(false);
      if (_daemon) {
        _teardownDaemon('Canceled.', true, 'CANCELED', false);
      }
    },

    extractThumbnailMemory: function (videoPath, startSec, cb) {
      var done = typeof cb === 'function' ? cb : function () {};
      var key = videoPath + '|' + Math.round((startSec || 0) * 10);
      if (_thumbCache[key]) {
        done(null, _thumbCache[key]);
        return;
      }
      _thumbQueue.push({ key: key, videoPath: videoPath, startSec: startSec, cb: done });
      _drainThumbQueue();
    }
  };
})();
