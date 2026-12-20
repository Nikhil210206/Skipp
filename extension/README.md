# Skipp Sync — Browser Extension

Manifest V3 extension for Chrome, Edge, Arc, and Brave that syncs SRM Student Portal (`sp.srmist.edu.in`) attendance and internal marks into Skipp using the student's active `@srmist.edu.in` Google Sign-In session.

## How it works

1. When you open `skipp.life` (or `localhost:3000`), Skipp pings the extension via `skipp-bridge.js`.
2. If your browser already has an active `sp.srmist.edu.in` `JSESSIONID`, `background.js` fetches `studentAttendanceDetails.jsp`, `studentInternalMarkDetails.jsp`, and component-wise inner marks silently in the background.
3. If your portal session has timed out and you click **Sync with Google**, `background.js` opens `youLogin.jsp` in a small popup, waits for Google Sign-In to complete, captures the reports, and closes the popup automatically.

## Load locally (Developer Mode)

1. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this `extension/` folder.
4. Open Skipp (`http://localhost:3000` or `https://skipp.life`).
