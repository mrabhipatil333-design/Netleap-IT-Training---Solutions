/* NetLeap Website-Only Chatbot Widget (Bootstrap 5, no custom CSS) */
(function () {
    const CHAT_API =
        window.location.protocol === 'file:' || (window.location.port && window.location.port !== '5000')
            ? 'http://localhost:5000/api/chat'
            : '/api/chat';

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeHref(url) {
        const u = String(url || '').trim();
        if (/^(https?:\/\/|mailto:|tel:)/i.test(u)) return u;
        if (/^[a-zA-Z0-9._/-]+\.html(#[a-zA-Z0-9_-]+)?$/i.test(u)) return u;
        return '';
    }

    function formatInline(raw) {
        return escapeHtml(raw)
            .replace(/`([^`]+)`/g, '<code class="bg-light text-danger px-1 rounded">$1</code>')
            .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
                const href = safeHref(url);
                if (!href) return label;
                const ext = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : '';
                return `<a href="${href}" class="badge rounded-pill bg-danger-subtle text-danger border border-danger-subtle text-decoration-none fw-semibold px-2 py-1"${ext}>${label} →</a>`;
            })
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/__([^_]+)__/g, '<strong>$1</strong>')
            .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<em>$2</em>')
            .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/gi, (_, pre, url) => {
                const clean = url.replace(/[.,;!?]+$/, '');
                const label = clean.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
                return `${pre}<a href="${clean}" class="badge rounded-pill bg-danger-subtle text-danger border border-danger-subtle text-decoration-none fw-semibold px-2 py-1" target="_blank" rel="noopener noreferrer">${label} ↗</a>${url.slice(clean.length)}`;
            })
            .replace(/\*\*/g, '')
            .replace(/`+/g, '');
    }

    function formatReply(text) {
        const lines = String(text ?? '').replace(/\r\n?/g, '\n').trim().split('\n');
        const blocks = [];
        let listType = null;
        let items = [];

        function flushList() {
            if (!listType || !items.length) return;
            const cls = listType === 'ol' ? 'ps-3 mb-2 small' : 'ps-3 mb-2 small';
            blocks.push(`<${listType} class="${cls}">${items.map((i) => `<li class="mb-1">${i}</li>`).join('')}</${listType}>`);
            listType = null;
            items = [];
        }

        for (const raw of lines) {
            const line = raw.trim();
            if (!line) { flushList(); continue; }

            if (/^([-*_])\1{2,}$/.test(line)) {
                flushList();
                blocks.push('<hr class="my-2 opacity-25">');
                continue;
            }

            const heading = line.match(/^#{1,6}\s+(.*)$/);
            if (heading) {
                flushList();
                blocks.push(`<div class="fw-bold text-danger border-bottom pb-1 mt-2 mb-1 small">${formatInline(heading[1].replace(/\s*#+\s*$/, ''))}</div>`);
                continue;
            }

            const ul = line.match(/^(?:[*\-•+]|▪|▸)\s+(.*)$/);
            if (ul) {
                if (listType !== 'ul') { flushList(); listType = 'ul'; }
                items.push(formatInline(ul[1]));
                continue;
            }

            const ol = line.match(/^\d+[.)]\s+(.*)$/);
            if (ol) {
                if (listType !== 'ol') { flushList(); listType = 'ol'; }
                items.push(formatInline(ol[1]));
                continue;
            }

            flushList();
            blocks.push(`<p class="mb-2 small">${formatInline(line.replace(/^#+\s*/, '').replace(/^\*\s+/, ''))}</p>`);
        }

        flushList();
        return blocks.join('').replace(/mb-2(?=">[^<]*$)/, 'mb-0') || '<p class="mb-0 small">Sorry, no response.</p>';
    }

    function timeNow() {
        return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }

    function welcomeHTML() {
        return `
            <div class="bg-white border border-danger-subtle rounded-4 p-3 shadow-sm">
                <div class="fw-bold text-danger small mb-1">Welcome to NetLeap!</div>
                <p class="text-secondary small mb-2">
                    Hello! Ask me anything about our <strong>courses, internships, events, founder, branches, placements, or contact details</strong>.
                </p>
                <div class="d-flex flex-wrap gap-1">
                    <span class="badge rounded-pill bg-danger-subtle text-danger fw-normal">Courses</span>
                    <span class="badge rounded-pill bg-danger-subtle text-danger fw-normal">Internships</span>
                    <span class="badge rounded-pill bg-danger-subtle text-danger fw-normal">Events</span>
                    <span class="badge rounded-pill bg-danger-subtle text-danger fw-normal">Branches</span>
                </div>
            </div>
        `;
    }

    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
        <div id="nlChatBox" class="card border rounded-4 shadow-lg bg-white d-none position-fixed overflow-hidden"
            style="bottom: 86px; right: 16px; width: min(380px, calc(100vw - 24px)); height: min(540px, 75vh); z-index: 1080;">

            <div class="card-header bg-danger text-white py-3 px-3 d-flex align-items-center justify-content-between border-0">
                <div class="d-flex align-items-center gap-2">
                    <div class="bg-white text-danger rounded-circle d-inline-flex align-items-center justify-content-center shadow-sm position-relative flex-shrink-0"
                        style="width:38px;height:38px;">
                        <i class="fa-solid fa-headset"></i>
                        <span class="position-absolute bottom-0 end-0 p-1 bg-success border border-2 border-white rounded-circle"></span>
                    </div>
                    <div class="lh-sm">
                        <div class="fw-bold small">NetLeap Assistant</div>
                        <small id="nlChatMode" class="opacity-75" style="font-size:0.7rem;">Online · Ready to help</small>
                    </div>
                </div>
                <div class="d-flex align-items-center gap-1">
                    <button type="button" id="nlChatRefresh" class="btn btn-sm text-white p-1" title="Sync latest NetLeap website data" aria-label="Refresh">
                        <i class="fa-solid fa-rotate"></i>
                    </button>
                    <button type="button" id="nlChatClear" class="btn btn-sm text-white p-1" title="Clear chat" aria-label="Clear chat">
                        <i class="fa-regular fa-trash-can"></i>
                    </button>
                    <button type="button" id="nlChatClose" class="btn-close btn-close-white btn-sm ms-1" aria-label="Close chat"></button>
                </div>
            </div>

            <div id="nlChatMessages" class="card-body bg-light p-3 overflow-y-auto d-flex flex-column gap-2" style="flex: 1 1 auto;">
                ${welcomeHTML()}
            </div>

            <div class="bg-white border-top px-2 pt-2 d-flex flex-wrap gap-1" id="nlChatChips">
                <button type="button" class="btn btn-sm btn-outline-danger rounded-pill py-0 px-2" style="font-size:0.72rem;" data-q="Courses">Courses</button>
                <button type="button" class="btn btn-sm btn-outline-danger rounded-pill py-0 px-2" style="font-size:0.72rem;" data-q="Internships">Internships</button>
                <button type="button" class="btn btn-sm btn-outline-danger rounded-pill py-0 px-2" style="font-size:0.72rem;" data-q="Events">Events</button>
                <button type="button" class="btn btn-sm btn-outline-danger rounded-pill py-0 px-2" style="font-size:0.72rem;" data-q="Branches">Branches</button>
                <button type="button" class="btn btn-sm btn-outline-danger rounded-pill py-0 px-2" style="font-size:0.72rem;" data-q="Founder">Founder</button>
                <button type="button" class="btn btn-sm btn-outline-danger rounded-pill py-0 px-2" style="font-size:0.72rem;" data-q="Contact">Contact</button>
            </div>

            <form id="nlChatForm" class="card-footer bg-white border-top-0 p-2 d-flex align-items-center gap-2">
                <input id="nlChatInput" type="text" class="form-control form-control-sm rounded-pill bg-light px-3 py-2 shadow-none" placeholder="Ask about NetLeap..." autocomplete="off" required>
                <button type="submit" id="nlSendBtn" class="btn btn-danger btn-sm rounded-circle flex-shrink-0 d-inline-flex align-items-center justify-content-center shadow-sm" style="width:36px;height:36px;" aria-label="Send">
                    <i class="fa-solid fa-paper-plane small"></i>
                </button>
            </form>
        </div>

        <button type="button" id="nlChatToggle"
            class="btn btn-danger rounded-circle shadow-lg position-fixed d-inline-flex align-items-center justify-content-center"
            style="bottom: 18px; right: 18px; width: 56px; height: 56px; z-index: 1080;"
            aria-label="Open NetLeap Assistant">
            <i class="fa-solid fa-headset fs-4"></i>
            <span class="position-absolute top-0 end-0 p-1 bg-success border border-2 border-white rounded-circle"></span>
        </button>
    `;
    document.body.appendChild(wrapper);

    const chatBox = document.getElementById('nlChatBox');
    const chatToggle = document.getElementById('nlChatToggle');
    const chatClose = document.getElementById('nlChatClose');
    const chatClear = document.getElementById('nlChatClear');
    const chatRefresh = document.getElementById('nlChatRefresh');
    const chatForm = document.getElementById('nlChatForm');
    const chatInput = document.getElementById('nlChatInput');
    const sendBtn = document.getElementById('nlSendBtn');
    const messages = document.getElementById('nlChatMessages');
    const chatMode = document.getElementById('nlChatMode');
    const chatHistory = [];

    function addBubble(html, isUser) {
        const wrap = document.createElement('div');
        wrap.className = `d-flex flex-column ${isUser ? 'align-items-end' : 'align-items-start'}`;

        const bubble = document.createElement('div');
        bubble.className = isUser
            ? 'bg-danger text-white rounded-4 rounded-bottom-end-0 px-3 py-2 small shadow-sm'
            : 'bg-white border rounded-4 rounded-bottom-start-0 px-3 py-2 shadow-sm text-dark';
        bubble.style.maxWidth = '88%';
        bubble.innerHTML = html;

        const time = document.createElement('small');
        time.className = 'text-muted px-1 mt-1';
        time.style.fontSize = '0.65rem';
        time.textContent = timeNow();

        wrap.append(bubble, time);
        messages.appendChild(wrap);
        messages.scrollTop = messages.scrollHeight;
        return { wrap, bubble };
    }

    async function sendMessage(text) {
        const msg = text.trim();
        if (!msg || sendBtn.disabled) return;
        addBubble(escapeHtml(msg), true);
        chatInput.value = '';
        sendBtn.disabled = true;

        const typing = addBubble(
            '<span class="spinner-grow spinner-grow-sm text-danger me-1" style="width:7px;height:7px;"></span>' +
            '<span class="spinner-grow spinner-grow-sm text-danger me-1 opacity-75" style="width:7px;height:7px;"></span>' +
            '<span class="spinner-grow spinner-grow-sm text-danger opacity-50" style="width:7px;height:7px;"></span>',
            false
        );

        try {
            const res = await fetch(CHAT_API, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: msg, history: chatHistory })
            });
            const data = await res.json();
            const replyText = data.reply || 'Sorry, no response.';
            typing.bubble.innerHTML = formatReply(replyText);

            chatHistory.push({ role: 'user', text: msg });
            chatHistory.push({ role: 'model', text: replyText });
            if (chatHistory.length > 8) chatHistory.splice(0, 2);

            if (chatMode) {
                chatMode.textContent = data.mode === 'ai'
                    ? `Live AI · ${data.pagesSynced || 0} pages synced`
                    : 'Online · Ready to help';
            }
        } catch (err) {
            typing.bubble.innerHTML = formatReply('Unable to connect to the NetLeap bot server. Make sure Node.js server is running (`npm.cmd start`).');
        } finally {
            sendBtn.disabled = false;
            messages.scrollTop = messages.scrollHeight;
            chatInput.focus();
        }
    }

    chatToggle.addEventListener('click', () => {
        const isHidden = chatBox.classList.toggle('d-none');
        chatBox.classList.toggle('d-flex', !isHidden);
        if (!isHidden) {
            chatBox.style.flexDirection = 'column';
            chatInput.focus();
            messages.scrollTop = messages.scrollHeight;
        }
    });

    chatClose.addEventListener('click', () => {
        chatBox.classList.add('d-none');
        chatBox.classList.remove('d-flex');
    });

    chatClear.addEventListener('click', () => {
        chatHistory.length = 0;
        messages.innerHTML = welcomeHTML();
    });

    chatRefresh.addEventListener('click', async () => {
        const icon = chatRefresh.querySelector('i');
        icon.classList.add('fa-spin');
        try {
            const res = await fetch(CHAT_API + '/refresh', { method: 'POST' });
            const data = await res.json();
            addBubble(formatReply(data.message || 'Live website refreshed!'), false);
        } catch (err) {
            addBubble(formatReply('Could not refresh live website right now.'), false);
        } finally {
            icon.classList.remove('fa-spin');
        }
    });

    chatForm.addEventListener('submit', (e) => {
        e.preventDefault();
        sendMessage(chatInput.value);
    });

    document.querySelectorAll('#nlChatChips button').forEach((btn) => {
        btn.addEventListener('click', () => sendMessage(btn.dataset.q));
    });

    /* Global medium-speed fade-in for all content & cards across every page */
    (function initGlobalFadeIn() {
        const SELECTOR = 'main section .container > :not(.row), main section .row > *, footer .row > *';
        const observer = 'IntersectionObserver' in window
            ? new IntersectionObserver((entries) => {
                entries.forEach((entry) => {
                    if (!entry.isIntersecting) return;
                    const el = entry.target;
                    el.classList.add('nl-fade-visible');
                    observer.unobserve(el);
                    setTimeout(() => {
                        el.classList.remove('nl-fade-in', 'nl-fade-visible');
                        el.style.transitionDelay = '';
                    }, 1700);
                });
            }, { threshold: 0.05, rootMargin: '0px 0px -20px 0px' })
            : null;

        function registerElements(root) {
            const list = root.querySelectorAll ? root.querySelectorAll(SELECTOR) : [];
            list.forEach((el, idx) => {
                if (
                    el.dataset.nlFadeBound ||
                    el.classList.contains('nl-reveal') ||
                    el.parentElement?.closest('.nl-fade-in, .nl-reveal') ||
                    el.closest('.modal, .navbar, #nlChatBox, .marquee-wrap, .ticker-wrap, .accordion-collapse, .tab-pane:not(.active)') ||
                    el.classList.contains('d-none')
                ) return;
                el.dataset.nlFadeBound = '1';
                el.classList.add('nl-fade-in');
                const delay = (idx % 4) * 0.12;
                if (delay > 0) el.style.transitionDelay = delay + 's';

                if (observer) {
                    observer.observe(el);
                } else {
                    el.classList.add('nl-fade-visible');
                }
            });
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => registerElements(document));
        } else {
            registerElements(document);
        }

        // Also animate dynamically loaded MongoDB cards (courses, events, gallery)
        const mainEl = document.querySelector('main');
        if (mainEl && 'MutationObserver' in window) {
            let timer;
            new MutationObserver(() => {
                clearTimeout(timer);
                timer = setTimeout(() => registerElements(mainEl), 80);
            }).observe(mainEl, { childList: true, subtree: true });
        }
    })();

    /* Unified Auto-Role Login & Student Register Modal (no manual role dropdown!) */
    (function initUnifiedLogin() {
        const API_ROOT =
            window.location.protocol === 'file:' || (window.location.port && window.location.port !== '5000')
                ? 'http://localhost:5000/api'
                : '/api';
        const ADMIN_TOKEN_KEY = 'netleap_admin_token';
        const USER_SESSION_KEY = 'nl_student_user';

        const modalHost = document.createElement('div');
        modalHost.innerHTML = `
            <div class="modal fade" id="nlLoginModal" tabindex="-1" aria-labelledby="nlLoginModalTitle" aria-hidden="true">
                <div class="modal-dialog modal-dialog-centered" style="max-width: 440px;">
                    <div class="modal-content border-0 rounded-4 shadow-lg overflow-hidden">
                        <div class="modal-header bg-danger text-white border-0 py-3 px-4">
                            <div>
                                <h5 class="modal-title fw-bold mb-0" id="nlLoginModalTitle">
                                    <i class="fa-solid fa-right-to-bracket me-2"></i>Netleap Account
                                </h5>
                                <small class="opacity-75" id="nlModalSubtitle">Sign in or register to continue</small>
                            </div>
                            <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close"></button>
                        </div>

                        <div class="modal-body p-4 bg-white">
                            <!-- Logged-in Student Summary -->
                            <div id="nlStudentActiveBox" class="d-none text-center py-2">
                                <div class="d-inline-flex align-items-center justify-content-center rounded-circle bg-danger-subtle text-danger border border-danger-subtle mb-3" style="width:60px;height:60px;">
                                    <i class="fa-solid fa-user-graduate fs-4"></i>
                                </div>
                                <h6 class="fw-bold mb-1" id="nlStudentWelcomeName">Welcome!</h6>
                                <p class="small text-secondary mb-3" id="nlStudentWelcomeEmail"></p>
                                <div class="d-flex justify-content-center gap-2">
                                    <a href="Courses.html" class="btn btn-danger btn-sm rounded-pill px-3 fw-semibold">Explore Courses</a>
                                    <button type="button" id="nlStudentLogoutBtn" class="btn btn-outline-secondary btn-sm rounded-pill px-3 fw-semibold">Logout</button>
                                </div>
                            </div>

                            <!-- Auth Tabs (Login / Register — Role Detected Automatically) -->
                            <div id="nlLoginFormsWrap">
                                <div class="d-flex gap-2 bg-light p-1 rounded-pill border mb-3" role="tablist">
                                    <button type="button" id="nlTabLogin" class="btn btn-sm btn-danger rounded-pill fw-semibold flex-fill">Login</button>
                                    <button type="button" id="nlTabRegister" class="btn btn-sm text-dark rounded-pill fw-semibold flex-fill">Register</button>
                                </div>

                                <div id="nlLoginAlert" class="alert alert-danger small rounded-3 py-2 d-none" role="alert"></div>

                                <!-- Unified Login Form (Auto detects Student or Admin) -->
                                <form id="nlAutoLoginForm" autocomplete="off" novalidate>
                                    <div class="mb-3">
                                        <label for="nlLoginId" class="form-label small fw-semibold">Email or Username</label>
                                        <div class="input-group">
                                            <span class="input-group-text bg-light"><i class="fa-solid fa-user text-danger"></i></span>
                                            <input type="text" id="nlLoginId" name="nl_login_identifier" class="form-control" autocomplete="off" readonly onfocus="this.removeAttribute('readonly');" placeholder="Enter your email or username" required>
                                        </div>
                                    </div>
                                    <div class="mb-3">
                                        <label for="nlLoginPass" class="form-label small fw-semibold">Password</label>
                                        <div class="input-group">
                                            <span class="input-group-text bg-light"><i class="fa-solid fa-lock text-danger"></i></span>
                                            <input type="password" id="nlLoginPass" name="nl_login_secret" class="form-control" autocomplete="new-password" readonly onfocus="this.removeAttribute('readonly');" placeholder="Enter your password" required>
                                            <button type="button" id="nlToggleLoginPass" class="btn btn-outline-secondary" aria-label="Show password">
                                                <i class="fa-regular fa-eye"></i>
                                            </button>
                                        </div>
                                    </div>
                                    <button type="submit" id="nlLoginSubmitBtn" class="btn btn-danger w-100 rounded-pill fw-semibold py-2">
                                        <i class="fa-solid fa-right-to-bracket me-2"></i>Login
                                    </button>
                                    <div class="text-center mt-3 small text-secondary">
                                        New student?
                                        <button type="button" id="nlGoRegisterLink" class="btn btn-link btn-sm text-danger fw-semibold text-decoration-none p-0">Register here</button>
                                    </div>
                                    <button type="button" class="btn btn-link btn-sm text-secondary text-decoration-none w-100 mt-1" data-bs-dismiss="modal">
                                        Skip for now &amp; browse website
                                    </button>
                                </form>

                                <!-- Student Registration Form (Saved in MongoDB) -->
                                <form id="nlRegisterForm" class="d-none" novalidate>
                                    <div class="mb-2">
                                        <label for="nlRegName" class="form-label small fw-semibold">Full Name <span class="text-danger">*</span></label>
                                        <input type="text" id="nlRegName" class="form-control rounded-3" placeholder="Enter your full name" required>
                                    </div>
                                    <div class="mb-2">
                                        <label for="nlRegEmail" class="form-label small fw-semibold">Email Address <span class="text-danger">*</span></label>
                                        <input type="email" id="nlRegEmail" class="form-control rounded-3" placeholder="you@example.com" required>
                                    </div>
                                    <div class="mb-2">
                                        <label for="nlRegPhone" class="form-label small fw-semibold">Mobile Number (Optional)</label>
                                        <input type="tel" id="nlRegPhone" class="form-control rounded-3" placeholder="10-digit mobile (starts with 6–9)" maxlength="10" inputmode="numeric">
                                    </div>
                                    <div class="mb-3">
                                        <label for="nlRegPass" class="form-label small fw-semibold">Create Password <span class="text-danger">*</span></label>
                                        <div class="input-group">
                                            <input type="password" id="nlRegPass" class="form-control" autocomplete="new-password" placeholder="Min 8 chars (A-Z, a-z, 0-9, @#$)" required>
                                            <button type="button" id="nlToggleRegPass" class="btn btn-outline-secondary" aria-label="Show password">
                                                <i class="fa-regular fa-eye"></i>
                                            </button>
                                        </div>
                                        <div class="form-text" style="font-size:0.7rem;">Use 8+ characters with uppercase, lowercase, number &amp; special symbol.</div>
                                    </div>
                                    <button type="submit" id="nlRegSubmitBtn" class="btn btn-danger w-100 rounded-pill fw-semibold py-2">
                                        <i class="fa-solid fa-user-plus me-2"></i>Create Student Account
                                    </button>
                                    <div class="text-center mt-3 small text-secondary">
                                        Already have an account?
                                        <button type="button" id="nlGoLoginLink" class="btn btn-link btn-sm text-danger fw-semibold text-decoration-none p-0">Login here</button>
                                    </div>
                                </form>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modalHost);

        const tabLogin = document.getElementById('nlTabLogin');
        const tabRegister = document.getElementById('nlTabRegister');
        const loginForm = document.getElementById('nlAutoLoginForm');
        const regForm = document.getElementById('nlRegisterForm');
        const alertBox = document.getElementById('nlLoginAlert');
        const activeBox = document.getElementById('nlStudentActiveBox');
        const formsWrap = document.getElementById('nlLoginFormsWrap');
        const subtitle = document.getElementById('nlModalSubtitle');

        const loginPass = document.getElementById('nlLoginPass');
        const toggleLoginPass = document.getElementById('nlToggleLoginPass');
        const loginSubmitBtn = document.getElementById('nlLoginSubmitBtn');

        const regPass = document.getElementById('nlRegPass');
        const toggleRegPass = document.getElementById('nlToggleRegPass');
        const regSubmitBtn = document.getElementById('nlRegSubmitBtn');

        function setAlert(msg, type = 'danger') {
            if (!msg) {
                alertBox.classList.add('d-none');
                alertBox.textContent = '';
                return;
            }
            alertBox.className = `alert alert-${type} small rounded-3 py-2`;
            alertBox.textContent = msg;
        }

        function switchMode(mode) {
            setAlert('');
            const isReg = mode === 'register';
            loginForm.classList.toggle('d-none', isReg);
            regForm.classList.toggle('d-none', !isReg);
            tabLogin.classList.toggle('btn-danger', !isReg);
            tabLogin.classList.toggle('text-dark', isReg);
            tabRegister.classList.toggle('btn-danger', isReg);
            tabRegister.classList.toggle('text-dark', !isReg);
            subtitle.textContent = isReg
                ? 'Register as a new student'
                : 'Sign in — your role is detected automatically';
        }

        function getStudent() {
            try {
                const raw = sessionStorage.getItem(USER_SESSION_KEY);
                return raw ? JSON.parse(raw) : null;
            } catch (_) {
                return null;
            }
        }

        function syncNavbarButton() {
            const student = getStudent();
            document.querySelectorAll('.nl-login-trigger').forEach((btn) => {
                if (student && student.name) {
                    const first = escapeHtml(String(student.name).trim().split(/\s+/)[0]);
                    btn.innerHTML = `<i class="fa-solid fa-user-graduate me-1 small"></i> Hi, ${first}`;
                } else {
                    btn.innerHTML = '<i class="fa-solid fa-right-to-bracket me-1 small"></i> Login';
                }
            });
        }

        function clearLoginFields() {
            const idEl = document.getElementById('nlLoginId');
            idEl.value = '';
            loginPass.value = '';
            idEl.setAttribute('readonly', 'readonly');
            loginPass.setAttribute('readonly', 'readonly');
            loginPass.type = 'password';
            toggleLoginPass.innerHTML = '<i class="fa-regular fa-eye"></i>';
        }

        function syncModalState() {
            const student = getStudent();
            setAlert('');
            clearLoginFields();
            if (student) {
                formsWrap.classList.add('d-none');
                activeBox.classList.remove('d-none');
                subtitle.textContent = 'Signed in as Student';
                document.getElementById('nlStudentWelcomeName').textContent = `Welcome, ${student.name}!`;
                document.getElementById('nlStudentWelcomeEmail').textContent = student.email || '';
            } else {
                activeBox.classList.add('d-none');
                formsWrap.classList.remove('d-none');
                switchMode('login');
                setTimeout(clearLoginFields, 60);
            }
        }

        document.getElementById('nlLoginModal').addEventListener('show.bs.modal', syncModalState);
        document.getElementById('nlLoginModal').addEventListener('hidden.bs.modal', clearLoginFields);
        tabLogin.addEventListener('click', () => switchMode('login'));
        tabRegister.addEventListener('click', () => switchMode('register'));
        document.getElementById('nlGoRegisterLink').addEventListener('click', () => switchMode('register'));
        document.getElementById('nlGoLoginLink').addEventListener('click', () => switchMode('login'));

        function bindEye(btn, input) {
            btn.addEventListener('click', () => {
                const isPw = input.type === 'password';
                input.type = isPw ? 'text' : 'password';
                btn.innerHTML = isPw ? '<i class="fa-regular fa-eye-slash"></i>' : '<i class="fa-regular fa-eye"></i>';
            });
        }
        bindEye(toggleLoginPass, loginPass);
        bindEye(toggleRegPass, regPass);

        // Unified auto-role login
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            setAlert('');
            const loginId = document.getElementById('nlLoginId').value.trim();
            const password = loginPass.value;
            if (!loginId || !password) {
                setAlert('Please enter your email/username and password.');
                return;
            }
            loginSubmitBtn.disabled = true;
            loginSubmitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Signing in...';
            try {
                const res = await fetch(API_ROOT + '/auth/unified-login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ loginId, password })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) {
                    throw new Error(data.error || 'Invalid email/username or password.');
                }

                if (data.role === 'admin') {
                    if (data.token) {
                        try { localStorage.setItem(ADMIN_TOKEN_KEY, data.token); } catch (_) {}
                    }
                    window.location.href = 'admin.html';
                    return;
                }

                // Automatically logged in as Student
                try { sessionStorage.setItem(USER_SESSION_KEY, JSON.stringify(data.user)); } catch (_) {}
                loginForm.reset();
                syncNavbarButton();
                bootstrap.Modal.getOrCreateInstance(document.getElementById('nlLoginModal')).hide();
            } catch (err) {
                setAlert(err.message || 'Sign in failed. Please check your credentials.');
            } finally {
                loginSubmitBtn.disabled = false;
                loginSubmitBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket me-2"></i>Login';
            }
        });

        // Digits only while typing mobile number
        const regPhoneInput = document.getElementById('nlRegPhone');
        regPhoneInput.addEventListener('input', () => {
            regPhoneInput.value = regPhoneInput.value.replace(/\D/g, '').slice(0, 10);
        });

        // Student registration saved in MongoDB (with strict Mobile, Email & Password validation)
        regForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            setAlert('');
            const name = document.getElementById('nlRegName').value.trim();
            const email = document.getElementById('nlRegEmail').value.trim().toLowerCase();
            const phone = regPhoneInput.value.trim();
            const password = regPass.value;

            const emailRe = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
            const phoneRe = /^[6-9]\d{9}$/;
            const strongPassRe = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

            if (!name || name.length < 2) {
                setAlert('Please enter your valid full name (at least 2 characters).');
                return;
            }
            if (!emailRe.test(email)) {
                setAlert('Please enter a valid email address (e.g. name@gmail.com).');
                return;
            }
            if (phone && !phoneRe.test(phone)) {
                setAlert('Please enter a valid 10-digit mobile number starting with 6, 7, 8, or 9.');
                return;
            }
            if (!strongPassRe.test(password)) {
                setAlert('Password must be 8+ characters with at least 1 uppercase, 1 lowercase, 1 number & 1 special character.');
                return;
            }

            regSubmitBtn.disabled = true;
            regSubmitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Registering...';
            try {
                const res = await fetch(API_ROOT + '/students/register', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ name, email, phone, password })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) {
                    throw new Error(data.error || 'Registration failed.');
                }

                try { sessionStorage.setItem(USER_SESSION_KEY, JSON.stringify(data.user)); } catch (_) {}
                regForm.reset();
                syncNavbarButton();
                bootstrap.Modal.getOrCreateInstance(document.getElementById('nlLoginModal')).hide();
            } catch (err) {
                setAlert(err.message || 'Could not register right now.');
            } finally {
                regSubmitBtn.disabled = false;
                regSubmitBtn.innerHTML = '<i class="fa-solid fa-user-plus me-2"></i>Create Student Account';
            }
        });

        document.getElementById('nlStudentLogoutBtn').addEventListener('click', () => {
            try { sessionStorage.removeItem(USER_SESSION_KEY); } catch (_) {}
            syncNavbarButton();
            syncModalState();
        });

        syncNavbarButton();
    })();
})();
