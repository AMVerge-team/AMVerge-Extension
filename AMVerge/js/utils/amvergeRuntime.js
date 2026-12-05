/**
 * amvergeRuntime.js - provisions the shared AMVerge Python runtime.
 *
 * The desktop app does this in Rust (deps/install.rs) with a bundled `uv`.
 * The extension ships its own copy so it can do the same, which is what lets
 * either product be installed alone and still end up with one environment both
 * can use.
 *
 * The constants below MUST match deps/packs.rs. Two products writing one venv
 * with different ideas of the Python version or CUDA index would fight over it.
 */
(function () {
  'use strict';

  var PYTHON_VERSION = '3.12';
  var PYTHON_VERSION_GPU_DECODE = '3.13';
  var TORCH_CUDA_INDEX = 'https://download.pytorch.org/whl/cu128';
  var TORCH_CUDA_INDEX_GPU_DECODE = 'https://download.pytorch.org/whl/cu130';
  var TORCH_PIN_GPU_DECODE = 'torch==2.14.*';
  var NELUX_PIN_GPU_DECODE = 'nelux==0.21.*';
  var TORCH_FAMILY = ['torch', 'torchvision'];

  var AmvergeRuntime = {
    _activeProc: null,
    _cancelled: false,

    /** the bundled uv, falling back to the app's staged copy and then PATH */
    uvPath: function () {
      var fs = window.FileSystem;
      if (!fs || !fs.path) return null;

      var triple = process.platform === 'win32'
        ? 'x86_64-pc-windows-msvc'
        : (process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin');
      var exe = process.platform === 'win32' ? 'uv.exe' : 'uv';

      // inside the .zxp, staged by `npm run fetch:uv`
      var bundled = fs.path.join(fs.getExtensionRoot(), 'bin', 'uv', triple, exe);
      if (fs.fileExists(bundled)) return bundled;

      // a dev checkout of the app beside this one, so `tauri dev` and the
      // extension share one download
      if (process.env.AMVERGE_UV) {
        if (fs.fileExists(process.env.AMVERGE_UV)) return process.env.AMVERGE_UV;
      }

      return exe; // PATH, if the user happens to have uv
    },

    /** where a new runtime goes: the shared, product-neutral location */
    sharedRuntimeDir: function () {
      var fs = window.FileSystem;
      var path = fs.path;
      var home = fs.getHomeDir();

      if (process.env.AMVERGE_RUNTIME_DIR) return process.env.AMVERGE_RUNTIME_DIR;
      var roots = fs.getRuntimeRoots();
      if (roots.length) return roots[0];
      if (process.platform === 'win32') {
        var local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
        return path.join(local, 'AMVerge', 'runtime');
      }
      if (process.platform === 'darwin') {
        return path.join(home, 'Library', 'Application Support', 'AMVerge', 'runtime');
      }
      return path.join(home, '.local', 'share', 'AMVerge', 'runtime');
    },

    /** the runtime in use: an existing one wherever it is, else the shared one.
     *
     * A venv records its absolute path in pyvenv.cfg and in every console
     * script, so one that already exists is used where it stands.
     */
    runtimeDir: function () {
      var fs = window.FileSystem;
      var roots = fs.getRuntimeRoots();
      for (var i = 0; i < roots.length; i++) {
        var win = fs.path.join(roots[i], 'pyenv', 'Scripts', 'python.exe');
        var nix = fs.path.join(roots[i], 'pyenv', 'bin', 'python');
        if (fs.fileExists(win) || fs.fileExists(nix)) return roots[i];
      }
      return this.sharedRuntimeDir();
    },

    pythonIn: function (runtimeDir) {
      var path = window.FileSystem.path;
      return process.platform === 'win32'
        ? path.join(runtimeDir, 'pyenv', 'Scripts', 'python.exe')
        : path.join(runtimeDir, 'pyenv', 'bin', 'python');
    },

    /** `major.minor` of an existing runtime's interpreter, or null */
    pythonVersionOf: function (python) {
      return this._ask(python, "import sys; print('%d.%d' % sys.version_info[:2])");
    },

    /** whether the runtime currently has Nelux, so an ordinary pack install can
     *  leave the GPU decode profile exactly as it found it */
    hasNelux: function (python) {
      return this._ask(python, 'import importlib.util as u; print(u.find_spec("nelux") is not None)') === 'True';
    },

    isCuda13Torch: function (python) {
      var ver = this._ask(python, 'import importlib.metadata as m; print(m.version("torch"))');
      return !!ver && ver.indexOf('+cu13') !== -1;
    },

    /** true when amverge is an editable install pointing outside site-packages */
    isEditableCheckout: function (python) {
      var where = this._ask(python,
        'import amverge, pathlib; print(pathlib.Path(amverge.__file__).parent)');
      return !!where && where.toLowerCase().indexOf('site-packages') === -1;
    },

    /** the distributions an amverge extra would have pulled in.
     *
     * Only what the runtime needs installing; torch is handled separately by
     * TORCH_FAMILY. Mirrors the extras in the CLI's pyproject.
     */
    _distsForExtras: function (extras) {
      var map = {
        edge: ['opencv-python-headless'],
        ml: ['transnetv2-pytorch', 'tqdm'],
        nelux: [NELUX_PIN_GPU_DECODE],
        depth: ['torchvision', 'opencv-python-headless'],
        interpolation: ['scipy', 'opencv-python-headless'],
        scout: ['transformers', 'pillow', 'opencv-python-headless'],
        upscale: ['spandrel', 'onnxruntime', 'opencv-python-headless']
      };
      var out = [];
      for (var i = 0; i < extras.length; i++) {
        var dists = map[extras[i]] || [];
        for (var j = 0; j < dists.length; j++) {
          if (out.indexOf(dists[j]) === -1) out.push(dists[j]);
        }
      }
      return out;
    },

    _ask: function (python, code) {
      var fs = window.FileSystem;
      if (!fs.fileExists(python)) return null;
      try {
        var res = fs.childProcess.spawnSync(python, ['-c', code], {
          encoding: 'utf8', timeout: 20000, windowsHide: true
        });
        if (!res || res.status !== 0) return null;
        return (res.stdout || '').trim() || null;
      } catch (e) {
        return null;
      }
    },

    _askAsync: function (python, code, done) {
      var fs = window.FileSystem;
      var finished = false;
      var finish = function (value) {
        if (finished) return;
        finished = true;
        done(value);
      };
      if (!fs.fileExists(python)) {
        finish(null);
        return;
      }
      try {
        var out = '';
        var proc = fs.childProcess.spawn(python, ['-c', code], { windowsHide: true });
        var timer = setTimeout(function () {
          try { proc.kill(); } catch (e) {}
          finish(null);
        }, 20000);
        proc.stdout.on('data', function (chunk) { out += chunk; });
        proc.on('error', function () {
          clearTimeout(timer);
          finish(null);
        });
        proc.on('close', function (status) {
          clearTimeout(timer);
          if (status !== 0) {
            finish(null);
            return;
          }
          finish(out.trim() || null);
        });
      } catch (e) {
        finish(null);
      }
    },

    /** environment every uv call runs with, matching the app's exactly */
    _uvEnv: function (runtimeDir) {
      var fs = window.FileSystem;
      var path = fs.path;
      var env = fs.getAppProcessEnv();
      env.UV_PYTHON_INSTALL_DIR = path.join(runtimeDir, 'python');
      env.UV_CACHE_DIR = path.join(runtimeDir, 'uv-cache');
      env.UV_PYTHON_PREFERENCE = 'only-managed';
      env.UV_CONCURRENT_DOWNLOADS = '8';
      return env;
    },

    /**
     * install packs into the shared runtime, provisioning it if needed.
     *
     * opts: { extras: ['ml'], gpu: bool, gpuDecode: bool }
     * callbacks: { onLine, onStage, onDone(ok, detail) }
     */
    install: function (opts, callbacks) {
      var s = this;
      var fs = window.FileSystem;
      var cb = callbacks || {};
      var line = cb.onLine || function () {};
      var stage = cb.onStage || function () {};
      var done = cb.onDone || function () {};
      this._cancelled = false;

      if (!fs || !fs.childProcess) {
        done(false, 'Node child_process is unavailable.');
        return;
      }

      var uv = this.uvPath();
      var runtimeDir = this.runtimeDir();
      var python = this.pythonIn(runtimeDir);
      var env = this._uvEnv(runtimeDir);

      fs.createFolder(runtimeDir);

      var existing = this.pythonVersionOf(python);
      var hasNelux = existing ? this.hasNelux(python) : false;
      // undefined leaves the profile as it is, for an ordinary pack install
      var wantNelux = opts.gpuDecode === undefined ? hasNelux : !!opts.gpuDecode;

      // only when the request cannot be met by the env that exists. going back
      // to the default profile never needs one: 3.13 runs everything 3.12 does,
      // so turning GPU decode off is just removing Nelux, with no download
      var needsRebuild = !existing ||
        (wantNelux && existing !== PYTHON_VERSION_GPU_DECODE);

      var finish = function (code, last) {
        if (s._cancelled) return;
        if (code !== 0) {
          done(false, last || 'uv exited with code ' + code);
          return;
        }
        done(true, runtimeDir);
      };

      // turning it off is only ever removing Nelux. nothing else in the
      // environment changes, so there is no resolution to run and nothing to
      // download - and no chance of sending a working torch back an index
      if (opts.gpuDecode === false && existing) {
        if (!hasNelux) {
          done(true, runtimeDir);
          return;
        }
        stage('Removing GPU decode...');
        this._run(uv, ['pip', 'uninstall', '--python', python, 'nelux'], env, line, finish);
        return;
      }

      var installPacks = function () {
        var extras = (opts.extras || []).slice();
        if (wantNelux && extras.indexOf('nelux') === -1) extras.push('nelux');
        if (!extras.length) extras.push('ml');

        var args = ['pip', 'install', '--python', python];

        if (s.isEditableCheckout(python)) {
          // a developer's editable amverge would be replaced by the published
          // wheel, silently reverting the CLI to whatever is on PyPI. name the
          // extras' own distributions instead and leave the checkout alone
          line('Keeping the editable amverge checkout; installing extras directly.');
          args = args.concat(s._distsForExtras(extras));
        } else {
          args.push('amverge[' + extras.join(',') + ']');
        }

        var needsTorch = wantNelux;
        for (var i = 0; i < extras.length; i++) {
          if (['ml', 'depth', 'interpolation', 'scout', 'upscale'].indexOf(extras[i]) !== -1) {
            needsTorch = true;
          }
        }
        if (needsTorch) args = args.concat(TORCH_FAMILY);
        if (wantNelux) {
          args.push(TORCH_PIN_GPU_DECODE, NELUX_PIN_GPU_DECODE);
        }
        if (opts.gpu) {
          var onCuda13 = existing ? s.isCuda13Torch(python) : false;
          args.push('--extra-index-url');
          args.push((wantNelux || onCuda13) ? TORCH_CUDA_INDEX_GPU_DECODE : TORCH_CUDA_INDEX);
        }

        stage(wantNelux
          ? 'Installing GPU decode and PyTorch...'
          : 'Installing AI packages and PyTorch...');
        s._run(uv, args, env, line, finish);
      };

      if (!needsRebuild) {
        installPacks();
        return;
      }

      stage('Preparing the Python environment...');
      var venvArgs = ['venv', fs.path.join(runtimeDir, 'pyenv'), '--python',
                      wantNelux ? PYTHON_VERSION_GPU_DECODE : PYTHON_VERSION];
      // --clear so an interpreter of the wrong version, and everything built
      // against it, goes rather than being half-reused
      if (existing) venvArgs.push('--clear');

      this._run(uv, venvArgs, env, line, function (code, last) {
        if (code !== 0) {
          done(false, last || 'Environment setup failed (' + code + ')');
          return;
        }
        installPacks();
      });
    },

    _run: function (command, args, env, onLine, onClose) {
      var s = this;
      var proc;
      var lastLine = '';
      try {
        proc = window.FileSystem.childProcess.spawn(command, args, {
          env: env, windowsHide: true
        });
      } catch (e) {
        onClose(-1, 'Could not start ' + command + ': ' + e.message);
        return;
      }

      this._activeProc = proc;

      var onData = function (buf) {
        var lines = String(buf).split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
          var text = lines[i].trim();
          if (!text) continue;
          lastLine = text;
          onLine(text);
        }
      };
      if (proc.stdout) proc.stdout.on('data', onData);
      if (proc.stderr) proc.stderr.on('data', onData);

      var settled = false;
      proc.on('close', function (code) {
        if (settled) return;
        settled = true;
        s._activeProc = null;
        onClose(code, lastLine);
      });
      // an 'error' event with no listener throws, and the caller would sit on a
      // progress bar with nothing to explain why
      proc.on('error', function (err) {
        if (settled) return;
        settled = true;
        s._activeProc = null;
        onClose(-1, command + ' failed to run: ' + err.message);
      });
    },

    /**
     * Check if portable FFmpeg is installed.
     */
    isFfmpegInstalled: function () {
      var fs = window.FileSystem;
      return fs && fs.getPortableFfmpeg && !!fs.getPortableFfmpeg();
    },

    /**
     * Install portable FFmpeg using Python's ffmpeg_bootstrap module.
     * Falls back to direct download if Python isn't available.
     *
     * callbacks: { onStage, onLine, onDone(ok, detail) }
     */
    installFfmpeg: function (callbacks) {
      var s = this;
      var fs = window.FileSystem;
      var cb = callbacks || {};
      var line = cb.onLine || function () {};
      var stage = cb.onStage || function () {};
      var done = cb.onDone || function () {};
      this._cancelled = false;

      if (!fs || !fs.childProcess) {
        done(false, 'Node child_process is unavailable.');
        return;
      }

      // If already installed, we're done
      if (this.isFfmpegInstalled()) {
        done(true, fs.getPortableFfmpeg());
        return;
      }

      var python = this.pythonIn(this.runtimeDir());
      var hasPython = fs.fileExists(python);

      if (hasPython) {
        // Use Python's ffmpeg_bootstrap to download
        stage('Installing portable FFmpeg via Python...');
        var code = [
          'from amverge.core.infra.ffmpeg_bootstrap import ensure_ffmpeg',
          'import sys',
          'def progress(pct, msg): print(f"PROGRESS|{pct}|{msg}", file=sys.stderr, flush=True)',
          'result = ensure_ffmpeg(progress)',
          'print("OK" if result else "FAILED")'
        ].join('; ');

        this._run(python, ['-c', code], fs.getAppProcessEnv(), function (text) {
          if (text.indexOf('PROGRESS|') === 0) {
            var parts = text.split('|');
            var pct = parseInt(parts[1], 10);
            var msg = parts.slice(2).join('|');
            line(msg || ('Downloading... ' + pct + '%'));
          } else {
            line(text);
          }
        }, function (exitCode, lastLine) {
          if (s._cancelled) return;
          if (exitCode === 0 && s.isFfmpegInstalled()) {
            done(true, fs.getPortableFfmpeg());
          } else {
            // Fall back to direct download
            s._downloadFfmpegDirect(callbacks);
          }
        });
      } else {
        // No Python yet, do direct download
        this._downloadFfmpegDirect(callbacks);
      }
    },

    /**
     * Direct FFmpeg download without Python (fallback).
     */
    _downloadFfmpegDirect: function (callbacks) {
      var s = this;
      var fs = window.FileSystem;
      var cb = callbacks || {};
      var line = cb.onLine || function () {};
      var stage = cb.onStage || function () {};
      var done = cb.onDone || function () {};

      if (process.platform !== 'win32') {
        done(false, 'Direct FFmpeg download only supported on Windows. Please install FFmpeg manually.');
        return;
      }

      stage('Downloading portable FFmpeg...');

      var ffmpegDir = fs.getPortableFfmpegDir();
      var zipPath = fs.path.join(ffmpegDir, 'ffmpeg-temp.zip');
      var url = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip';

      fs.createFolder(ffmpegDir);

      // Use PowerShell to download
      var psScript = [
        '$ProgressPreference = "SilentlyContinue"',
        'try {',
        '  Invoke-WebRequest -Uri "' + url + '" -OutFile "' + zipPath.replace(/\\/g, '\\\\') + '" -UseBasicParsing',
        '  Write-Host "DOWNLOAD_OK"',
        '} catch {',
        '  Write-Host "DOWNLOAD_FAILED: $_"',
        '  exit 1',
        '}'
      ].join('\n');

      line('Downloading FFmpeg from GitHub...');

      this._run('powershell.exe', ['-NoProfile', '-Command', psScript], fs.getAppProcessEnv(), line, function (exitCode, lastLine) {
        if (s._cancelled) return;

        if (exitCode !== 0 || lastLine.indexOf('DOWNLOAD_FAILED') !== -1) {
          done(false, 'FFmpeg download failed: ' + lastLine);
          return;
        }

        // Extract zip
        stage('Extracting FFmpeg...');
        line('Extracting archive...');

        var extractScript = [
          'try {',
          '  Expand-Archive -Path "' + zipPath.replace(/\\/g, '\\\\') + '" -DestinationPath "' + ffmpegDir.replace(/\\/g, '\\\\') + '" -Force',
          '  Remove-Item "' + zipPath.replace(/\\/g, '\\\\') + '" -Force',
          '  # Move bin folder up if nested',
          '  $nested = Get-ChildItem -Path "' + ffmpegDir.replace(/\\/g, '\\\\') + '" -Directory | Where-Object { Test-Path (Join-Path $_.FullName "bin\\ffmpeg.exe") } | Select-Object -First 1',
          '  if ($nested) {',
          '    $src = Join-Path $nested.FullName "bin"',
          '    $dst = Join-Path "' + ffmpegDir.replace(/\\/g, '\\\\') + '" "bin"',
          '    if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }',
          '    Move-Item $src $dst',
          '    Remove-Item $nested.FullName -Recurse -Force -ErrorAction SilentlyContinue',
          '  }',
          '  Write-Host "EXTRACT_OK"',
          '} catch {',
          '  Write-Host "EXTRACT_FAILED: $_"',
          '  exit 1',
          '}'
        ].join('\n');

        s._run('powershell.exe', ['-NoProfile', '-Command', extractScript], fs.getAppProcessEnv(), line, function (extCode, extLast) {
          if (s._cancelled) return;

          if (extCode !== 0 || extLast.indexOf('EXTRACT_FAILED') !== -1) {
            done(false, 'FFmpeg extraction failed: ' + extLast);
            return;
          }

          // Verify installation
          if (s.isFfmpegInstalled()) {
            done(true, fs.getPortableFfmpeg());
          } else {
            done(false, 'FFmpeg extraction completed but executable not found');
          }
        });
      });
    },

    cancel: function () {
      this._cancelled = true;
      var proc = this._activeProc;
      this._activeProc = null;
      if (!proc) return;
      try {
        if (process.platform === 'win32') {
          window.FileSystem.childProcess.execSync('taskkill /F /T /PID ' + proc.pid, { windowsHide: true });
        } else {
          proc.kill('SIGTERM');
        }
      } catch (e) {}
    }
  };

  window.AmvergeRuntime = AmvergeRuntime;
})();
