/* Simple, clean JavaScript for Netleap Admin Panel (Node.js + MongoDB) */

const BUILT_IN_COURSES = 8;
const BUILT_IN_EVENTS = 3;
let allApps = [];
let allStudents = [];
let currentFilter = 'All';
let overviewChart = null;
let statusChart = null;

const esc = NetleapAPI.escapeHtml;
const imgSrc = NetleapAPI.resolveImage;

function showMsg(text, type = 'success') {
    const box = document.getElementById('adminAlert');
    box.className = `alert alert-${type} rounded-4 shadow-sm alert-dismissible fade show`;
    box.innerHTML = `${esc(text)}<button type="button" class="btn-close" data-bs-dismiss="alert"></button>`;
}

function formatDate(dateStr) {
    if (!dateStr) return '-';
    return new Date(dateStr).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function openTab(btnId) {
    bootstrap.Tab.getOrCreateInstance(document.getElementById(btnId)).show();
}

/* Keep active sidebar tab highlighted in red */
function syncTabStyle() {
    document.querySelectorAll('#adminTabs .nav-link').forEach((btn) => {
        const active = btn.classList.contains('active');
        btn.classList.toggle('bg-danger', active);
        btn.classList.toggle('text-white', active);
        btn.classList.toggle('text-dark', !active);
    });
}
document.querySelectorAll('#adminTabs .nav-link').forEach((btn) => btn.addEventListener('shown.bs.tab', syncTabStyle));

/* Load everything from MongoDB */
async function loadDashboard() {
    try {
        const [courses, events, photos, apps, students, loginLogs] = await Promise.all([
            NetleapAPI.getCourses(),
            NetleapAPI.getEvents(),
            NetleapAPI.getGallery(),
            NetleapAPI.getApplications(),
            NetleapAPI.getStudents().catch(() => []),
            NetleapAPI.getLoginLogs().catch(() => [])
        ]);
        allApps = apps;
        allStudents = students;

        document.getElementById('kpiCourses').textContent = BUILT_IN_COURSES + courses.length;
        document.getElementById('kpiEvents').textContent = BUILT_IN_EVENTS + events.length;
        document.getElementById('kpiGallery').textContent = photos.length;
        document.getElementById('kpiApps').textContent = apps.length;
        document.getElementById('kpiNewApps').textContent = apps.filter((a) => a.status === 'New').length;

        document.getElementById('navCoursesCount').textContent = courses.length;
        document.getElementById('navEventsCount').textContent = events.length;
        document.getElementById('navGalleryCount').textContent = photos.length;
        document.getElementById('navAppsCount').textContent = apps.length;
        const navUsers = document.getElementById('navUsersCount');
        if (navUsers) navUsers.textContent = students.length;

        renderCourses(courses);
        renderEvents(events);
        renderGallery(photos);
        renderApplications();
        renderStudents();
        renderLoginLogs(loginLogs);
        renderCharts(courses, events, photos, apps, students);
    } catch (err) {
        showMsg('Cannot connect to server! Start it using: npm start (MongoDB must be running).', 'danger');
    }
}

/* 5. Registered Students & Login Logs */
function formatDateTime(dateStr) {
    if (!dateStr) return '-';
    return new Date(dateStr).toLocaleString('en-IN', {
        day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit'
    });
}

function renderStudents() {
    const kpiStudents = document.getElementById('kpiStudents');
    if (kpiStudents) kpiStudents.textContent = allStudents.length;

    const body = document.getElementById('adminStudentsBody');
    if (!body) return;
    const q = (document.getElementById('studentSearch')?.value || '').toLowerCase();
    const list = allStudents.filter((s) => `${s.name} ${s.email} ${s.phone}`.toLowerCase().includes(q));

    body.innerHTML = list.length
        ? list.map((s) => `
            <tr>
                <td class="ps-3 fw-semibold">${esc(s.name)}</td>
                <td><a href="mailto:${esc(s.email)}" class="text-danger text-decoration-none">${esc(s.email)}</a></td>
                <td class="text-nowrap">${esc(s.phone || '-')}</td>
                <td><span class="badge rounded-pill bg-danger-subtle text-danger border border-danger-subtle">${s.loginCount || 0}</span></td>
                <td class="text-nowrap">${formatDateTime(s.lastLoginAt)}</td>
                <td class="text-nowrap">${formatDate(s.createdAt)}</td>
                <td class="text-end pe-3">
                    <button class="btn btn-outline-danger btn-sm rounded-3" title="Delete student" onclick="removeItem('student','${s._id}')">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </td>
            </tr>`).join('')
        : '<tr><td colspan="7" class="text-center text-secondary py-4">No registered students yet.</td></tr>';
}

function renderLoginLogs(logs) {
    const kpiLogs = document.getElementById('kpiLoginLogs');
    if (kpiLogs) kpiLogs.textContent = logs.length;
    const kpiAdmin = document.getElementById('kpiAdminLogins');
    if (kpiAdmin) kpiAdmin.textContent = logs.filter((l) => l.userType === 'admin').length;

    const body = document.getElementById('adminLoginLogsBody');
    if (!body) return;
    body.innerHTML = logs.length
        ? logs.map((l) => `
            <tr>
                <td class="ps-3 fw-semibold">${esc(l.name || '-')}</td>
                <td>${esc(l.identifier)}</td>
                <td><span class="badge rounded-pill ${l.userType === 'admin' ? 'bg-danger text-white' : 'bg-light text-dark border'}">${l.userType === 'admin' ? 'Admin' : 'Student'}</span></td>
                <td><span class="badge rounded-pill ${l.action === 'Register' ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-danger-subtle text-danger border border-danger-subtle'}">${esc(l.action)}</span></td>
                <td class="text-nowrap text-secondary">${esc(l.ip || '-')}</td>
                <td class="text-nowrap">${formatDateTime(l.createdAt)}</td>
            </tr>`).join('')
        : '<tr><td colspan="6" class="text-center text-secondary py-4">No register/login activity yet.</td></tr>';
}

/* 0. Live Overview Charts (Chart.js) */
function renderCharts(courses, events, photos, apps, students = []) {
    if (typeof Chart === 'undefined') return;

    const totalCourses = BUILT_IN_COURSES + courses.length;
    const totalEvents = BUILT_IN_EVENTS + events.length;
    const internshipCount = apps.filter((a) => a.type === 'Internship').length;
    const inquiryCount = apps.filter((a) => a.type === 'Contact').length;

    const newCount = apps.filter((a) => a.status === 'New').length;
    const contactedCount = apps.filter((a) => a.status === 'Contacted').length;
    const approvedCount = apps.filter((a) => a.status === 'Approved').length;

    const totalBadge = document.getElementById('chartAppsTotal');
    if (totalBadge) totalBadge.textContent = `${apps.length} Total`;

    const barCanvas = document.getElementById('overviewBarChart');
    if (barCanvas) {
        if (overviewChart) overviewChart.destroy();
        const bctx = barCanvas.getContext('2d');
        const grad = bctx.createLinearGradient(0, 0, 0, 240);
        grad.addColorStop(0, '#D9383A');
        grad.addColorStop(1, '#8B1E24');

        const isSmall = window.innerWidth < 576;
        overviewChart = new Chart(bctx, {
            type: 'bar',
            data: {
                labels: isSmall
                    ? ['Courses', 'Events', 'Photos', 'Interns', 'Users']
                    : ['Courses', 'Events', 'Photos', 'Internships', 'Inquiries', 'Students'],
                datasets: [{
                    label: 'Count',
                    data: isSmall
                        ? [totalCourses, totalEvents, photos.length, internshipCount, students.length]
                        : [totalCourses, totalEvents, photos.length, internshipCount, inquiryCount, students.length],
                    backgroundColor: [grad, '#B82A2E', '#D9383A', '#8B1E24', '#E86C6E', '#6E161B'],
                    borderRadius: 10,
                    maxBarThickness: isSmall ? 30 : 44
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: '#2b1114',
                        padding: 10,
                        cornerRadius: 8
                    }
                },
                scales: {
                    x: {
                        grid: { display: false },
                        ticks: {
                            autoSkip: false,
                            maxRotation: 0,
                            minRotation: 0,
                            color: '#495057',
                            font: { size: isSmall ? 10 : 11, weight: '600' }
                        }
                    },
                    y: {
                        beginAtZero: true,
                        ticks: { precision: 0, color: '#6c757d', font: { size: 11 } },
                        grid: { color: 'rgba(139, 30, 36, 0.08)' }
                    }
                }
            }
        });
    }

    const pieCanvas = document.getElementById('statusDoughnutChart');
    if (pieCanvas) {
        if (statusChart) statusChart.destroy();
        const hasApps = apps.length > 0;
        statusChart = new Chart(pieCanvas.getContext('2d'), {
            type: 'doughnut',
            data: {
                labels: hasApps ? ['New', 'Contacted', 'Approved'] : ['No Applications'],
                datasets: [{
                    data: hasApps ? [newCount, contactedCount, approvedCount] : [1],
                    backgroundColor: hasApps ? ['#D9383A', '#E0AF68', '#198754'] : ['#e9ecef'],
                    borderWidth: 2,
                    borderColor: '#ffffff',
                    hoverOffset: 6
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '64%',
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: { usePointStyle: true, padding: 14, font: { size: 12, weight: '600' } }
                    }
                }
            }
        });
    }
}

/* 1. Courses */
function renderCourses(courses) {
    const box = document.getElementById('adminCoursesList');
    if (!courses.length) {
        box.innerHTML = '<div class="col-12 text-center text-secondary py-4">No courses added yet.</div>';
        return;
    }
    box.innerHTML = courses.map((c) => `
        <div class="col-12 col-md-6">
            <div class="card border rounded-4 h-100"><div class="card-body p-3">
                <div class="d-flex justify-content-between align-items-start gap-2 mb-2">
                    <div>
                        <h6 class="fw-bold mb-0"><i class="${esc(c.icon)} text-danger me-2"></i>${esc(c.title)}</h6>
                        <small class="text-secondary">${esc(c.stack)}</small>
                    </div>
                    <button class="btn btn-outline-danger btn-sm rounded-3" onclick="removeItem('course','${c._id}')">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </div>
                <p class="small text-secondary mb-2">${esc(c.desc)}</p>
                <span class="badge bg-light text-dark border me-1">${esc(c.duration)}</span>
                <span class="badge bg-light text-dark border">${esc(c.level)}</span>
            </div></div>
        </div>
    `).join('');
}

/* 2. Events */
function renderEvents(events) {
    const box = document.getElementById('adminEventsList');
    if (!events.length) {
        box.innerHTML = '<div class="col-12 text-center text-secondary py-4">No events added yet.</div>';
        return;
    }
    box.innerHTML = events.map((ev) => `
        <div class="col-12 col-md-6">
            <div class="card border rounded-4 overflow-hidden h-100">
                <div class="ratio ratio-16x9 bg-danger-subtle border-bottom">
                    ${ev.image
                        ? `<img src="${esc(imgSrc(ev.image))}" class="w-100 h-100 object-fit-cover" alt="${esc(ev.title)}">`
                        : `<div class="d-flex align-items-center justify-content-center h-100 text-danger"><i class="fa-solid fa-calendar-days fa-2x"></i></div>`}
                </div>
                <div class="card-body p-3">
                    <div class="d-flex justify-content-between align-items-start gap-2 mb-1">
                        <div>
                            <span class="badge rounded-pill bg-danger-subtle text-danger border border-danger-subtle mb-1">${esc(ev.category)}</span>
                            <h6 class="fw-bold mb-0">${esc(ev.title)}</h6>
                        </div>
                        <button class="btn btn-outline-danger btn-sm rounded-3" onclick="removeItem('event','${ev._id}')">
                            <i class="fa-solid fa-trash"></i>
                        </button>
                    </div>
                    <small class="text-secondary d-block mb-1">${ev.date ? esc(ev.date) : ''} ${ev.location ? '• ' + esc(ev.location) : ''}</small>
                    <p class="small text-secondary mb-0">${esc(ev.desc)}</p>
                </div>
            </div>
        </div>
    `).join('');
}

/* 3. Gallery */
function renderGallery(photos) {
    const box = document.getElementById('adminGalleryList');
    if (!photos.length) {
        box.innerHTML = '<div class="col-12 text-center text-secondary py-4">No gallery photos added yet.</div>';
        return;
    }
    box.innerHTML = photos.map((p) => `
        <div class="col-12 col-sm-6 col-md-4">
            <div class="card border rounded-4 overflow-hidden h-100">
                <div class="ratio ratio-16x9 bg-light border-bottom">
                    <img src="${esc(imgSrc(p.image))}" class="w-100 h-100 object-fit-cover" alt="${esc(p.title)}">
                </div>
                <div class="card-body p-2 d-flex justify-content-between align-items-center gap-2">
                    <div class="text-truncate">
                        <div class="fw-semibold small text-truncate">${esc(p.title)}</div>
                        <span class="badge bg-danger-subtle text-danger border border-danger-subtle">${esc(p.category)}</span>
                    </div>
                    <button class="btn btn-outline-danger btn-sm rounded-3" onclick="removeItem('photo','${p._id}')">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </div>
            </div>
        </div>
    `).join('');
}

/* 4. Applications & Inquiries */
function renderApplications() {
    const q = (document.getElementById('appSearch').value || '').toLowerCase();
    const list = allApps.filter((a) => {
        const matchType = currentFilter === 'All' || a.type === currentFilter;
        const text = `${a.name} ${a.email} ${a.phone} ${a.topic} ${a.college}`.toLowerCase();
        return matchType && text.includes(q);
    });

    const rowHtml = (a) => `
        <tr role="button" onclick="showAppDetail('${a._id}')" title="Click to view full details">
            <td class="ps-3"><div class="fw-semibold">${esc(a.name)}</div><small class="text-secondary">${esc(a.email)}</small></td>
            <td><span class="badge rounded-pill ${a.type === 'Internship' ? 'bg-danger-subtle text-danger border border-danger-subtle' : 'bg-light text-dark border'}">${esc(a.type)}</span></td>
            <td>${esc(a.topic)}</td>
            <td class="text-nowrap">${a.duration ? `<span class="badge rounded-pill bg-light text-dark border">${esc(a.duration)}</span>` : '<span class="text-muted">-</span>'}</td>
            <td class="text-nowrap">${esc(a.phone || '-')}</td>
            <td class="text-nowrap">${formatDate(a.createdAt)}</td>
            <td onclick="event.stopPropagation()">
                <select class="form-select form-select-sm" style="min-width:110px" onchange="changeStatus('${a._id}', this.value)">
                    <option ${a.status === 'New' ? 'selected' : ''}>New</option>
                    <option ${a.status === 'Contacted' ? 'selected' : ''}>Contacted</option>
                    <option ${a.status === 'Approved' ? 'selected' : ''}>Approved</option>
                </select>
            </td>
            <td class="text-end pe-3 text-nowrap" onclick="event.stopPropagation()">
                <button class="btn btn-outline-secondary btn-sm rounded-3 me-1" title="View full details" onclick="showAppDetail('${a._id}')"><i class="fa-solid fa-eye"></i></button>
                <button class="btn btn-outline-danger btn-sm rounded-3" title="Delete" onclick="removeItem('app','${a._id}')"><i class="fa-solid fa-trash"></i></button>
            </td>
        </tr>`;

    document.getElementById('adminAppsBody').innerHTML = list.length
        ? list.map(rowHtml).join('')
        : '<tr><td colspan="8" class="text-center text-secondary py-4">No applications found.</td></tr>';

    document.getElementById('recentAppsBody').innerHTML = allApps.length
        ? allApps.slice(0, 5).map((a) => `
            <tr role="button" onclick="showAppDetail('${a._id}')" title="Click to view full details">
                <td class="ps-3 fw-semibold">${esc(a.name)}</td>
                <td><span class="badge rounded-pill ${a.type === 'Internship' ? 'bg-danger-subtle text-danger border border-danger-subtle' : 'bg-light text-dark border'}">${esc(a.type)}</span></td>
                <td>${esc(a.topic)}</td>
                <td class="text-nowrap">${a.duration ? `<span class="badge rounded-pill bg-light text-dark border">${esc(a.duration)}</span>` : '<span class="text-muted">-</span>'}</td>
                <td class="text-nowrap">${esc(a.phone || '-')}</td>
                <td><span class="badge rounded-pill bg-light text-dark border">${esc(a.status)}</span></td>
            </tr>`).join('')
        : '<tr><td colspan="6" class="text-center text-secondary py-4">No applications yet.</td></tr>';
}

/* Delete helper */
async function removeItem(type, id) {
    if (!confirm('Delete this item from MongoDB?')) return;
    try {
        if (type === 'course') await NetleapAPI.deleteCourse(id);
        if (type === 'event') await NetleapAPI.deleteEvent(id);
        if (type === 'photo') await NetleapAPI.deletePhoto(id);
        if (type === 'app') await NetleapAPI.deleteApplication(id);
        if (type === 'student') await NetleapAPI.deleteStudent(id);
        showMsg('Deleted from MongoDB.', 'secondary');
        loadDashboard();
    } catch (err) {
        showMsg(err.message, 'danger');
    }
}

/* Update application status */
async function changeStatus(id, status) {
    try {
        await NetleapAPI.updateStatus(id, status);
        loadDashboard();
    } catch (err) {
        showMsg(err.message, 'danger');
    }
}

/* View full application details modal (shows EVERY submitted field cleanly) */
function showAppDetail(id) {
    const a = allApps.find((item) => item._id === id);
    if (!a) return;

    const statusClass =
        a.status === 'Approved' ? 'bg-success-subtle text-success border-success-subtle' :
        a.status === 'Contacted' ? 'bg-warning-subtle text-warning-emphasis border-warning-subtle' :
        'bg-danger-subtle text-danger border-danger-subtle';

    const submittedAt = a.createdAt
        ? new Date(a.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
        : '-';

    const rows = [
        ['Full Name', esc(a.name || '-')],
        ['Email', a.email ? `<a href="mailto:${esc(a.email)}" class="text-danger text-decoration-none">${esc(a.email)}</a>` : '-'],
        ['Phone', a.phone ? `<a href="tel:${esc(a.phone)}" class="text-dark text-decoration-none fw-semibold">${esc(a.phone)}</a>` : '-'],
        ['Domain / Course', esc(a.topic || '-')],
        ['Duration', a.duration ? `<span class="badge rounded-pill bg-danger-subtle text-danger border border-danger-subtle px-2 py-1">${esc(a.duration)}</span>` : '<span class="text-muted">Not specified</span>'],
        ['Branch / Mode', esc(a.branch || '-')],
        ['College / University', esc(a.college || '-')],
        ['Submitted On', esc(submittedAt)]
    ];

    document.getElementById('appDetailBody').innerHTML = `
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3 pb-3 border-bottom">
            <span class="badge rounded-pill ${a.type === 'Internship' ? 'bg-danger text-white' : 'bg-light text-dark border'} px-3 py-2">${esc(a.type)}</span>
            <span class="badge rounded-pill border ${statusClass} px-3 py-2">${esc(a.status)}</span>
        </div>
        <dl class="row mb-0 small g-2">
            ${rows.map(([k, v]) => `<dt class="col-5 col-sm-4 text-secondary">${esc(k)}</dt><dd class="col-7 col-sm-8 fw-medium mb-1 text-break">${v}</dd>`).join('')}
        </dl>
        <div class="mt-3 pt-3 border-top">
            <div class="small fw-semibold text-secondary mb-1">Message / Details</div>
            <div class="bg-light border rounded-3 p-3 small text-dark" style="white-space: pre-wrap;">${esc(a.message || 'No message provided.')}</div>
        </div>`;

    bootstrap.Modal.getOrCreateInstance(document.getElementById('appDetailModal')).show();
}

/* Form Submit Handlers */
document.getElementById('addCourseForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await NetleapAPI.addCourse({
            title: courseTitle.value,
            stack: courseStack.value,
            duration: courseDuration.value,
            level: courseLevel.value,
            icon: courseIcon.value + ' fs-4',
            mode: courseMode.value,
            desc: courseDesc.value,
            topics: courseTopics.value
        });
        e.target.reset();
        courseMode.value = 'Offline / Online Live';
        showMsg('Course saved in MongoDB! It is now live on Courses.html.');
        loadDashboard();
    } catch (err) { showMsg(err.message, 'danger'); }
});

