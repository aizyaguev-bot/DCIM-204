// Copies text to the clipboard: the Clipboard API where the page may use it (https, localhost), else a hidden textarea
// and the copy command (the lab site is plain http). true when it worked. host: where the textarea goes; inside an open
// dialog it must be the dialog, or its focus trap takes the selection away.
export async function copyText(text, host = null) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* falls back below */ }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
  (host || document.body).appendChild(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  area.remove();
  return ok;
}
