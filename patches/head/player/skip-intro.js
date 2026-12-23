// ═══════════════════════════════════════════════════════════
// Skip Intro: a button (or automatic skip) for openings, recaps and credits
// ═══════════════════════════════════════════════════════════
// While an episode plays its opening, a button appears for 15 s in the
// bottom-right corner; OK jumps to the end of it. The same goes for recaps
// and for the end credits: when nothing follows the credits the button goes
// to the next episode, otherwise it jumps to the scene after them.
//
//   Settings > Vidaa TV > Skip Intro:  Show Button (default) / Automatic / Off
//   Automatic skips openings and recaps by itself, once each per episode, so
//   rewinding into one plays it. Credits always wait for OK.
//
// Where the times come from: community databases, asked once per episode.
//   AniSkip       anime, by MyAnimeList id. Each entry says how long the
//                 video it was timed on is.
//   TheIntroDB    series and anime, by IMDb / TMDB / TVDB id.
//   ARM           only maps ids (IMDb, Kitsu, AniList, AniDB -> MyAnimeList).
// Releases of one episode differ by a few seconds, so an AniSkip entry timed
// on a video as long as this one wins, then TheIntroDB, then an AniSkip entry
// of a similar length. An episode nobody has timed gets no button.
//
// What leaves the TV: the episode's id, season and episode number, and the
// video's length. Off sends nothing.
//
// This is this build's own feature. It does not use Stremio's servers or its
// Supporter "Skip Intro" data; when the engine does have that data (a
// Supporter account), Stremio's own button is used and this one stays away.
//
// player.chunk.js exposes two of the player's own functions (chunk edits):
// window.__vidaaPlayerSeek(ms) and window.__vidaaPlayerEnded().
(function() {
    'use strict';

    var RT = window.__vidaaRuntime;
    var log = RT.logger('skip-intro');
    var KEY = 'stremio_skip_intro';
    var MODES = ['button', 'auto', 'off'];
    var MODE_LABELS = { button: 'Show Button', auto: 'Automatic', off: 'Off' };

    var SHOW_MS = 15000;          // how long the button stays
    var KEY_QUIET_MS = 4000;      // after another key, OK belongs to the player's controls again
    var EXACT_S = 2;              // same release: lengths this close
    var SIMILAR_S = 30;           // close enough to use when nothing better exists
    var END_SLACK_MS = 10000;     // credits ending this close to the end run to the end
    var MIN_SEGMENT_MS = 5000;
    var MAX_INTRO_MS = 300000;
    var MAX_RECAP_MS = 1200000;

    var TEXT = {
        en: { intro: 'Skip Intro', recap: 'Skip Recap', credits: 'Skip Credits', next: 'Next Episode', introDone: 'Intro skipped', recapDone: 'Recap skipped' },
        pt: { intro: 'Pular abertura', recap: 'Pular resumo', credits: 'Pular créditos', next: 'Próximo episódio', introDone: 'Abertura pulada', recapDone: 'Resumo pulado' },
        es: { intro: 'Saltar intro', recap: 'Saltar resumen', credits: 'Saltar créditos', next: 'Siguiente episodio', introDone: 'Intro saltada', recapDone: 'Resumen saltado' }
    };

    function getMode() {
        var m = RT.store.get(KEY, 'button');
        return MODES.indexOf(m) !== -1 ? m : 'button';
    }

    // ── what is playing ──────────────────────────────────────────────
    // The route carries the ids:
    // #/player/:stream/:streamAddon/:metaAddon/:type/:id/:videoId
    function videoIdFromHash(hash) {
        if (!hash || hash.indexOf('#/player/') !== 0) return null;
        var parts = hash.slice('#/player/'.length).split('?')[0].split('/');
        if (parts.length < 6) return null;
        try { return decodeURIComponent(parts[5]); } catch (e) { return null; }
    }

    // 'tt123:1:2', 'tmdb:123:1:2', 'tvdb:123:1:2' -> by season and episode;
    // 'kitsu:123:2', 'mal:…', 'anilist:…', 'anidb:…' -> by episode of that entry.
    // Anything else (films, channels, trailers) -> null.
    function parseVideoId(id) {
        var m = /^(tt\d+):(\d+):(\d+)$/.exec(id || '');
        if (m) return { source: 'imdb', id: m[1], season: +m[2], episode: +m[3] };
        m = /^(tmdb|tvdb):(\d+):(\d+):(\d+)$/.exec(id || '');
        if (m) return { source: m[1], id: m[2], season: +m[3], episode: +m[4] };
        m = /^(kitsu|mal|anilist|anidb):(\d+):(\d+)$/.exec(id || '');
        if (m) return { source: m[1], id: m[2], season: null, episode: +m[3] };
        return null;
    }

    // ── reading the databases (pure, for tests) ──────────────────────
    // A segment is { type: 'intro'|'recap'|'credits', from: ms, to: ms|null };
    // to === null means "until the end of the video".
    function valid(seg, durationMs) {
        if (!isFinite(seg.from) || seg.from < 0) return false;
        if (seg.to !== null) {
            if (!isFinite(seg.to) || seg.to - seg.from < MIN_SEGMENT_MS) return false;
            if (durationMs && seg.to > durationMs + END_SLACK_MS) return false;
        }
        if (seg.type === 'credits') return !durationMs || (seg.from > durationMs / 2 && seg.from < durationMs);
        if (seg.to === null) return false;
        return seg.to - seg.from <= (seg.type === 'intro' ? MAX_INTRO_MS : MAX_RECAP_MS);
    }

    function fromTheIntroDb(data, durationMs) {
        var out = [];
        var types = ['intro', 'recap', 'credits'];
        for (var i = 0; i < types.length; i++) {
            var list = (data && data[types[i]]) || [];
            for (var j = 0; j < list.length; j++) {
                var from = list[j].start_ms, to = list[j].end_ms;
                if (typeof from !== 'number' && typeof to !== 'number') continue; // "no segment"
                var seg = {
                    type: types[i],
                    from: typeof from === 'number' ? from : (types[i] === 'credits' ? NaN : 0),
                    to: typeof to === 'number' ? to : null
                };
                if (valid(seg, durationMs)) out.push(seg);
            }
        }
        return out;
    }

    // Splits AniSkip entries by how well the length of the video they were
    // timed on fits this one: { exact: [...], similar: [...] }.
    function fromAniSkip(data, durationMs) {
        var TYPES = { op: 'intro', ed: 'credits', recap: 'recap' };
        var out = { exact: [], similar: [] };
        var best = {};
        var list = (data && data.results) || [];
        for (var i = 0; i < list.length; i++) {
            var r = list[i], type = TYPES[r && r.skipType];
            if (!type || !r.interval) continue;
            var seg = { type: type, from: Math.round(r.interval.startTime * 1000), to: Math.round(r.interval.endTime * 1000) };
            if (!valid(seg, durationMs)) continue;
            var gap = durationMs && r.episodeLength ? Math.abs(r.episodeLength - durationMs / 1000) : SIMILAR_S;
            if (gap > SIMILAR_S) continue;
            if (!best[type] || gap < best[type].gap) best[type] = { seg: seg, gap: gap };
        }
        for (var t in best) out[best[t].gap <= EXACT_S ? 'exact' : 'similar'].push(best[t].seg);
        return out;
    }

    // One source per kind of segment, best source first.
    function merge(lists) {
        var out = [], have = {};
        for (var i = 0; i < lists.length; i++) {
            var added = {};
            for (var j = 0; j < lists[i].length; j++) {
                var seg = lists[i][j];
                if (have[seg.type]) continue;
                out.push(seg);
                added[seg.type] = true;
            }
            for (var t in added) have[t] = true;
        }
        return out;
    }

    // ARM's list for one IMDb id -> the only TV entry of that season, or null.
    // Seasons split into several entries ("Part 2") number their episodes
    // differently from the season, so they are left to TheIntroDB.
    function seasonEntry(list, season) {
        var found = null;
        for (var i = 0; Array.isArray(list) && i < list.length; i++) {
            var e = list[i];
            if (!e || e['thetvdb-season'] !== season || (e.media !== 'TV' && e.media !== 'ONA')) continue;
            if (found) return null;
            found = e;
        }
        return found;
    }

    // ── asking the databases ─────────────────────────────────────────
    function getJson(url) {
        return RT.fetchTimeout(url, 8000).then(function(r) {
            return r.ok ? r.json() : null; // 404 = nobody timed it
        }).catch(function(e) {
            log.warn('no answer from', url.split('/')[2], (e && e.message) || e);
            return null;
        });
    }

    function askTheIntroDb(source, id, season, episode, durationMs) {
        var url = 'https://api.theintrodb.org/v4/media?' + source + '_id=' + encodeURIComponent(id) +
            '&season=' + season + '&episode=' + episode;
        // The service accepts lengths from 5 minutes to 6 hours.
        if (durationMs >= 300000 && durationMs <= 21600000) url += '&duration_ms=' + Math.round(durationMs);
        return getJson(url);
    }

    function askAniSkip(malId, episode) {
        return getJson('https://api.aniskip.com/v2/skip-times/' + encodeURIComponent(malId) + '/' + episode +
            '?types[]=op&types[]=ed&types[]=recap&episodeLength=0');
    }

    function askArm(path) {
        return getJson('https://arm.haglund.dev/api/v2/' + path);
    }

    function lookup(ref, durationMs) {
        var none = Promise.resolve(null);
        var intro, ani;
        if (ref.source === 'imdb') {
            intro = askTheIntroDb('imdb', ref.id, ref.season, ref.episode, durationMs);
            ani = askArm('imdb?id=' + ref.id).then(function(list) {
                var e = seasonEntry(list, ref.season);
                return e && e.myanimelist ? askAniSkip(e.myanimelist, ref.episode) : null;
            });
        } else if (ref.source === 'tmdb' || ref.source === 'tvdb') {
            intro = askTheIntroDb(ref.source, ref.id, ref.season, ref.episode, durationMs);
            ani = none;
        } else {
            var armSource = ref.source === 'mal' ? 'myanimelist' : ref.source;
            var entry = askArm('ids?source=' + armSource + '&id=' + ref.id);
            ani = ref.source === 'mal' ? askAniSkip(ref.id, ref.episode) : entry.then(function(e) {
                return e && e.myanimelist ? askAniSkip(e.myanimelist, ref.episode) : null;
            });
            intro = entry.then(function(e) {
                var season = e && e['thetvdb-season'];
                if (!e || !e.imdb || !e.thetvdb || !(season > 0)) return null;
                return askArm('imdb?id=' + e.imdb).then(function(list) {
                    return seasonEntry(list, season) ? askTheIntroDb('tvdb', e.thetvdb, season, ref.episode, durationMs) : null;
                });
            });
        }
        return Promise.all([intro, ani]).then(function(r) {
            var a = fromAniSkip(r[1], durationMs);
            return merge([a.exact, fromTheIntroDb(r[0], durationMs), a.similar]);
        });
    }

    // ── the button ───────────────────────────────────────────────────
    var button = null;
    var action = null;
    var lastOtherKeyAt = 0;

    function armed() {
        return !!action && Date.now() - lastOtherKeyAt > KEY_QUIET_MS;
    }

    function paint() {
        if (!button) return;
        var on = armed();
        button.style.background = on ? '#fff' : 'rgba(12,12,16,0.85)';
        button.style.color = on ? '#0c0c10' : 'rgba(255,255,255,0.75)';
        button.lastChild.style.display = on ? 'inline-block' : 'none';
        button.setAttribute('data-armed', on ? 'true' : 'false');
    }

    function show(label, fn) {
        if (!button) {
            button = document.createElement('div');
            button.id = 'vidaa-skip-button';
            button.setAttribute('role', 'button');
            // Sized from the screen, so 720p players get the same proportions.
            button.style.cssText = 'position:fixed;right:4vw;bottom:15vh;z-index:99990;display:none;align-items:center;' +
                'padding:1.7vh 1.7vw;border-radius:1vh;border:0.3vh solid rgba(255,255,255,0.5);cursor:pointer;' +
                'font-family:PlusJakartaSans,sans-serif;font-weight:700;font-size:2.7vh;line-height:1.2;' +
                'box-shadow:0 1vh 3vh rgba(0,0,0,0.45);';
            button.appendChild(document.createElement('span'));
            var hint = document.createElement('span');
            hint.textContent = 'OK';
            hint.style.cssText = 'margin-left:1.1vw;padding:0.3vh 0.8vw;border-radius:0.6vh;background:#0c0c10;color:#fff;font-size:1.9vh;';
            button.appendChild(hint);
            button.onclick = function() { activate(); }; // TV browsers with a pointer
        }
        if (!button.isConnected) document.body.appendChild(button);
        button.firstChild.textContent = label;
        action = fn;
        button.style.display = 'flex';
        paint();
    }

    function hide() {
        action = null;
        if (button) button.style.display = 'none';
    }

    function activate() {
        var fn = action;
        hide();
        if (fn) fn();
    }

    // ── playback ─────────────────────────────────────────────────────
    var session = null;   // everything known about the episode being played

    function currentSession() {
        var hash = window.location.hash || '';
        if (session && session.hash === hash) return session;
        hide();
        session = {
            hash: hash,
            ref: parseVideoId(videoIdFromHash(hash)),
            openedAt: Date.now(),
            asked: false,
            segments: [],
            active: null,       // the segment the playhead is in
            shownAt: 0,
            autoSkipped: [],    // segments already skipped by themselves
            text: TEXT.en,
            binge: true,
            popupMs: 35000      // when Theater's own next-episode popup opens
        };
        return session;
    }

    function readSettings(s) {
        return RT.core.getState('ctx').then(function(ctx) {
            var set = ctx && ctx.profile && ctx.profile.settings;
            if (!set) return;
            var lang = String(set.interfaceLanguage || '').toLowerCase();
            if (/^(pt|por)/.test(lang)) s.text = TEXT.pt;
            else if (/^(es|spa)/.test(lang)) s.text = TEXT.es;
            s.binge = set.bingeWatching !== false;
            if (typeof set.nextVideoNotificationDuration === 'number') s.popupMs = set.nextVideoNotificationDuration;
        }).catch(function() {});
    }

    function ask(s, video) {
        // The length picks the right release; a transcoded stream may report
        // it late, so go on without it after a while.
        var known = isFinite(video.duration) && video.duration > 60;
        if (!known && Date.now() - s.openedAt < 10000) return;
        s.asked = true;
        Promise.all([lookup(s.ref, known ? video.duration * 1000 : 0), readSettings(s)]).then(function(r) {
            s.segments = r[0];
            log(r[0].length ? 'segments:' : 'nothing timed for this episode', JSON.stringify(r[0]));
        });
    }

    function seek(video, ms) {
        if (typeof window.__vidaaPlayerSeek === 'function') window.__vidaaPlayerSeek(Math.round(ms));
        else video.currentTime = ms / 1000;
    }

    // The playhead entered `seg`: skip it or offer to.
    function enter(s, seg, video) {
        RT.core.getState('player').catch(function() { return null; }).then(function(state) {
            if (session !== s || s.active !== seg || video.paused) return;
            if (state && state.introOutro) return; // Stremio's own button is on
            if (seg.type === 'credits') {
                var total = video.duration * 1000;
                var toEnd = seg.to === null || !isFinite(total) || total - seg.to < END_SLACK_MS;
                if (nearPopup(s, video)) return;
                if (!toEnd) {
                    present(s, s.text.credits, function() { seek(video, seg.to); });
                } else if (s.binge && state && state.nextVideo && typeof window.__vidaaPlayerEnded === 'function') {
                    present(s, s.text.next, function() { window.__vidaaPlayerEnded(); });
                }
                return;
            }
            if (getMode() === 'auto' && s.autoSkipped.indexOf(seg) === -1) {
                s.autoSkipped.push(seg);
                seek(video, seg.to);
                RT.toast(s.text[seg.type + 'Done'], { at: 'bottom', id: 'vidaa-skip-toast', ms: 2500, extra: 'bottom:24vh;font-size:2.4vh;' });
                return;
            }
            present(s, s.text[seg.type], function() { seek(video, seg.to); });
        });
    }

    function present(s, label, fn) {
        s.shownAt = Date.now();
        show(label, fn);
    }

    // Theater opens its next-episode popup for the last seconds; two buttons
    // must not compete for OK.
    function nearPopup(s, video) {
        return s.binge && isFinite(video.duration) && (video.duration - video.currentTime) * 1000 <= s.popupMs + 1000;
    }

    function segmentAt(segments, ms) {
        for (var i = 0; i < segments.length; i++) {
            var seg = segments[i];
            // The last second is not worth a jump.
            if (ms >= seg.from && (seg.to === null || ms < seg.to - 1000)) return seg;
        }
        return null;
    }

    function onTime(video) {
        if (video !== RT.dom.currentVideo()) return;
        if (!RT.inPlayer() || getMode() === 'off') { hide(); return; }
        var s = currentSession();
        if (!s.ref) return;
        if (!s.asked) { ask(s, video); return; }
        var seg = segmentAt(s.segments, video.currentTime * 1000);
        if (seg !== s.active) {
            s.active = seg;
            hide();
            if (seg) enter(s, seg, video);
        } else if (action) {
            if (Date.now() - s.shownAt > SHOW_MS || (seg.type === 'credits' && nearPopup(s, video))) hide();
            else paint();
        }
    }

    RT.dom.onVideoAdded(function(video) {
        if (video.__vidaaSkipBound) return;
        video.__vidaaSkipBound = true;
        video.addEventListener('timeupdate', function() { onTime(video); });
        // Paused: OK means "play" again. Playing on re-offers the button.
        video.addEventListener('pause', function() {
            hide();
            if (session) session.active = null;
        });
    });
    window.addEventListener('hashchange', function() { if (!RT.inPlayer()) { hide(); session = null; } });

    // OK takes the button only while it is highlighted: any other key opens
    // the player's controls, and OK is theirs until they close.
    window.__vidaaKeys.on('*', function(e) {
        if (!action) return;
        var ok = window.__vidaaKeys.codes.enter;
        if (ok.indexOf(e.keyCode) === -1) { lastOtherKeyAt = Date.now(); paint(); }
    }, { route: 'player', priority: 990 });
    window.__vidaaKeys.on('enter', function() {
        activate();
        return false;
    }, { route: 'player', priority: 700, when: armed });

    if (window.__registerVidaaSettingsItem) {
        window.__registerVidaaSettingsItem({
            id: 'skip-intro-mode',
            type: 'choice',
            label: 'Skip Intro',
            lsKey: KEY,
            defaultValue: 'button',
            getLabel: function() { return 'Skip Intro: ' + MODE_LABELS[getMode()]; },
            options: MODES.map(function(m) {
                return {
                    label: MODE_LABELS[m],
                    isSelected: function() { return getMode() === m; },
                    onSelect: function() { RT.store.set(KEY, m); }
                };
            })
        });
    }

    window.__vidaaSkipIntro = {
        mode: getMode,
        videoIdFromHash: videoIdFromHash,
        parseVideoId: parseVideoId,
        fromTheIntroDb: fromTheIntroDb,
        fromAniSkip: fromAniSkip,
        merge: merge,
        seasonEntry: seasonEntry,
        lookup: lookup,
        segments: function() { return session ? session.segments : []; }
    };
})();
