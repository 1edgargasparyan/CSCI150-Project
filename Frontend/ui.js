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

// "14:30" → 870 (minutes since midnight), and back
function toMinutes(timeText) {
    return Number(timeText.slice(0, 2)) * 60 + Number(timeText.slice(3, 5));
}
function minutesToTime(minutes) {
    return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
}

// Bookings can start at most this many days from now (the database's rule)
const BOOKING_DAYS_AHEAD = 30;

// What one 30-minute slot of a resource is doing. Shared by the day schedule and the month calendar,
// so they always agree. bookings = reservations from listReservations; start / end = Dates.
// → { state, label, booking } where state is one of:
//   closed | unavailable (maintenance) | in-use | reserved | past | later (over 30 days ahead) | available
// Only 'reserved' and 'checked_in' bookings take a slot; completed, no-show and cancelled ones don't.
function slotState(resource, bookings, start, end, now = new Date()) {
    const m = start.getHours() * 60 + start.getMinutes();
    if (m < toMinutes(resource.open_time) || m + 30 > toMinutes(resource.close_time)) return { state: 'closed', label: 'Closed' };
    if (resource.db_status === 'maintenance') return { state: 'unavailable', label: 'Under maintenance' };
    const booking = bookings.find(x => (x.status === 'reserved' || x.status === 'checked_in')
        && x.resource_id === resource.id && x.starts_at < end && x.ends_at > start);
    const isNowSlot = start <= now && now < end;
    // db_status 'in_use' is set by the RFID readers when someone checks in
    if ((booking && booking.status === 'checked_in') || (isNowSlot && resource.db_status === 'in_use')) return { state: 'in-use', label: 'In use', booking };
    if (booking) return { state: 'reserved', label: 'Reserved', booking };
    if (start <= now) return { state: 'past', label: 'Past' };   // a booking has to start in the future
    if (start > new Date(now.getTime() + BOOKING_DAYS_AHEAD * 24 * 60 * 60 * 1000)) return { state: 'later', label: `More than ${BOOKING_DAYS_AHEAD} days ahead` };
    return { state: 'available', label: 'Available' };
}

