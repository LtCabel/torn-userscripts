// ==UserScript==
// @name         Torn: Racing Interval Data Exporter
// @namespace    ltcabel.racing_interval_exporter
// @version      0.3.0
// @description  Export race replay interval data and metadata as CSV.
// @author       LtCabel
// @match        https://www.torn.com/loader.php?sid=racing*
// @match        https://www.torn.com/page.php?sid=racing*
// @updateURL    https://raw.githubusercontent.com/LtCabel/torn-userscripts/master/racing_interval_exporter.user.js
// @downloadURL  https://raw.githubusercontent.com/LtCabel/torn-userscripts/master/racing_interval_exporter.user.js
// @grant        none
// @run-at       document-start

// ==/UserScript==
(function () {
    'use strict';
    let latest = null;
    let hooked = false;
    const toolbarId = 'race-interval-export-toolbar';

    // CSV EXPORT
    const csvCell = value => {
        let s = String(value ?? '');
        if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) {
            s = "'" + s;
        }
        return '"' + s.replace(/"/g, '""') + '"';
    };

    function formatTimestamp(value) {
        const timestamp = Number(value);
        if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
        const date = new Date(timestamp * 1000);
        return Number.isFinite(date.getTime())
            ? date.toISOString().replace('T', ' ').replace('.000Z', '')
            : '';
    }

    function buildCsv(data) {
        const {cars, carInfo, trackData} = data.raceData;
        const count = trackData.intervals.length;
        const laps = Number(data.laps);
        const trackId = data.trackID ?? '';
        const trackName = data.raceData.title ?? '';
        const raceStarted = formatTimestamp(data.timeData?.timeStarted);
        const raceEnded = formatTimestamp(data.timeData?.timeEnded);
        const rows = [[
            'Race ID', 'Track ID', 'Track Name',
            'Race Start Time (UTC)', 'Race End Time (UTC)',
            'Total Race Laps', 'Segments Per Lap',
            'Player ID', 'Driver Name', 'Car Model ID', 'Car Model Name',
            'Lap Number', 'Segment Number', 'Track Interval Value',
            'Segment Time (Seconds)', 'Cumulative Lap Time (Seconds)',
            'Cumulative Race Time (Seconds)', 'Driver Completion Status'
        ]];
        for (const [name, encoded] of Object.entries(cars)) {
            if (typeof encoded !== 'string') continue;
            let values;
            try { values = atob(encoded).split(','); }
            catch (e) {
                console.warn('[Interval Exporter] Decode failed', name, e);
                continue;
            }
            const info = carInfo[name] ?? {};
            const status = values.length === count * laps ? 'Complete' : 'Incomplete';
            let total = 0;
            let lapTotal = 0;
            let valid = true;
            values.forEach((raw, i) => {
                const segmentIndex = i % count;
                if (segmentIndex === 0) lapTotal = 0;
                const n = Number(raw);
                if (!raw.trim() || !Number.isFinite(n) || n < 0) valid = false;
                if (valid) { total += n; lapTotal += n; }
                rows.push([
                    data.raceID, trackId, trackName, raceStarted, raceEnded,
                    laps, count, info.userID ?? '', info.playername ?? name,
                    info.imteID ?? info.itemID ?? '', info.carTitle ?? '',
                    Math.floor(i / count) + 1, segmentIndex + 1,
                    trackData.intervals[segmentIndex] ?? '', raw,
                    valid ? Number(lapTotal.toPrecision(15)) : '',
                    valid ? Number(total.toPrecision(15)) : '', status
                ]);
            });
        }
        return rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    }

    // FILE EXPORT
    async function exportFile(content, filename, mimeType, button) {
        const originalLabel = button.textContent;
        if (/TornPDA|wv;|; wv/i.test(navigator.userAgent)) {
            try {
                await navigator.clipboard.writeText(content);
                button.textContent = 'Copied to clipboard!';
                setTimeout(() => { button.textContent = originalLabel; }, 2000);
            } catch (e) { prompt('Copy exported data:', content); }
            return;
        }
        const url = URL.createObjectURL(new Blob([content], {type: mimeType}));
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    // TOOLBAR
    function createButton(label, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.style.cssText = 'background: transparent; border: none; color: #80c5ff; font-size: 13px; font-weight: normal; padding: 6px 10px; cursor: pointer; white-space: nowrap;';
        button.addEventListener('mouseenter', () => { button.style.color = '#ffffff'; });
        button.addEventListener('mouseleave', () => { button.style.color = '#80c5ff'; });
        button.addEventListener('click', async () => {
            try { await onClick(button); }
            catch (e) {
                console.error('[Interval Exporter] Export failed', e);
                alert('Race data export failed. Check the browser console.');
            }
        });
        return button;
    }

    function render() {
        const host = document.getElementById('racingupdatesnew');
        if (!host || !latest || latest.href !== location.href) return;
        if (document.getElementById(toolbarId)) return;
        const toolbar = document.createElement('div');
        toolbar.id = toolbarId;
        toolbar.style.cssText = 'display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px; margin: 8px 0; padding: 2px 6px; background: linear-gradient(#383838, #242424); border: 1px solid #444; border-radius: 5px; box-sizing: border-box;';
        const title = document.createElement('span');
        title.textContent = 'Race Data Exporter';
        title.style.cssText = 'color: #dddddd; font-size: 13px; font-weight: bold; padding: 6px;';
        const csvButton = createButton('Export interval data (CSV)', async button => {
            if (!latest || latest.href !== location.href) return;
            const data = latest.data;
            await exportFile(buildCsv(data), `race_${data.raceID}_intervals.csv`, 'text/csv;charset=utf-8', button);
        });
        toolbar.appendChild(title);
        toolbar.appendChild(csvButton);
        host.prepend(toolbar);
    }

    // CAPTURE RACE REPLAY DATA
    function hook() {
        if (hooked) return;
        const jq = window.jQuery || window.$;
        if (typeof jq !== 'function' || !jq.fn?.ajaxComplete) {
            setTimeout(hook, 250);
            return;
        }
        jq(document).ajaxComplete((_event, xhr, settings) => {
            try {
                if (!location.href.includes('sid=racing') || xhr?.status !== 200) return;
                const text = xhr.responseText;
                if (typeof text !== 'string' || !text.trim().startsWith('{')) return;
                const data = JSON.parse(text);
                const rd = data?.raceData;
                if (!rd?.cars || !rd?.carInfo || !rd?.trackData?.intervals?.length || !data.raceID || !(Number(data.laps) > 0)) return;
                if (!(Number(data.timeData?.status) >= 3)) {
                    latest = null;
                    document.getElementById(toolbarId)?.remove();
                    return;
                }
                const requestedId = new URL(location.href).searchParams.get('raceID');
                if (requestedId && String(data.raceID) !== requestedId) return;
                latest = {data, href: location.href};
                requestAnimationFrame(render);
            } catch (e) { console.debug('[Interval Exporter] Ignored response', e); }
        });
        hooked = true;
        console.debug('[Interval Exporter] v0.3.0 initialized');
    }
    hook();
    setInterval(() => {
        if (latest && latest.href !== location.href) {
            latest = null;
            document.getElementById(toolbarId)?.remove();
        }
        render();
    }, 1000);
})();
