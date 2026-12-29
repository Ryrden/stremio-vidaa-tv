// ═══════════════════════════════════════════════════════════
// What's New: release notes on the TV, with who made each change
// ═══════════════════════════════════════════════════════════
// The app updates by itself (sw-register.js), so nobody sees what changed.
// After an update this opens once, with the entries of release-notes.js that
// this TV has not shown yet. Settings > Vidaa TV > What's New lists them all.
//
// It never opens over a video, a sign-in, the App Lock or another dialog: it
// waits for its turn. A TV that opens the app for the first time gets nothing.
// An update restarts the app a few seconds after it opens, so this waits for
// the restart, and the entries only count as seen once the viewer closes it.
(function() {
    'use strict';

    var RT = window.__vidaaRuntime;
    var UI = window.__vidaaUI;
    var log = RT.logger('whats-new');
    var notes = window.__VIDAA_RELEASE_NOTES__ || [];
    var MODAL_ID = 'vidaa-whats-new';
    // Not a setting, so without the stremio_ prefix that the settings backup
    // link (diagnostics/blob.js) exports.
    var SEEN_KEY = 'vidaa_whats_new_seen';
    var START_DELAY_MS = 3000; // the profile picker opens 1.5 s after the core

    function line(css, text) {
        var el = document.createElement('div');
        el.style.cssText = 'font-family:PlusJakartaSans,sans-serif;' + css;
        el.textContent = text;
        return el;
    }

    function credit(change) {
        var parts = ['By ' + change.by.join(' and ')];
        if (change.reported) parts.push('reported by ' + change.reported.join(' and '));
        if (change.ref) parts.push('#' + change.ref);
        return parts.join(' \u00b7 ');
    }

    var opened = null;

    function show(entries) {
        var m = opened = UI.modal({
            id: MODAL_ID, title: 'What\u2019s New', closeLabel: 'OK',
            width: '1040px', maxHeight: '84vh', bodyStyle: 'overflow-y:auto;min-height:0;',
            onClose: function() { RT.store.set(SEEN_KEY, notes[0].id); }
        });
        entries.forEach(function(entry, i) {
            if (!i || entries[i - 1].title !== entry.title) {
                m.body.appendChild(line('font-size:1.1rem;font-weight:700;color:rgba(255,255,255,0.6);margin:' + (i ? '22px' : '0') + ' 0 10px;', entry.title));
            }
            entry.changes.forEach(function(change) {
                m.body.appendChild(line('font-size:1.45rem;line-height:1.35;color:#fff;', change.text));
                m.body.appendChild(line('font-size:1.1rem;line-height:1.4;color:#a893ff;margin:2px 0 16px;', credit(change)));
            });
        });
        try { m.closeBtn.focus(); } catch (e) {}
        return m;
    }

    function unseen() {
        var seen = RT.store.get(SEEN_KEY, '');
        // Updated from a version without this screen: only the newest entry.
        if (!seen) return notes.slice(0, 1);
        return notes.filter(function(entry) { return entry.id > seen; });
    }

    function canOpen() {
        var hash = window.location.hash || '';
        return hash.length > 2 && hash.indexOf('#/login') !== 0 &&
            document.visibilityState !== 'hidden' &&
            !window.__vidaaUpdating &&
            !document.getElementById('splash') &&
            !document.querySelector('[data-vidaa-modal]') &&
            !(window.__vidaaAppLock && window.__vidaaAppLock.isOpen());
    }

    function start() {
        if (!notes.length) return;
        // The engine stores this on its first start, after this script has run:
        // without it this is the first visit to the app, and nothing is "new".
        var returning = !!RT.store.get('schema_version', '');
        if (!returning && !RT.store.get(SEEN_KEY, '')) RT.store.set(SEEN_KEY, notes[0].id);
        if (!unseen().length) return;

        RT.coreReady(function() {
            setTimeout(function() {
                var timer = RT.poll(function() {
                    if (!canOpen()) return;
                    clearInterval(timer);
                    var entries = unseen();
                    log('showing', entries.length, 'new entries');
                    show(entries);
                }, 1000, { route: 'nonplayer' });
            }, START_DELAY_MS);
        });
    }
    start();

    window.__vidaaKeys.on(['back', 'escape'], function() {
        opened.close();
    }, {
        priority: 1000,
        suppress: true,
        when: function() { return !!document.getElementById(MODAL_ID); }
    });

    if (window.__registerVidaaSettingsItem) {
        window.__registerVidaaSettingsItem({ id: 'whats-new', type: 'action', label: 'What\u2019s New', onClick: function() { show(notes); } });
    }
})();
