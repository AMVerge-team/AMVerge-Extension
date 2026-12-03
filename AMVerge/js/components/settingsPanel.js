(function () {
  var COLOR_PRESETS = [
    { accent: '#22c55e', gradient: '#001a00' },
    { accent: '#3b82f6', gradient: '#000f1f' },
    { accent: '#ef4444', gradient: '#1a0000' },
    { accent: '#eab308', gradient: '#1a1400' },
    { accent: '#8b5cf6', gradient: '#0f0020' },
    { accent: '#f43f5e', gradient: '#1a0008' },
    { accent: '#06b6d4', gradient: '#001a1f' },
    { accent: '#f97316', gradient: '#1a0d00' },
    { accent: '#ffffff', gradient: '#141414' },
    { accent: '#bebebe', gradient: '#0f0f0f' },
    { accent: '#6366f1', gradient: '#06061f' },
    { accent: '#a855f7', gradient: '#14002b' }
  ];

  var SettingsPanel = {
    _activeSubTab: 'general',

    init: function (app) {
      this.app = app;
      this._buildColorPresets();
      this.switchSubTab(this._activeSubTab);
      var s = this;
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          var page = document.getElementById('page-settings');
          if (page && page.classList.contains('active')) {
            s.close();
          }
        }
      });
    },

    close: function () {
      if (window.App && typeof window.App.goHome === 'function') {
        window.App.goHome();
      }
    },

    switchSubTab: function (tab) {
      this._activeSubTab = tab || 'general';
      var btns = document.querySelectorAll('[data-settings-tab-btn]');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('active', btns[i].getAttribute('data-settings-tab-btn') === this._activeSubTab);
      }
      var panes = document.querySelectorAll('[data-settings-tab]');
      for (var j = 0; j < panes.length; j++) {
        panes[j].classList.toggle('active', panes[j].getAttribute('data-settings-tab') === this._activeSubTab);
      }
      if (this._activeSubTab === 'ai' && window.ToolsPanel) {
        window.ToolsPanel.refreshPackStatus();
      }
      if (this._activeSubTab === 'storage') {
        this.updateCacheUsage();
        this.refreshStorageBreakdown();
      }
    },

    setSearch: function (q) {
      var query = String(q || '').toLowerCase().trim();
      var clearBtn = document.getElementById('settingsSearchClear');
      if (clearBtn) clearBtn.style.display = query ? 'inline-flex' : 'none';

      var panes = document.querySelectorAll('[data-settings-tab]');
      var emptyEl = document.getElementById('settingsSearchEmpty');
      if (!query) {
        for (var i = 0; i < panes.length; i++) {
          var isAct = panes[i].getAttribute('data-settings-tab') === this._activeSubTab;
          panes[i].classList.toggle('active', isAct);
          var allRows = panes[i].querySelectorAll('.settings-row');
          for (var r = 0; r < allRows.length; r++) allRows[r].style.display = '';
          var allBlocks = panes[i].querySelectorAll('.settings-section-block');
          for (var b = 0; b < allBlocks.length; b++) allBlocks[b].style.display = '';
        }
        if (emptyEl) emptyEl.style.display = 'none';
        return;
      }

      var totalMatches = 0;
      for (var p = 0; p < panes.length; p++) {
        var pane = panes[p];
        var paneMatches = 0;
        var blocks = pane.querySelectorAll('.settings-section-block');
        for (var k = 0; k < blocks.length; k++) {
          var block = blocks[k];
          var rows = block.querySelectorAll('.settings-row');
          var blockMatches = 0;
          for (var j = 0; j < rows.length; j++) {
            var text = (rows[j].textContent || '').toLowerCase();
            var hit = text.indexOf(query) !== -1;
            rows[j].style.display = hit ? '' : 'none';
            if (hit) blockMatches++;
          }
          block.style.display = blockMatches > 0 ? '' : 'none';
          paneMatches += blockMatches;
        }
        pane.classList.toggle('active', paneMatches > 0);
        totalMatches += paneMatches;
      }
      if (emptyEl) emptyEl.style.display = totalMatches === 0 ? '' : 'none';
    },

    clearSearch: function () {
      var input = document.getElementById('settingsSearchInput');
      if (input) input.value = '';
      this.setSearch('');
    },

    populate: function (settings) {
      document.getElementById('settingsPythonPath').value = settings.pythonPath || '';
      document.getElementById('settingsOutputDir').value = settings.outputDir || '';
      document.getElementById('settingsAppRuntimePath').value = settings.appRuntimePath || '';
      document.getElementById('settingsAppEpisodesPath').value = settings.appEpisodesPath || '';
      var detection = document.getElementById('settingsDetectionMethod');
      detection.value = settings.detectionMethod || 'transnetv2_gpu';
      // assigning .value fires nothing, so the styled label has to be told
      if (window.CustomSelect) window.CustomSelect.syncLabel(detection);
      document.getElementById('settingsLayerPrefix').value = settings.layerPrefix || 'AMVerge_';
      document.getElementById('settingsAutoScale').checked = settings.autoScale !== false;
      var limitBox = document.getElementById('settingsMaxCacheGB');
      if (limitBox) limitBox.value = settings.maxCacheGB !== undefined ? settings.maxCacheGB : 20;

      var syncCheckbox = document.getElementById('settingsSyncTheme');
      if (syncCheckbox) syncCheckbox.checked = settings.syncThemeWithApp === true;

      var opacityInput = document.getElementById('settingsBgOpacity');
      if (opacityInput) opacityInput.value = settings.backgroundOpacity !== undefined ? settings.backgroundOpacity : 1;
      var opacityLabel = document.getElementById('bgOpacityValue');
      if (opacityLabel) opacityLabel.textContent = Math.round((settings.backgroundOpacity !== undefined ? settings.backgroundOpacity : 1) * 100) + '%';

      var blurInput = document.getElementById('settingsBgBlur');
      if (blurInput) blurInput.value = settings.backgroundBlur || 0;
      var blurLabel = document.getElementById('bgBlurValue');
      if (blurLabel) blurLabel.textContent = (settings.backgroundBlur || 0) + 'px';

      var speedInput = document.getElementById('settingsPreviewSpeed');
      if (speedInput) speedInput.value = settings.gridPreviewSpeed || 1.0;
      var speedLabel = document.getElementById('previewSpeedValue');
      if (speedLabel) speedLabel.textContent = (settings.gridPreviewSpeed || 1.0).toFixed(1) + 'x';

      var timestampsBox = document.getElementById('settingsShowTimestamps');
      if (timestampsBox) timestampsBox.checked = settings.showClipTimestamps !== false;

      var depthEnableBox = document.getElementById('settingsEnableDepth');
      if (depthEnableBox) depthEnableBox.checked = settings.depthPassEnabled === true;
      var upscaleEnableBox = document.getElementById('settingsEnableUpscale');
      if (upscaleEnableBox) upscaleEnableBox.checked = settings.upscalePassEnabled === true;

      var clearBtn = document.getElementById('clearBgMediaBtn');
      var btnLabel = document.getElementById('bgMediaBtnLabel');
      if (clearBtn) clearBtn.style.display = settings.backgroundImagePath ? 'inline-flex' : 'none';
      if (btnLabel) btnLabel.textContent = settings.backgroundImagePath ? 'Change' : 'Upload';

      // opacity and blur only act on a background image, so they are hidden
      // until there is one rather than sitting there doing nothing
      var hasBackground = !!settings.backgroundImagePath;
      var opacityRow = document.getElementById('bgOpacityRow');
      var blurRow = document.getElementById('bgBlurRow');
      if (opacityRow) opacityRow.style.display = hasBackground ? '' : 'none';
      if (blurRow) blurRow.style.display = hasBackground ? '' : 'none';

      var hexInput = document.getElementById('hexInput');
      var color = settings.accentColor || '#22c55e';
      if (hexInput) hexInput.value = color.replace('#', '');
      var presetItems = document.querySelectorAll('.color-preset-item');
      for (var i = 0; i < presetItems.length; i++) {
        presetItems[i].classList.toggle('active', presetItems[i].dataset.color.toLowerCase() === color.toLowerCase());
      }
      this.updateCacheUsage();
    },

    updateCacheUsage: function () {
      var label = document.getElementById('cacheUsageLabel');
      var bar = document.getElementById('cacheUsageBar');
      var fill = document.getElementById('cacheUsageFill');
      if (!label || !window.HistoryPanel || !window.HistoryPanel.getCacheUsageBytes) return;
      try {
        var usedBytes = window.HistoryPanel.getCacheUsageBytes();
        var usedGB = usedBytes / (1024 * 1024 * 1024);
        var limitGB = (window.App && window.App.settings && window.App.settings.maxCacheGB !== undefined)
          ? Number(window.App.settings.maxCacheGB)
          : 20;
        var usedText = usedGB < 0.01 && usedBytes > 0 ? '<0.01 GB' : usedGB.toFixed(2) + ' GB';
        if (limitGB > 0) {
          label.textContent = usedText + ' / ' + limitGB + ' GB';
          if (bar && fill) {
            var pct = Math.min(100, Math.round((usedGB / limitGB) * 100));
            bar.style.display = '';
            fill.style.width = pct + '%';
            fill.classList.toggle('full', pct >= 95);
            fill.classList.toggle('warn', pct >= 75 && pct < 95);
          }
        } else {
          label.textContent = usedText + ' used';
          if (bar) bar.style.display = 'none';
        }
      } catch (e) {}
    },

    _scanModelFiles: function () {
      var fs = window.FileSystem;
      if (!fs || !fs.fs || !fs.path || !fs.getRuntimeRoots) return [];
      var roots = fs.getRuntimeRoots();
      var exts = { '.pth': 1, '.pt': 1, '.onnx': 1, '.safetensors': 1, '.ckpt': 1, '.bin': 1 };
      var subDirs = ['models', 'cache', 'weights', 'checkpoints', 'hf_cache', 'torch'];
      var found = [];
      var seen = {};

      var walk = function (dir, depth) {
        if (depth > 4 || !dir || !fs.fileExists(dir)) return;
        var entries;
        try { entries = fs.fs.readdirSync(dir); } catch (e) { return; }
        for (var i = 0; i < entries.length; i++) {
          var full = fs.path.join(dir, entries[i]);
          var stat;
          try { stat = fs.fs.statSync(full); } catch (e) { continue; }
          if (stat.isDirectory()) {
            walk(full, depth + 1);
          } else if (stat.isFile() && stat.size >= 1024 * 1024) {
            var ext = fs.path.extname(entries[i]).toLowerCase();
            if (exts[ext] && !seen[full]) {
              seen[full] = true;
              found.push({ name: entries[i], path: full, size: stat.size });
            }
          }
        }
      };

      for (var r = 0; r < roots.length; r++) {
        for (var s = 0; s < subDirs.length; s++) {
          walk(fs.path.join(roots[r], subDirs[s]), 0);
        }
      }
      found.sort(function (a, b) { return b.size - a.size; });
      return found;
    },

    refreshStorageBreakdown: function () {
      var fs = window.FileSystem;
      if (!fs || !fs.formatBytes) return;
      var episodesBytes = 0;
      try {
        if (window.HistoryPanel && window.HistoryPanel.getCacheUsageBytes) {
          episodesBytes += window.HistoryPanel.getCacheUsageBytes();
        }
        var appEpDir = fs.getAppEpisodesStorageDir ? fs.getAppEpisodesStorageDir() : null;
        if (appEpDir && fs.fileExists(appEpDir)) {
          episodesBytes += fs.getFolderSizeBytes(appEpDir);
        }
      } catch (e) {}

      var models = this._scanModelFiles();
      var modelsBytes = 0;
      for (var m = 0; m < models.length; m++) modelsBytes += models[m].size;

      var runtimeBytes = 0;
      try {
        var roots = fs.getRuntimeRoots ? fs.getRuntimeRoots() : [];
        for (var r = 0; r < roots.length; r++) {
          var pyenvDir = fs.path.join(roots[r], 'pyenv');
          if (fs.fileExists(pyenvDir)) {
            runtimeBytes += fs.getFolderSizeBytes(pyenvDir);
            break;
          }
        }
      } catch (e) {}

      var total = episodesBytes + runtimeBytes + modelsBytes;
      var setTxt = function (id, val) {
        var el = document.getElementById(id);
        if (el) el.textContent = val;
      };
      var setPct = function (id, bytes) {
        var el = document.getElementById(id);
        if (!el) return;
        if (total <= 0 || bytes <= 0) { el.style.width = '0%'; return; }
        el.style.width = Math.max(2, Math.round((bytes / total) * 100)) + '%';
      };

      setTxt('storageTotalLabel', fs.formatBytes(total));
      setTxt('storageValEpisodes', fs.formatBytes(episodesBytes));
      setTxt('storageValRuntime', fs.formatBytes(runtimeBytes));
      setTxt('storageValModels', fs.formatBytes(modelsBytes));
      setPct('storageSegEpisodes', episodesBytes);
      setPct('storageSegRuntime', runtimeBytes);
      setPct('storageSegModels', modelsBytes);

      this._renderModels(models);
    },

    _renderModels: function (models) {
      var list = document.getElementById('storageModelsList');
      if (!list) return;
      var fs = window.FileSystem;
      if (!models || models.length === 0) {
        list.innerHTML = '<div class="settings-row settings-models-empty">No downloaded AI model weights found.</div>';
        return;
      }
      var html = '';
      for (var i = 0; i < models.length; i++) {
        var m = models[i];
        var safePath = m.path.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        var safeName = m.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        html += '<div class="settings-row settings-row-inline">';
        html += '<div class="settings-label-stack"><span class="settings-label" title="' + safeName + '">' + safeName + '</span></div>';
        html += '<div class="settings-control settings-control-end">';
        html += '<span class="model-row-meta">' + fs.formatBytes(m.size) + '</span>';
        html += '<button class="button button-small button-danger" onclick="SettingsPanel.deleteModel(\'' + safePath + '\')" title="Delete model weights"><svg class="icon"><use href="#icon-trash"/></svg></button>';
        html += '</div>';
        html += '</div>';
      }
      list.innerHTML = html;
    },

    deleteModel: function (filePath) {
      var fs = window.FileSystem;
      if (!fs || !fs.deleteFile) return;
      var ok = fs.deleteFile(filePath);
      if (window.showToast) {
        window.showToast(ok ? 'Model weights deleted' : 'Could not delete model file', ok ? 'success' : 'error');
      }
      this.refreshStorageBreakdown();
    },

    openOutputDir: function () {
      var fs = window.FileSystem;
      if (!fs || !fs.childProcess || !fs.os || !fs.path) return;
      var dir = (window.App && window.App.settings && window.App.settings.outputDir)
        ? window.App.settings.outputDir
        : fs.path.join(fs.os.homedir(), 'Downloads', 'AMVerge');
      if (!fs.fileExists(dir)) fs.createFolder(dir);
      var cmd = process.platform === 'win32'
        ? 'explorer "' + dir.replace(/"/g, '') + '"'
        : 'open "' + dir.replace(/"/g, '\\"') + '"';
      fs.childProcess.exec(cmd);
    },

    refreshSystemStatus: function () {
      if (window.App && typeof window.App.detectEnvironment === 'function') {
        window.App.detectEnvironment();
      } else if (window.App && typeof window.App.checkSetup === 'function') {
        window.App.checkSetup();
      }
      if (window.showToast) window.showToast('Refreshing system status...', 'info');
    },

    copySystemInfo: function () {
      var getText = function (id) {
        var el = document.getElementById(id);
        return el ? el.textContent.trim() : 'Unknown';
      };
      var lines = [
        'AMVerge Extension System Info',
        'Platform: ' + (typeof process !== 'undefined' ? process.platform + ' ' + process.arch : navigator.platform),
        'Python: ' + getText('sysPythonStatus'),
        'amverge: ' + getText('sysAmvergeStatus'),
        'GPU: ' + getText('sysGpuStatus'),
        'GPU decode: ' + getText('sysGpuDecodeStatus')
      ];
      var interp = getText('sysInterpreter');
      if (interp) lines.push('Interpreter: ' + interp);
      var text = lines.join('\n');

      var ok = false;
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (e) {}
      if (window.showToast) {
        window.showToast(ok ? 'System info copied to clipboard' : 'Could not copy system info', ok ? 'success' : 'error');
      }
    },

    _buildColorPresets: function () {
      var grid = document.getElementById('colorPresetsGrid');
      if (!grid) return;
      grid.innerHTML = '';
      for (var i = 0; i < COLOR_PRESETS.length; i++) {
        var swatch = document.createElement('div');
        swatch.className = 'color-preset-item';
        swatch.style.background = COLOR_PRESETS[i].accent;
        swatch.dataset.color = COLOR_PRESETS[i].accent;
        (function (preset) {
          swatch.addEventListener('click', function () {
            if (window.App) window.App.setThemePreset(preset.accent, preset.gradient);
          });
        })(COLOR_PRESETS[i]);
        grid.appendChild(swatch);
      }
    },

    updateSystemStatus: function (status) {
      var pyEl = document.getElementById('sysPythonStatus');
      var amvEl = document.getElementById('sysAmvergeStatus');
      var gpuEl = document.getElementById('sysGpuStatus');

      var decodeEl = document.getElementById('sysGpuDecodeStatus');
      var envEl = document.getElementById('sysInterpreter');

      if (status) {
        // green marks a check that passed; the text itself carries no symbol
        if (pyEl) pyEl.textContent = status.python || 'Unknown';
        if (pyEl) pyEl.style.color = status.pythonOk ? 'var(--accent)' : '';
        if (amvEl) amvEl.textContent = status.amverge || 'Unknown';
        if (amvEl) amvEl.style.color = status.amvergeOk ? 'var(--accent)' : '';
        if (gpuEl) gpuEl.textContent = status.gpu || 'Unknown';
        if (decodeEl) {
          decodeEl.textContent = status.gpuDecode || 'Unknown';
          decodeEl.style.color = status.gpuDecodeOn ? 'var(--accent)' : '';
        }
        var decodeBtn = document.getElementById('gpuDecodeBtn');
        if (decodeBtn) decodeBtn.textContent = status.gpuDecodeOn ? 'Disable' : 'Enable';
        if (envEl) envEl.textContent = status.interpreter || '';
      } else {
        if (pyEl) { pyEl.textContent = 'Not checked'; pyEl.style.color = ''; }
        if (amvEl) { amvEl.textContent = 'Not checked'; amvEl.style.color = ''; }
        if (gpuEl) { gpuEl.textContent = 'Not checked'; gpuEl.style.color = ''; }
        if (decodeEl) { decodeEl.textContent = 'Not checked'; decodeEl.style.color = ''; }
        if (envEl) envEl.textContent = '';
      }
    }
  };

  window.SettingsPanel = SettingsPanel;
})();
