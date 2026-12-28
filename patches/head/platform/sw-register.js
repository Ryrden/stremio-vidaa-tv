    window.__BUILD_COMMIT__ = 'b5e0f7d';
    // Release channel ('stable' or e.g. 'beta'); stamped by scripts/build.mjs from VIDAA_CHANNEL.
    window.__BUILD_CHANNEL__ = 'stable';
    // Register service worker with auto-update.
    // Hygiene since P1.13: registration failures are LOGGED (the old empty
    // catch left a silently absent cache/update path — nothing to diagnose),
    // and the post-update refresh is DEFERRED while the user is watching
    // something: reloading mid-playback discards position and subtitles.
    // Off the player route the refresh stays immediate (1 s, as before).
    (function() {
        if (!('serviceWorker' in navigator)) return;
        var log = window.__vidaaRuntime.logger('sw');

        function refreshForUpdate() {
            if ((window.location.hash || '').indexOf('#/player/') === 0) {
                log('update installed — deferring refresh until playback ends');
                var onLeave = function() {
                    if ((window.location.hash || '').indexOf('#/player/') === 0) return;
                    window.removeEventListener('hashchange', onLeave);
                    log('left player — refreshing for the new version');
                    setTimeout(function() { location.reload(); }, 500);
                };
                window.addEventListener('hashchange', onLeave);
                return;
            }
            log('new version installed, refreshing...');
            setTimeout(function() { location.reload(); }, 1000);
        }

        // The browser only looks for a new version when the page loads, and a TV
        // can keep the app open (or asleep) for days. Look again when it comes
        // back to the screen and every half hour, never while something plays.
        var CHECK_MS = 30 * 60 * 1000;
        var MIN_GAP_MS = 5 * 60 * 1000;
        function watchForUpdates(reg) {
            var last = Date.now();
            function check() {
                if (document.visibilityState === 'hidden' || window.__vidaaRuntime.inPlayer()) return;
                if (Date.now() - last < MIN_GAP_MS) return;
                last = Date.now();
                reg.update().catch(function(err) {
                    log('could not look for a new version:', (err && err.message) || err);
                });
            }
            document.addEventListener('visibilitychange', check);
            window.addEventListener('hashchange', check);
            setInterval(check, CHECK_MS);
        }

        navigator.serviceWorker.register('./sw.js').then(function(reg) {
            watchForUpdates(reg);
            reg.addEventListener('updatefound', function() {
                var newWorker = reg.installing;
                if (newWorker) {
                    newWorker.addEventListener('statechange', function() {
                        if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                            newWorker.postMessage('skipWaiting');
                            refreshForUpdate();
                        }
                    });
                }
            });
        }).catch(function(err) {
            log('service worker registration FAILED — offline cache and auto-update unavailable:',
                (err && err.message) || err);
        });
    })();
