require('dotenv').config();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const multer = require('multer');
const { Course, Event, Gallery, Application, Admin, AdminSession, Student, LoginLog } = require('./models');
const { OFF_TOPIC_REPLY, BUILT_IN_COURSES, INTERNSHIPS, CUSTOM_FAQS } = require('./chatbot-knowledge');

const app = express();
const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/netleap';
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const GEMINI_MODEL = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
const TARGET_WEBSITE_URL = (process.env.TARGET_WEBSITE_URL || 'https://netleapsolutions.com').trim();
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@netleap.com').trim().toLowerCase();
const ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();
const SESSION_COOKIE_NAME = 'netleap_admin_token';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function hasLiveGeminiKey() {
    return Boolean(GEMINI_API_KEY) && GEMINI_API_KEY !== 'PASTE_YOUR_GEMINI_API_KEY_HERE';
}

/* ==================== REAL-TIME WEBSITE + LOCAL PROJECT KNOWLEDGE ENGINE ==================== */
let liveSiteCache = { pages: [], fetchedAt: 0, url: TARGET_WEBSITE_URL };
let localProjectCache = { pages: [], signature: '' };
const SITE_CACHE_MS = 10 * 60 * 1000; // 10 minutes
const LOCAL_PROJECT_FILES = [
    'netleap.html',
    'about.html',
    'Courses.html',
    'internship.html',
    'events.html',
    'gallery.html',
    'career.html',
    'contact.html'
];

