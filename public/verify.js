// emonoverruns.online/verify?no=... opens Verify a Record with that number
(function () { var no = ""; try { no = new URLSearchParams(location.search).get("no") || ""; } catch (e) {}
  location.replace("/#verify" + (no ? "/" + encodeURIComponent(no) : "")); })();
