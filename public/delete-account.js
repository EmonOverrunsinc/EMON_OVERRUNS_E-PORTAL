// the Delete Account page (its own file: scripts inside pages are not allowed, see public/_headers)
(function () {
  var C = window.EMON_CONFIG, $ = function (id) { return document.getElementById(id); };
  var sb = window.supabase.createClient(C.supabaseUrl, C.supabaseKey, { auth: { persistSession: false } });
  function show(text, ok) { var m = $("dlMsg"); m.hidden = false; m.className = "msg " + (ok ? "ok" : "err"); m.textContent = text; }
  $("dlForm").onsubmit = async function (e) {
    e.preventDefault();
    var name = $("dlName").value.trim(), email = $("dlEmail").value.trim(), user = $("dlUser").value.trim(), why = $("dlWhy").value.trim();
    if (name.length < 2) return show("Enter your name.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return show("Enter the email address of your account.");
    if (!$("dlSure").checked) return show("Tick the box to confirm.");
    if ($("dlWeb").value) return; // a robot filled the hidden box
    $("dlSend").disabled = true;
    var msg = "ACCOUNT DELETION REQUEST (Delete Account page)\nAccount email: " + email + (user ? "\nUsername: " + user : "") + (why ? "\nReason: " + why : "");
    var r = await sb.rpc("submit_contact_message", { p_name: name, p_reply_via: "email", p_reply_to: email, p_message: msg });
    $("dlSend").disabled = false;
    if (r.error) return show("The request could not be sent: " + r.error.message + ". You can also email emonoverruns@gmail.com.");
    $("dlForm").hidden = true;
    var m = $("dlMsg"); m.hidden = false; m.className = "msg ok";
    m.innerHTML = "<b>Request sent.</b> Your reference number is <div class=\"ref\"></div>Keep this number. We will reply to <b class=\"to\"></b> and delete your account within 30 days.";
    m.querySelector(".ref").textContent = r.data;
    m.querySelector(".to").textContent = email;
  };
})();