// Draws a color-coded day schedule (FR9): one row per resource, one cell per 30 minutes.
// date = "YYYY-MM-DD". onPick = name of a page function, called as onPick(resourceId, "HH:MM")
// when a free cell is clicked (leave it out for a view-only schedule).
function drawSchedule(containerId, resources, reservations, date, onPick) {
    const el = document.getElementById(containerId);
    if (!resources.length) { el.innerHTML = '<p class="muted">Nothing to show.</p>'; return; }
    const first = Math.min(...resources.map(r => toMinutes(r.open_time)));
    const last = Math.max(...resources.map(r => toMinutes(r.close_time)));
    const slots = [];
    for (let m = Math.floor(first / 30) * 30; m < last; m += 30) slots.push(m);

    const now = new Date();
    let html = '<table class="schedule"><thead><tr><th></th>' +
        slots.map((m, i) => m % 60 === 0
            ? `<th colspan="${slots.includes(m + 30) ? 2 : 1}">${formatTime(minutesToTime(m)).replace(':00', '')}</th>`
            : (i === 0 ? '<th></th>' : '')).join('') + '</tr></thead><tbody>';
    for (const r of resources) {
        html += `<tr><th>${esc(r.name)}</th>`;
        for (const m of slots) {
            const start = new Date(`${date}T${minutesToTime(m)}:00`), end = new Date(start.getTime() + 30 * 60000);
            const { state, label, booking } = slotState(r, reservations, start, end, now);
            const isNowSlot = start <= now && now < end;
            const who = booking && booking.userName !== 'Reserved' ? ' – ' + booking.userName : '';
            const title = `${r.name}, ${formatTime(minutesToTime(m))}: ${label}${who}`;
            const click = state === 'available' && onPick ? ` onclick="${onPick}('${r.id}','${minutesToTime(m)}')"` : '';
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

// ================= Month calendar (book a resource) =================

// "YYYY-MM-DD" for a year, month (0–11) and day
function dateText(year, month, day) {
    return year + '-' + String(month + 1).padStart(2, '0') + '-' + String(day).padStart(2, '0');
}

// All 30-minute slots of one resource on one day, from opening to closing time.
// → [{ time: "HH:MM", start, end, state, label, booking }]
function daySlots(resource, bookings, date, now = new Date()) {
    const slots = [];
    const close = toMinutes(resource.close_time);
    for (let m = Math.ceil(toMinutes(resource.open_time) / 30) * 30; m + 30 <= close; m += 30) {
        const start = new Date(`${date}T${minutesToTime(m)}:00`), end = new Date(start.getTime() + 30 * 60000);
        slots.push({ time: minutesToTime(m), start, end, ...slotState(resource, bookings, start, end, now) });
    }
    return slots;
}

// How bookable a day is → { color, free, total, reason }
// Only slots that can still be booked count: passed slots and slots over 30 days ahead are left out.
// color: green ≥ 70% free · yellow 40–70% · orange under 40% · red none free · grey can't be booked
function dayAvailability(resource, bookings, date, now = new Date()) {
    const grey = reason => ({ color: 'grey', free: 0, total: 0, reason });
    if (date < today()) return grey('Past');
    if (resource.db_status === 'maintenance') return grey('Under maintenance');
    const limit = new Date(now.getTime() + BOOKING_DAYS_AHEAD * 24 * 60 * 60 * 1000);
    const slots = daySlots(resource, bookings, date, now).filter(s => s.start > now && s.start <= limit);
    if (!slots.length) {
        if (date === today()) return grey('No times left today');
        if (new Date(`${date}T00:00:00`) > limit) return grey(`Can't book more than ${BOOKING_DAYS_AHEAD} days ahead yet`);
        return grey('Closed');
    }
    const free = slots.filter(s => s.state === 'available').length;
    const share = free / slots.length;
    const color = free === 0 ? 'red' : share >= 0.7 ? 'green' : share >= 0.4 ? 'yellow' : 'orange';
    return { color, free, total: slots.length, reason: '' };
}

// Draws a month calendar for one resource. year, month (0–11), selectedDate "YYYY-MM-DD" or ''.
// onPickDay = name of a page function, called as onPickDay("YYYY-MM-DD") when a day is clicked.
function drawMonth(containerId, resource, bookings, year, month, selectedDate, onPickDay) {
    const firstWeekday = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    let html = '<table class="calendar"><thead><tr>' +
        ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<th>${d}</th>`).join('') + '</tr></thead><tbody><tr>';
    for (let i = 0; i < firstWeekday; i++) html += '<td></td>';
    for (let d = 1; d <= daysInMonth; d++) {
        const date = dateText(year, month, d);
        const a = dayAvailability(resource, bookings, date);
        const cls = `day ${a.color}${date === selectedDate ? ' selected' : ''}${date === today() ? ' today' : ''}`;
        const note = a.color === 'grey' ? '' : a.free === 0 ? 'Full' : `${a.free} free`;
        const title = a.color === 'grey' ? a.reason : `${a.free} of ${a.total} half-hour slots free`;
        html += a.color === 'grey'
            ? `<td><span class="${cls}" title="${esc(title)}"><b>${d}</b><small>${note}</small></span></td>`
            : `<td><button class="${cls}" title="${esc(title)}" onclick="${onPickDay}('${date}')"><b>${d}</b><small>${note}</small></button></td>`;
        if ((firstWeekday + d) % 7 === 0 && d < daysInMonth) html += '</tr><tr>';
    }
    html += '</tr></tbody></table>';
    html += `<p class="legend">
        <span class="day-key green"></span> 70%+ free
        <span class="day-key yellow"></span> 40–70% free
        <span class="day-key orange"></span> under 40% free
        <span class="day-key red"></span> fully booked
        <span class="day-key grey"></span> can't be booked</p>`;
    document.getElementById(containerId).innerHTML = html;
}

// Draws one day's 30-minute blocks for picking a booking.
// slots = daySlots(...); selection = { start, end } (slot indexes) or null; userId = the signed-in person.
// onPickBlock = name of a page function, called with the index of a free block that was clicked.
function drawDayBlocks(containerId, slots, selection, userId, onPickBlock) {
    const el = document.getElementById(containerId);
    if (!slots.length) { el.innerHTML = '<p class="muted">Closed on this day.</p>'; return; }
    el.innerHTML = '<div class="blocks">' + slots.map((s, i) => {
        const selected = selection && i >= selection.start && i <= selection.end;
        const mine = s.booking && s.booking.user_id === userId;
        const state = selected ? 'selected' : mine ? 'mine' : s.state;
        const label = selected ? 'Selected' : mine ? 'Your booking' : s.label;
        const end = minutesToTime(toMinutes(s.time) + 30);
        const title = `${formatTime(s.time)} – ${formatTime(end)}: ${label}`;
        const click = s.state === 'available' ? ` onclick="${onPickBlock}(${i})"` : ' disabled';
        return `<button class="block ${state}" title="${esc(title)}"${click}>${formatTime(s.time)}</button>`;
    }).join('') + '</div>' +
    `<p class="legend">
        <span class="block-key available"></span> Free
        <span class="block-key selected"></span> Selected
        <span class="block-key mine"></span> Your booking
        <span class="block-key reserved"></span> Reserved
        <span class="block-key in-use"></span> In use
        <span class="block-key past"></span> Passed / not bookable</p>`;
}

// 90 → "1 hour 30 minutes", 1440 → "1 day", 10080 → "7 days" (for booking lengths)
function lengthText(minutes) {
    if (minutes % 1440 === 0) return (minutes / 1440) + (minutes === 1440 ? ' day' : ' days');
    const h = Math.floor(minutes / 60), m = minutes % 60;
    return [h ? h + (h === 1 ? ' hour' : ' hours') : '', m ? m + ' minutes' : ''].filter(Boolean).join(' ');
}

// rows = list of rows, each a list of values (the first row is the headings) → downloads a .csv file
function downloadCsv(filename, rows) {
    const cell = v => {
        const s = String(v ?? '');
        return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const csv = rows.map(r => r.map(cell).join(',')).join('\r\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });   // ﻿ lets Excel read accents
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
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
