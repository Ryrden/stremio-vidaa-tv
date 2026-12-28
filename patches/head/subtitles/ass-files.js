// ═══════════════════════════════════════════════════════════
// External subtitles in ASS/SSA files
// ═══════════════════════════════════════════════════════════
// Anime subtitles often come as .ass/.ssa. The HTML-subtitles engine only
// reads SRT and WebVTT, and the streaming server's /subtitles.vtt converter
// does not give it usable cues for these either. It then tried the file's own
// address, which fails in a browser when that site (dl.opensubtitles.org) does
// not allow requests from other pages: "Failed to load external subtitles".
//
//   __vidaaFetchSubtitle(url)  the engine's second attempt: the file's own
//       address, then the same file through the streaming server's /proxy,
//       which may be read from any page.
//   __vidaaAssToVtt(text)      ASS/SSA text -> WebVTT with the dialogue only.
//       Fonts, colours and positions are dropped, drawings are skipped.
//       Any other text is returned as it is.
//
// Both are called from the HTML-subtitles engine through chunk edits
// (patches/chunk-edits/video.chunk.js.json).
(function() {
    'use strict';

    var RT = window.__vidaaRuntime;
    var log = RT.logger('ass-files');

    // http://server + https://host/path?q -> http://server/proxy/d=<host>/path?q
    // (the form stremio-video uses for streams that need a proxy).
    function proxied(url) {
        var server = window.__STREMIO_SERVER_URL__;
        if (!server || !/^https?:/i.test(url)) return null;
        var target = new URL(url);
        if (target.origin === new URL(server).origin) return null;
        return server.replace(/\/+$/, '') + '/proxy/d=' + encodeURIComponent(target.origin) + target.pathname + target.search;
    }

    window.__vidaaFetchSubtitle = function(url) {
        function check(r) {
            if (!r.ok) throw new Error(r.status + ' (' + r.statusText + ')');
            return r;
        }
        return fetch(url).then(check).catch(function(error) {
            var other = null;
            try { other = proxied(url); } catch (e) {}
            if (!other) throw error;
            log('reading the subtitle file through the streaming server');
            return fetch(other).then(check);
        });
    };

    // "0:01:02.34" -> milliseconds, or null.
    function time(s) {
        var m = /^\s*(\d+):(\d{1,2}):(\d{1,2})(?:[.:,](\d{1,3}))?\s*$/.exec(s || '');
        if (!m) return null;
        return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + (m[4] ? Math.round(+('0.' + m[4]) * 1000) : 0);
    }

    function pad(n, size) {
        var s = String(n);
        while (s.length < size) s = '0' + s;
        return s;
    }

    function stamp(ms) {
        var s = Math.floor(ms / 1000);
        return pad(Math.floor(s / 3600), 2) + ':' + pad(Math.floor(s / 60) % 60, 2) + ':' + pad(s % 60, 2) + '.' + pad(ms % 1000, 3);
    }

    function plain(text) {
        return text
            .replace(/\{[^}]*\}/g, '')
            .replace(/\\[Nn]/g, '\n')
            .replace(/\\h/g, ' ')
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .split('\n').map(function(l) { return l.trim(); }).filter(Boolean).join('\n');
    }

    window.__vidaaAssToVtt = function(text) {
        if (typeof text !== 'string' || !/^\s*\[Events\]\s*$/im.test(text)) return text;
        var lines = text.split(/\r\n|\r|\n/);
        // Used when the file has no Format line: the order every tool writes.
        var fields = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
        var inEvents = false, cues = [], seen = {}, m;
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i];
            if ((m = /^\s*\[([^\]]+)\]\s*$/.exec(line))) {
                inEvents = m[1].trim().toLowerCase() === 'events';
                continue;
            }
            if (!inEvents) continue;
            if ((m = /^\s*Format\s*:(.*)$/i.exec(line))) {
                fields = m[1].split(',').map(function(f) { return f.trim().toLowerCase(); });
                continue;
            }
            if (!(m = /^\s*Dialogue\s*:\s?(.*)$/i.exec(line))) continue;
            // The text is the last field and may contain commas.
            var parts = m[1].split(',');
            var raw = parts.slice(fields.length - 1).join(',');
            var start = time(parts[fields.indexOf('start')]);
            var end = time(parts[fields.indexOf('end')]);
            if (start === null || end === null || end <= start) continue;
            if (/\{[^}]*\\p[1-9]/.test(raw)) continue; // a drawing, not words
            var words = plain(raw);
            var key = start + '|' + end + '|' + words;
            if (!words || seen[key]) continue; // the same line on another layer
            seen[key] = true;
            cues.push({ start: start, end: end, text: words, at: cues.length });
        }
        cues.sort(function(a, b) { return a.start - b.start || a.at - b.at; });
        log('converted ' + cues.length + ' line(s) from an ASS/SSA file');
        return 'WEBVTT\n\n' + cues.map(function(c) {
            return stamp(c.start) + ' --> ' + stamp(c.end) + '\n' + c.text + '\n';
        }).join('\n');
    };
})();
