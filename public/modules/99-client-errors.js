/* Tells the school's ERP when a screen breaks in someone's browser, so the Admin hears about it
   (Admin Tools -> Server problems, plus the usual phone alert) before a parent or teacher has to complain.
   Nothing is shown to the user. Quiet by design: at most 5 reports per page load, the same error is sent once,
   and harmless browser noise is ignored. */
(function () {
  if (window.__clientErrorsOn) return; window.__clientErrorsOn = true;
  var sent = 0, seen = {};
  var NOISE = /ResizeObserver loop|^Script error\.?$|Failed to fetch|NetworkError|Load failed|AbortError|The operation was aborted|cancelled|Non-Error promise rejection/i;
  function report(message, file, line) {
    try {
      message = String(message || '').slice(0, 200);
      if (!message || NOISE.test(message) || sent >= 5) return;
      var sig = message + '|' + (file || '') + '|' + (line || '');
      if (seen[sig]) return; seen[sig] = 1; sent++;
      window.__lastClientError = { message: message, file: file || '', line: line || 0 };
      fetch('/api/client-error', {
        method: 'POST', credentials: 'same-origin', keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: message, file: String(file || '').slice(0, 200), line: Number(line) || 0, page: location.pathname })
      }).catch(function () {});
    } catch (e) { /* never break the page while reporting */ }
  }
  window.addEventListener('error', function (e) {
    if (e && e.target && e.target !== window) return; // a missing image/script tag, not a code error
    report(e && e.message, e && e.filename, e && e.lineno);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason, f = r && r.fileName, l = r && r.lineNumber;
    // Browsers give no file/line for a rejected promise, but the error's stack does: take the first frame
    // that is one of our own scripts, so "Server problems" says where it broke.
    if (!f && r && typeof r.stack === 'string') {
      var m = r.stack.match(/([\w.\-]+\.js)(?:\?[^:\s)]*)?:(\d+)(?::\d+)?/);
      if (m) { f = m[1]; l = Number(m[2]); }
    }
    report('Unhandled: ' + ((r && r.message) || r || 'unknown'), f, l);
  });
  window.__reportClientError = report;
})();
