(function () {
  'use strict';

  var PREFS_KEY = 'amverge_ai_tools_prefs';

  var ToolsPanel = {
    _mode: 'depth',
    _inputPath: '',
    _selectedLayer: null,
    _tempRenderPath: '',
    _lastOutput: '',
    _packStatus: { depth: null, upscale: null },

    init: function () {
      this._loadPrefs();
      this.setMode(this._mode);
      this.onGrayscaleChange();
      this.refreshPackStatus();
    },

    _loadPrefs: function () {
      try {
        var raw = window.Storage && window.Storage.get ? window.Storage.get(PREFS_KEY) : localStorage.getItem(PREFS_KEY);
        if (!raw) return;
        var prefs = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (prefs.mode === 'upscale' || prefs.mode === 'depth') this._mode = prefs.mode;
        this._setVal('toolsDepthEncoder', prefs.depthEncoder || 'vitl');
        this._setVal('toolsDepthColormap', prefs.depthColormap || 'inferno');
        var grayEl = document.getElementById('toolsDepthGrayscale');
        if (grayEl) grayEl.checked = !!prefs.depthGrayscale;
        this._setVal('toolsUpscaleModel', prefs.upscaleModel || 'fallin_soft');
        this._setVal('toolsUpscalePreset', prefs.upscalePreset || 'high');
      } catch (e) {}
    },

    savePrefs: function () {
      var prefs = {
        mode: this._mode,
        depthEncoder: this._getVal('toolsDepthEncoder', 'vitl'),
        depthColormap: this._getVal('toolsDepthColormap', 'inferno'),
        depthGrayscale: !!(document.getElementById('toolsDepthGrayscale') && document.getElementById('toolsDepthGrayscale').checked),
        upscaleModel: this._getVal('toolsUpscaleModel', 'fallin_soft'),
        upscalePreset: this._getVal('toolsUpscalePreset', 'high')
      };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      } catch (e) {}
    },

    _getVal: function (id, fallback) {
      var el = document.getElementById(id);
      return el ? el.value : fallback;
    },

    _setVal: function (id, val) {
      var el = document.getElementById(id);
      if (el) el.value = val;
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

    onGrayscaleChange: function () {
      var gray = !!(document.getElementById('toolsDepthGrayscale') && document.getElementById('toolsDepthGrayscale').checked);
      var field = document.getElementById('toolsDepthColormapField');
      if (field) field.style.opacity = gray ? '0.45' : '1';
      var sel = document.getElementById('toolsDepthColormap');
      if (sel) sel.disabled = gray;
      this.savePrefs();
    },

    refreshPackStatus: function () {
      if (!window.AiToolsHandler) return;
      this._packStatus.depth = window.AiToolsHandler.checkPackInstalled('depth');
      this._packStatus.upscale = window.AiToolsHandler.checkPackInstalled('upscale');
      this._updatePackBanner();
      this._updateSettingsPackBadges();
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
        if (window.App && window.App.showToast) window.App.showToast('Runtime installer unavailable', 'error');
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
        el.value = this._inputPath || (this._selectedLayer ? ('[AE Layer] ' + this._selectedLayer.name) : '');
      }
      var aeRow = document.getElementById('toolsRenderFromAeRow');
      if (aeRow) {
        var hostId = window.App && window.App.csInterface && window.App.csInterface.hostEnvironment
          ? window.App.csInterface.hostEnvironment.appId : '';
        aeRow.style.display = (this._selectedLayer && hostId !== 'PPRO') ? '' : 'none';
      }
    },

    browseInput: function () {
      if (!window.FileSystem || !window.FileSystem.chooseFile) return;
      var picked = window.FileSystem.chooseFile('Select video for AI Tools');
      if (picked) this.setInputPath(picked, null);
    },

    useSelectedLayer: function () {
      var s = this;
      if (!window.App || !window.App.csInterface) {
        if (window.App && window.App.showToast) window.App.showToast('Host app bridge unavailable', 'error');
        return;
      }
      window.App.csInterface.evalScript('getSelectedLayerInfo()', function (res) {
        try {
          var info = JSON.parse(res || '{}');
          var fp = info && (info.filePath || info.path);
          var hasAeLayer = !!(info && info.ok && info.layerIndex);
          if (fp || hasAeLayer) {
            var meta = hasAeLayer ? {
              index: info.layerIndex,
              name: info.layerName || info.name || 'Layer',
              isPrecomp: info.sourceType === 'precomp' || info.sourceType === 'precomp_source' || info.sourceType === 'precomp_proxy'
            } : null;
            s.setInputPath(fp || '', meta);
            if (!fp && hasAeLayer && window.App && window.App.showToast) {
              window.App.showToast('Pre-comp selected: will render via AE Render Queue', 'info');
            }
          } else if (window.App && window.App.showToast) {
            window.App.showToast(info.sourceNote || info.message || info.error || 'No video layer selected', 'warn');
          }
        } catch (e) {
          if (window.App && window.App.showToast) window.App.showToast('Could not read selected layer', 'error');
        }
      });
    },

    _shouldRenderFromAe: function () {
      if (!this._selectedLayer || !window.App || !window.App.csInterface) return false;
      var hostId = window.App.csInterface.hostEnvironment && window.App.csInterface.hostEnvironment.appId;
      if (hostId === 'PPRO') return false;
      var chk = document.getElementById('toolsRenderFromAe');
      return !chk || !!chk.checked;
    },

    run: function () {
      if (!this._inputPath && !this._selectedLayer) {
        if (window.App && window.App.showToast) window.App.showToast('Select a layer or input video first', 'warn');
        return;
      }
      if (!this._shouldRenderFromAe() && (!this._inputPath || !window.FileSystem || !window.FileSystem.fileExists(this._inputPath))) {
        if (window.App && window.App.showToast) window.App.showToast('Input file not found on disk', 'error');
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
      var s = this;
      this._lastOutput = '';
      this._cleanupTempRender();

      if (!this._shouldRenderFromAe()) {
        this._startRun(this._inputPath, false);
        return;
      }

      var fs = window.FileSystem;
      var tempDir = fs && fs.path && fs.getTempDir ? fs.path.join(fs.getTempDir(), 'AMVerge', 'ae_renders') : '';
      if (!tempDir) {
        this._startRun(this._inputPath, false);
        return;
      }
      if (fs.createFolder) fs.createFolder(tempDir);

      this._setRunningUI(true);
      this._setProgress(5, 'Rendering layer from After Effects...');

      var escapedDir = tempDir.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      var escapedName = String(this._selectedLayer.name || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      var idx = parseInt(this._selectedLayer.index, 10) || 0;
      var script = 'renderSelectedLayerForTool("' + escapedDir + '", "' + escapedName + '", ' + idx + ')';

      window.App.csInterface.evalScript(script, function (res) {
        try {
          var parsed = JSON.parse(res || '{}');
          if (parsed && parsed.ok && parsed.filePath) {
            s._tempRenderPath = parsed.isTemp ? parsed.filePath : '';
            s._startRun(parsed.filePath, true);
            return;
          }
          var errMsg = (parsed && parsed.message) || 'AE render failed';
          if (s._inputPath && fs.fileExists(s._inputPath)) {
            if (window.App && window.App.showToast) window.App.showToast(errMsg + ' - falling back to raw file', 'warn');
            s._startRun(s._inputPath, false);
          } else {
            s._setRunningUI(false);
            s._setProgress(0, errMsg);
            if (window.App && window.App.showToast) window.App.showToast(errMsg, 'error');
          }
        } catch (e) {
          s._setRunningUI(false);
          s._setProgress(0, 'AE render failed');
          if (window.App && window.App.showToast) window.App.showToast('AE render failed', 'error');
        }
      });
    },

    _cleanupTempRender: function () {
      if (this._tempRenderPath && window.FileSystem && window.FileSystem.deleteFile) {
        window.FileSystem.deleteFile(this._tempRenderPath);
      }
      this._tempRenderPath = '';
    },

    _startRun: function (sourcePath, isTempRender) {
      var s = this;
      var suffix = this._mode === 'depth' ? '_depth' : '_upscaled';
      var outDir = (window.App && window.App.settings && window.App.settings.outputDir) || '';
      if (!outDir && isTempRender && this._inputPath && window.FileSystem && window.FileSystem.path) {
        outDir = window.FileSystem.path.dirname(this._inputPath);
      }
      var nameBasis = this._inputPath || sourcePath;
      var outputPath = window.AiToolsHandler.uniqueOutputPath(nameBasis, suffix, outDir);

      this._setRunningUI(true);
      this._setProgress(10, 'Starting ' + (this._mode === 'depth' ? 'Depth Map' : 'Upscale') + '...');

      var callbacks = {
        onProgress: function (pct, msg) {
          s._setProgress(pct, msg);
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
          var resBox = document.getElementById('toolsResultBox');
          var resPath = document.getElementById('toolsResultPath');
          if (resPath) resPath.textContent = savedPath;
          if (resBox) resBox.style.display = '';
          if (window.App && window.App.showToast) window.App.showToast('Saved: ' + window.FileSystem.getFileName(savedPath), 'success');
        },
        onCancel: function () {
          s._cleanupTempRender();
          s._setRunningUI(false);
          s._setProgress(0, 'Cancelled');
        },
        onError: function (err) {
          s._cleanupTempRender();
          s._setRunningUI(false);
          s._setProgress(0, err || 'Failed');
          if (window.App && window.App.showToast) window.App.showToast(err || 'AI tool failed', 'error');
        }
      };

      if (this._mode === 'depth') {
        window.AiToolsHandler.runDepthMap(sourcePath, outputPath, {
          encoder: this._getVal('toolsDepthEncoder', 'vitl'),
          colormap: this._getVal('toolsDepthColormap', 'inferno'),
          grayscale: !!(document.getElementById('toolsDepthGrayscale') && document.getElementById('toolsDepthGrayscale').checked)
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
      if (window.AiToolsHandler) window.AiToolsHandler.abort();
    },

    _setRunningUI: function (running) {
      var runBtn = document.getElementById('toolsRunBtn');
      var cancelBtn = document.getElementById('toolsCancelBtn');
      var progBox = document.getElementById('toolsProgressBox');
      var resBox = document.getElementById('toolsResultBox');
      if (runBtn) runBtn.disabled = running;
      if (cancelBtn) cancelBtn.style.display = running ? '' : 'none';
      if (progBox) progBox.style.display = '';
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
      if (!this._lastOutput || !window.App || !window.App.csInterface) return;
      var escaped = this._lastOutput.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      var hostId = window.App.csInterface.hostEnvironment && window.App.csInterface.hostEnvironment.appId;
      var targetIdx = (this._selectedLayer && this._selectedLayer.index) ? parseInt(this._selectedLayer.index, 10) : 0;
      var fn = hostId === 'PPRO'
        ? 'importClipToPremiere("' + escaped + '")'
        : 'importToolOutputToAE("' + escaped + '", ' + targetIdx + ', false)';
      window.App.csInterface.evalScript(fn, function () {
        if (window.App && window.App.showToast) window.App.showToast('Imported into project', 'success');
      });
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
