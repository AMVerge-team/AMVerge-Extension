(function () {
  'use strict';

  var DEFAULT_TITLE = 'AI Scene Detection';
  var DEFAULT_LEDE_PARTS = [
    "You don't have ",
    { text: 'TransNetV2', strong: true },
    ' installed. Would you like to install it now?'
  ];
  var DEFAULT_NOTE = 'Finds scene cuts with AI. More accurate than keyframe detection, and fast on an NVIDIA GPU.';
  var DEFAULT_DOWNLOAD = '~2.7 GB (includes PyTorch)';

  function _appendLedeWithStrongTags(el, text) {
    var str = String(text || '');
    var pos = 0;
    while (pos < str.length) {
      var openIdx = str.indexOf('<strong>', pos);
      if (openIdx === -1) {
        el.appendChild(document.createTextNode(str.slice(pos)));
        break;
      }
      var closeIdx = str.indexOf('</strong>', openIdx + 8);
      if (closeIdx === -1) {
        el.appendChild(document.createTextNode(str.slice(pos)));
        break;
      }
      if (openIdx > pos) {
        el.appendChild(document.createTextNode(str.slice(pos, openIdx)));
      }
      var strong = document.createElement('strong');
      strong.textContent = str.slice(openIdx + 8, closeIdx);
      el.appendChild(strong);
      pos = closeIdx + 9;
    }
  }

  function _setLede(el, config) {
    if (!el) return;
    while (el.firstChild) el.removeChild(el.firstChild);

    if (config && Array.isArray(config.ledeParts) && config.ledeParts.length) {
      for (var i = 0; i < config.ledeParts.length; i++) {
        var part = config.ledeParts[i];
        if (typeof part === 'string') {
          el.appendChild(document.createTextNode(part));
        } else if (part && typeof part === 'object') {
          var txt = part.text != null ? String(part.text) : (part.strong != null ? String(part.strong) : '');
          if (part.strong) {
            var sEl = document.createElement('strong');
            sEl.textContent = txt;
            el.appendChild(sEl);
          } else {
            el.appendChild(document.createTextNode(txt));
          }
        }
      }
      return;
    }

    var text = (config && config.lede) ? String(config.lede) : ('Install ' + ((config && config.title) || 'AI pack') + '?');
    if (config && config.ledeHighlight) {
      var hl = String(config.ledeHighlight);
      var idx = text.indexOf(hl);
      if (idx !== -1) {
        if (idx > 0) el.appendChild(document.createTextNode(text.slice(0, idx)));
        var hlEl = document.createElement('strong');
        hlEl.textContent = hl;
        el.appendChild(hlEl);
        if (idx + hl.length < text.length) el.appendChild(document.createTextNode(text.slice(idx + hl.length)));
        return;
      }
    }

    if (text.indexOf('<strong>') !== -1) {
      _appendLedeWithStrongTags(el, text);
    } else {
      el.textContent = text;
    }
  }

  function _getDownloadEl() {
    var byId = document.getElementById('aiInstallDownload');
    if (byId) return byId;
    return document.querySelector('#aiInstallConfirm .aid-facts dd');
  }

  var AiInstallModal = {
    _app: null,
    _proc: null,
    _job: null,

    init: function (app) {
      this._app = app;
    },

    looksLikeMissingMlPack: function (message) {
      if (!message) return false;
      var text = String(message).toLowerCase();
      return text.indexOf('transnetv2_pytorch not installed') !== -1 ||
             text.indexOf('amverge[ml]') !== -1;
    },

    _resetProgressUI: function () {
      var errors = document.getElementById('aiInstallErrors');
      if (errors) {
        errors.style.display = 'none';
        errors.textContent = '';
      }
      var btn = document.getElementById('aiInstallCloseBtn');
      if (btn) btn.textContent = 'Cancel';
    },

    open: function () {
      var overlay = document.getElementById('aiInstallModal');
      if (!overlay) return;
      this._job = null;
      this._resetProgressUI();

      var title = document.getElementById('aiInstallTitle');
      if (title) title.textContent = DEFAULT_TITLE;
      var lede = document.getElementById('aiInstallLede');
      _setLede(lede, { ledeParts: DEFAULT_LEDE_PARTS });
      var note = document.querySelector('#aiInstallConfirm .aid-note');
      if (note) note.textContent = DEFAULT_NOTE;
      var dl = _getDownloadEl();
      if (dl) dl.textContent = DEFAULT_DOWNLOAD;

      overlay.style.display = '';
      this._setStage('confirm');
      this._describeTarget();
    },

    openRuntimeJob: function (config) {
      var overlay = document.getElementById('aiInstallModal');
      if (!overlay) return;
      config = config || {};

      this._job = config;
      this._resetProgressUI();
      overlay.style.display = '';
      this._setStage('confirm');

      var title = document.getElementById('aiInstallTitle');
      if (title) title.textContent = config.title || DEFAULT_TITLE;
      var lede = document.getElementById('aiInstallLede');
      _setLede(lede, config);
      var note = document.querySelector('#aiInstallConfirm .aid-note');
      if (note) note.textContent = config.note != null ? config.note : '';
      var dl = _getDownloadEl();
      if (dl) {
        if (config.downloadText !== undefined) {
          dl.textContent = config.downloadText || '';
        } else if (config.job && config.job.gpuDecode === false) {
          dl.textContent = 'None (removes Nelux only)';
        } else {
          dl.textContent = DEFAULT_DOWNLOAD;
        }
      }
      this._describeTarget();
    },

    close: function () {
      var overlay = document.getElementById('aiInstallModal');
      if (overlay) overlay.style.display = 'none';
    },

    _setStage: function (stage) {
      var confirm = document.getElementById('aiInstallConfirm');
      var progress = document.getElementById('aiInstallProgress');
      if (confirm) confirm.style.display = stage === 'confirm' ? '' : 'none';
      if (progress) progress.style.display = stage === 'confirm' ? 'none' : '';
    },

    _describeTarget: function () {
      var target = document.getElementById('aiInstallTarget');
      if (!target || !window.AmvergeRuntime) return;

      var dir = window.AmvergeRuntime.runtimeDir();
      var existing = window.FileSystem && window.FileSystem.getAppAiPython
        ? window.FileSystem.getAppAiPython()
        : null;
      target.textContent = existing
        ? 'the shared AMVerge runtime (' + dir + ')'
        : 'a new shared AMVerge runtime (' + dir + ')';
    },

    install: function () {
      var s = this;
      if (!window.FileSystem || !window.FileSystem.childProcess) {
        this._fail('Node child_process is unavailable, so the install cannot run.');
        return;
      }

      this._resetProgressUI();
      this._setStage('installing');
      this._setMessage('Starting install...');
      this._setIndeterminate(true);

      var job = this._job ? this._job.job : { extras: ['ml'], gpu: true, gpuDecode: false };
      var onFinished = this._job && this._job.onFinished;

      window.AmvergeRuntime.install(job, {
        onStage: function (text) { s._setMessage(text); },
        onLine: function (text) { s._setMessage(text); },
        onDone: function (ok, detail) {
          s._setIndeterminate(false);
          if (!ok) {
            s._fail(detail || 'The install did not complete.');
            return;
          }
          s._setMessage('Installed.');
          s._setDone();
          if (window.showToast) window.showToast('AI environment ready', 'success');
          if (onFinished) onFinished();
        }
      });
    },

    cancel: function () {
      if (window.AmvergeRuntime && window.AmvergeRuntime.cancel) {
        window.AmvergeRuntime.cancel();
      }
      if (this._proc) {
        try { this._proc.kill(); } catch (e) {}
        this._proc = null;
      }
      this.close();
    },

    _setMessage: function (text) {
      var el = document.getElementById('aiInstallMessage');
      if (el) el.textContent = text;
    },

    _setIndeterminate: function (on) {
      var fill = document.getElementById('aiInstallFill');
      if (!fill) return;
      fill.classList.toggle('aid-fill-indeterminate', !!on);
      fill.style.width = '100%';
    },

    _setDone: function () {
      var errors = document.getElementById('aiInstallErrors');
      if (errors) errors.style.display = 'none';
      var btn = document.getElementById('aiInstallCloseBtn');
      if (btn) btn.textContent = 'Done';
    },

    _fail: function (message) {
      this._setStage('installing');
      this._setIndeterminate(false);
      this._setMessage('');
      var errors = document.getElementById('aiInstallErrors');
      if (errors) {
        errors.style.display = '';
        errors.textContent = message;
      }
      var btn = document.getElementById('aiInstallCloseBtn');
      if (btn) btn.textContent = 'Close';
    }
  };

  window.AiInstallModal = AiInstallModal;
})();
