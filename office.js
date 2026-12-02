/* LinkIQ Field Assistant – automatic sending to the office.
 *
 * Every saved report waits in the device's queue (IndexedDB "kv", key "vvsq") and is posted, with
 * its files and a job.json holding everything the installer filled in, to the office flow (a Power
 * Automate flow, "When an HTTP request is received"). It goes at once when there is a network, and
 * otherwise when the network comes back: from the page, or from the service worker (Background
 * Sync) even when the app is closed. The flow address is a secret: it is set on the device under
 * Mere and kept in IndexedDB ("officeUrl"), never in this code.
 *
 * The request is a "simple" one (text/plain), so the browser sends it without a CORS preflight; the
 * flow's Response step returns Access-Control-Allow-Origin so the answer can be read.
 * Used by app.js (window) and sw.js (importScripts).
 */
(function (root) {
  'use strict';
  const SCHEMA = 'linkiq-office/1';

  function kvOf(dbName) {
    let opening = null;
    const open = () => opening || (opening = new Promise((ok, fail) => {
      const r = indexedDB.open(dbName, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
    }));
    const tx = async (mode, fn) => {
      const db = await open();
      return new Promise((ok, fail) => {
        const t = db.transaction('kv', mode), st = t.objectStore('kv'), r = fn(st);
        t.oncomplete = () => ok(r && 'result' in r ? r.result : undefined);
        t.onerror = () => fail(t.error);
      });
    };
    return { get: (k) => tx('readonly', (s) => s.get(k)), set: (k, v) => tx('readwrite', (s) => s.put(v, k)) };
  }

  async function b64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  const validUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && x.hostname.includes('.'); } catch (e) { return false; } };

  async function payload(kv, e) {
    const files = [];
    for (const name of e.files || []) {
      const blob = await kv.get('vvsf:' + e.id + ':' + name);
      if (blob) files.push({ name, type: blob.type || 'application/octet-stream', size: blob.size, content: await b64(blob) });
    }
    const job = Object.assign({ schema: 'linkiq-job/1' }, e.job || {}, { meter: e.meter, vvs: { status: e.status || '', text: e.text || '' } });
    const jobBlob = new Blob([JSON.stringify(job, null, 2)], { type: 'application/json' });
    files.push({ name: String(e.meter).replace(/[^\w-]/g, '') + '_job.json', type: 'application/json', size: jobBlob.size, content: await b64(jobBlob) });
    return { schema: SCHEMA, id: e.id, meter: String(e.meter), created: e.created || null, sentAt: new Date().toISOString(),
      technician: job.technician || '', status: e.status || '', text: e.text || '', job, files };
  }

  /** Post every report that waits. Returns { sent, failed, pending, offline }. */
  async function flush(opts) {
    const kv = kvOf(opts.dbName);
    const run = async () => {
      const url = await kv.get('officeUrl');
      const out = { sent: 0, failed: 0, pending: 0, offline: false };
      if (!url || !validUrl(url)) return out;
      const ids = ((await kv.get('vvsq')) || []).filter((e) => e.office === 'pending').map((e) => e.id);
      for (const id of ids) {
        const e = ((await kv.get('vvsq')) || []).find((x) => x.id === id);
        if (!e || e.office !== 'pending') continue;
        let ok = false, msg = '', retry = false;
        try {
          const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            body: JSON.stringify(await payload(kv, e)), cache: 'no-store', credentials: 'omit' });
          ok = r.ok;
          if (!ok) { msg = 'HTTP ' + r.status; retry = r.status === 429 || r.status >= 500; }
        } catch (err) {                       // no network (or the flow did not let the answer be read)
          msg = String(err && err.message || err); retry = true; out.offline = true;
        }
        const q = (await kv.get('vvsq')) || [], x = q.find((y) => y.id === id);
        if (!x) continue;
        x.officeTries = (x.officeTries || 0) + 1; x.officeAt = new Date().toISOString();
        if (ok) { x.office = 'sent'; x.officeMsg = ''; out.sent++; }
        else if (retry && x.officeTries < 50) { x.officeMsg = msg; out.pending++; }
        else { x.office = 'error'; x.officeMsg = msg; out.failed++; }
        await kv.set('vvsq', q);
        if (out.offline) {                    // the rest waits for the network too
          out.pending += ids.length - ids.indexOf(id) - 1;
          break;
        }
      }
      return out;
    };
    // the page and the service worker never send the same report twice at the same time
    if (root.navigator && navigator.locks) return navigator.locks.request('linkiq-office', run);
    return run();
  }

  /** A small test request, so the office can see the flow answers (not saved as a report). */
  async function ping(url) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ schema: SCHEMA, ping: true, sentAt: new Date().toISOString(), files: [] }), cache: 'no-store', credentials: 'omit' });
    return r.status;
  }

  root.LinkIQOffice = { flush, ping, validUrl, kvOf, SCHEMA };
})(typeof self !== 'undefined' ? self : this);