document.getElementById('addEventForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await NetleapAPI.addEvent(new FormData(e.target));
        e.target.reset();
        showMsg('Event saved in MongoDB! It is now live on events.html.');
        loadDashboard();
    } catch (err) { showMsg(err.message, 'danger'); }
});

document.getElementById('addPhotoForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await NetleapAPI.addPhoto(new FormData(e.target));
        e.target.reset();
        showMsg('Photo saved in MongoDB! It is now live on gallery.html.');
        loadDashboard();
    } catch (err) { showMsg(err.message, 'danger'); }
});

/* Reset Demo Data */
document.getElementById('loadDemoBtn').addEventListener('click', async () => {
    if (!confirm('Reset MongoDB collections to sample demo data?')) return;
    try {
        await NetleapAPI.resetDemoData();
        showMsg('Sample demo data loaded into MongoDB.');
        loadDashboard();
    } catch (err) { showMsg(err.message, 'danger'); }
});

/* Filters & Search */
document.querySelectorAll('.app-filter').forEach((btn) => {
    btn.addEventListener('click', () => {
        currentFilter = btn.dataset.filter;
        document.querySelectorAll('.app-filter').forEach((b) => {
            b.classList.toggle('btn-danger', b === btn);
            b.classList.toggle('btn-outline-danger', b !== btn);
        });
        renderApplications();
    });
});
document.getElementById('appSearch').addEventListener('input', renderApplications);
document.getElementById('studentSearch')?.addEventListener('input', renderStudents);

