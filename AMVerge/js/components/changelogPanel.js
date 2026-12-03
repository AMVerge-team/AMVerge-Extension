/**
 * changelog.js - the extension's own release notes, newest first.
 *
 * Shipped inside the panel so it reads offline, unlike the About modal which
 * pulls the desktop app's CHANGELOG.md from GitHub. Add an entry at the top
 * when bumping ExtensionBundleVersion in CSXS/manifest.xml; an entry whose
 * version is newer than the installed one is shown as "Unreleased".
 *
 * sections: added | improved | fixed (any may be omitted)
 */
(function () {
  'use strict';

  var CHANGELOG = [
    {
      version: '1.2.1',
      date: '2026-11-19',
      title: 'Your library, wherever you keep it',
      added: [
        'Follows your desktop app storage moves automatically: episodes, AI models, and previews keep working after you move them.',
        'New storage overrides in Settings if you keep things somewhere unusual.',
        'Desktop WebP episodes now sync with their animated previews.'
      ],
      fixed: [
        'WebP episodes open properly instead of showing empty pending tiles, and scenes import into After Effects trimmed and in order.',
        'Setup is easier: finds the right Python, downloads less, and skips PyTorch unless a feature needs it.',
        'Sync refreshes itself when episodes change, and folders with # or ? in the name load correctly.',
        'Cancel now actually stops an AI install.',
        'Updates are safer: the installer checks files before replacing anything and tells you if something fails.'
      ]
    },
    {
      version: '1.2.0',
      date: '2026-11-18',
      title: 'Desktop app sync and one-click updates',
      added: [
        'Switch between your own AE detections and the episode open in the desktop app, right from the Scenes tab.',
        'Live sync: the panel follows when you open or close an episode in the desktop app.',
        'One-click updates on Windows: the banner downloads and installs the new version after you approve the Windows prompt.',
        'This Changelog tab.',
        'About shows your installed version and the desktop app release notes.'
      ],
      improved: [
        'Cutting is faster: finished clips appear first and the rest fill in behind them.',
        'Episodes on slower drives are staged on a faster drive before cutting.',
        'Synced episodes reuse the desktop app previews, so they play right away.',
        'Episodes in custom storage folders load even if their manifest points at the old place.',
        'Uses the desktop app ffmpeg, so a PC without ffmpeg installed works too.'
      ],
      fixed: [
        'Preview no longer flickers in the first seconds inside After Effects.',
        'Synced episodes no longer get stuck on "Preparing preview...".',
        'Setup finds Python 3.11+ through the py launcher.'
      ]
    },
    {
      version: '1.1.5',
      date: '2026-11-15',
      title: 'Universal AE 2018+ build',
      improved: [
        'One release covers After Effects CC 2018 and newer instead of separate builds per version.'
      ]
    },
    {
      version: '1.1.1',
      date: '2026-11-15',
      title: 'Stability',
      improved: [
        'Interface adjustments across the panel.',
        'Theme sync with the desktop app reads theme.json reliably.'
      ],
      fixed: [
        'Video sources are released when you leave an episode, so files are not held open.',
        'History caches manifest timestamps instead of re-reading every episode.',
        'The console throttles redraws during long detection runs.'
      ]
    },
    {
      version: '1.1.0',
      date: '2026-11-09',
      title: 'First public release'
    }
  ];

  var SECTION_LABELS = { added: 'Added', improved: 'Improved', fixed: 'Fixed' };

  function compareVersions(a, b) {
    var pa = String(a).split(/[.-]/);
    var pb = String(b).split(/[.-]/);
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
      var na = parseInt(pa[i], 10) || 0;
      var nb = parseInt(pb[i], 10) || 0;
      if (na !== nb) return na > nb ? 1 : -1;
    }
    return 0;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function formatDate(iso) {
    var d = new Date(iso + 'T00:00:00');
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  var ChangelogPanel = {
    entries: CHANGELOG,
    _search: '',
    _filter: 'all',
    _openMap: {},
    _allExpanded: false,
    _inited: false,

    setSearch: function (q) {
      this._search = String(q || '').toLowerCase().trim();
      this.render();
    },

    setFilter: function (mode) {
      this._filter = mode || 'all';
      var pills = document.querySelectorAll('[data-cl-filter]');
      for (var i = 0; i < pills.length; i++) {
        pills[i].classList.toggle('active', pills[i].getAttribute('data-cl-filter') === this._filter);
      }
      this.render();
    },

    toggleAll: function () {
      this._allExpanded = !this._allExpanded;
      for (var i = 0; i < CHANGELOG.length; i++) {
        this._openMap[CHANGELOG[i].version] = this._allExpanded;
      }
      var btn = document.getElementById('changelogToggleAllBtn');
      if (btn) btn.textContent = this._allExpanded ? 'Collapse All' : 'Expand All';
      this.render();
    },

    copyRelease: function (version, e) {
      if (e) e.stopPropagation();
      var entry = null;
      for (var i = 0; i < CHANGELOG.length; i++) {
        if (CHANGELOG[i].version === version) { entry = CHANGELOG[i]; break; }
      }
      if (!entry) return;
      var lines = ['AMVerge Extension v' + entry.version + ' (' + entry.date + ')'];
      if (entry.title) lines.push(entry.title);
      var keys = ['added', 'improved', 'fixed'];
      for (var k = 0; k < keys.length; k++) {
        var items = entry[keys[k]];
        if (!items || !items.length) continue;
        lines.push('\n' + SECTION_LABELS[keys[k]] + ':');
        for (var j = 0; j < items.length; j++) lines.push('- ' + items[j]);
      }
      var ok = false;
      try {
        var ta = document.createElement('textarea');
        ta.value = lines.join('\n');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (err) {}
      if (window.showToast) {
        window.showToast(ok ? 'Copied v' + entry.version + ' notes' : 'Could not copy notes', ok ? 'success' : 'error');
      }
    },

    render: function () {
      var list = document.getElementById('changelogList');
      if (!list) return;
      var installed = window.UpdateCheck && window.UpdateCheck.getInstalledVersion
        ? window.UpdateCheck.getInstalledVersion() : null;

      var badge = document.getElementById('changelogInstalled');
      if (badge) {
        badge.textContent = installed ? 'v' + installed : '';
        badge.style.display = installed ? '' : 'none';
      }

      if (!this._inited) {
        this._inited = true;
        if (CHANGELOG.length > 0) this._openMap[CHANGELOG[0].version] = true;
      }

      list.innerHTML = '';
      var s = this;
      var q = this._search;
      var filter = this._filter;
      var renderedCount = 0;

      for (var i = 0; i < CHANGELOG.length; i++) {
        var entry = CHANGELOG[i];
        var keys = filter === 'all' ? ['added', 'improved', 'fixed'] : [filter];
        var matchedSections = [];
        var titleHit = q && ((entry.title && entry.title.toLowerCase().indexOf(q) !== -1) || ('v' + entry.version).indexOf(q) !== -1);

        for (var k = 0; k < keys.length; k++) {
          var rawItems = entry[keys[k]];
          if (!rawItems || !rawItems.length) continue;
          var kept = [];
          for (var j = 0; j < rawItems.length; j++) {
            if (!q || titleHit || rawItems[j].toLowerCase().indexOf(q) !== -1) {
              kept.push(rawItems[j]);
            }
          }
          if (kept.length) matchedSections.push({ key: keys[k], items: kept });
        }

        if (filter !== 'all' && matchedSections.length === 0) continue;
        if (q && !titleHit && matchedSections.length === 0) continue;

        renderedCount++;
        var isOpen = !!(q || filter !== 'all' || this._openMap[entry.version]);
        var card = el('article', 'changelog-entry' + (isOpen ? ' is-open' : ''));
        var cmp = installed ? compareVersions(entry.version, installed) : -1;
        if (cmp === 0) card.classList.add('is-current');

        var head = el('div', 'changelog-entry-head');
        (function (ver, cardEl) {
          head.addEventListener('click', function () {
            var next = !cardEl.classList.contains('is-open');
            s._openMap[ver] = next;
            cardEl.classList.toggle('is-open', next);
          });
        })(entry.version, card);

        var left = el('div', 'changelog-head-left');
        left.appendChild(el('span', 'changelog-version', 'v' + entry.version));
        if (cmp === 0) left.appendChild(el('span', 'changelog-tag changelog-tag-current', 'Installed'));
        else if (cmp > 0) left.appendChild(el('span', 'changelog-tag', 'Unreleased'));
        else if (i === 0) left.appendChild(el('span', 'changelog-tag', 'Latest'));
        if (entry.title) left.appendChild(el('span', 'changelog-head-title', entry.title));
        head.appendChild(left);

        var right = el('div', 'changelog-head-right');
        right.appendChild(el('span', 'changelog-date', formatDate(entry.date)));

        var copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'changelog-copy-btn';
        copyBtn.title = 'Copy v' + entry.version + ' release notes';
        copyBtn.innerHTML = '<svg class="icon"><use href="#icon-copy"/></svg>';
        (function (ver) {
          copyBtn.addEventListener('click', function (ev) { s.copyRelease(ver, ev); });
        })(entry.version);
        right.appendChild(copyBtn);

        var chev = document.createElement('span');
        chev.innerHTML = '<svg class="icon changelog-chevron"><use href="#icon-chevron-right"/></svg>';
        right.appendChild(chev.firstChild);
        head.appendChild(right);
        card.appendChild(head);

        var body = el('div', 'changelog-entry-body');
        if (matchedSections.length === 0 && entry.title) {
          body.appendChild(el('div', 'changelog-items', entry.title));
        } else {
          for (var ms = 0; ms < matchedSections.length; ms++) {
            var sec = matchedSections[ms];
            var section = el('div', 'changelog-section changelog-section-' + sec.key);
            section.appendChild(el('span', 'changelog-section-badge', SECTION_LABELS[sec.key]));
            var ul = el('ul', 'changelog-items');
            for (var m = 0; m < sec.items.length; m++) ul.appendChild(el('li', null, sec.items[m]));
            section.appendChild(ul);
            body.appendChild(section);
          }
        }
        card.appendChild(body);
        list.appendChild(card);
      }

      if (renderedCount === 0) {
        list.innerHTML = '<div class="changelog-empty">No changelog entries match your filter.</div>';
      }
    }
  };

  window.ChangelogPanel = ChangelogPanel;
})();
