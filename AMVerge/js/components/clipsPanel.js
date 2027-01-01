(function () {
  var ClipsPanel = {
    _scenes: [],
    _selected: {},
    _focusedIdx: null,
    // where a shift-range starts from: the last plain click or tick
    _anchorIdx: null,
    _listeners: [],

    init: function (app) {
      this.app = app;
      this._bindScrollPerf();
      this._bindVirtualGrid();
    },

    _isScrolling: false,

    _materialized: {},
    _pendingTiles: [],
    _visibleIdx: null,
    _io: null,
    _visTimer: null,
    VIRTUAL_OVERSCAN: 6,

    _bindVirtualGrid: function () {
      var grid = document.getElementById('clipsGrid');
      if (!grid || grid._amvVirtualBound) return;
      var scroller = grid.parentElement;
      if (!scroller) return;
      grid._amvVirtualBound = true;
      var s = this;
      var update = function () {
        s._visTimer = null;
        s._visibleIdx = s._measureVisible(grid, scroller);
        s._materializeVisible(grid);
      };
      var schedule = function () {
        if (s._visTimer) return;
        s._visTimer = setTimeout(update, 40);
      };
      if (typeof IntersectionObserver === 'function') {
        s._io = new IntersectionObserver(function (entries) {
          var queue = [];
          for (var i = 0; i < entries.length; i++) {
            if (entries[i].isIntersecting) queue.push(entries[i].target);
          }
          var k = 0;
          var chunk = function () {
            var limit = Math.min(k + 8, queue.length);
            for (; k < limit; k++) s._materializeTile(grid, queue[k]);
            if (k < queue.length) setTimeout(chunk, 0);
          };
          chunk();
        }, { root: scroller, rootMargin: '400px 0px' });
      }
      scroller.addEventListener('scroll', schedule, { passive: true });
      window.addEventListener('resize', schedule);
    },

    _measureVisible: function (grid, scroller) {
      var tiles = grid.children;
      if (!tiles.length) return null;
      var top = scroller.scrollTop;
      var bottom = top + scroller.clientHeight;
      var first = -1;
      var last = -1;
      for (var i = 0; i < tiles.length; i++) {
        var t = tiles[i].offsetTop;
        var b = t + tiles[i].offsetHeight;
        if (b >= top && t <= bottom) {
          if (first === -1) first = i;
          last = i;
        }
      }
      if (first === -1) return null;
      return { first: first, last: last };
    },

    _materializeVisible: function (grid) {
      if (!this._visibleIdx || !grid.children.length) return;
      var s = this;
      var first = Math.max(0, this._visibleIdx.first - this.VIRTUAL_OVERSCAN);
      var last = Math.min(grid.children.length - 1, this._visibleIdx.last + this.VIRTUAL_OVERSCAN);
      var i = first;
      var chunk = function () {
        var limit = Math.min(i + 8, last + 1);
        for (; i < limit; i++) {
          s._materializeTile(grid, grid.children[i]);
        }
        if (i <= last) setTimeout(chunk, 0);
      };
      chunk();
    },

    _materializeTile: function (grid, el) {
      if (!el || el._amvBuilt || el.parentNode !== grid) return;
      var idx = el.dataset.index;
      if (idx === undefined || idx === '') return;
      var scene = this._sceneByIndex(idx);
      if (!scene) return;
      el._amvBuilt = true;
      var built = this._buildTile(scene, parseInt(idx, 10));
      built.className = el.className;
      built.dataset.index = el.dataset.index;
      built._amvBuilt = true;
      built.setAttribute('data-built', '1');
      if (this._io) this._io.unobserve(el);
      grid.replaceChild(built, el);
    },

    _sceneByIndex: function (idx) {
      var want = parseInt(idx, 10);
      for (var i = 0; i < this._scenes.length; i++) {
        var s = this._scenes[i];
        if ((s.scene_index !== undefined ? s.scene_index : i) === want) return s;
      }
      return null;
    },

    _bindScrollPerf: function () {
      var grid = document.getElementById('clipsGrid');
      var scroller = grid ? grid.parentElement : null;
      if (!scroller || scroller._amvScrollBound) return;
      scroller._amvScrollBound = true;
      var s = this;
      var timer = null;
      scroller.addEventListener('scroll', function () {
        s._isScrolling = true;
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () {
          timer = null;
          s._isScrolling = false;
        }, 120);
      }, { passive: true });
    },

    onSelectionChange: function (cb) {
      this._listeners.push(cb);
    },

    _notify: function () {
      var count = Object.keys(this._selected).length;
      for (var i = 0; i < this._listeners.length; i++) {
        this._listeners[i](count, this._selected);
      }
    },

    loadScenes: function (scenes) {
      this._scenes = scenes;
      this._selected = {};
      this._focusedIdx = null;
      this._anchorIdx = null;
      // every route into an episode lands here, closing one included, so this
      // is where the proxy cache follows what the grid is actually showing
      if (window.PreviewProxy) window.PreviewProxy.reset(scenes, this.app);
      this.render();
      this._renderCount();
      this._notify();
    },

    _density: 'normal',

    setDensity: function (density) {
      this._density = density;
      var grid = document.getElementById('clipsGrid');
      if (!grid) return;
      grid.classList.remove('density-compact', 'density-normal', 'density-large');
      grid.classList.add('density-' + density);
      var btns = document.querySelectorAll('.density-btn');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('active', btns[i].dataset.density === density);
      }
    },

    _releaseVideos: function (root) {
      this._stopSharedHover();
      if (!root) return;
      var videos = root.querySelectorAll('video');
      for (var i = 0; i < videos.length; i++) {
        if (videos[i] === this._hoverVid) continue;
        try {
          videos[i].pause();
          videos[i].removeAttribute('src');
          videos[i].load();
        } catch (e) {}
      }
    },

    _hoverVid: null,
    _hoverOwner: null,
    _hoverScrollBound: false,

    _trackHoverScroll: function () {
      if (this._hoverScrollBound) return;
      this._hoverScrollBound = true;
      var s = this;
      var reposition = function () {
        if (s._hoverOwner && s._hoverOwner.position) s._hoverOwner.position();
      };
      window.addEventListener('scroll', reposition, true);
      window.addEventListener('resize', reposition);
    },

    _getHoverVideo: function () {
      if (this._hoverVid) return this._hoverVid;
      var v = document.createElement('video');
      v.className = 'clip-hover-video clip-hover-parked';
      v.muted = true;
      v.loop = true;
      v.playsInline = true;
      v.preload = 'auto';
      document.body.appendChild(v);
      this._hoverVid = v;
      return v;
    },

    _stopSharedHover: function (owner) {
      if (owner && this._hoverOwner && this._hoverOwner !== owner) return;
      var v = this._hoverVid;
      if (v) {
        try { v.pause(); } catch (e) {}
        try { v.removeAttribute('src'); v.load(); } catch (e) {}
        v.classList.remove('clip-hover-live');
        v.classList.add('clip-hover-parked');
      }
      this._hoverOwner = null;
    },

    render: function () {
      var grid = document.getElementById('clipsGrid');
      if (!grid) return;
      this._bindScrollPerf();
      this._bindVirtualGrid();
      if (this._visTimer) {
        clearTimeout(this._visTimer);
        this._visTimer = null;
      }
      if (this._io) this._io.disconnect();
      this._releaseVideos(grid);
      grid.innerHTML = '';
      grid.className = 'clips-grid density-' + this._density;

      this._materialized = {};
      this._pendingTiles = [];
      this._visibleIdx = null;

      var frag = document.createDocumentFragment();
      for (var i = 0; i < this._scenes.length; i++) {
        var s = this._scenes[i];
        var idx = s.scene_index !== undefined ? s.scene_index : i;
        var ph = document.createElement('div');
        ph.className = 'clip-wrapper';
        ph.dataset.index = idx;
        if (idx === this._focusedIdx) ph.classList.add('focused');
        if (this._selected[idx]) ph.classList.add('selected');
        if (!s.clip_path && !s.path && !s.source_range) ph.classList.add('is-pending-reencode');
        frag.appendChild(ph);
        this._pendingTiles.push(ph);
      }
      grid.appendChild(frag);

      if (this._io) {
        for (var j = 0; j < this._pendingTiles.length; j++) {
          this._io.observe(this._pendingTiles[j]);
        }
      } else {
        this._primeVisible(grid);
      }
    },

    _primeVisible: function (grid) {
      var s = this;
      var scroller = grid.parentElement;
      if (!scroller) return;
      var attempt = function (n) {
        s._visibleIdx = s._measureVisible(grid, scroller);
        s._materializeVisible(grid);
        var got = s._visibleIdx;
        if (n >= 8) return;
        if (got && got.first <= 0 && got.last >= Math.min(11, grid.children.length - 1)) return;
        setTimeout(function () { attempt(n + 1); }, 30);
      };
      attempt(0);
    },

    /** one grid tile, built alone so a clip arriving mid-cut can replace it without a full re-render */
    _buildTile: function (s, i) {
      {
        var idx = s.scene_index !== undefined ? s.scene_index : i;

        var wrapper = document.createElement('div');
        wrapper.className = 'clip-wrapper';
        wrapper.dataset.index = idx;

        if (idx === this._focusedIdx) {
          wrapper.classList.add('focused');
        }
        if (this._selected[idx]) {
          wrapper.classList.add('selected');
        }

        // only a real image: an <img> pointed at a .mp4 just hides itself
        var thumb = s.thumbnail || '';
        var img = document.createElement('img');
        img.className = 'clip-thumb';
        img.draggable = false;
        if (thumb) {
          img.src = window.FileSystem.fileUrl(thumb);
          img.onerror = function () {
            this.style.display = 'none';
          };
        } else {
          img.style.display = 'none';
        }

        var previewWebp = s.preview_webp_path || '';
        var restThumb = thumb;
        var clipPath = s.clip_path || s.path || '';
        var isPendingReencode = !clipPath && !s.source_range;
        if (isPendingReencode) {
          wrapper.classList.add('is-pending-reencode');
          wrapper.title = 'Waiting to re-encode';
        }

        var overlay = document.createElement('div');
        overlay.className = 'clip-overlay';
        overlay.innerHTML =
          '<span class="clip-time">' + this._formatTime(s.start_sec || s.start || 0) + ' - ' + this._formatTime(s.end_sec || s.end || 0) + '</span>';

        var sel = document.createElement('div');
        sel.className = 'clip-selection';

        wrapper.appendChild(img);
        if (isPendingReencode) {
          var badge = document.createElement('div');
          badge.className = 'clip-pending-badge';
          badge.innerHTML = '<span class="clip-pending-spinner"></span><span>Re-encode</span>';
          wrapper.appendChild(badge);
        }
        wrapper.appendChild(overlay);
        wrapper.appendChild(sel);

        (function (w, idx, initialClipP, sel, overlayEl) {
          var clipP = initialClipP;
          var hoverTimer = null;
          var hovering = false;
          var ownerState = { canvas: null };

          w._updateClipInPlace = function (newPath) {
            clipP = newPath || clipP;
            w.classList.remove('is-pending-reencode');
            w.removeAttribute('title');
            var b = w.querySelector('.clip-pending-badge');
            if (b && b.parentNode) b.parentNode.removeChild(b);
          };

          var cancelHover = function () {
            hovering = false;
            if (hoverTimer) {
              clearTimeout(hoverTimer);
              hoverTimer = null;
            }
            ClipsPanel._stopSharedHover(ownerState);
          };

          var startPlaying = function (playable) {
            if (!playable) return;
            if (!hovering || ClipsPanel._isScrolling || idx === ClipsPanel._focusedIdx) return;
            var v = ClipsPanel._getHoverVideo();

            // the video lives on <body> as a fixed overlay, never inside the tile:
            // a composited video layer under border-radius + overflow hidden +
            // contain paint + transform masks to nothing in old Chromium
            var r = w.getBoundingClientRect();
            v.style.left = Math.round(r.left) + 'px';
            v.style.top = Math.round(r.top) + 'px';
            v.style.width = Math.round(r.width) + 'px';
            v.style.height = Math.round(r.height) + 'px';
            v.classList.remove('clip-hover-parked', 'clip-hover-live');
            ownerState.canvas = v;
            ClipsPanel._hoverOwner = ownerState;
            ownerState.position = function () {
              var rr = w.getBoundingClientRect();
              v.style.left = Math.round(rr.left) + 'px';
              v.style.top = Math.round(rr.top) + 'px';
              v.style.width = Math.round(rr.width) + 'px';
              v.style.height = Math.round(rr.height) + 'px';
            };
            ClipsPanel._trackHoverScroll();

            var rate = (ClipsPanel.app && ClipsPanel.app.settings && ClipsPanel.app.settings.gridPreviewSpeed) || 1;
            v.playbackRate = rate;

            var nextSrc = window.FileSystem.fileUrl(playable);
            if (v.getAttribute('src') !== nextSrc) {
              v.classList.remove('clip-hover-live');
              v.src = nextSrc;
            }

            if (!v._amvFrameHooked) {
              v._amvFrameHooked = true;
              v.addEventListener('loadeddata', function () {
                if (v.readyState >= 2) v.classList.add('clip-hover-live');
              });
              v.addEventListener('error', function () {
                v.classList.remove('clip-hover-live');
              });
            }

            var playPromise = v.play();
            if (playPromise && playPromise.catch) {
              playPromise.catch(function () {});
            }
          };

          w.addEventListener('mouseenter', function () {
            if (previewWebp) img.src = window.FileSystem.fileUrl(previewWebp);
            if (!clipP || ClipsPanel._isScrolling || idx === ClipsPanel._focusedIdx) return;
            hovering = true;
            hoverTimer = setTimeout(function () {
              if (!hovering || ClipsPanel._isScrolling || idx === ClipsPanel._focusedIdx) return;
              var ready = window.PreviewProxy.cached(clipP);
              if (ready) startPlaying(ready);
              else window.PreviewProxy.request(clipP, startPlaying, window.PreviewProxy.isPending(clipP));
            }, 220);
          });

          w.addEventListener('mouseleave', function () {
            if (restThumb) img.src = window.FileSystem.fileUrl(restThumb);
            cancelHover();
          });

          // same controls as the app: click focuses, dblclick/ctrl ticks, shift ranges
          w.addEventListener('click', function (e) {
            cancelHover();
            // the corner checkbox is a direct toggle wherever it is clicked
            if (e.target === sel || sel.contains(e.target)) {
              e.stopPropagation();
              ClipsPanel.toggleSelect(idx);
              return;
            }

            if (e.shiftKey) {
              ClipsPanel._shiftSelect(idx);
              return;
            }

            if (e.ctrlKey || e.metaKey) {
              ClipsPanel.toggleSelect(idx);
              return;
            }

            dbg('info', 'Clips', 'click focus idx=' + idx);
            ClipsPanel.focusScene(idx);
          });

          // double click ticks it for export without disturbing focus
          w.addEventListener('dblclick', function (e) {
            e.preventDefault();
            cancelHover();
            ClipsPanel.toggleSelect(idx);
          });
        })(wrapper, idx, clipPath, sel, overlay);

        return wrapper;
      }
    },

    /** replace one tile in place, keeping the rest of the grid untouched */
    _refreshTile: function (idx) {
      var grid = document.getElementById('clipsGrid');
      if (!grid) return;

      for (var i = 0; i < this._scenes.length; i++) {
        var s = this._scenes[i];
        var sIdx = s.scene_index !== undefined ? s.scene_index : i;
        if (sIdx !== idx) continue;

        var old = grid.querySelector('.clip-wrapper[data-index="' + idx + '"]');
        if (!old) return;
        this._releaseVideos(old);
        var fresh = this._buildTile(s, i);
        // the appear animation is for a grid arriving all at once. replaying it
        // on every clip that finishes cutting would make the grid twitch
        fresh.classList.remove('clip-appear');
        fresh._amvBuilt = true;
        fresh.setAttribute('data-built', '1');
        if (this._io) this._io.unobserve(old);
        grid.replaceChild(fresh, old);
        return;
      }
    },

    /** a clip finished cutting: point its tile at the file that now exists */
    applyClip: function (idx, clipPath, clipMode) {
      for (var i = 0; i < this._scenes.length; i++) {
        var s = this._scenes[i];
        var sIdx = s.scene_index !== undefined ? s.scene_index : i;
        if (sIdx !== idx) continue;

        if (!clipPath) {
          dbg('warn', 'Clips', 'Scene ' + idx + ' produced no clip (' + clipMode + ')');
          return;
        }
        s.clip_path = clipPath;
        s.path = clipPath;
        if (clipMode) s.clip_mode = clipMode;
        if (window.PreviewProxy && window.PreviewProxy.refresh) {
          window.PreviewProxy.refresh([s], this.app);
        }
        var grid = document.getElementById('clipsGrid');
        var existing = grid ? grid.querySelector('.clip-wrapper[data-index="' + idx + '"]') : null;
        if (existing && existing._updateClipInPlace) {
          existing._updateClipInPlace(clipPath);
        } else {
          this._refreshTile(idx);
        }
        return;
      }
    },

    /** a thumbnail landed for a clip whose tile is already on screen */
    markThumbnail: function (idx) {
      var grid = document.getElementById('clipsGrid');
      if (!grid) return;
      var wrapper = grid.querySelector('.clip-wrapper[data-index="' + idx + '"]');
      if (!wrapper) return;

      var img = wrapper.querySelector('.clip-thumb');
      if (!img || !img.getAttribute('src')) return;
      // If the image already decoded cleanly, do not force a reload flash
      if (img.complete && img.naturalWidth > 0 && img.style.display !== 'none') return;
      var nextUrl = img.getAttribute('src').split('?')[0] + '?t=' + Date.now();
      var pre = new Image();
      pre.onload = function () {
        img.src = nextUrl;
        img.style.display = '';
      };
      pre.src = nextUrl;
    },

    /** fold the final scene list in, keeping selection and focus the user may already have set */
    mergeScenes: function (scenes) {
      var byIdx = {};
      for (var i = 0; i < scenes.length; i++) {
        var sc = scenes[i];
        byIdx[sc.scene_index !== undefined ? sc.scene_index : i] = sc;
      }

      var grid = document.getElementById('clipsGrid');
      for (var j = 0; j < this._scenes.length; j++) {
        var mine = this._scenes[j];
        var idx = mine.scene_index !== undefined ? mine.scene_index : j;
        var theirs = byIdx[idx];
        if (!theirs) continue;

        var clip = theirs.clip_path || theirs.path || '';
        if (clip && clip !== mine.clip_path) {
          mine.clip_path = clip;
          mine.path = clip;
          var existing = grid ? grid.querySelector('.clip-wrapper[data-index="' + idx + '"]') : null;
          if (existing && existing._updateClipInPlace) {
            existing._updateClipInPlace(clip);
          } else {
            this._refreshTile(idx);
          }
        }
        if (theirs.thumbnail && theirs.thumbnail !== mine.thumbnail) {
          mine.thumbnail = theirs.thumbnail;
          this.markThumbnail(idx);
        }
      }

      if (window.PreviewProxy) {
        if (window.PreviewProxy.refresh) window.PreviewProxy.refresh(this._scenes, this.app);
        else window.PreviewProxy.reset(this._scenes, this.app);
      }
    },

    /** focus a clip: what you are looking at, as opposed to what gets exported */
    focusScene: function (idx) {
      this._focusedIdx = parseInt(idx, 10);
      // a plain click is where the next shift-range starts from
      this._anchorIdx = this._focusedIdx;
      this._updateFocusUI();
      if (!this.app) {
        dbg('error', 'Clips', 'no app reference, cannot open preview');
        return;
      }
      this.app.selectScene(this._focusedIdx);
    },

    /** kept for callers that predate the focus split */
    selectScene: function (idx) {
      this.focusScene(idx);
    },

    toggleSelect: function (idx) {
      idx = parseInt(idx, 10);
      if (this._selected[idx]) {
        delete this._selected[idx];
      } else {
        this._selected[idx] = true;
      }
      // ticking a clip moves the anchor too, as ctrl-clicking does elsewhere
      this._anchorIdx = idx;
      this._updateSelectionUI();
      this._notify();
    },

    /** shift-click: range from the anchor to here.
     *
     * The anchor outlives the range, so shift-clicking again re-ranges from the
     * same start. That is what makes a range extendable and shrinkable: before,
     * the range cleared the anchor, so the second shift-click anchored on itself
     * and selected that one clip.
     */
    _shiftSelect: function (idx) {
      var anchor = this._anchorIdx;
      if (anchor === null || anchor === undefined) {
        anchor = this._focusedIdx !== null ? this._focusedIdx : idx;
      }
      this._rangeSelect(anchor, idx);
    },

    _rangeSelect: function (fromIdx, toIdx) {
      var scenes = this._scenes;
      var indices = [];
      for (var i = 0; i < scenes.length; i++) {
        var idx = scenes[i].scene_index !== undefined ? scenes[i].scene_index : i;
        indices.push(idx);
      }
      var fromPos = indices.indexOf(fromIdx);
      var toPos = indices.indexOf(toIdx);
      if (fromPos === -1 || toPos === -1) return;

      // the range replaces the selection, but the anchor stays put so the next
      // shift-click can redraw it from the same end
      this._selected = {};
      this._anchorIdx = fromIdx;
      var start = Math.min(fromPos, toPos);
      var end = Math.max(fromPos, toPos);
      for (var j = start; j <= end; j++) {
        this._selected[indices[j]] = true;
      }
      this._updateSelectionUI();
      this._notify();
    },

    selectAll: function () {
      for (var i = 0; i < this._scenes.length; i++) {
        var idx = this._scenes[i].scene_index !== undefined ? this._scenes[i].scene_index : i;
        this._selected[idx] = true;
      }
      this._updateSelectionUI();
      this._notify();
    },

    deselectAll: function () {
      this._selected = {};
      this._focusedIdx = null;
      this._anchorIdx = null;
      this._updateSelectionUI();
      this._notify();
    },

    getSelectedScenes: function () {
      var s = this;
      return this._scenes.filter(function (sc) {
        var idx = sc.scene_index !== undefined ? sc.scene_index : s._scenes.indexOf(sc);
        return s._selected[idx];
      });
    },

    getSelectedCount: function () {
      return Object.keys(this._selected).length;
    },

    _updateFocusUI: function () {
      var prev = document.querySelectorAll('.clip-wrapper.focused');
      for (var i = 0; i < prev.length; i++) {
        if (parseInt(prev[i].dataset.index, 10) !== this._focusedIdx) {
          prev[i].classList.remove('focused');
        }
      }
      if (this._focusedIdx !== null && this._focusedIdx !== undefined) {
        var next = document.querySelector('.clip-wrapper[data-index="' + this._focusedIdx + '"]');
        if (next && !next.classList.contains('focused')) {
          next.classList.add('focused');
        }
      }
    },

    _updateSelectionUI: function () {
      var s = this;
      var items = document.querySelectorAll('.clip-wrapper');
      for (var i = 0; i < items.length; i++) {
        var idx = items[i].dataset.index;
        if (s._selected[idx]) {
          items[i].classList.add('selected');
        } else {
          items[i].classList.remove('selected');
        }
      }
      this._renderCount();
    },

    /** "n / total selected" in the middle of the scenes header */
    _renderCount: function () {
      var el = document.getElementById('sceneCount');
      if (el) el.textContent = Object.keys(this._selected).length + ' / ' + this._scenes.length + ' selected';
    },

    _formatTime: function (sec) {
      if (sec === undefined || sec === null) return '0:00';
      var m = Math.floor(sec / 60);
      var s = Math.floor(sec % 60);
      return m + ':' + (s < 10 ? '0' : '') + s;
    }
  };

  window.ClipsPanel = ClipsPanel;
})();
