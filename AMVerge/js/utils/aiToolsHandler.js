(function () {
  'use strict';

  var AiToolsHandler = {
    _proc: null,
    _cancelling: false,

    isRunning: function () {
      return this._proc !== null;
    },

    _resolveCli: function () {
      if (window.App && typeof window.App._resolveCli === 'function') {
        return window.App._resolveCli();
      }
      var fs = window.FileSystem;
      if (fs && typeof fs.getAppAiCli === 'function') {
        var aiCli = fs.getAppAiCli();
        if (aiCli) return { command: aiCli, argsPrefix: [] };
      }
      return { command: 'amverge', argsPrefix: [] };
    },

    /** Check whether the optional Python pack for `depth` or `upscale` is installed in the active runtime. */
    checkPackInstalled: function (kind) {
      var rt = window.AmvergeRuntime;
      if (!rt || typeof rt._ask !== 'function') return false;
      var py = rt.pythonIn(rt.runtimeDir());
      if (!py || !window.FileSystem || !window.FileSystem.fileExists(py)) return false;

      var modules = kind === 'upscale'
        ? ['torch', 'cv2', 'spandrel']
        : ['torch', 'torchvision', 'cv2'];
      var expr = 'import importlib.util as u; print(all(u.find_spec(m) is not None for m in ' + JSON.stringify(modules) + '))';
      return rt._ask(py, expr) === 'True';
    },

    _packCheckCache: {},
    PACK_CHECK_TTL_MS: 30000,

    checkPackInstalledAsync: function (kind, done, force) {
      var s = this;
      var cached = this._packCheckCache[kind];
      var now = Date.now();
      if (!force && cached && (now - cached.at) < this.PACK_CHECK_TTL_MS) {
        setTimeout(function () { done(cached.value); }, 0);
        return;
      }
      var rt = window.AmvergeRuntime;
      if (!rt || typeof rt._askAsync !== 'function' || typeof rt._ask !== 'function') {
        done(this.checkPackInstalled(kind));
        return;
      }
      var py = rt.pythonIn(rt.runtimeDir());
      if (!py || !window.FileSystem || !window.FileSystem.fileExists(py)) {
        done(false);
        return;
      }
      var modules = kind === 'upscale'
        ? ['torch', 'cv2', 'spandrel']
        : ['torch', 'torchvision', 'cv2'];
      var expr = 'import importlib.util as u; print(all(u.find_spec(m) is not None for m in ' + JSON.stringify(modules) + '))';
      rt._askAsync(py, expr, function (out) {
        var value = out === 'True';
        s._packCheckCache[kind] = { at: Date.now(), value: value };
        done(value);
      });
    },

    invalidatePackChecks: function () {
      this._packCheckCache = {};
    },

    /** Build a collision-free output path that stays under Windows MAX_PATH (260 chars). */
    uniqueOutputPath: function (inputPath, suffix, outputDir) {
      var fs = window.FileSystem;
      if (!fs || !fs.path || !inputPath) return '';
      var dir = outputDir || fs.path.dirname(inputPath);
      var base = fs.getEpisodeFolderName ? fs.getEpisodeFolderName(inputPath) : fs.getFileNameWithoutExtension(inputPath);
      if (!base) base = 'output';

      // Keep total path well under Windows 260-char MAX_PATH
      var candidate = fs.path.join(dir, base + suffix + '.mp4');
      if (candidate.length > 235 && fs.shortHash) {
        base = base.slice(0, 20) + '_' + fs.shortHash(inputPath).slice(0, 8);
        candidate = fs.path.join(dir, base + suffix + '.mp4');
      }
      if (!fs.fileExists(candidate)) return candidate;

      for (var i = 1; i < 1000; i++) {
        var numbered = fs.path.join(dir, base + suffix + '_' + i + '.mp4');
        if (!fs.fileExists(numbered)) return numbered;
      }
      return fs.path.join(dir, base + suffix + '_' + Date.now() + '.mp4');
    },

    runDepthMap: function (inputPath, outputPath, opts, callbacks) {
      opts = opts || {};
      var args = [
        'depth-map', inputPath,
        '--output', outputPath,
        '--ipc',
        '--yes',
        '--pred-only',
        '--encoder', opts.encoder || 'vitl'
      ];
      if (opts.grayscale) {
        args.push('--grayscale');
      } else {
        args.push('--colormap', opts.colormap || 'inferno');
      }
      return this._runPass('depth', args, outputPath, callbacks);
    },

    runUpscale: function (inputPath, outputPath, opts, callbacks) {
      opts = opts || {};
      var args = [
        'upscale', inputPath,
        '--output', outputPath,
        '--ipc',
        '--model', opts.model || 'fallin_soft',
        '--scale', String(opts.scale || 2),
        '--preset', opts.preset || 'high'
      ];
      return this._runPass('upscale', args, outputPath, callbacks);
    },

    _runPass: function (kind, subArgs, outputPath, callbacks) {
      callbacks = callbacks || {};
      if (this._proc) {
        if (callbacks.onError) callbacks.onError('Another AI tool task is already running.');
        return false;
      }
      var fs = window.FileSystem;
      if (!fs || !fs.childProcess) {
        if (callbacks.onError) callbacks.onError('Node child_process is unavailable.');
        return false;
      }

      if (fs.createFolder && fs.path && outputPath) {
        fs.createFolder(fs.path.dirname(outputPath));
      }

      var cli = this._resolveCli();
      var fullArgs = (cli.argsPrefix || []).concat(subArgs);
      var s = this;
      this._cancelling = false;

      dbg('info', 'AiTools', 'Spawning: ' + cli.command + ' ' + fullArgs.join(' '));

      var proc;
      try {
        proc = fs.childProcess.spawn(cli.command, fullArgs, {
          windowsHide: true,
          env: fs.getAppProcessEnv ? fs.getAppProcessEnv() : process.env
        });
      } catch (e) {
        if (callbacks.onError) callbacks.onError('Failed to start amverge: ' + e.message);
        return false;
      }

      this._proc = proc;
      var stderrBuf = '';
      var lastError = '';
      var spawnErrored = false;

      var handleLine = function (rawLine) {
        var line = rawLine.trim();
        if (!line) return;

        if (line.indexOf('PROGRESS|') === 0) {
          var parts = line.split('|');
          var pct = parseFloat(parts[1]);
          var msg = parts.slice(2).join('|');
          if (msg.indexOf('Error:') === 0) {
            lastError = msg;
          }
          if (callbacks.onProgress) {
            callbacks.onProgress(isNaN(pct) ? 0 : Math.max(0, Math.min(100, pct)), msg);
          }
          return;
        }

        if (line.indexOf('PREVIEW_FRAME|') === 0) {
          var pParts = line.split('|');
          if (pParts.length >= 4 && callbacks.onPreview) {
            callbacks.onPreview(pParts[1], pParts[2], pParts[3]);
          }
          return;
        }

        dbg('debug', 'AiTools', line);
      };

      proc.stderr.on('data', function (chunk) {
        stderrBuf += chunk.toString();
        var lines = stderrBuf.split(/\r?\n/);
        stderrBuf = lines.pop();
        for (var i = 0; i < lines.length; i++) {
          handleLine(lines[i]);
        }
      });

      proc.stdout.on('data', function (chunk) {
        var text = chunk.toString().trim();
        if (text) dbg('debug', 'AiTools', text);
      });

      proc.on('error', function (err) {
        spawnErrored = true;
        s._proc = null;
        if (callbacks.onError) callbacks.onError('Process error: ' + err.message);
      });

      proc.on('close', function (code) {
        if (stderrBuf.trim()) handleLine(stderrBuf);
        s._proc = null;
        if (spawnErrored) return;
        if (s._cancelling) {
          if (callbacks.onCancel) callbacks.onCancel();
          return;
        }
        if (code === 0) {
          if (callbacks.onComplete) callbacks.onComplete(outputPath);
        } else {
          if (callbacks.onError) {
            callbacks.onError(lastError || ('AMVerge ' + kind + ' exited with code ' + code));
          }
        }
      });

      return true;
    },

    abort: function () {
      if (!this._proc) return;
      this._cancelling = true;
      var proc = this._proc;
      try {
        if (process.platform === 'win32' && window.FileSystem && window.FileSystem.childProcess) {
          window.FileSystem.childProcess.execSync('taskkill /F /T /PID ' + proc.pid, { windowsHide: true });
        } else {
          proc.kill('SIGTERM');
        }
      } catch (e) {
        try { proc.kill(); } catch (e2) {}
      }
      this._proc = null;
    },

    /** Query `amverge models --json` asynchronously. */
    listModels: function (cb) {
      var fs = window.FileSystem;
      if (!fs || !fs.childProcess) return cb(null);
      var cli = this._resolveCli();
      var args = (cli.argsPrefix || []).concat(['models', '--json']);
      var out = '';
      try {
        var proc = fs.childProcess.spawn(cli.command, args, {
          windowsHide: true,
          env: fs.getAppProcessEnv ? fs.getAppProcessEnv() : process.env
        });
        proc.stdout.on('data', function (d) { out += d.toString(); });
        proc.on('error', function () { cb(null); });
        proc.on('close', function (code) {
          if (code !== 0) return cb(null);
          try { cb(JSON.parse(out)); } catch (e) { cb(null); }
        });
      } catch (e) {
        cb(null);
      }
    }
  };

  window.AiToolsHandler = AiToolsHandler;
})();