function htmlToCleanText(html, stripChrome = false) {
    let raw = String(html || '').replace(/<!--[\s\S]*?-->/g, ' ');
    if (stripChrome) {
        raw = raw
            .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, ' ')
            .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, ' ');
    }
    return raw
        .replace(/<(script|style|noscript|svg|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

function extractInlineDataHints(html) {
    // Pull human-readable course/syllabus strings from inline scripts (e.g. Courses.html)
    const hints = [];
    const blockRe = /title\s*:\s*["']([^"']+)["'][\s\S]{0,1600}?topics\s*:\s*\[([\s\S]*?)\]/gi;
    let m;
    while ((m = blockRe.exec(String(html || ''))) !== null) {
        const title = m[1].trim();
        const topics = Array.from(m[2].matchAll(/["']([^"']+)["']/g)).map((t) => t[1].trim()).filter(Boolean);
        if (title && topics.length) {
            hints.push(`${title} Syllabus: ${topics.join('; ')}`);
        }
    }
    return hints.join(' | ');
}

function getLocalProjectPages(forceRefresh = false) {
    const existing = [];
    const sigParts = [];
    for (const file of LOCAL_PROJECT_FILES) {
        const fullPath = path.join(__dirname, file);
        if (!fs.existsSync(fullPath)) continue;
        try {
            const stat = fs.statSync(fullPath);
            existing.push({ file, fullPath });
            sigParts.push(`${file}:${stat.mtimeMs}:${stat.size}`);
        } catch (_) {}
    }

    const sig = sigParts.join('|');
    if (!forceRefresh && localProjectCache.pages.length > 0 && localProjectCache.signature === sig) {
        return localProjectCache.pages;
    }

    const pages = [];
    for (const { file, fullPath } of existing) {
        try {
            const html = fs.readFileSync(fullPath, 'utf8');
            const bodyText = htmlToCleanText(html, true);
            const scriptHints = extractInlineDataHints(html);
            const combined = [bodyText, scriptHints].filter(Boolean).join(' ').slice(0, 9000);
            if (combined.length > 20) {
                pages.push({ url: file, text: combined });
            }
        } catch (_) {}
    }

    localProjectCache = { pages, signature: sig };
    return pages;
}

function extractInternalLinks(html, baseUrl, maxLinks = 15) {
    const links = new Set();
    const re = /href\s*=\s*["']([^"'#]+)["']/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
        try {
            const resolved = new URL(m[1], baseUrl);
            if (
                (resolved.protocol === 'http:' || resolved.protocol === 'https:') &&
                resolved.hostname === baseUrl.hostname &&
                !/\.(css|js|png|jpe?g|gif|webp|svg|ico|pdf|mp4|zip|woff2?)$/i.test(resolved.pathname)
            ) {
                resolved.hash = '';
                links.add(resolved.href);
            }
        } catch (_) {}
    }
    const priority = /about|course|contact|intern|event|career|place|service|train|batch|team|gallery|faq|blog/i;
    return Array.from(links)
        .filter((u) => u !== baseUrl.href)
        .sort((a, b) => Number(priority.test(b)) - Number(priority.test(a)))
        .slice(0, maxLinks);
}

async function fetchPageWithTimeout(url, ms = 7000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
        const res = await fetch(url, {
            signal: ctrl.signal,
            headers: { 'User-Agent': 'NetLeap-Website-Assistant/1.0' }
        });
        if (!res.ok) return null;
        const type = res.headers.get('content-type') || '';
        if (!type.includes('text/html')) return null;
        return await res.text();
    } catch (_) {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function getLiveWebsitePages(forceRefresh = false) {
    if (
        !forceRefresh &&
        liveSiteCache.pages.length > 0 &&
        liveSiteCache.url === TARGET_WEBSITE_URL &&
        Date.now() - liveSiteCache.fetchedAt < SITE_CACHE_MS
    ) {
        return liveSiteCache.pages;
    }

    let baseUrl;
    try {
        baseUrl = new URL(TARGET_WEBSITE_URL);
        if (baseUrl.protocol !== 'http:' && baseUrl.protocol !== 'https:') return [];
    } catch (_) {
        return [];
    }

    const homeHtml = await fetchPageWithTimeout(baseUrl.href);
    if (!homeHtml) return liveSiteCache.pages;

    const visited = new Set([baseUrl.href]);
    const pages = [{ url: baseUrl.href, text: htmlToCleanText(homeHtml, false).slice(0, 5000) }];
    const level1Links = extractInternalLinks(homeHtml, baseUrl, 12);

    const level1Results = await Promise.all(
        level1Links.map(async (link) => {
            visited.add(link);
            const html = await fetchPageWithTimeout(link);
            if (!html) return null;
            return { link, html, text: htmlToCleanText(html, true).slice(0, 4500) };
        })
    );

    const level2Queue = [];
    for (const item of level1Results) {
        if (!item) continue;
        if (item.text.length > 40) pages.push({ url: item.link, text: item.text });
        if (pages.length + level2Queue.length < 18) {
            for (const sub of extractInternalLinks(item.html, baseUrl, 4)) {
                if (!visited.has(sub) && level2Queue.length < 6) {
                    visited.add(sub);
                    level2Queue.push(sub);
                }
            }
        }
    }

    if (level2Queue.length) {
        const level2Results = await Promise.all(
            level2Queue.map(async (link) => {
                const html = await fetchPageWithTimeout(link);
                if (!html) return null;
                return { url: link, text: htmlToCleanText(html, true).slice(0, 3500) };
            })
        );
        for (const p of level2Results) {
            if (p && p.text.length > 40) pages.push(p);
        }
    }

    liveSiteCache = { pages: pages.slice(0, 16), fetchedAt: Date.now(), url: TARGET_WEBSITE_URL };
    return liveSiteCache.pages;
}

function buildRelevantSnippet(pages, query, maxPages = 6, maxChars = 2600, emptyLabel = '(No content available.)') {
    if (!pages.length) return emptyLabel;
    const words = String(query || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 2);

    const ranked = pages.slice().sort((a, b) => {
        const at = (a.url + ' ' + a.text).toLowerCase();
        const bt = (b.url + ' ' + b.text).toLowerCase();
        const sa = words.reduce((acc, w) => acc + (at.includes(w) ? 1 : 0), 0);
        const sb = words.reduce((acc, w) => acc + (bt.includes(w) ? 1 : 0), 0);
        return sb - sa;
    });

    return ranked
        .slice(0, maxPages)
        .map((p) => `[SOURCE: ${p.url}]\n${p.text.slice(0, maxChars)}`)
        .join('\n\n');
}

/* Ensure uploads folder exists */
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
}

/* Trust Render/reverse proxy for accurate client IP & secure cookies */
app.set('trust proxy', 1);

/* Middleware */
const allowedOrigins = (process.env.FRONTEND_URL || '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);

app.use(cors({
    origin: (origin, cb) => {
        if (!origin || !allowedOrigins.length || allowedOrigins.includes(origin)) {
            return cb(null, true);
        }
        return cb(null, false);
    },
    credentials: true
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

/* Block direct HTTP access to server source, config, and dotfiles */
app.use((req, res, next) => {
    let decoded;
    try {
        decoded = decodeURIComponent(req.path || '').replace(/\\/g, '/');
    } catch (_) {
        return res.status(400).json({ error: 'Invalid request path' });
    }
    const lower = decoded.toLowerCase();
    if (
        lower.startsWith('/.') ||
        lower.includes('/.') ||
        lower === '/server.js' ||
        lower === '/models.js' ||
        lower === '/chatbot-knowledge.js' ||
        lower === '/package.json' ||
        lower === '/package-lock.json' ||
        lower === '/runcode.json' ||
        lower === '/render.yaml' ||
        lower === '/vercel.json' ||
        lower.startsWith('/node_modules')
    ) {
        return res.status(404).json({ error: 'Not found' });
    }
    next();
});

app.use('/uploads', express.static(uploadsDir));
app.use(express.static(__dirname));

/* Multer setup for real image uploads */
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
        cb(null, Date.now() + '-' + Math.round(Math.random() * 1e6) + ext);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('image/')) {
            cb(null, true);
        } else {
            cb(new Error('Only image files are allowed.'));
        }
    }
});

/* Default route opens home page */
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'netleap.html'));
});

/* Helper to safely remove local uploaded image when deleting an item */
function removeUploadedFile(imagePath) {
    if (imagePath && imagePath.startsWith('/uploads/')) {
        const filePath = path.join(__dirname, imagePath);
        if (fs.existsSync(filePath)) {
            fs.unlink(filePath, () => { });
        }
    }
}

// /* Sample demo data */
// const DEMO_COURSES = [
//     {
//         title: 'DevOps Engineering',
//         stack: 'Linux, Docker, Kubernetes, Jenkins',
//         duration: '3 - 4 Months',
//         level: 'Intermediate',
//         icon: 'fa-solid fa-gears fs-4',
//         mode: 'Offline / Online Live',
//         desc: 'Learn CI/CD pipelines, containerization, and cloud deployment automation with real-world DevOps labs.',
//         topics: [
//             'Linux Administration & Shell Scripting',
//             'Git, GitHub & CI/CD with Jenkins',
//             'Docker Containers & Compose',
//             'Kubernetes Basics & Cloud Deployment'
//         ]
//     },
//     {
//         title: 'Power BI & Excel Analytics',
//         stack: 'Power BI, SQL, Advanced Excel',
//         duration: '2 - 3 Months',
//         level: 'Beginner Friendly',
//         icon: 'fa-solid fa-chart-line fs-4',
//         mode: 'Offline / Online Live',
//         desc: 'Create interactive business dashboards, automated reports, and KPI visuals using Excel, SQL, and Power BI.',
//         topics: [
//             'Advanced Excel Formulas & Pivot Tables',
//             'SQL Basics for Data Extraction',
//             'Power Query Data Cleaning & Modeling',
//             'Interactive Power BI Dashboards'
//         ]
//     }
// ];