/* ==================== AUTHENTICATION UI ==================== */
const authLoadingEl = document.getElementById('authLoading');
const loginSectionEl = document.getElementById('loginSection');
const adminAppEl = document.getElementById('adminApp');
const loginAlertEl = document.getElementById('loginAlert');
const loginFormEl = document.getElementById('loginForm');
const loginIdEl = document.getElementById('loginId');
const loginPasswordEl = document.getElementById('loginPassword');
const loginSubmitBtn = document.getElementById('loginSubmitBtn');
const togglePasswordBtn = document.getElementById('togglePasswordBtn');
const adminUserLabelEl = document.getElementById('adminUserLabel');

function setDbBadge(connected) {
    const badges = [document.getElementById('dbStatusBadge'), document.getElementById('loginDbBadge')];
    badges.forEach((el) => {
        if (!el) return;
        if (connected) {
            el.className = el.id === 'dbStatusBadge'
                ? 'badge rounded-pill bg-success-subtle text-success border border-success-subtle d-none d-sm-inline-flex align-items-center gap-1 px-3 py-2'
                : 'badge rounded-pill bg-success-subtle text-success border border-success-subtle';
            el.innerHTML = '<i class="fa-solid fa-database me-1"></i> MongoDB Connected';
        } else {
            el.className = el.id === 'dbStatusBadge'
                ? 'badge rounded-pill bg-danger-subtle text-danger border border-danger-subtle d-none d-sm-inline-flex align-items-center gap-1 px-3 py-2'
                : 'badge rounded-pill bg-danger-subtle text-danger border border-danger-subtle';
            el.innerHTML = '<i class="fa-solid fa-database me-1"></i> DB Offline';
        }
    });
}

