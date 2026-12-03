(function () {
  'use strict';

  var PREFS_KEY = 'amverge_ai_tools_prefs';

  var ToolsPanel = {
    _mode: 'depth',
    _inputPath: '',
    _selectedLayer: null,
    _tempRenderPath: '',
    _captureDir: '',
    _progressBase: 0,
    _cancelled: false,
    _ffmpegProc: null,
    _running: false,
    _lastOutput: '',
    _player: null,
    _packStatus: { depth: null, upscale: null },
    _gpuInfo: null,
    _hasSavedPrefs: false,

    init: function () {
      this._loadPrefs();
      this.setMode(this._mode);
      this.syncVisibility();
      var s = this;
      setTimeout(function () {
        s.detectGpu();
        var en = s.getEnabledTools();
        if (en.depth || en.upscale) s.refreshPackStatus();
      }, 300);
      if (window.VideoPlayer && window.VideoPlayer.create) {
        this._player = window.VideoPlayer.create({
          wrapper: 'toolsPlayer',
          video: 'toolsVideo',
          playBtn: 'tlPlayBtn',
          timeLabel: 'tlTime',
          progress: 'tlProgress',
          progressBar: 'tlProgressBar',
          volumeControl: 'tlVolumeControl',
          muteBtn: 'tlMuteBtn',
          volumeSlider: 'tlVolume',
          fullscreenBtn: 'tlFullscreenBtn',
          canvas: 'toolsCanvas'
        });
      }
    },

    _showPlayer: function (filePath) {
      var player = this._player;
      var box = document.getElementById('toolsPlayerBox');
      var live = document.getElementById('toolsPreviewBox');
      if (!player || !player.wrapper || !box || !window.FileSystem) return;
      if (live) live.style.display = 'none';
      box.style.display = '';
      player.load(window.FileSystem.fileUrl(filePath));
    },

    _hidePlayer: function () {
      var box = document.getElementById('toolsPlayerBox');
      if (this._player && this._player.wrapper) this._player.clear();
      if (box) box.style.display = 'none';
    },

    _loadPrefs: function () {
      try {
        var raw = window.Storage && window.Storage.get ? window.Storage.get(PREFS_KEY) : localStorage.getItem(PREFS_KEY);
        if (!raw) {
          this._hasSavedPrefs = false;
          this._setVal('toolsDepthColormap', 'grayscale');
          return;
        }
        this._hasSavedPrefs = true;
        var prefs = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (prefs.mode === 'upscale' || prefs.mode === 'depth') this._mode = prefs.mode;
        this._setVal('toolsDepthEncoder', prefs.depthEncoder || 'vits');
        this._setVal('toolsDepthColormap', prefs.depthGrayscale ? 'grayscale' : (prefs.depthColormap || 'grayscale'));
        this._setVal('toolsUpscaleModel', prefs.upscaleModel || 'fallin_soft');
        this._setVal('toolsUpscalePreset', prefs.upscalePreset || 'high');
      } catch (e) {}
    },

    savePrefs: function () {
      var prefs = {
        mode: this._mode,
        depthEncoder: this._getVal('toolsDepthEncoder', 'vits'),
        depthColormap: this._getVal('toolsDepthColormap', 'grayscale'),
        upscaleModel: this._getVal('toolsUpscaleModel', 'fallin_soft'),
        upscalePreset: this._getVal('toolsUpscalePreset', 'high')
      };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
        this._hasSavedPrefs = true;
      } catch (e) {}
      this._updateVramWarning();
    },

    _getRecommendedForGpu: function (gpu) {
      var vram = gpu && gpu.vramGb !== null && gpu.vramGb !== undefined ? gpu.vramGb : 4;
      if (vram <= 0) {
        return { depthEncoder: 'vits', upscaleModel: 'shufflecugan', upscalePreset: 'fast', tier: 'CPU' };
      }
      if (vram <= 4.5) {
        return { depthEncoder: 'vits', upscaleModel: 'shufflecugan', upscalePreset: 'balanced', tier: 'Low VRAM' };
      }
      if (vram <= 7.5) {
        return { depthEncoder: 'vitb', upscaleModel: 'fallin_soft', upscalePreset: 'high', tier: 'Mid VRAM' };
      }
      return { depthEncoder: 'vitl', upscaleModel: 'fallin_soft', upscalePreset: 'high', tier: 'High VRAM' };
    },

    detectGpu: function () {
      var fs = window.FileSystem;
      if (!fs || !fs.childProcess || !fs.childProcess.execFile) return;
      var s = this;
      try {
        fs.childProcess.execFile(
          'nvidia-smi',
          ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
          { timeout: 2500, windowsHide: true },
          function (err, stdout) {
            if (!err && stdout) {
              var line = String(stdout).trim().split(/\r?\n/)[0] || '';
              var parts = line.split(',');
              if (parts.length >= 2) {
                var name = parts[0].trim();
                var vramMb = parseFloat(parts[1].trim());
                var vramGb = isNaN(vramMb) ? null : Math.round((vramMb / 1024) * 10) / 10;
                s._gpuInfo = { name: name, vramGb: vramGb };
                s._renderGpuAdvisor();
                return;
              }
            }
            s._gpuInfo = { name: 'CPU / Integrated GPU', vramGb: 0 };
            s._renderGpuAdvisor();
          }
        );
      } catch (e) {}
    },

    _renderGpuAdvisor: function () {
      var bar = document.getElementById('toolsGpuBar');
      var lbl = document.getElementById('toolsGpuLabel');
      if (!this._gpuInfo || !bar || !lbl) return;
      var txt = this._gpuInfo.name;
      if (this._gpuInfo.vramGb && this._gpuInfo.vramGb > 0) {
        txt += ' (' + this._gpuInfo.vramGb.toFixed(1) + ' GB VRAM)';
      }
      lbl.textContent = txt;
      bar.style.display = '';
      if (!this._hasSavedPrefs) {
        this.applyRecommendedSettings(true);
      } else {
        this._updateVramWarning();
      }
    },

    applyRecommendedSettings: function (silent) {
      var rec = this._getRecommendedForGpu(this._gpuInfo);
      this._setVal('toolsDepthEncoder', rec.depthEncoder);
      this._setVal('toolsDepthColormap', 'grayscale');
      this._setVal('toolsUpscaleModel', rec.upscaleModel);
      this._setVal('toolsUpscalePreset', rec.upscalePreset);
      if (window.CustomSelect) {
        var ids = ['toolsDepthEncoder', 'toolsDepthColormap', 'toolsUpscaleModel', 'toolsUpscalePreset'];
        for (var i = 0; i < ids.length; i++) {
          var sel = document.getElementById(ids[i]);
          if (sel) window.CustomSelect.syncLabel(sel);
        }
      }
      this.savePrefs();
      if (!silent) {
        this._toast('Applied recommended settings for ' + (this._gpuInfo ? this._gpuInfo.name : 'your GPU'), 'success');
      }
    },

    _updateVramWarning: function () {
      var box = document.getElementById('toolsVramWarn');
      var msg = document.getElementById('toolsVramWarnMsg');
      if (!box || !msg || !this._gpuInfo) return;
      var vram = this._gpuInfo.vramGb;
      var enc = this._getVal('toolsDepthEncoder', 'vits');
      if (this._mode === 'depth' && vram !== null && vram <= 4.5 && enc === 'vitl') {
        msg.textContent = 'Large (vitl) needs ~6 GB VRAM and can crash on ' + (vram > 0 ? vram.toFixed(1) + ' GB GPUs' : 'CPU') + '. Small (vits) is recommended.';
        box.style.display = '';
      } else if (this._mode === 'depth' && vram === 0 && enc === 'vitb') {
        msg.textContent = 'Base (vitb) is very slow on CPU. Small (vits) is recommended.';
        box.style.display = '';
      } else {
        box.style.display = 'none';
      }
    },

    _getVal: function (id, fallback) {
      var el = document.getElementById(id);
      return el ? el.value : fallback;
    },

    _setVal: function (id, val) {
      var el = document.getElementById(id);
      if (el) el.value = val;
    },

    _toast: function (msg, type) {
      if (window.showToast) window.showToast(msg, type);
    },

    _isPremiere: function () {
      return !!(window.App && window.App.isPremiereHost && window.App.isPremiereHost());
    },

    _evalScript: function (script, callback) {
      if (!window.__adobe_cep__ || !window.__adobe_cep__.evalScript) return false;
      window.__adobe_cep__.evalScript(script, callback);
      return true;
    },

    setMode: function (mode) {
      this._mode = mode === 'upscale' ? 'upscale' : 'depth';
      var depthBtn = document.getElementById('toolsModeDepth');
      var upBtn = document.getElementById('toolsModeUpscale');
      var depthOpts = document.getElementById('toolsDepthOptions');
      var upOpts = document.getElementById('toolsUpscaleOptions');
      var runLabel = document.getElementById('toolsRunBtnLabel');

      if (depthBtn) depthBtn.classList.toggle('active', this._mode === 'depth');
      if (upBtn) upBtn.classList.toggle('active', this._mode === 'upscale');
      if (depthOpts) depthOpts.style.display = this._mode === 'depth' ? '' : 'none';
      if (upOpts) upOpts.style.display = this._mode === 'upscale' ? '' : 'none';
      if (runLabel) runLabel.textContent = this._mode === 'depth' ? 'Generate Depth Map' : 'Upscale Video (2x)';

      this.savePrefs();
      this._updatePackBanner();
    },

    refreshPackStatus: function () {
      if (!window.AiToolsHandler) return;
      this._packStatus.depth = window.AiToolsHandler.checkPackInstalled('depth');
      this._packStatus.upscale = window.AiToolsHandler.checkPackInstalled('upscale');
      this._updatePackBanner();
      this._updateSettingsPackBadges();
      this.syncVisibility();
    },

    getEnabledTools: function () {
      var s = (window.App && window.App.settings) ? window.App.settings : {};
      return {
        depth: s.depthPassEnabled === true,
        upscale: s.upscalePassEnabled === true
      };
    },

    toggleTool: function (kind, enabled) {
      if (!window.App || !window.App.settings) return;
      var key = kind === 'upscale' ? 'upscalePassEnabled' : 'depthPassEnabled';
      window.App.settings[key] = !!enabled;
      if (window.StorageManager && window.StorageManager.saveSettings) {
        window.StorageManager.saveSettings(window.App.settings);
      }
      this.syncVisibility();
      if (enabled && this._packStatus[kind] === false) {
        this.installPack(kind);
      }
    },

    syncVisibility: function () {
      var enabled = this.getEnabledTools();
      var anyEnabled = enabled.depth || enabled.upscale;
      var bothEnabled = enabled.depth && enabled.upscale;

      var sidebarBtn = document.getElementById('sidebarToolsBtn');
      if (sidebarBtn) sidebarBtn.style.display = anyEnabled ? '' : 'none';

      var depthBtn = document.getElementById('toolsModeDepth');
      var upBtn = document.getElementById('toolsModeUpscale');
      if (depthBtn) depthBtn.style.display = enabled.depth ? '' : 'none';
      if (upBtn) upBtn.style.display = enabled.upscale ? '' : 'none';

      var toggleGroup = depthBtn ? depthBtn.parentNode : null;
      if (toggleGroup && toggleGroup.classList && toggleGroup.classList.contains('tools-mode-toggle')) {
        toggleGroup.style.display = bothEnabled ? '' : 'none';
      }

      if (!anyEnabled) {
        var toolsPage = document.getElementById('page-tools');
        if (toolsPage && toolsPage.classList.contains('active') && window.App && window.App.goHome) {
          window.App.goHome();
        }
        return;
      }

      if (this._mode === 'depth' && !enabled.depth) {
        this.setMode('upscale');
      } else if (this._mode === 'upscale' && !enabled.upscale) {
        this.setMode('depth');
      }
    },

    _updatePackBanner: function () {
      var banner = document.getElementById('toolsPackBanner');
      if (!banner) return;
      var installed = this._packStatus[this._mode];
      if (installed === false) {
        var title = document.getElementById('toolsPackTitle');
        var desc = document.getElementById('toolsPackDesc');
        if (title) title.textContent = (this._mode === 'depth' ? 'Depth Map' : 'Upscaling') + ' pack not installed';
        if (desc) desc.textContent = 'Optional pack installs into the shared AMVerge Python runtime.';
        banner.style.display = '';
      } else {
        banner.style.display = 'none';
      }
    },

    _updateSettingsPackBadges: function () {
      var depthBtn = document.getElementById('settingsInstallDepthBtn');
      var upBtn = document.getElementById('settingsInstallUpscaleBtn');
      if (depthBtn) {
        depthBtn.textContent = this._packStatus.depth ? 'Installed' : 'Install';
        depthBtn.disabled = !!this._packStatus.depth;
      }
      if (upBtn) {
        upBtn.textContent = this._packStatus.upscale ? 'Installed' : 'Install';
        upBtn.disabled = !!this._packStatus.upscale;
      }
    },

    installPack: function (kind, onDone) {
      if (!window.AiInstallModal || typeof window.AiInstallModal.openRuntimeJob !== 'function') {
        this._toast('Runtime installer unavailable', 'error');
        return;
      }
      var s = this;
      var label = kind === 'upscale' ? 'Upscaling' : 'Depth Map';
      window.AiInstallModal.openRuntimeJob({
        title: 'Install ' + label + ' Pack',
        lede: 'Installs optional ' + label + ' dependencies into the shared AMVerge Python environment.',
        note: 'Shared with AMVerge Desktop. Model weights download automatically on first run.',
        job: { extras: [kind], gpu: true },
        onFinished: function (ok) {
          s.refreshPackStatus();
          if (ok && typeof onDone === 'function') onDone();
        }
      });
    },

    installCurrentPack: function () {
      this.installPack(this._mode);
    },

    setInputPath: function (filePath, layerMeta) {
      this._inputPath = filePath || '';
      this._selectedLayer = layerMeta || null;
      var el = document.getElementById('toolsInputPath');
      if (el) {
        el.value = this._selectedLayer ? this._selectedLayer.name : this._inputPath;
        el.title = this._inputPath;
      }
    },

    browseInput: function () {
      if (!window.FileSystem || !window.FileSystem.chooseFile) return;
      var picked = window.FileSystem.chooseFile('Select video for AI Tools');
      if (picked) this.setInputPath(picked, null);
    },

    onLayerSelectionChanged: function (info) {
      if (this._running || !info || !info.ok) return;
      var fp = info.filePath || info.path;
      var hasAeLayer = !!info.layerIndex;
      if (!fp && !hasAeLayer) return;
      var meta = hasAeLayer ? {
        index: info.layerIndex,
        name: info.layerName || info.name || 'Layer',
        isPrecomp: info.sourceType === 'precomp' || info.sourceType === 'precomp_source' || info.sourceType === 'precomp_proxy'
      } : null;
      this.setInputPath(fp || '', meta);
    },

    _shouldRenderFromAe: function () {
      return !!this._selectedLayer && !this._isPremiere() && !!window.__adobe_cep__;
    },

    run: function () {
      if (!this._inputPath && !this._selectedLayer) {
        this._toast('Select a layer or input video first', 'warn');
        return;
      }
      if (!this._shouldRenderFromAe() && (!this._inputPath || !window.FileSystem || !window.FileSystem.fileExists(this._inputPath))) {
        this._toast('Input file not found on disk', 'error');
        return;
      }
      var s = this;
      this.refreshPackStatus();
      if (!this._packStatus[this._mode]) {
        this.installPack(this._mode, function () { s._prepareAndRun(); });
        return;
      }
      this._prepareAndRun();
    },

    _prepareAndRun: function () {
      this._lastOutput = '';
      this._cancelled = false;
      this._progressBase = 0;
      this._cleanupTempRender();

      if (!this._shouldRenderFromAe()) {
        this._startRun(this._inputPath, false);
        return;
      }
      this._captureFromAe();
    },

    _parseJson: function (raw) {
      try { return JSON.parse(raw || '{}'); } catch (e) { return null; }
    },

    _scaled: function (pct) {
      return this._progressBase + pct * (100 - this._progressBase) / 100;
    },

    _captureFailed: function (message) {
      var fsys = window.FileSystem;
      if (this._inputPath && fsys && fsys.fileExists(this._inputPath)) {
        this._toast(message + ' - falling back to raw file', 'warn');
        this._progressBase = 0;
        this._startRun(this._inputPath, false);
        return;
      }
      this._setRunningUI(false);
      this._setProgress(0, message);
      this._toast(message, 'error');
    },

    _abortCapture: function (cancelled, message) {
      this._evalScript('endLayerCapture()', function () {});
      this._cleanupTempRender();
      if (cancelled) {
        this._setRunningUI(false);
        this._setProgress(0, 'Cancelled');
        this._toast('Cancelled', 'info');
        return;
      }
      this._captureFailed(message);
    },

    _captureFromAe: function () {
      var s = this;
      var fsys = window.FileSystem;
      var proxy = window.PreviewProxy;
      if (proxy && proxy._resolveBinaries) proxy._resolveBinaries();
      var ffmpeg = proxy && proxy._ffmpeg;
      if (!ffmpeg || !fsys || !fsys.path || !fsys.getTempDir || !fsys.createFolder) {
        this._captureFailed('ffmpeg not found');
        return;
      }

      var dir = fsys.path.join(fsys.getTempDir(), 'AMVerge', 'ae_capture', String(new Date().getTime()));
      fsys.createFolder(fsys.path.join(dir, 'frames'));
      this._captureDir = dir;
      this._setRunningUI(true);
      this._setProgress(1, 'Reading layer from After Effects...');

      var name = String(this._selectedLayer.name || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      var idx = parseInt(this._selectedLayer.index, 10) || 0;
      this._evalScript('beginLayerCapture(' + idx + ', "' + name + '")', function (res) {
        var info = s._parseJson(res);
        if (!info || !info.ok) {
          s._abortCapture(false, (info && info.message) || 'Could not read the layer from After Effects');
          return;
        }
        s._captureFrames(info, ffmpeg, dir);
      });
    },

    _captureFrames: function (info, ffmpeg, dir) {
      var s = this;
      var fsys = window.FileSystem;
      var total = info.frames;
      var i = 0;
      var next = function () {
        if (s._cancelled) {
          s._abortCapture(true);
          return;
        }
        if (i >= total) {
          s._encodeCapture(info, ffmpeg, dir);
          return;
        }
        s._setProgress(1 + 39 * i / total, 'Capturing frame ' + (i + 1) + ' of ' + total + '...');
        var file = fsys.path.join(dir, 'frames', 'f_' + ('00000' + i).slice(-5) + '.png').replace(/\\/g, '/');
        var time = info.start + i * info.step;
        s._evalScript('captureCompFrame(' + time.toFixed(6) + ', "' + file.replace(/"/g, '\\"') + '")', function (res) {
          var done = s._parseJson(res);
          if (done && done.ok === false) {
            s._abortCapture(false, done.message || 'Frame capture failed');
            return;
          }
          s._waitForPng(file, 30000, function (ok) {
            if (!ok) {
              s._abortCapture(false, 'After Effects did not finish writing frame ' + (i + 1));
              return;
            }
            i++;
            setTimeout(next, 0);
          });
        });
      };
      next();
    },

    _pngComplete: function (file) {
      var nodeFs = window.FileSystem && window.FileSystem.fs;
      if (!nodeFs) return false;
      var fd = null;
      try {
        var size = nodeFs.statSync(file).size;
        if (size < 20) return false;
        var tail = typeof Buffer.alloc === 'function' ? Buffer.alloc(8) : new Buffer(8);
        fd = nodeFs.openSync(file, 'r');
        nodeFs.readSync(fd, tail, 0, 8, size - 8);
        return tail[0] === 0x49 && tail[1] === 0x45 && tail[2] === 0x4E && tail[3] === 0x44;
      } catch (e) {
        return false;
      } finally {
        if (fd !== null) {
          try { nodeFs.closeSync(fd); } catch (e2) {}
        }
      }
    },

    _waitForPng: function (file, timeoutMs, done) {
      var s = this;
      var started = new Date().getTime();
      var poll = function () {
        if (s._cancelled || s._pngComplete(file)) {
          done(true);
          return;
        }
        if (new Date().getTime() - started > timeoutMs) {
          done(false);
          return;
        }
        setTimeout(poll, 25);
      };
      poll();
    },

    _encodeCapture: function (info, ffmpeg, dir) {
      var s = this;
      var fsys = window.FileSystem;
      this._evalScript('endLayerCapture()', function () {});
      this._setProgress(40, 'Preparing captured frames...');

      var out = fsys.path.join(dir, 'capture.mp4');
      var args = [
        '-y', '-framerate', String(info.frameRate),
        '-i', fsys.path.join(dir, 'frames', 'f_%05d.png'),
        '-vf', 'format=rgba,premultiply=inplace=1,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12',
        '-pix_fmt', 'yuv420p', '-an', out
      ];
      var proc;
      try {
        proc = fsys.childProcess.spawn(ffmpeg, args, { windowsHide: true });
      } catch (e) {
        this._abortCapture(false, 'Could not start ffmpeg');
        return;
      }
      this._ffmpegProc = proc;
      var finished = false;
      var finish = function (code) {
        if (finished) return;
        finished = true;
        s._ffmpegProc = null;
        if (s._cancelled) {
          s._abortCapture(true);
          return;
        }
        if (code !== 0 || !fsys.fileExists(out)) {
          s._abortCapture(false, 'Could not encode the captured frames');
          return;
        }
        s._removeTree(fsys.path.join(dir, 'frames'));
        s._tempRenderPath = out;
        s._progressBase = 45;
        s._startRun(out, true);
      };
      proc.on('close', finish);
      proc.on('error', function () { finish(-1); });
    },

    _removeTree: function (target) {
      var fsys = window.FileSystem;
      var nodeFs = fsys && fsys.fs;
      if (!target || !nodeFs || !fsys.path) return;
      try {
        var stat = nodeFs.statSync(target);
        if (!stat.isDirectory()) {
          nodeFs.unlinkSync(target);
          return;
        }
        var names = nodeFs.readdirSync(target);
        for (var i = 0; i < names.length; i++) this._removeTree(fsys.path.join(target, names[i]));
        nodeFs.rmdirSync(target);
      } catch (e) {}
    },

    _cleanupTempRender: function () {
      var dir = this._captureDir;
      this._captureDir = '';
      this._tempRenderPath = '';
      if (dir) this._removeTree(dir);
    },

    _startRun: function (sourcePath, isTempRender) {
      var s = this;
      var fsys = window.FileSystem;
      var suffix = this._mode === 'depth' ? '_depth' : '_upscaled';
      var outDir = (window.App && window.App.settings && window.App.settings.outputDir) || '';
      if (!outDir && this._inputPath && fsys && fsys.path) outDir = fsys.path.dirname(this._inputPath);
      if (!outDir && fsys && fsys.path) outDir = fsys.path.join(fsys.getHomeDir(), 'Videos', 'AMVerge AI Tools');
      if (outDir && fsys && fsys.createFolder) fsys.createFolder(outDir);
      var layerName = '';
      if (this._selectedLayer) {
        layerName = String(this._selectedLayer.name || '').replace(/[<>:"\/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '') || 'Layer';
      }
      var nameBasis = this._inputPath || (layerName ? layerName + '.mp4' : sourcePath);
      var outputPath = window.AiToolsHandler.uniqueOutputPath(nameBasis, suffix, outDir);

      this._setRunningUI(true);
      this._setProgress(this._scaled(10), 'Starting ' + (this._mode === 'depth' ? 'Depth Map' : 'Upscale') + '...');

      var callbacks = {
        onProgress: function (pct, msg) {
          s._setProgress(s._scaled(pct), msg);
        },
        onPreview: function (tag, imgPath, seq) {
          var box = document.getElementById('toolsPreviewBox');
          var img = document.getElementById('toolsPreviewImg');
          if (box && img && imgPath && window.FileSystem) {
            img.src = window.FileSystem.fileUrl(imgPath) + '?v=' + encodeURIComponent(seq);
            box.style.display = '';
          }
        },
        onComplete: function (savedPath) {
          s._cleanupTempRender();
          s._setRunningUI(false);
          s._setProgress(100, 'Complete');
          s._lastOutput = savedPath;
          s._showPlayer(savedPath);
          var resBox = document.getElementById('toolsResultBox');
          var resPath = document.getElementById('toolsResultPath');
          if (resPath) resPath.textContent = savedPath;
          if (resBox) resBox.style.display = '';
          s._toast('Saved: ' + window.FileSystem.getFileName(savedPath), 'success');
        },
        onCancel: function () {
          s._cleanupTempRender();
          s._setRunningUI(false);
          s._setProgress(0, 'Cancelled');
          s._toast('Cancelled', 'info');
        },
        onError: function (err) {
          s._cleanupTempRender();
          s._setRunningUI(false);
          s._setProgress(0, err || 'Failed');
          s._toast(err || 'AI tool failed', 'error');
        }
      };

      if (this._mode === 'depth') {
        window.AiToolsHandler.runDepthMap(sourcePath, outputPath, {
          encoder: this._getVal('toolsDepthEncoder', 'vitl'),
          colormap: this._getVal('toolsDepthColormap', 'inferno'),
          grayscale: this._getVal('toolsDepthColormap', 'inferno') === 'grayscale'
        }, callbacks);
      } else {
        window.AiToolsHandler.runUpscale(sourcePath, outputPath, {
          model: this._getVal('toolsUpscaleModel', 'fallin_soft'),
          scale: 2,
          preset: this._getVal('toolsUpscalePreset', 'high')
        }, callbacks);
      }
    },

    cancel: function () {
      this._cancelled = true;
      if (this._ffmpegProc) {
        try { this._ffmpegProc.kill(); } catch (e) {}
      }
      if (window.AiToolsHandler) window.AiToolsHandler.abort();
    },

    _setRunningUI: function (running) {
      this._running = !!running;
      var runBtn = document.getElementById('toolsRunBtn');
      var cancelBtn = document.getElementById('toolsCancelBtn');
      var progress = document.getElementById('toolsRunProgress');
      var resBox = document.getElementById('toolsResultBox');
      if (running) this._hidePlayer();
      if (runBtn) runBtn.style.display = running ? 'none' : '';
      if (progress) progress.style.display = running ? '' : 'none';
      if (cancelBtn) cancelBtn.style.display = running ? '' : 'none';
      if (running && resBox) resBox.style.display = 'none';
    },

    _setProgress: function (pct, msg) {
      var fill = document.getElementById('toolsProgressFill');
      var txt = document.getElementById('toolsProgressText');
      var pctEl = document.getElementById('toolsProgressPct');
      if (fill) fill.style.width = Math.round(pct) + '%';
      if (txt) txt.textContent = msg || '';
      if (pctEl) pctEl.textContent = Math.round(pct) + '%';
    },

    importResult: function () {
      if (!this._lastOutput) return;
      var s = this;
      var escaped = this._lastOutput.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      var targetIdx = (this._selectedLayer && this._selectedLayer.index) ? parseInt(this._selectedLayer.index, 10) : 0;
      var fn = this._isPremiere()
        ? 'importClipToPremiere("' + escaped + '")'
        : 'importToolOutputToAE("' + escaped + '", ' + targetIdx + ', false)';
      var sent = this._evalScript(fn, function (res) {
        var parsed = null;
        try { parsed = JSON.parse(res || '{}'); } catch (e) {}
        if (parsed && parsed.ok) {
          s._toast('Imported into project', 'success');
        } else {
          s._toast((parsed && parsed.message) || 'Import failed', 'error');
        }
      });
      if (!sent) this._toast('Host app bridge unavailable', 'error');
    },

    revealResult: function () {
      if (!this._lastOutput || !window.FileSystem || !window.FileSystem.childProcess) return;
      try {
        if (process.platform === 'win32') {
          window.FileSystem.childProcess.spawn('explorer', ['/select,', this._lastOutput], { windowsHide: true });
        } else if (process.platform === 'darwin') {
          window.FileSystem.childProcess.spawn('open', ['-R', this._lastOutput]);
        }
      } catch (e) {}
    }
  };

  window.ToolsPanel = ToolsPanel;
})();