// const DEMO_EVENTS = [
//     {
//         title: 'Full Stack Weekend Bootcamp',
//         category: 'bootcamp',
//         date: '2027-01-10',
//         location: 'Chhatrapati Sambhaji Nagar Branch',
//         desc: 'Two-day hands-on bootcamp covering HTML, Bootstrap 5, JavaScript, and deploying a live portfolio site.',
//         image: './assets/courses.gif'
//     },
//     {
//         title: 'AWS Cloud Hands-on Workshop',
//         category: 'workshop',
//         date: '2027-01-18',
//         location: 'Sangamner Branch',
//         desc: 'Deploy your first cloud server, S3 static website, and IAM security policy in a guided lab session.',
//         image: './assets/Network.jpg'
//     },
//     {
//         title: 'AI & Future Careers Seminar',
//         category: 'seminar',
//         date: '2027-01-25',
//         location: 'Chhatrapati Sambhaji Nagar & Online',
//         desc: 'Expert session on career roadmaps in Artificial Intelligence, Data Science, and Cloud Computing.',
//         image: './assets/gallery1.jfif'
//     }
// ];

// const DEMO_GALLERY = [
//     { title: 'NetLeap Team & Batch Visit', category: 'Student Life', image: './assets/gallery1.jfif' },
//     { title: 'Cloud & Network Lab Setup', category: 'Training', image: './assets/Network.jpg' }
// ];

// const DEMO_APPLICATIONS = [
//     {
//         type: 'Internship',
//         name: 'Demo Applicant 1',
//         email: 'student1@example.com',
//         phone: '9876543210',
//         college: 'Sample Engineering College',
//         topic: 'Fullstack Web Development',
//         duration: '3 Months',
//         branch: 'Chhatrapati Sambhaji Nagar',
//         message: 'Interested in hands-on React and Node.js live project internship.',
//         status: 'New'
//     },
//     {
//         type: 'Internship',
//         name: 'Demo Applicant 2',
//         email: 'student2@example.com',
//         phone: '9822334455',
//         college: 'Sample Science College',
//         topic: 'Data Science / Analytics',
//         duration: '6 Months',
//         branch: 'Sangamner',
//         message: 'Looking for practical Python and Power BI training.',
//         status: 'Contacted'
//     },
//     {
//         type: 'Contact',
//         name: 'Demo Inquiry 1',
//         email: 'inquiry1@example.com',
//         phone: '9765432109',
//         topic: 'Cloud Computing',
//         message: 'Please share upcoming AWS batch timings and fees.',
//         status: 'Approved'
//     },
//     {
//         type: 'Contact',
//         name: 'Demo Inquiry 2',
//         email: 'inquiry2@example.com',
//         phone: '9011223344',
//         topic: 'Python Development',
//         message: 'Is weekend batch available for working students?',
//         status: 'New'
//     }
// ];

/* ==================== ADMIN AUTH HELPERS ==================== */
function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
    return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
    if (!storedHash || typeof storedHash !== 'string' || !storedHash.includes(':')) return false;
    const [salt, keyHex] = storedHash.split(':');
    if (!salt || !keyHex) return false;
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(String(password), salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function hashToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function parseCookies(cookieHeader) {
    const cookies = {};
    if (!cookieHeader) return cookies;
    for (const part of String(cookieHeader).split(';')) {
        const idx = part.indexOf('=');
        if (idx === -1) continue;
        const name = part.slice(0, idx).trim();
        const val = part.slice(idx + 1).trim();
        try {
            cookies[name] = decodeURIComponent(val);
        } catch (_) {
            cookies[name] = val;
        }
    }
    return cookies;
}

function getTokenFromRequest(req) {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
        const bearer = authHeader.slice(7).trim();
        if (bearer) return bearer;
    }
    const cookies = parseCookies(req.headers.cookie);
    return cookies[SESSION_COOKIE_NAME] || '';
}

