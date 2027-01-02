// ?separate=1: the frame gets its own empty session (credentialless), so GeM
// shows its public page there although this Chrome is logged in to GeM. The
// user's own GeM login is not touched.
const frame = document.createElement("iframe");
if (new URLSearchParams(location.search).has("separate")) frame.credentialless = true;
frame.style.cssText = "width:1280px;height:900px;border:0";
frame.src = "https://bidplus.gem.gov.in/all-bids";
document.body.append(frame);