function showLoginError(message) {
    if (!message) {
        loginAlertEl.classList.add('d-none');
        loginAlertEl.textContent = '';
        return;
    }
    loginAlertEl.textContent = message;
    loginAlertEl.classList.remove('d-none');
}

function showLoginView(message = '') {
    authLoadingEl.classList.add('d-none');
    adminAppEl.classList.add('d-none');
    loginSectionEl.classList.remove('d-none');
    loginSectionEl.classList.add('d-flex');
    showLoginError(message);
    setTimeout(() => loginIdEl.focus(), 50);
}

function showDashboardView(admin) {
    authLoadingEl.classList.add('d-none');
    loginSectionEl.classList.add('d-none');
    loginSectionEl.classList.remove('d-flex');
    adminAppEl.classList.remove('d-none');
    if (admin) {
        adminUserLabelEl.textContent = admin.username || admin.email || 'Admin';
    }
    syncTabStyle();
    loadDashboard();
}

NetleapAPI.onUnauthorized = (msg) => {
    showLoginView(msg || 'Session expired. Please sign in again.');
};

togglePasswordBtn.addEventListener('click', () => {
    const isPassword = loginPasswordEl.type === 'password';
    loginPasswordEl.type = isPassword ? 'text' : 'password';
    togglePasswordBtn.innerHTML = isPassword
        ? '<i class="fa-regular fa-eye-slash"></i>'
        : '<i class="fa-regular fa-eye"></i>';
    togglePasswordBtn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
});

loginFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    showLoginError('');
    const loginId = loginIdEl.value.trim();
    const password = loginPasswordEl.value;
    if (!loginId || !password) {
        showLoginError('Please enter both login ID and password.');
        return;
    }

    loginSubmitBtn.disabled = true;
    loginSubmitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Signing in...';
    try {
        const res = await NetleapAPI.login(loginId, password);
        loginFormEl.reset();
        loginPasswordEl.type = 'password';
        togglePasswordBtn.innerHTML = '<i class="fa-regular fa-eye"></i>';
        setDbBadge(true);
        showDashboardView(res.admin);
    } catch (err) {
        showLoginError(err.message || 'Sign in failed. Make sure the server and MongoDB are running.');
    } finally {
        loginSubmitBtn.disabled = false;
        loginSubmitBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket me-2"></i>Sign In to Dashboard';
    }
});

document.getElementById('logoutBtn').addEventListener('click', async () => {
    await NetleapAPI.logout();
    showLoginView('');
});

async function checkHealth() {
    try {
        const health = await NetleapAPI.getHealth();
        setDbBadge(Boolean(health && health.dbConnected));
        return true;
    } catch (_) {
        setDbBadge(false);
        return false;
    }
}

async function initAuth() {
    const serverReachable = await checkHealth();
    if (!serverReachable) {
        showLoginView('Cannot reach server. Start MongoDB and run: npm start');
        return;
    }

    try {
        const me = await NetleapAPI.getMe();
        showDashboardView(me.admin);
    } catch (_) {
        showLoginView('');
    }
}

/* Start */
initAuth();