function setSessionCookie(res, token) {
    const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
    const isSecure = process.env.NODE_ENV === 'production';
    const sameSite = isSecure && process.env.COOKIE_SAMESITE === 'none' ? 'None' : 'Lax';
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAgeSec}${isSecure ? '; Secure' : ''}`;
    res.setHeader('Set-Cookie', cookie);
}

function clearSessionCookie(res) {
    const isSecure = process.env.NODE_ENV === 'production';
    const sameSite = isSecure && process.env.COOKIE_SAMESITE === 'none' ? 'None' : 'Lax';
    const cookie = `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=0${isSecure ? '; Secure' : ''}`;
    res.setHeader('Set-Cookie', cookie);
}

function publicAdminProfile(admin) {
    return {
        id: admin._id,
        username: admin.username,
        email: admin.email,
        name: admin.name,
        role: admin.role
    };
}

async function ensureDefaultAdmin() {
    const existing = await Admin.findOne({
        $or: [{ username: ADMIN_USERNAME }, { email: ADMIN_EMAIL }]
    });
    if (existing) return { created: false, admin: existing };

    if (!ADMIN_PASSWORD) {
        console.warn('WARNING: ADMIN_PASSWORD is not set in .env; no default admin account was created.');
        return { created: false, admin: null };
    }

    const admin = await Admin.create({
        username: ADMIN_USERNAME,
        email: ADMIN_EMAIL,
        name: 'Netleap Admin',
        passwordHash: hashPassword(ADMIN_PASSWORD),
        role: 'admin'
    });
    return { created: true, admin };
}

/* Simple in-memory rate limiter for login attempts */
const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;

function getClientIp(req) {
    return req.ip || req.socket?.remoteAddress || 'unknown';
}

function isLoginRateLimited(ip) {
    const entry = loginAttempts.get(ip);
    if (!entry) return false;
    if (Date.now() > entry.resetAt) {
        loginAttempts.delete(ip);
        return false;
    }
    return entry.count >= LOGIN_MAX_FAILS;
}

function recordLoginFailure(ip) {
    const now = Date.now();
    const entry = loginAttempts.get(ip);
    if (!entry || now > entry.resetAt) {
        loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    } else {
        entry.count += 1;
    }
}

function clearLoginFailures(ip) {
    loginAttempts.delete(ip);
}

async function requireAdmin(req, res, next) {
    try {
        const token = getTokenFromRequest(req);
        if (!token) {
            return res.status(401).json({ error: 'Authentication required. Please sign in.' });
        }
        const session = await AdminSession.findOne({
            tokenHash: hashToken(token),
            expiresAt: { $gt: new Date() }
        }).populate('adminId');

        if (!session || !session.adminId) {
            clearSessionCookie(res);
            return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
        }

        req.admin = session.adminId;
        req.sessionTokenHash = session.tokenHash;
        next();
    } catch (err) {
        return res.status(500).json({ error: 'Authentication check failed.' });
    }
}

async function seedDatabase(force = false) {
    const hasDemoData =
        typeof DEMO_COURSES !== 'undefined' &&
        typeof DEMO_EVENTS !== 'undefined' &&
        typeof DEMO_GALLERY !== 'undefined' &&
        typeof DEMO_APPLICATIONS !== 'undefined';

    if (!hasDemoData) return false;

    if (force) {
        await Promise.all([
            Course.deleteMany({}),
            Event.deleteMany({}),
            Gallery.deleteMany({}),
            Application.deleteMany({})
        ]);
    } else {
        const counts = await Promise.all([
            Course.countDocuments(),
            Event.countDocuments(),
            Gallery.countDocuments(),
            Application.countDocuments()
        ]);
        if (counts.some((c) => c > 0)) return false;
    }

    await Course.insertMany(DEMO_COURSES);
    await Event.insertMany(DEMO_EVENTS);
    await Gallery.insertMany(DEMO_GALLERY);
    await Application.insertMany(DEMO_APPLICATIONS);
    return true;
}

/* ==================== HEALTH & AUTH API ==================== */
app.get('/api/health', (req, res) => {
    const dbConnected = mongoose.connection.readyState === 1;
    res.json({ ok: dbConnected, dbConnected });
});

app.post('/api/auth/login', async (req, res) => {
    try {
        const ip = getClientIp(req);
        if (isLoginRateLimited(ip)) {
            return res.status(429).json({ error: 'Too many failed login attempts. Try again in 15 minutes.' });
        }

        const rawId = String(req.body.loginId || req.body.email || req.body.username || '').trim().toLowerCase();
        const password = String(req.body.password || '');

        if (!rawId || !password) {
            return res.status(400).json({ error: 'Login ID and password are required.' });
        }

        const admin = await Admin.findOne({
            $or: [{ username: rawId }, { email: rawId }]
        });

        if (!admin || !verifyPassword(password, admin.passwordHash)) {
            recordLoginFailure(ip);
            return res.status(401).json({ error: 'Invalid login ID or password.' });
        }

        clearLoginFailures(ip);
        const token = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

        await AdminSession.create({
            tokenHash: hashToken(token),
            adminId: admin._id,
            expiresAt
        });

        await LoginLog.create({
            userType: 'admin',
            action: 'Login',
            name: admin.name || 'Admin',
            identifier: admin.email || admin.username,
            ip
        }).catch(() => {});

        setSessionCookie(res, token);
        res.json({
            ok: true,
            token,
            admin: publicAdminProfile(admin),
            expiresAt
        });
    } catch (err) {
        res.status(500).json({ error: err.message || 'Login failed.' });
    }
});

app.get('/api/auth/me', requireAdmin, (req, res) => {
    res.json({ ok: true, admin: publicAdminProfile(req.admin) });
});

app.post('/api/auth/logout', async (req, res) => {
    try {
        const token = getTokenFromRequest(req);
        if (token) {
            await AdminSession.deleteOne({ tokenHash: hashToken(token) });
        }
    } catch (_) {}
    clearSessionCookie(res);
    res.json({ ok: true });
});

/* Unified Auto-Role Login (detects Admin vs Student automatically) */
app.post('/api/auth/unified-login', async (req, res) => {
    try {
        const ip = getClientIp(req);
        if (isLoginRateLimited(ip)) {
            return res.status(429).json({ error: 'Too many failed login attempts. Try again in 15 minutes.' });
        }

        const rawId = String(req.body.loginId || req.body.email || req.body.username || '').trim().toLowerCase();
        const password = String(req.body.password || '');

        if (!rawId || !password) {
            return res.status(400).json({ error: 'Email/Username and password are required.' });
        }

        // 1. Check Admin first
        const admin = await Admin.findOne({
            $or: [{ username: rawId }, { email: rawId }]
        });
        if (admin && verifyPassword(password, admin.passwordHash)) {
            clearLoginFailures(ip);
            const token = crypto.randomBytes(32).toString('hex');
            const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

            await AdminSession.create({
                tokenHash: hashToken(token),
                adminId: admin._id,
                expiresAt
            });

            await LoginLog.create({
                userType: 'admin',
                action: 'Login',
                name: admin.name || 'Admin',
                identifier: admin.email || admin.username,
                ip
            }).catch(() => {});

            setSessionCookie(res, token);
            return res.json({
                ok: true,
                role: 'admin',
                token,
                user: publicAdminProfile(admin),
                expiresAt
            });
        }

        // 2. Check Student account
        const student = await Student.findOne({ email: rawId });
        if (student && verifyPassword(password, student.passwordHash)) {
            clearLoginFailures(ip);
            student.loginCount = (student.loginCount || 0) + 1;
            student.lastLoginAt = new Date();
            await student.save().catch(() => {});
            await LoginLog.create({
                userType: 'student',
                action: 'Login',
                name: student.name,
                identifier: student.email,
                ip
            }).catch(() => {});
            return res.json({
                ok: true,
                role: 'student',
                user: {
                    id: student._id,
                    name: student.name,
                    email: student.email,
                    phone: student.phone,
                    role: 'student'
                }
            });
        }

        recordLoginFailure(ip);
        return res.status(401).json({ error: 'Invalid email/username or password.' });
    } catch (err) {
        res.status(500).json({ error: err.message || 'Login failed.' });
    }
});

/* Shared Validation Helpers */
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
const PHONE_REGEX = /^[6-9]\d{9}$/;
const STRONG_PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

/* Student Registration (stored permanently in MongoDB) */
app.post('/api/students/register', async (req, res) => {
    try {
        const name = String(req.body.name || '').trim();
        const email = String(req.body.email || '').trim().toLowerCase();
        const phone = String(req.body.phone || '').trim();
        const password = String(req.body.password || '');

        if (!name || name.length < 2) {
            return res.status(400).json({ error: 'Please enter your valid full name (at least 2 characters).' });
        }
        if (!EMAIL_REGEX.test(email)) {
            return res.status(400).json({ error: 'Please enter a valid email address.' });
        }
        if (phone && !PHONE_REGEX.test(phone)) {
            return res.status(400).json({ error: 'Please enter a valid 10-digit mobile number starting with 6–9.' });
        }
        if (!STRONG_PASSWORD_REGEX.test(password)) {
            return res.status(400).json({ error: 'Password must be 8+ characters with uppercase, lowercase, number & special character.' });
        }

        const existing = await Student.findOne({ email });
        if (existing) {
            return res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
        }

        const student = await Student.create({
            name,
            email,
            phone,
            passwordHash: hashPassword(password),
            role: 'student',
            loginCount: 1,
            lastLoginAt: new Date()
        });

        await LoginLog.create({
            userType: 'student',
            action: 'Register',
            name: student.name,
            identifier: student.email,
            ip: getClientIp(req)
        }).catch(() => {});

        res.status(201).json({
            ok: true,
            role: 'student',
            user: {
                id: student._id,
                name: student.name,
                email: student.email,
                phone: student.phone,
                role: 'student'
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message || 'Registration failed.' });
    }
});

/* ==================== STUDENTS & LOGIN LOGS API (Admin only) ==================== */
app.get('/api/students', requireAdmin, async (req, res) => {
    try {
        const list = await Student.find().select('-passwordHash').sort({ createdAt: -1 });
        res.json(list);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/students/:id', requireAdmin, async (req, res) => {
    try {
        const deleted = await Student.findByIdAndDelete(req.params.id);
        if (!deleted) return res.status(404).json({ error: 'Student not found' });
        res.json({ ok: true });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.get('/api/login-logs', requireAdmin, async (req, res) => {
    try {
        const logs = await LoginLog.find().sort({ createdAt: -1 }).limit(100);
        res.json(logs);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/* ==================== COURSES API ==================== */
app.get('/api/courses', async (req, res) => {
    try {
        const list = await Course.find().sort({ createdAt: -1 });
        res.json(list);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/courses', requireAdmin, async (req, res) => {
    try {
        const { title, stack, duration, level, mode, icon, desc, topics } = req.body;
        const topicList = Array.isArray(topics)
            ? topics
            : String(topics || '')
                .split('\n')
                .map((t) => t.trim())
                .filter(Boolean);

        const course = await Course.create({
            title,
            stack,
            duration,
            level: level || 'Beginner to Advanced',
            mode: mode || 'Offline / Online Live',
            icon: icon || 'fa-solid fa-code fs-4',
            desc,
            topics: topicList.length ? topicList : ['Fundamentals & Core Concepts', 'Hands-on Labs & Live Project']
        });
        res.status(201).json(course);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.delete('/api/courses/:id', requireAdmin, async (req, res) => {
    try {
        const deleted = await Course.findByIdAndDelete(req.params.id);
        if (!deleted) return res.status(404).json({ error: 'Course not found' });
        res.json({ ok: true });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

/* ==================== EVENTS API ==================== */
app.get('/api/events', async (req, res) => {
    try {
        const list = await Event.find().sort({ createdAt: -1 });
        res.json(list);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/events', requireAdmin, upload.single('imageFile'), async (req, res) => {
    try {
        const { title, category, date, location, desc, imageUrl } = req.body;
        const image = req.file ? '/uploads/' + req.file.filename : (imageUrl || '').trim();
        const ev = await Event.create({ title, category, date, location, desc, image });
        res.status(201).json(ev);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.delete('/api/events/:id', requireAdmin, async (req, res) => {
    try {
        const deleted = await Event.findByIdAndDelete(req.params.id);
        if (!deleted) return res.status(404).json({ error: 'Event not found' });
        removeUploadedFile(deleted.image);
        res.json({ ok: true });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

/* ==================== GALLERY API ==================== */
app.get('/api/gallery', async (req, res) => {
    try {
        const list = await Gallery.find().sort({ createdAt: -1 });
        res.json(list);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/gallery', requireAdmin, upload.single('imageFile'), async (req, res) => {
    try {
        const { title, category, imageUrl } = req.body;
        const image = req.file ? '/uploads/' + req.file.filename : (imageUrl || '').trim();
        if (!image) return res.status(400).json({ error: 'Please upload an image file or paste an image URL.' });

        const photo = await Gallery.create({ title, category: category || 'Training', image });
        res.status(201).json(photo);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.delete('/api/gallery/:id', requireAdmin, async (req, res) => {
    try {
        const deleted = await Gallery.findByIdAndDelete(req.params.id);
        if (!deleted) return res.status(404).json({ error: 'Photo not found' });
        removeUploadedFile(deleted.image);
        res.json({ ok: true });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

/* ==================== APPLICATIONS API ==================== */
app.get('/api/applications', requireAdmin, async (req, res) => {
    try {
        const list = await Application.find().sort({ createdAt: -1 });
        res.json(list);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/applications', async (req, res) => {
    try {
        const email = String(req.body.email || '').trim();
        const phone = String(req.body.phone || '').trim();
        if (email && !EMAIL_REGEX.test(email)) {
            return res.status(400).json({ error: 'Please enter a valid email address.' });
        }
        if (phone && !PHONE_REGEX.test(phone)) {
            return res.status(400).json({ error: 'Please enter a valid 10-digit mobile number starting with 6–9.' });
        }
        const appEntry = await Application.create(req.body);
        res.status(201).json(appEntry);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.patch('/api/applications/:id', requireAdmin, async (req, res) => {
    try {
        const updated = await Application.findByIdAndUpdate(
            req.params.id,
            { status: req.body.status },
            { new: true, runValidators: true }
        );
        if (!updated) return res.status(404).json({ error: 'Application not found' });
        res.json(updated);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.delete('/api/applications/:id', requireAdmin, async (req, res) => {
    try {
        const deleted = await Application.findByIdAndDelete(req.params.id);
        if (!deleted) return res.status(404).json({ error: 'Application not found' });
        res.json({ ok: true });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

/* ==================== STRICT WEBSITE-ONLY CHATBOT API ==================== */
function matchesKeyword(msg, kw) {
    if (kw.length <= 3) {
        const re = new RegExp('\\b' + kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
        return re.test(msg);
    }
    return msg.includes(kw);
}

async function buildSystemPrompt(allCourses, dbEvents, dbGallery, liveSiteSnippet, localProjectSnippet) {
    const courseLines = allCourses
        .map((c) => {
            const topicText = Array.isArray(c.topics) && c.topics.length ? ` | Topics: ${c.topics.join('; ')}` : '';
            const extra = [c.level, c.mode].filter(Boolean).join(' / ');
            return `- ${c.title} | Stack: ${c.stack} | Duration: ${c.duration}${extra ? ' | ' + extra : ''}${c.desc ? ' | ' + c.desc : ''}${topicText}`;
        })
        .join('\n');

    const eventLines = dbEvents.length
        ? dbEvents
              .map((e) => `- ${e.title} (${e.category})${e.date ? ' on ' + e.date : ''}${e.location ? ' at ' + e.location : ''}: ${e.desc}`)
              .join('\n')
        : '- Web Development Workshop\n- IT Career Seminar\n- Coding Competition';

    const galleryLines = dbGallery.length
        ? dbGallery.map((g) => `- ${g.title} (${g.category})`).join('\n')
        : '- Campus training labs, workshops, and student batch highlights on Gallery page.';

    const internshipLines = INTERNSHIPS.map((i) => `- ${i}`).join('\n');
    const faqLines = CUSTOM_FAQS.map((f) => `- [${f.keywords.slice(0, 3).join(', ')}]: ${f.reply.replace(/\n/g, ' ')}`).join('\n');

    return `You are the official AI Assistant for **Netleap IT Training & Solutions** (${TARGET_WEBSITE_URL}).

