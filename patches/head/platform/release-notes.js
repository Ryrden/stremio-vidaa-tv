// Release notes shown on the TV by whats-new.js. Data only: add an entry on
// top when a release changes something people can notice.
//
//   id        date of the release, YYYY-MM-DD; a second one on the same day is
//             YYYY-MM-DD.2. A TV shows the entries newer than the last id it saw.
//   title     how the date reads on screen; entries in a row with the same title
//             are shown under one heading
//   changes   text: one plain sentence, as the person on the sofa would say it
//             by: GitHub names of the people who made it
//             reported: GitHub names of the people who reported it (optional)
//             ref: issue or pull request number (optional)
window.__VIDAA_RELEASE_NOTES__ = [
    {
        id: '2026-12-28.4',
        title: 'December 28, 2026',
        changes: [
            { text: 'What\u2019s New no longer gets lost when the app restarts to finish an update.', by: ['Ryrden'] }
        ]
    },
    {
        id: '2026-12-28.3',
        title: 'December 28, 2026',
        changes: [
            { text: '\u201cTorrent Stream Detected\u201d no longer covers the player. When your server cannot open a torrent, the player says so.', by: ['Ryrden'], reported: ['arlindi2022'], ref: 48 },
            { text: 'Check for Updates, in Settings > Vidaa TV, looks for a new version right away.', by: ['Ryrden'] }
        ]
    },
    {
        id: '2026-12-28.2',
        title: 'December 28, 2026',
        changes: [
            { text: 'The app finds your server again by itself, also while a video is open.', by: ['Ryrden'] }
        ]
    },
    {
        id: '2026-12-28',
        title: 'December 28, 2026',
        changes: [
            { text: 'What\u2019s New: this screen opens once after an update. It is also in Settings > Vidaa TV.', by: ['Ryrden'] },
            { text: 'Subtitles in ASS and SSA files open.', by: ['Ryrden'] },
            { text: 'Subtitles filed under the wrong episode are replaced by the right one.', by: ['Ryrden'] },
            { text: 'New versions arrive while the app stays open.', by: ['Ryrden'] }
        ]
    },
    {
        id: '2026-12-23',
        title: 'December 23, 2026',
        changes: [
            { text: 'Skip Intro: skip openings, recaps and end credits with OK.', by: ['Ryrden'] },
            { text: 'Auto-Play no longer opens a ratings card instead of the episode.', by: ['Ryrden'] }
        ]
    },
    {
        id: '2026-12-04',
        title: 'December 4, 2026',
        changes: [
            { text: 'Profiles: choose who is watching, and add or remove profiles.', by: ['NoobyGains'], ref: 45 },
            { text: 'Manage Addons: install and remove addons on the TV.', by: ['NoobyGains'], ref: 45 },
            { text: 'Colour themes, App Lock and Home Spotlight.', by: ['NoobyGains'], ref: 44 },
            { text: 'The arrows on the remote go where you expect.', by: ['Jhinnz4', 'NoobyGains'], ref: 44 },
            { text: 'Video Fit: fit, crop or stretch the picture.', by: ['nova1O1', 'NoobyGains'], ref: 44 },
            { text: 'The app fits the screen on VIDAA U5.', by: ['k3kosz', 'NoobyGains'], ref: 44 }
        ]
    },
    {
        id: '2026-12-02',
        title: 'December 2, 2026',
        changes: [
            { text: 'Your account syncs again when the app starts.', by: ['Ryrden'], ref: 40 },
            { text: 'Logs on the TV, with the live speed of the torrent.', by: ['Ryrden'], ref: 41 }
        ]
    }
];
