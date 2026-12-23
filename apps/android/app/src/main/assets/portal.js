// EMON OVERRUNS ERP SYSTEM for Android 3.0: added to every ERP System page by the app (its own browser).
// PRINT opens the Android print window at once; DOWNLOAD saves the file in Downloads at once.
(function () {
  if (window.__eoAndroid || !window.EOAndroid) return;
  window.__eoAndroid = 1;
  window.print = function () { try { EOAndroid.print(document.title || "ERP System"); } catch (e) {} };
  var say = function (msg, bad) { try { if (window.EO && window.EO.toast) window.EO.toast(msg, bad); } catch (e) {} };
  window.__eoSave = function (url, name) {
    return fetch(url).then(function (r) { return r.blob(); }).then(function (b) {
      return new Promise(function (ok, fail) {
        var fr = new FileReader();
        fr.onload = function () { ok([String(fr.result).split(",")[1] || "", b.type]); };
        fr.onerror = fail; fr.readAsDataURL(b);
      });
    }).then(function (x) {
      var saved = EOAndroid.saveFile(x[0], name || "Download", x[1] || "application/octet-stream");
      if (saved) say("Downloaded: " + saved); else say("Could not save the file.", true);
    }).catch(function (e) { say("Could not save the file: " + ((e && e.message) || e), true); });
  };
  // a[download] with a file made on the page (blob: or data:), after the ERP System's own click handlers
  window.addEventListener("click", function (ev) {
    if (ev.defaultPrevented) return;
    var a = ev.target && ev.target.closest ? ev.target.closest("a[download]") : null;
    if (!a || !/^(blob:|data:)/.test(a.href || "")) return;
    ev.preventDefault();
    window.__eoSave(a.href, a.getAttribute("download") || "Download");
  }, false);
})();