STRICT RULES (MUST FOLLOW):
1. Answer ANY question about **Netleap IT Training & Solutions** accurately by combining ALL 4 verified sources below:
   - Real-time website content from ${TARGET_WEBSITE_URL}
   - Full local website project pages (faculty, HR, founder, courses, syllabus, internships, careers, events, gallery, branches, contact)
   - Live MongoDB database (Courses, Events, Gallery)
   - Verified FAQs
2. If the user asks about ANYTHING completely unrelated to NetLeap (politics, movies, cricket, weather, jokes, recipes, math homework, general unrelated coding tutorials, other companies, news), DO NOT answer it. Politely reply with:
   "${OFF_TOPIC_REPLY}"
3. Never invent fake fees, fake placement packages, fake student names, fake addresses, or fake dates not present in the sources below. If fees/timings/exact Nashik street address are not listed, tell the user to contact the branches directly.
4. ALWAYS reply ONLY in clear, professional English — even if the user writes in Marathi, Hindi, or Hinglish.
5. Keep answers well-structured, concise, friendly, and complete. Use clean short lines, numbered or bulleted items (never use raw hash heading symbols like #, ##, or ###, and avoid excessive asterisks), and include clickable markdown links when helpful (e.g., [Courses Page](Courses.html), [Internship Page](internship.html), [Events Page](events.html), [Career Page](career.html), [Gallery Page](gallery.html), [Contact Page](contact.html), [About Page](about.html), or [${TARGET_WEBSITE_URL}](${TARGET_WEBSITE_URL})).

REAL-TIME CONTENT FROM LIVE WEBSITE (${TARGET_WEBSITE_URL}):
${liveSiteSnippet}

FULL LOCAL PROJECT PAGES (netleap.html, about.html, Courses.html, internship.html, events.html, gallery.html, career.html, contact.html):
${localProjectSnippet}

LIVE MONGODB DATABASE — COURSES (${allCourses.length} total):
${courseLines}

LIVE MONGODB DATABASE — EVENTS (${dbEvents.length} total):
${eventLines}

LIVE MONGODB DATABASE — GALLERY (${dbGallery.length} total):
${galleryLines}

INTERNSHIPS (45 Days / 3 Months / 6 Months):
${internshipLines}

ADDITIONAL VERIFIED FACTS:
${faqLines}`;
}

async function askGemini(message, history, systemPrompt) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;

    const contents = [];
    if (Array.isArray(history)) {
        for (const h of history.slice(-6)) {
            if (h && (h.role === 'user' || h.role === 'model') && typeof h.text === 'string' && h.text.trim()) {
                contents.push({ role: h.role, parts: [{ text: h.text.slice(0, 600) }] });
            }
        }
    }
    contents.push({ role: 'user', parts: [{ text: message }] });

    const apiRes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents,
            generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 2048
            }
        })
    });

    const data = await apiRes.json();
    if (!apiRes.ok) {
        throw new Error(data?.error?.message || `Gemini API HTTP ${apiRes.status}`);
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const reply = parts.filter((p) => typeof p?.text === 'string').map((p) => p.text).join('').trim();
    if (!reply) throw new Error('Empty response from Gemini API.');
    return reply;
}

/* Refresh live website + local project knowledge caches */
app.post('/api/chat/refresh', async (req, res) => {
    try {
        const [pages, localPages] = await Promise.all([
            getLiveWebsitePages(true),
            Promise.resolve(getLocalProjectPages(true))
        ]);
        res.json({
            ok: true,
            url: TARGET_WEBSITE_URL,
            pagesCount: pages.length,
            localPagesCount: localPages.length,
            message: pages.length
                ? `Synced ${pages.length} live page(s) from ${TARGET_WEBSITE_URL} and ${localPages.length} local project page(s).`
                : `Live site unreachable right now; synced ${localPages.length} local project page(s).`
        });
    } catch (err) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

app.post('/api/chat', async (req, res) => {
    try {
        const raw = String(req.body.message || '').trim();
        const history = Array.isArray(req.body.history) ? req.body.history : [];
        if (!raw) return res.json({ reply: OFF_TOPIC_REPLY, onTopic: false, mode: 'local' });
        const msg = raw.toLowerCase();

        // Load LIVE MongoDB data + REAL-TIME original website + ALL local project pages in parallel
        const [dbCourses, dbEvents, dbGallery, livePages] = await Promise.all([
            Course.find().sort({ createdAt: -1 }),
            Event.find().sort({ createdAt: -1 }).limit(20),
            Gallery.find().sort({ createdAt: -1 }).limit(20),
            getLiveWebsitePages(false)
        ]);
        const localPages = getLocalProjectPages(false);
        const allCourses = [
            ...BUILT_IN_COURSES.map((c) => ({ title: c.name, stack: c.stack, duration: c.duration, desc: '', topics: [] })),
            ...dbCourses.map((c) => ({ title: c.title, stack: c.stack, duration: c.duration, level: c.level, mode: c.mode, desc: c.desc, topics: c.topics }))
        ];

        // 1. LIVE GEMINI AI MODE (live TARGET_WEBSITE_URL + full local project + MongoDB)
        if (hasLiveGeminiKey()) {
            try {
                const liveSnippet = buildRelevantSnippet(
                    livePages,
                    raw,
                    6,
                    2400,
                    '(Live website could not be reached right now.)'
                );
                const localSnippet = buildRelevantSnippet(
                    localPages,
                    raw,
                    8,
                    3200,
                    '(Local project pages could not be loaded.)'
                );
                const systemPrompt = await buildSystemPrompt(allCourses, dbEvents, dbGallery, liveSnippet, localSnippet);
                const aiReply = await askGemini(raw, history, systemPrompt);
                return res.json({
                    reply: aiReply,
                    onTopic: true,
                    mode: 'ai',
                    sourceUrl: TARGET_WEBSITE_URL,
                    pagesSynced: livePages.length + localPages.length,
                    livePagesCount: livePages.length,
                    localPagesCount: localPages.length
                });
            } catch (aiErr) {
                console.error('Gemini API error (falling back to local bot):', aiErr.message);
            }
        }

        // 2. LOCAL FALLBACK MODE (works offline or before API key is added)
        const isInternshipOnly = msg.includes('internship') && !msg.includes('course');
        if (!isInternshipOnly) {
            const strictCourse = allCourses.find((c) => {
                const key = c.title.toLowerCase();
                if (msg.includes(key)) return true;
                const tokens = key.split(/[\s/&,-]+/).filter((w) =>
                    w.length >= 3 && !['and', 'the', 'for', 'web', 'data', 'development', 'engineering', 'computing', 'designing', 'analytics', 'excel'].includes(w)
                );
                return tokens.some((w) => matchesKeyword(msg, w));
            });

            if (strictCourse && !['hello', 'hi', 'hey', 'namaskar'].includes(msg)) {
                const descLine = strictCourse.desc ? `\n${strictCourse.desc}` : '';
                return res.json({
                    reply: `**${strictCourse.title}**\n• **Skills:** ${strictCourse.stack}\n• **Duration:** ${strictCourse.duration}${descLine}\n\nExplore full syllabus & details: [Courses Page](Courses.html)`,
                    onTopic: true,
                    mode: 'local'
                });
            }
        }

        if (['event', 'events', 'workshop', 'workshops', 'bootcamp', 'bootcamps', 'seminar', 'seminars', 'competition', 'competitions'].some((k) => matchesKeyword(msg, k))) {
            const lines = dbEvents.slice(0, 5).map((e) =>
                `• **${e.title}** (${e.category})${e.date ? ' — ' + e.date : ''}${e.location ? ' @ ' + e.location : ''}`
            );
            const body = lines.length
                ? lines.join('\n')
                : '• Web Development Workshop\n• IT Career Seminar\n• Coding Competition';
            return res.json({
                reply: `**NetLeap Events & Workshops:**\n${body}\n\nView all events: [Events Page](events.html)`,
                onTopic: true,
                mode: 'local'
            });
        }

        if (['course', 'courses', 'class', 'classes', 'syllabus', 'training', 'program', 'programs', 'konte', 'learn'].some((k) => matchesKeyword(msg, k))) {
            const list = allCourses.map((c) => `• **${c.title}** (${c.duration})`).join('\n');
            return res.json({
                reply: `**Courses Offered at NetLeap (${allCourses.length}):**\n${list}\n\nClick **Explore More →** on any card for full details: [Courses Page](Courses.html)`,
                onTopic: true,
                mode: 'local'
            });
        }

        if (['internship', 'internships', 'intern', 'interns', '45 days', '3 months', '6 months', 'apply'].some((k) => matchesKeyword(msg, k))) {
            const list = INTERNSHIPS.map((name) => `• ${name}`).join('\n');
            return res.json({
                reply: `**NetLeap Internships (45 Days / 3 / 6 Months):**\n${list}\n\nClick **Apply Now** on any domain to submit the popup form: [Internship Page](internship.html)`,
                onTopic: true,
                mode: 'local'
            });
        }

        for (const faq of CUSTOM_FAQS) {
            if (faq.keywords.some((kw) => matchesKeyword(msg, kw))) {
                return res.json({ reply: faq.reply, onTopic: true, mode: 'local' });
            }
        }

        return res.json({ reply: OFF_TOPIC_REPLY, onTopic: false, mode: 'local' });
    } catch (err) {
        return res.status(500).json({ reply: 'Bot server error. Please make sure Node.js & MongoDB are running.', onTopic: false, mode: 'error' });
    }
});

/* ==================== RESET DEMO DATA API ==================== */
app.post('/api/seed', requireAdmin, async (req, res) => {
    try {
        const seeded = await seedDatabase(true);
        if (!seeded) {
            return res.status(400).json({ error: 'Sample demo data is disabled in server.js.' });
        }
        res.json({ ok: true, message: 'Sample demo data loaded into MongoDB.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

/* Error handler (e.g., Multer upload errors) */
app.use((err, req, res, next) => {
    res.status(400).json({ error: err.message || 'Request failed' });
});

/* Connect to MongoDB & Start Server */
mongoose
    .connect(MONGO_URI)
    .then(async () => {
        console.log('MongoDB connected:', MONGO_URI);
        const adminResult = await ensureDefaultAdmin();
        if (adminResult.created) {
            console.log(`Default admin created: ${adminResult.admin.email} (username: ${adminResult.admin.username})`);
        } else if (adminResult.admin) {
            console.log(`Admin account ready: ${adminResult.admin.email} (username: ${adminResult.admin.username})`);
        }
        const seeded = await seedDatabase(false);
        if (seeded) console.log('Sample demo data added to MongoDB.');
        app.listen(PORT, () => {
            console.log(`Server running at http://localhost:${PORT}`);
            console.log(`Admin Panel:   http://localhost:${PORT}/admin.html`);
            console.log(`Live Website:  ${TARGET_WEBSITE_URL}`);
            console.log(
                hasLiveGeminiKey()
                    ? `Chatbot Mode:  LIVE Gemini AI (${GEMINI_MODEL}) + Real-time website sync`
                    : 'Chatbot Mode:  Local fallback (add GEMINI_API_KEY in .env for Live AI)'
            );
            // Warm up live website cache in background
            getLiveWebsitePages(true).then((pages) => {
                if (pages.length) console.log(`Synced ${pages.length} live page(s) from ${TARGET_WEBSITE_URL}`);
            });
        });
    })
    .catch((err) => {
        console.error('MongoDB connection error:', err.message);
        console.error('Make sure MongoDB is running or update MONGO_URI in .env (e.g. MongoDB Atlas).');
        process.exit(1);
    });
