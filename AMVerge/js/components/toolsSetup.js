(function () {
  var ToolsSetup = {
    _timers: [],
    _checkState: {},

    _selectedMode: 'sync',

    init: function (app) {
      this.app = app;
    },

    selectMode: function (mode) {
      this._selectedMode = mode;
      var cardSync = document.getElementById('modeCardSync');
      var cardStandalone = document.getElementById('modeCardStandalone');
      if (cardSync) cardSync.classList.toggle('active', mode === 'sync');
      if (cardStandalone) cardStandalone.classList.toggle('active', mode === 'standalone');
    },

    _addTimer: function (fn, ms) {
      var s = this;
      var id = setTimeout(function () { fn(); }, ms);
      s._timers.push(id);
      return id;
    },

    _clearTimers: function () {
      this._checkSeq = (this._checkSeq || 0) + 1;
      for (var i = 0; i < this._timers.length; i++) {
        clearTimeout(this._timers[i]);
      }
      this._timers = [];
    },

    show: function () {
      document.getElementById('setup-gate').style.display = '';
      this._showStep('welcome');
      this.selectMode('sync');
    },

    hide: function () {
      this._clearTimers();
      document.getElementById('setup-gate').style.display = 'none';
    },

    isComplete: function () {
      return window.StorageManager.getItem('setup_complete', '0') === '1' ||
             window.StorageManager.getItem('setup_skipped', '0') === '1';
    },

    _showStep: function (name) {
      var steps = ['welcome', 'check', 'install', 'complete'];
      for (var i = 0; i < steps.length; i++) {
        document.getElementById('setup' + steps[i].charAt(0).toUpperCase() + steps[i].slice(1)).style.display = steps[i] === name ? '' : 'none';
      }
    },

    _checkSeq: 0,

    runCheck: function () {
      var s = this;
      this._checkSeq = (this._checkSeq || 0) + 1;
      var seq = this._checkSeq;
      this._resolvedPython = null;
      this._showStep('check');
      var results = document.getElementById('setupCheckResults');
      results.innerHTML = '';

      this._checkState = { python: false, amverge: false, ffmpeg: false, gpu: false };
      var installBtn = document.getElementById('setupInstallBtn');
      if (installBtn) installBtn.disabled = true;
      var continueBtn = document.getElementById('setupContinueBtn');
      if (continueBtn) continueBtn.disabled = true;

      var checks = [
        { label: 'Python 3.11+', status: 'pending', key: 'python' },
        { label: 'amverge package', status: 'pending', key: 'amverge' },
        { label: 'FFmpeg', status: 'pending', key: 'ffmpeg' },
        { label: 'GPU (CUDA)', status: 'pending', key: 'gpu' }
      ];

      var html = '';
      for (var i = 0; i < checks.length; i++) {
        html += '<div class="setup-check-item pending" id="check-' + checks[i].key + '" data-label="' + checks[i].label + '"><svg class="icon"><use href="#icon-circle"/></svg> ' + checks[i].label + '</div>';
      }
      results.innerHTML = html;

      this._addTimer(function () { s._checkPython(seq); }, 120);
    },

    _resolvedPython: null,

    _pythonCandidates: function () {
      var fs = window.FileSystem;
      var candidates = [];

      if (window.App && window.App.settings && window.App.settings.pythonPath) {
        candidates.push({ cmd: window.App.settings.pythonPath, args: [], isFile: true });
      }

      if (fs && fs.getAppAiPython) {
        var shared = fs.getAppAiPython();
        if (shared) candidates.push({ cmd: shared, args: [], isFile: true });
      }

      if (process.platform === 'win32') {
        candidates.push({ cmd: 'py', args: ['-3.13'], isFile: false });
        candidates.push({ cmd: 'py', args: ['-3.12'], isFile: false });
        candidates.push({ cmd: 'py', args: ['-3.11'], isFile: false });
        candidates.push({ cmd: 'py', args: [], isFile: false });
      }

      candidates.push({ cmd: 'python3.13', args: [], isFile: false });
      candidates.push({ cmd: 'python3.12', args: [], isFile: false });
      candidates.push({ cmd: 'python3.11', args: [], isFile: false });
      candidates.push({ cmd: 'python3', args: [], isFile: false });
      candidates.push({ cmd: 'python', args: [], isFile: false });
      return candidates;
    },

    _execAsync: function (cmd, args, timeout, cb) {
      var fs = window.FileSystem;
      if (!fs || !fs.childProcess) return cb(new Error('No child_process'), '', '');
      var opts = { encoding: 'utf8', timeout: timeout || 5000, windowsHide: true };
      if (typeof fs.childProcess.execFile === 'function') {
        fs.childProcess.execFile(cmd, args, opts, function (err, stdout, stderr) {
          cb(err || null, stdout || '', stderr || '');
        });
        return;
      }
      if (typeof fs.childProcess.execFileSync === 'function') {
        try {
          var out = fs.childProcess.execFileSync(cmd, args, opts);
          cb(null, String(out || ''), '');
        } catch (e) {
          cb(e, '', '');
        }
        return;
      }
      try {
        var res = fs.childProcess.spawnSync(cmd, args, opts);
        var err = (res && (res.error || res.status !== 0)) ? (res.error || new Error('exit ' + res.status)) : null;
        cb(err, (res && res.stdout) || '', (res && res.stderr) || '');
      } catch (e) {
        cb(e, '', '');
      }
    },

    _resolvePythonCandidate: function () {
      if (this._resolvedPython) return this._resolvedPython;

      var fs = window.FileSystem;
      if (!fs || !fs.childProcess) return null;

      var candidates = this._pythonCandidates();
      for (var i = 0; i < candidates.length; i++) {
        var c = candidates[i];
        if (c.isFile && !fs.fileExists(c.cmd)) continue;
        try {
          var res = fs.childProcess.spawnSync(c.cmd, c.args.concat(['--version']), {
            encoding: 'utf8',
            timeout: 5000,
            windowsHide: true
          });
          var out = ((res && res.stdout) || '') + ((res && res.stderr) || '');
          var match = out.trim().match(/Python\s+([0-9]+)\.([0-9]+)/i);
          if (match) {
            var major = parseInt(match[1], 10);
            var minor = parseInt(match[2], 10);
            if (major === 3 && minor >= 11) {
              this._resolvedPython = { cmd: c.cmd, args: c.args, versionStr: out.trim() };
              return this._resolvedPython;
            }
          }
        } catch (e) {}
      }
      return null;
    },

    _resolvePythonCandidateAsync: function (cb) {
      if (this._resolvedPython) return cb(this._resolvedPython);

      var fs = window.FileSystem;
      if (!fs || !fs.childProcess) return cb(null);

      var candidates = this._pythonCandidates();
      var s = this;
      var seq = this._checkSeq;
      var idx = 0;
      var tryNext = function () {
        if (seq !== s._checkSeq) return;
        while (idx < candidates.length) {
          var c = candidates[idx++];
          if (c.isFile && !fs.fileExists(c.cmd)) continue;
          s._execAsync(c.cmd, c.args.concat(['--version']), 5000, function (err, stdout, stderr) {
            if (seq !== s._checkSeq) return;
            var out = (String(stdout || '') + String(stderr || '')).trim();
            var match = out.match(/Python\s+([0-9]+)\.([0-9]+)/i);
            if (!err && match) {
              var major = parseInt(match[1], 10);
              var minor = parseInt(match[2], 10);
              if (major === 3 && minor >= 11) {
                s._resolvedPython = { cmd: c.cmd, args: c.args, versionStr: out };
                cb(s._resolvedPython);
                return;
              }
            }
            tryNext();
          });
          return;
        }
        cb(null);
      };
      tryNext();
    },

    _checkPython: function (seq) {
      var s = this;
      if (seq !== undefined && seq !== this._checkSeq) return;
      if (!window.FileSystem || !window.FileSystem.childProcess) {
        this._markCheck('python', 'fail', 'No Node.js access');
        return;
      }

      this._resolvePythonCandidateAsync(function (py) {
        if (seq !== undefined && seq !== s._checkSeq) return;
        if (py) {
          s._markCheck('python', 'pass', py.versionStr);
          s._addTimer(function () { s._checkAmverge(seq); }, 80);
          return;
        }
        s._execAsync('python', ['--version'], 5000, function (_err, stdout, stderr) {
          if (seq !== undefined && seq !== s._checkSeq) return;
          var foundVer = (String(stdout || '') + String(stderr || '')).trim();
          if (foundVer) {
            s._markCheck('python', 'fail', foundVer + ' (requires Python 3.11+)');
          } else {
            s._markCheck('python', 'fail', 'Not found (requires Python 3.11+)');
          }
          s._markCheck('amverge', 'fail', 'Requires Python 3.11+');
          s._addTimer(function () { s._checkFfmpeg(seq); }, 80);
        });
      });
    },

    _checkAmverge: function (seq) {
      var s = this;
      if (seq !== undefined && seq !== this._checkSeq) return;
      var py = this._resolvedPython;
      var cmd = py ? py.cmd : 'python';
      var baseArgs = py ? py.args.slice() : [];

      var checkArgs = baseArgs.concat(['-c', 'import importlib.metadata as m; print(m.version("amverge"))']);
      this._execAsync(cmd, checkArgs, 10000, function (err, stdout) {
        if (seq !== undefined && seq !== s._checkSeq) return;
        if (!err) {
          var ver = String(stdout || '').trim();
          s._markCheck('amverge', 'pass', ver ? 'Version: ' + ver : 'Installed');
        } else {
          s._markCheck('amverge', 'fail', 'Not installed');
        }
        s._addTimer(function () { s._checkFfmpeg(seq); }, 80);
      });
    },

    _checkFfmpeg: function (seq) {
      var s = this;
      if (seq !== undefined && seq !== this._checkSeq) return;
      var fs = window.FileSystem;

      var portableFfmpeg = fs.getPortableFfmpeg ? fs.getPortableFfmpeg() : null;
      if (portableFfmpeg) {
        var parentDir = fs.path.basename(fs.path.dirname(portableFfmpeg));
        var label = (parentDir && parentDir.toLowerCase() !== 'bin') ? ('Portable (' + parentDir + ')') : 'Portable (AMVerge)';
        s._markCheck('ffmpeg', 'pass', label);
        this._addTimer(function () { s._checkGpu(seq); }, 80);
        return;
      }

      this._execAsync('ffmpeg', ['-version'], 5000, function (err) {
        if (seq !== undefined && seq !== s._checkSeq) return;
        if (!err) {
          s._markCheck('ffmpeg', 'pass', 'Found in PATH');
        } else {
          s._markCheck('ffmpeg', 'fail', 'Not found (required for video processing)');
        }
        s._addTimer(function () { s._checkGpu(seq); }, 80);
      });
    },

    _checkGpu: function (seq) {
      var s = this;
      if (seq !== undefined && seq !== this._checkSeq) return;
      var py = this._resolvedPython;
      if (!py) {
        s._markCheck('gpu', 'pass', 'No PyTorch');
        return;
      }
      var checkArgs = py.args.concat(['-c', 'import torch; print(torch.cuda.is_available())']);
      this._execAsync(py.cmd, checkArgs, 10000, function (err, stdout) {
        if (seq !== undefined && seq !== s._checkSeq) return;
        if (!err && String(stdout || '').trim() === 'True') {
          s._markCheck('gpu', 'pass', 'CUDA available');
        } else if (!err) {
          s._markCheck('gpu', 'pass', 'CPU only');
        } else {
          s._markCheck('gpu', 'pass', 'No PyTorch');
        }
      });
    },

    _markCheck: function (key, status, msg) {
      var el = document.getElementById('check-' + key);
      if (!el) return;
      el.className = 'setup-check-item ' + status;
      var icon = status === 'pass' ? 'icon-circle-check' : status === 'fail' ? 'icon-circle-x' : 'icon-circle-exclaim';
      var iconColor = status === 'pass' ? 'var(--accent)' : status === 'fail' ? '#ef4444' : '#facc15';
      var label = el.dataset.label || el.textContent.trim();
      el.innerHTML = '<svg class="icon" style="color:' + iconColor + '"><use href="#' + icon + '"/></svg> ' + escHtmlLog(label) + (msg ? ': ' + escHtmlLog(msg) : '');
      this._checkState[key] = (status === 'pass');
      this._refreshCheckActions();
    },

    _refreshCheckActions: function () {
      var pythonOk = this._checkState.python;
      var amvergeOk = this._checkState.amverge;
      var ffmpegOk = this._checkState.ffmpeg;
      var installBtn = document.getElementById('setupInstallBtn');
      var continueBtn = document.getElementById('setupContinueBtn');

      // Install button: enabled if amverge OR ffmpeg is missing
      if (installBtn) installBtn.disabled = !!(amvergeOk && ffmpegOk);

      // Continue button: requires python, amverge, AND ffmpeg
      if (continueBtn) continueBtn.disabled = !(pythonOk && amvergeOk && ffmpegOk);
    },

    installAmverge: function (cb) {
      var s = this;
      this._showStep('install');
      var fill = document.getElementById('setupProgressFill');
      var status = document.getElementById('setupStatusText');
      var actions = document.getElementById('setupInstallActions');
      if (actions) actions.style.display = 'none';

      var showFailure = function (msg) {
        status.textContent = msg;
        if (actions) actions.style.display = 'flex';
      };

      if (!window.FileSystem || !window.FileSystem.childProcess) {
        showFailure('Error: No Node.js access');
        return;
      }

      var needsFfmpeg = !this._checkState.ffmpeg;
      var needsAmverge = !this._checkState.amverge;

      var installSteps = [];
      if (needsAmverge) installSteps.push('amverge');
      if (needsFfmpeg) installSteps.push('ffmpeg');

      var currentStep = 0;
      var totalSteps = installSteps.length;
      var progressTimer = null;
      var lastPct = 0;
      var advanceTo = function (pct) {
        if (pct <= lastPct) return;
        lastPct = pct;
        fill.style.width = pct + '%';
      };
      var stopFakeProgress = function () {
        if (progressTimer) {
          clearInterval(progressTimer);
          progressTimer = null;
        }
      };
      var startFakeProgress = function (ceilingPct) {
        stopFakeProgress();
        progressTimer = setInterval(function () {
          advanceTo(Math.min(ceilingPct, lastPct + 1));
          if (lastPct >= ceilingPct) stopFakeProgress();
        }, 600);
      };

      var runStep = function (step, baseProgress, stepCeiling, label, installer) {
        advanceTo(baseProgress + 2);
        status.textContent = label;
        startFakeProgress(stepCeiling);

        installer({
          onStage: function (message) {
            status.textContent = message;
            advanceTo(Math.min(stepCeiling, baseProgress + 6));
          },
          onLine: function (message) {
            dbg('debug', 'Setup', message);
          },
          onDone: function (ok, detail) {
            stopFakeProgress();
            if (!ok) {
              showFailure('Install failed: ' + (detail || 'Unknown error'));
              dbg('error', 'Setup', detail);
              if (cb) cb(false);
              return;
            }
            currentStep++;
            runNextStep();
          }
        });
      };

      var runNextStep = function () {
        if (currentStep >= totalSteps) {
          stopFakeProgress();
          s._resolvedPython = null;
          fill.style.width = '100%';
          status.textContent = 'Installation complete';
          s._addTimer(function () {
            s._showStep('complete');
            if (cb) cb(true);
          }, 300);
          return;
        }

        var step = installSteps[currentStep];
        var baseProgress = (currentStep / totalSteps) * 100;
        var stepProgress = 100 / totalSteps;
        var stepCeiling = baseProgress + stepProgress - 6;

        if (step === 'amverge') {
          runStep(step, baseProgress, stepCeiling, 'Installing amverge package...', function (cbs) {
            window.AmvergeRuntime.install({ extras: ['edge'], gpu: false }, cbs);
          });
        } else if (step === 'ffmpeg') {
          runStep(step, baseProgress, stepCeiling, 'Installing FFmpeg...', function (cbs) {
            window.AmvergeRuntime.installFfmpeg(cbs);
          });
        } else {
          currentStep++;
          runNextStep();
        }
      };

      fill.style.width = '5%';
      runNextStep();
    },

    skip: function () {
      window.StorageManager.setItem('setup_skipped', '1');
      this._clearTimers();
      this.hide();
    },

    finish: function () {
      var isSync = (this._selectedMode === 'sync');
      window.StorageManager.setItem('setup_complete', '1');
      window.StorageManager.setItem('workflow_mode', this._selectedMode);

      if (window.App) {
        window.App.settings.syncThemeWithApp = isSync;
        window.StorageManager.saveSettings(window.App.settings);
        if (isSync) {
          window.App.syncThemeFromApp(false);
          if (window.HistoryPanel) window.HistoryPanel.syncFromDesktopApp();
        }
      }

      this._clearTimers();
      this.hide();
    }
  };

  window.ToolsSetup = ToolsSetup;
})();
