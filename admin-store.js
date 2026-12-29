/* Simple API helper connecting all pages to Node.js + MongoDB backend */
const API_BASE =
    window.location.protocol === 'file:' || (window.location.port && window.location.port !== '5000')
        ? 'http://localhost:5000/api'
        : '/api';

const TOKEN_STORAGE_KEY = 'netleap_admin_token';

function getStoredToken() {
    try {
        return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
    } catch (_) {
        return '';
    }
}

function setStoredToken(token) {
    try {
        if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
        else localStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch (_) {}
}

async function apiRequest(url, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    const token = getStoredToken();
    if (token && !headers.Authorization) {
        headers.Authorization = 'Bearer ' + token;
    }

    const res = await fetch(API_BASE + url, Object.assign({}, options, {
        headers,
        credentials: 'include'
    }));

    let data = {};
    try {
        data = await res.json();
    } catch (_) {}

    if (res.status === 401 && url !== '/auth/login') {
        setStoredToken('');
        if (typeof NetleapAPI !== 'undefined' && typeof NetleapAPI.onUnauthorized === 'function') {
            NetleapAPI.onUnauthorized(data.error || 'Session expired. Please sign in again.');
        }
    }

    if (!res.ok) {
        const err = new Error(data.error || 'Server error');
        err.status = res.status;
        throw err;
    }
    return data;
}

function escapeHtml(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function resolveImage(img) {
    if (!img) return '';
    if (img.startsWith('/uploads/') && API_BASE.startsWith('http')) {
        return 'http://localhost:5000' + img;
    }
    return img;
}

const NetleapAPI = {
    escapeHtml,
    resolveImage,
    onUnauthorized: null,

    // Health & Auth
    getHealth: () => apiRequest('/health'),
    getToken: getStoredToken,
    clearToken: () => setStoredToken(''),
    getMe: () => apiRequest('/auth/me'),
    login: async (loginId, password) => {
        const data = await apiRequest('/auth/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ loginId, password })
        });
        if (data.token) setStoredToken(data.token);
        return data;
    },
    logout: async () => {
        try {
            await apiRequest('/auth/logout', { method: 'POST' });
        } finally {
            setStoredToken('');
        }
    },

    // Courses
    getCourses: () => apiRequest('/courses'),
    addCourse: (course) =>
        apiRequest('/courses', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(course)
        }),
    deleteCourse: (id) => apiRequest('/courses/' + id, { method: 'DELETE' }),

    // Events (uses FormData so image files upload directly to server)
    getEvents: () => apiRequest('/events'),
    addEvent: (formData) => apiRequest('/events', { method: 'POST', body: formData }),
    deleteEvent: (id) => apiRequest('/events/' + id, { method: 'DELETE' }),

    // Gallery (uses FormData so image files upload directly to server)
    getGallery: () => apiRequest('/gallery'),
    addPhoto: (formData) => apiRequest('/gallery', { method: 'POST', body: formData }),
    deletePhoto: (id) => apiRequest('/gallery/' + id, { method: 'DELETE' }),

    // Applications & Inquiries
    getApplications: () => apiRequest('/applications'),
    addApplication: (data) =>
        apiRequest('/applications', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        }),
    updateStatus: (id, status) =>
        apiRequest('/applications/' + id, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status })
        }),
    deleteApplication: (id) => apiRequest('/applications/' + id, { method: 'DELETE' }),

    // Students & Login Logs (Admin only)
    getStudents: () => apiRequest('/students'),
    deleteStudent: (id) => apiRequest('/students/' + id, { method: 'DELETE' }),
    getLoginLogs: () => apiRequest('/login-logs'),

    // Demo Data
    resetDemoData: () => apiRequest('/seed', { method: 'POST' })
};
