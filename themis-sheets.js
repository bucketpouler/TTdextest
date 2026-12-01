(function () {
  'use strict';

  if (window.themisSheetsInstalled) return;
  window.themisSheetsInstalled = true;

  const originalFetch = window.fetch.bind(window);

  const gids = {
    '1_inTvzxt5GKfwj9OiofOH8kprf-fcjL6Jea0G1VzDww/Sheet1': '1750579867'
  };

  async function timedFetch(url, options, timeout) {
    const controller = new AbortController();
    const signal = options && options.signal;
    const abort = () => controller.abort();

    if (signal) {
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    }

    const timer = setTimeout(abort, timeout);

    try {
      const response = await originalFetch(url, {
        ...options,
        signal: controller.signal
      });

      if (!response.ok) {
        throw new Error('HTTP ' + response.status);
      }

      return {
        response,
        text: await response.text()
      };

    } finally {
      clearTimeout(timer);

      if (signal) {
        signal.removeEventListener('abort', abort);
      }
    }
  }

  function parseCSV(text) {
    text = text.replace(/^\uFEFF/, '');

    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;

    for (let i = 0; i < text.length; i++) {
      const c = text[i];

      if (quoted) {
        if (c === '"' && text[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (c === '"') {
          quoted = false;
        } else {
          cell += c;
        }
      } else if (c === '"' && cell === '') {
        quoted = true;
      } else if (c === ',') {
        row.push(cell);
        cell = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;

        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += c;
      }
    }

    if (quoted) {
      throw new Error('CSV incomplet');
    }

    if (cell !== '' || row.length) {
      row.push(cell);
      rows.push(row);
    }

    const headers = rows.shift();

    if (!headers || !headers.some(Boolean)) {
      throw new Error('CSV vide');
    }

    return rows
      .filter(r => r.some(v => v !== ''))
      .map(r =>
        Object.fromEntries(
          headers.flatMap((h, i) =>
            h && r[i] !== undefined && r[i] !== ''
              ? [[h, r[i]]]
              : []
          )
        )
      );
  }

  window.fetch = async function (input, init) {
    let url;

    try {
      url = new URL(
        input instanceof Request ? input.url : String(input),
        location.href
      );
    } catch (_) {
      return originalFetch(input, init);
    }

    const method =
      (init && init.method) ||
      (input instanceof Request ? input.method : 'GET');

    if (
      url.hostname !== 'opensheet.elk.sh' ||
      method.toUpperCase() !== 'GET' ||
      url.search
    ) {
      return originalFetch(input, init);
    }

    const parts = url.pathname.split('/').filter(Boolean);

    if (parts.length !== 2) {
      return originalFetch(input, init);
    }

    const [id, sheet] = parts.map(decodeURIComponent);

    const signal =
      (init && init.signal) ||
      (input instanceof Request ? input.signal : undefined);

    try {
      const result = await timedFetch(
        input,
        { ...init, signal },
        5000
      );

      if (!Array.isArray(JSON.parse(result.text))) {
        throw new Error('JSON OpenSheet invalide');
      }

      return new Response(result.text, {
        headers: {
          'Content-Type': 'application/json; charset=utf-8'
        }
      });

    } catch (error) {
      if (signal && signal.aborted) throw error;

      console.warn(
        '[Themis Sheets] OpenSheet indisponible, secours Google Sheets :',
        sheet
      );
    }

    const gid = gids[id + '/' + sheet];

    const base =
      'https://docs.google.com/spreadsheets/d/' +
      encodeURIComponent(id);

    const fallback = gid
      ? base + '/export?format=csv&gid=' + encodeURIComponent(gid)
      : base + '/gviz/tq?tqx=out:csv&sheet=' + encodeURIComponent(sheet);

    if (!gid && /^\d+$/.test(sheet)) {
      throw new Error(
        'Themis Sheets : gid à configurer pour ' + sheet
      );
    }

    const result = await timedFetch(
      fallback,
      {
        signal,
        credentials: 'omit'
      },
      15000
    );

    if (
      /text\/html/i.test(
        result.response.headers.get('content-type') || ''
      ) ||
      /^\s*<!doctype html|^\s*<html/i.test(result.text)
    ) {
      throw new Error(
        'Google Sheets a renvoyé du HTML au lieu du CSV'
      );
    }

    const data = parseCSV(result.text);

    console.info(
      '[Themis Sheets] Secours chargé :',
      sheet,
      data.length,
      'lignes'
    );

    return new Response(JSON.stringify(data), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8'
      }
    });
  };
})();
