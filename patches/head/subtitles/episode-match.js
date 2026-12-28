// ═══════════════════════════════════════════════════════════
// Episode match: subtitles filed under the wrong episode
// ═══════════════════════════════════════════════════════════
// OpenSubtitles sometimes files a subtitle one episode off: asked for episode
// 10 it returns "Show.S01E11.srt", while "Show.S01E10.srt" sits under episode
// 9. The player only sees a language, so it starts the wrong one by itself.
//
// For an episode, this module asks the OpenSubtitles addon for the file names
// (the engine drops them) and compares the SxxEyy in each name with what is
// playing. When a language has a misfiled subtitle, or your language has none:
//   - the previous and next episode are searched for the file with the right
//     name, which is put first in its language, so the player starts it;
//   - a file named after another episode stays in the menu with that episode
//     next to it ("OpenSubtitles v3 · S01E11") and is never started by itself.
// Everything else is left as it came: names without SxxEyy ("09.srt", "- 09"),
// names of another season (absolute numbering), other addons, films.
//
// What counts as "playing" is the SxxEyy in the video's own file name when it
// has one, otherwise the episode picked. A release that numbers its episodes
// differently from the catalogue therefore still gets its own subtitles.
//
// Subtitles are held back until the names are known (HOLD_MS at most), because
// the player starts the first one it is given and tracks cannot be removed.
//
// What leaves the TV: the same request the OpenSubtitles addon already gets,
// for this episode and, only when needed, the ones next to it. Nothing is
// asked when that addon is not installed or the setting is off.
//
// player.chunk.js calls window.__vidaaEpisodeSubs(state, settings, add) where
// it used to add the engine's subtitles itself (chunk edit).
(function() {
    'use strict';

    var RT = window.__vidaaRuntime;
    var log = RT.logger('episode-match');
    var LS_ENABLED = 'stremio_episode_subtitle_match';
    var ADDON = 'https://opensubtitles-v3.strem.io';
    var ORIGIN = 'OpenSubtitles v3';
    var HOLD_MS = 4000;
    var FETCH_MS = 8000;

    function isEnabled() {
        return RT.store.getBool(LS_ENABLED, true);
    }

    // 'tt123:1:2' -> { id, season, episode }; films and other ids -> null.
    function parseVideoId(id) {
        var m = /^(tt\d+):(\d+):(\d+)$/.exec(id || '');
        return m ? { id: m[1], season: +m[2], episode: +m[3] } : null;
    }

    // The episode(s) a release name is for: "S01E09", "s1.e9", "S01E09E10",
    // "S01E09-E10", "S01E09-10", "1x09". Null when the name does not say it
    // with a season: a bare number may count from the first season.
    function parseName(name) {
        var s = String(name || '');
        var m = /(?:^|[^a-z0-9])s(\d{1,2})[ ._-]{0,3}e(?:p[ ._-]?)?(\d{1,3})(?!\d)(?:(?:[ ._-]?e|-)(\d{1,3})(?![\dbpi]))?/i.exec(s) ||
            /(?:^|[^a-z0-9])(\d{1,2})x(?!26[45])(\d{2,3})(?!\d)()/i.exec(s);
        if (!m) return null;
        var first = +m[2], last = m[3] ? +m[3] : first;
        if (last < first || last - first > 3) last = first;
        return { season: +m[1], first: first, last: last };
    }

    function nameOf(sub) {
        return parseName(sub && sub.subtitleFileName) || parseName(sub && sub.movieReleaseName);
    }

    // true: named after `want`; false: after another episode of that season;
    // null: the name does not settle it.
    function verdict(named, want) {
        if (!named || named.season !== want.season) return null;
        return want.episode >= named.first && want.episode <= named.last;
    }

    function two(n) { return (n < 10 ? '0' : '') + n; }
    function tag(named) {
        return 'S' + two(named.season) + 'E' + two(named.first) + (named.last > named.first ? '-E' + two(named.last) : '');
    }

    function sameLang(a, b) {
        return window.__vidaaSameLang ? window.__vidaaSameLang(a, b) : a === b;
    }

    // Pure. here: the addon's answer for this episode; near: for the ones next
    // to it; langs: the viewer's subtitle languages. Returns
    //   first  subtitles named after this episode, to list before the others
    //   wrong  { url: 'S01E11' } subtitles named after another one
    //   search true when the neighbours could still hold a missing file
    function sort(here, near, want, langs) {
        var wrong = {}, seen = {}, first = [], trouble = {}, right = {}, any = {}, urls = {}, order = [];
        var i, sub, named, v;
        function note(lang) {
            if (!seen[lang]) { seen[lang] = true; order.push(lang); }
        }
        for (i = 0; i < here.length; i++) {
            sub = here[i];
            if (!sub || !sub.url || !sub.lang) continue;
            named = nameOf(sub);
            v = verdict(named, want);
            any[sub.lang] = true;
            note(sub.lang);
            if (v === false) { wrong[sub.url] = tag(named); trouble[sub.lang] = true; }
            if (v === true) (right[sub.lang] = right[sub.lang] || []).push(sub);
        }
        for (i = 0; i < near.length; i++) {
            sub = near[i];
            if (!sub || !sub.url || !sub.lang || verdict(nameOf(sub), want) !== true) continue;
            if (any[sub.lang] && (!trouble[sub.lang] || (right[sub.lang] && !right[sub.lang].near))) continue;
            note(sub.lang);
            if (!right[sub.lang]) { right[sub.lang] = []; right[sub.lang].near = true; }
            right[sub.lang].push(sub);
        }
        var search = false;
        for (var lang in trouble) if (!right[lang]) search = true;
        for (i = 0; i < langs.length; i++) {
            var have = false;
            for (var l in any) if (sameLang(l, langs[i])) have = true;
            if (langs[i] && !have) search = true;
        }
        for (i = 0; i < order.length; i++) {
            var list = right[order[i]];
            if (!list || !(trouble[order[i]] || list.near)) continue;
            for (var j = 0; j < list.length; j++) {
                if (urls[list[j].url]) continue;
                urls[list[j].url] = true;
                first.push(list[j]);
            }
        }
        return { first: first, wrong: wrong, search: search };
    }

    // Pure. The engine's tracks with `result` applied.
    function apply(tracks, result) {
        var out = [], last = [], mine = {}, i;
        for (i = 0; i < result.first.length; i++) {
            var sub = result.first[i];
            mine[sub.url] = true;
            out.push({ id: 'episode-match:' + sub.url, lang: sub.lang, url: sub.url, origin: ORIGIN + ' · ' + tag(nameOf(sub)) });
        }
        for (i = 0; i < tracks.length; i++) {
            var t = tracks[i];
            if (mine[t.url]) continue;
            var other = result.wrong[t.url];
            if (!other) { out.push(t); continue; }
            var copy = {};
            for (var k in t) if (Object.prototype.hasOwnProperty.call(t, k)) copy[k] = t[k];
            copy.origin = (t.origin || ORIGIN) + ' · ' + other;
            copy.otherEpisode = true;
            last.push(copy);
        }
        return out.concat(last);
    }

    // ── asking the addon ─────────────────────────────────────────────
    function ask(ep, episode) {
        if (episode < 1) return Promise.resolve([]);
        var url = ADDON + '/subtitles/series/' + encodeURIComponent(ep.id + ':' + ep.season + ':' + episode) + '.json';
        return RT.fetchTimeout(url, FETCH_MS).then(function(r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
        }).then(function(data) {
            return (data && Array.isArray(data.subtitles)) ? data.subtitles : [];
        });
    }

    function installed() {
        return RT.core.getState('ctx').then(function(ctx) {
            var addons = (ctx && ctx.profile && ctx.profile.addons) || [];
            for (var i = 0; i < addons.length; i++) {
                if (addons[i] && String(addons[i].transportUrl || '').indexOf(ADDON) === 0) return true;
            }
            return false;
        });
    }

    function lookUp(ep, want, langs) {
        return installed().then(function(yes) {
            if (!yes) return null;
            return ask(ep, ep.episode).then(function(here) {
                var r = sort(here, [], want, langs);
                if (!r.search) return r;
                var none = function() { return []; };
                return Promise.all([ask(ep, ep.episode - 1).catch(none), ask(ep, ep.episode + 1).catch(none)]).then(function(near) {
                    return sort(here, near[0].concat(near[1]), want, langs);
                });
            });
        });
    }

    // ── the player's calls ───────────────────────────────────────────
    var NOTHING = { first: [], wrong: {}, search: false };
    var job = null; // the episode being played: { key, result, latest }

    function release(j) {
        if (j !== job || !j.latest) return;
        var list = apply(j.latest.tracks, j.result);
        try {
            if (list.length > 0) j.latest.add(list);
        } catch (e) {
            log.warn('the player is gone:', (e && e.message) || e);
        }
    }

    function start(key, ep, want, langs) {
        var j = job = { key: key, result: null, latest: null };
        var timer = setTimeout(function() {
            if (j.result) return;
            log.warn('no answer in ' + HOLD_MS + ' ms, subtitles left as they came');
            j.result = NOTHING;
            release(j);
        }, HOLD_MS);
        lookUp(ep, want, langs).catch(function(e) {
            log.warn('could not check the episode names:', (e && e.message) || e);
            return null;
        }).then(function(r) {
            clearTimeout(timer);
            if (j.result) return; // too late: the tracks are already in the menu
            j.result = r || NOTHING;
            if (j.result.first.length) log('Found ' + j.result.first.length + ' subtitle(s) named ' + key);
            release(j);
        });
        return j;
    }

    window.__vidaaEpisodeSubs = function(state, settings, add) {
        var tracks = (state && state.subtitles) || [];
        try {
            var sel = (state && state.selected) || {};
            var ep = isEnabled() && parseVideoId((sel.subtitlesPath && sel.subtitlesPath.id) || (sel.streamRequest && sel.streamRequest.path && sel.streamRequest.path.id));
            if (!ep) {
                job = null;
            } else {
                var hints = (sel.stream && sel.stream.behaviorHints) || {};
                var file = parseName(hints.filename);
                var want = file ? { season: file.season, episode: file.first } : { season: ep.season, episode: ep.episode };
                var key = ep.id + ' ' + ep.season + 'x' + ep.episode + ' as S' + two(want.season) + 'E' + two(want.episode);
                // The language remembered for this series wins over the settings.
                var s = (window.__vidaaTrackPrefs ? window.__vidaaTrackPrefs(settings, state) : settings) || {};
                var j = job && job.key === key ? job : start(key, ep, want, [s.subtitlesLanguage, s.secondarySubtitlesLanguage].filter(Boolean));
                j.latest = { tracks: tracks, add: add };
                if (j.result) release(j);
                return;
            }
        } catch (e) {
            log.warn('failed, subtitles left as they came:', (e && e.message) || e);
        }
        if (tracks.length > 0) add(tracks);
    };

    window.__vidaaEpisodeMatch = { parseName: parseName, sort: sort, apply: apply };

    if (window.__registerCommunityToggle) {
        window.__registerCommunityToggle({
            id: 'episode-subtitle-match-toggle',
            lsKey: LS_ENABLED,
            defaultValue: true,
            title: 'Match Subtitles to the Episode',
            description: 'When OpenSubtitles files a subtitle under the wrong episode, find the right one in the episodes next to it',
            onToggle: function() { job = null; }
        });
    }
})();
