// ui.js – small helpers used by every page.
// No database code lives here, so this file stays the same for the demo and Supabase versions.

// Makes text safe to put inside HTML (stops names like "<b>" from breaking the page)
function esc(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Today's date as "YYYY-MM-DD"
function today() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// The current time as "HH:MM"
function nowTime() {
    const d = new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

// "2026-10-31" → "Sat, Oct 31"
function formatDate(dateText) {
    const [y, m, d] = dateText.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

// "14:30" → "2:30 PM"
function formatTime(timeText) {
    let [h, m] = timeText.split(':').map(Number);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return h + ':' + String(m).padStart(2, '0') + ' ' + ampm;
}

// true if a reservation hasn't finished yet
function isUpcoming(r) {
    return r.date > today() || (r.date === today() && r.end_time > nowTime());
    }

// true if a reservation is happening right now
function isNow(r) {
    return r.date === today() && r.start_time <= nowTime() && nowTime() < r.end_time;
}


// What a resource is doing right now → { text, cssClass, holder }
// The four states from the requirements: Available, Reserved, In use, Under maintenance (FR3, FR9)
function resourceStatus(resource, reservations) {
    if (resource.db_status === 'maintenance') return { text: 'Under maintenance', cssClass: 'unavailable', holder: '' };
    const current = reservations.find(r => (r.status === 'reserved' || r.status === 'checked_in') && r.resource_id === resource.id && r.starts_at <= new Date() && new Date() < r.ends_at);
    // db_status 'in_use' is set by the RFID readers when someone checks in
    if (resource.db_status === 'in_use' || (current && current.status === 'checked_in')) {
        return { text: 'In use' + (current ? ' until ' + formatTime(current.end_time) : ''), cssClass: 'in-use', holder: current ? current.userName : '' };
    }
    if (current) return { text: 'Reserved until ' + formatTime(current.end_time), cssClass: 'reserved', holder: current.userName };
    return { text: 'Available', cssClass: 'available', holder: '' };
}

// Draws a color-coded day schedule (FR9): one row per resource, one cell per 30 minutes.
// date = "YYYY-MM-DD". onPick = name of a page function, called as onPick(resourceId, "HH:MM")
// when a free cell is clicked (leave it out for a view-only schedule).
function drawSchedule(containerId, resources, reservations, date, onPick) {
    const el = document.getElementById(containerId);
    if (!resources.length) { el.innerHTML = '<p class="muted">Nothing to show.</p>'; return; }
    const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const toText = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
    const first = Math.min(...resources.map(r => toMin(r.open_time)));
    const last = Math.max(...resources.map(r => toMin(r.close_time)));
    const slots = [];
    for (let m = Math.floor(first / 30) * 30; m < last; m += 30) slots.push(m);

    const now = new Date();
    let html = '<table class="schedule"><thead><tr><th></th>' +
        slots.map((m, i) => m % 60 === 0
            ? `<th colspan="${slots.includes(m + 30) ? 2 : 1}">${formatTime(toText(m)).replace(':00', '')}</th>`
            : (i === 0 ? '<th></th>' : '')).join('') + '</tr></thead><tbody>';
    const active = reservations.filter(x => x.status === 'reserved' || x.status === 'checked_in');
    for (const r of resources) {
        html += `<tr><th>${esc(r.name)}</th>`;
        for (const m of slots) {
            const start = new Date(`${date}T${toText(m)}:00`), end = new Date(start.getTime() + 30 * 60000);
            const booking = active.find(x => x.resource_id === r.id && x.starts_at < end && x.ends_at > start);
            const isNowSlot = start <= now && now < end;
            let state = 'available', label = 'Available';
            if (m < toMin(r.open_time) || m >= toMin(r.close_time)) { state = 'closed'; label = 'Closed'; }
            else if (r.db_status === 'maintenance') { state = 'unavailable'; label = 'Under maintenance'; }
            else if ((booking && booking.status === 'checked_in') || (isNowSlot && r.db_status === 'in_use')) { state = 'in-use'; label = 'In use'; }
            else if (booking) { state = 'reserved'; label = 'Reserved'; }
            else if (end <= now) { state = 'past'; label = 'Past'; }
            const who = booking && booking.userName !== 'Reserved' ? ' – ' + booking.userName : '';
            const title = `${r.name}, ${formatTime(toText(m))}: ${label}${who}`;
            const click = state === 'available' && onPick ? ` onclick="${onPick}('${r.id}','${toText(m)}')"` : '';
            html += `<td class="slot ${state}${isNowSlot ? ' now' : ''}" title="${esc(title)}"${click}></td>`;
        }
        html += '</tr>';
    }
    html += '</tbody></table>';
    html += `<p class="legend">
        <span class="slot available"></span> Available
        <span class="slot reserved"></span> Reserved
        <span class="slot in-use"></span> In use
        <span class="slot unavailable"></span> Under maintenance
        <span class="slot closed"></span> Closed / past</p>`;
    el.innerHTML = html;
}

// Colors the page with the organization's brand color
function applyBranding(org) {
    document.documentElement.style.setProperty('--color', org.color || '#2563eb');
}

// Fills the <header> with the logo, title, page links and a Log out button
function showHeader(session, currentPage) {
    const { user, org } = session;
    applyBranding(org);
    const adminPage = currentPage.startsWith('admin');
    const links = adminPage
        ? [['adminDashboard.html', 'Dashboard'], ['adminResources.html', 'Resources'], ['adminUsage.html', 'Usage']]
        : [['userDashboard.html', 'Home'], ['userReserve.html', 'Reserve']];
    // Admins can flip between the admin and member views (FR27)
    if (user.role === 'admin') {
        links.push(adminPage ? ['userDashboard.html', '⇄ Member view'] : ['adminDashboard.html', '⇄ Admin view']);
    }
    document.querySelector('header').innerHTML = `
        ${org.logo ? `<img src="${esc(org.logo)}" alt="logo">` : ''}
        <span class="title">${esc(org.title || org.name)}</span>
        ${links.map(([page, label]) => `<a href="${page}" class="${page === currentPage ? 'current' : ''}">${label}</a>`).join('')}
        <span>${esc(user.name)}</span>
        <button class="secondary small" onclick="logout()">Log out</button>`;
}

// Shows a message under a form. isError = true makes it red, otherwise green.
function showMessage(elementId, text, isError) {
    const el = document.getElementById(elementId);
    el.textContent = text;
    el.className = 'msg ' + (isError ? 'error' : 'ok');
}
