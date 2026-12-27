// authUI.js — progressive enhancement & client-side security guards for the
// upgraded FOLIO Login / Register / Email OTP verification widget.
// Works identically in both the 3D Living Bookshelf right page and the static
// parchment fallback card. Never puts user-controlled data into innerHTML.

const DANGEROUS_RE = /([<>]|javascript:|vbscript:|data:\s*text\/html|on\w+\s*=|<\s*\/?\s*script|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f])/i;
const USERNAME_ALLOWED_RE = /[^A-Za-z0-9._-]/g;

export function bindAuthWidget(root, hooks = {}) {
  if (!root || root.dataset.authBound === '1') return;
  root.dataset.authBound = '1';

  const flashRegion = root.querySelector('.flash-region');
  const tabsBar = root.querySelector('.auth-tabs');
  const tabBtns = Array.from(root.querySelectorAll('[data-auth-tab]'));
  const views = {
    login: root.querySelector('[data-auth-view="login"]'),
    register: root.querySelector('[data-auth-view="register"]'),
    otp: root.querySelector('[data-auth-view="otp"]'),
  };

  const loginForm = root.querySelector('form.login-form');
  const registerForm = root.querySelector('form.register-form');
  const otpForm = root.querySelector('form.otp-form');
  const resendBtn = root.querySelector('#otp-resend-btn');
  const cancelBtn = root.querySelector('#otp-cancel-btn');
  const otpMaskedEl = root.querySelector('#otp-masked-email');
  const otpTimerEl = root.querySelector('#otp-countdown');
  const otpHiddenInput = root.querySelector('#otp-hidden-value');
  const otpBoxes = Array.from(root.querySelectorAll('.otp-digit'));
  const guardNotice = root.querySelector('.security-guard-note');

  let submitting = false;
  let resendTimerId = null;
  let expiryTimerId = null;
  let guardTimerId = null;

  function showMessage(text, kind = 'error', shake = false) {
    if (!flashRegion) return;
    flashRegion.innerHTML = '';
    if (!text) return;
    const div = document.createElement('div');
    div.className = `flash-message ${kind}`;
    div.textContent = text;
    flashRegion.appendChild(div);
    if (shake) {
      flashRegion.classList.remove('shake');
      void flashRegion.offsetWidth;
      flashRegion.classList.add('shake');
    }
  }

  function showGuardWarning(msg) {
    if (!guardNotice) return;
    guardNotice.textContent = msg;
    guardNotice.hidden = false;
    clearTimeout(guardTimerId);
    guardTimerId = setTimeout(() => {
      guardNotice.hidden = true;
    }, 3200);
  }

  function switchView(name) {
    Object.entries(views).forEach(([k, el]) => {
      if (el) el.hidden = k !== name;
    });
    if (tabsBar) {
      tabsBar.hidden = name === 'otp';
    }
    tabBtns.forEach((btn) => {
      const active = btn.dataset.authTab === name;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    root.dataset.activeView = name;

    // Move focus sensibly
    if (name === 'otp' && otpBoxes[0]) {
      setTimeout(() => otpBoxes[0].focus(), 60);
    } else if (name === 'register') {
      const fn = registerForm && registerForm.querySelector('[name="name"]');
      if (fn) setTimeout(() => fn.focus(), 60);
    } else if (name === 'login') {
      const u = loginForm && loginForm.querySelector('[name="username"]');
      if (u) setTimeout(() => u.focus(), 60);
    }
  }

  // Tab buttons
  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      showMessage('');
      switchView(btn.dataset.authTab);
    });
  });

  // Update CSRF token across all forms if server rotates it
  function getCsrf() {
    const inp = root.querySelector('input[name="csrf_token"]');
    return inp ? inp.value : '';
  }

  // ---- Password Show/Hide toggles ----
  root.querySelectorAll('[data-toggle-password]').forEach((toggle) => {
    const target = root.querySelector(toggle.dataset.togglePassword);
    if (!target) return;
    toggle.addEventListener('click', () => {
      const showing = target.type === 'password';
      target.type = showing ? 'text' : 'password';
      toggle.textContent = showing ? 'Hide' : 'Show';
      toggle.setAttribute('aria-label', showing ? 'Hide password' : 'Show password');
    });
  });

  // ---- Anti-Script / Paste Security Guards ----
  function guardTextInput(input, { strictUsername = false, label = 'this field' } = {}) {
    if (!input) return;

    input.addEventListener('paste', (e) => {
      const pasted = (e.clipboardData || window.clipboardData)?.getData('text') || '';
      if (DANGEROUS_RE.test(pasted)) {
        e.preventDefault();
        showGuardWarning(`Blocked unsafe script or HTML characters pasted into ${label}.`);
        return;
      }
      if (strictUsername && USERNAME_ALLOWED_RE.test(pasted)) {
        e.preventDefault();
        const cleaned = pasted.replace(USERNAME_ALLOWED_RE, '').slice(0, 32);
        const start = input.selectionStart || 0;
        const end = input.selectionEnd || 0;
        input.value = input.value.slice(0, start) + cleaned + input.value.slice(end);
        showGuardWarning('Only letters, numbers, dots, underscores, and hyphens are allowed in username.');
      }
    });

    input.addEventListener('input', () => {
      if (DANGEROUS_RE.test(input.value)) {
        input.value = input.value.replace(/[<>]/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
        showGuardWarning(`HTML/script characters are blocked in ${label}.`);
      }
      if (strictUsername) {
        const cleaned = input.value.replace(USERNAME_ALLOWED_RE, '');
        if (cleaned !== input.value) {
          input.value = cleaned;
          showGuardWarning('Username allows letters, numbers, . _ - only.');
        }
      }
    });
  }

  guardTextInput(loginForm?.querySelector('[name="username"]'), { label: 'username/email' });
  guardTextInput(registerForm?.querySelector('[name="name"]'), { label: 'full name' });
  guardTextInput(registerForm?.querySelector('[name="username"]'), { strictUsername: true, label: 'username' });
  guardTextInput(registerForm?.querySelector('[name="email"]'), { label: 'email' });

  // Password boxes: preserve legitimate symbols (!@#$%^&*) while blocking null/control bytes
  root.querySelectorAll('input[type="password"]').forEach((pwInput) => {
    pwInput.addEventListener('paste', (e) => {
      const pasted = (e.clipboardData || window.clipboardData)?.getData('text') || '';
      if (/[\x00-\x1f\x7f]/.test(pasted)) {
        e.preventDefault();
        showGuardWarning('Blocked invalid control characters in password field.');
      }
    });
  });

  // ---- Live Password Strength Meter ----
  const regPw = registerForm?.querySelector('#reg-password');
  const strengthFill = root.querySelector('#pw-strength-fill');
  const strengthLabel = root.querySelector('#pw-strength-label');
  const ruleLen = root.querySelector('#rule-len');
  const ruleMix = root.querySelector('#rule-mix');

  function updateStrength() {
    if (!regPw || !strengthFill || !strengthLabel) return;
    const v = regPw.value || '';
    const hasLen = v.length >= 8;
    const hasLetter = /[A-Za-z]/.test(v);
    const hasNum = /[0-9]/.test(v);
    const hasSymbol = /[^A-Za-z0-9]/.test(v);
    const hasUpper = /[A-Z]/.test(v);

    if (ruleLen) ruleLen.classList.toggle('met', hasLen);
    if (ruleMix) ruleMix.classList.toggle('met', hasLetter && hasNum);

    let score = 0;
    if (hasLen) score++;
    if (hasLetter && hasNum) score++;
    if (hasUpper && v.length >= 10) score++;
    if (hasSymbol) score++;

    const pct = v.length === 0 ? 0 : Math.min(100, score * 25);
    const labels = ['Empty', 'Weak', 'Fair', 'Good', 'Strong'];
    const classes = ['', 'weak', 'fair', 'good', 'strong'];
    strengthFill.style.width = `${pct}%`;
    strengthFill.className = `pw-strength-fill ${v.length === 0 ? '' : classes[score] || 'weak'}`;
    strengthLabel.textContent = v.length === 0 ? '' : labels[score] || 'Weak';
  }
  regPw?.addEventListener('input', updateStrength);

  // ---- 6-Digit OTP Input UX ----
  function syncOtpHidden() {
    if (otpHiddenInput) {
      otpHiddenInput.value = otpBoxes.map((b) => b.value.replace(/\D/g, '')).join('').slice(0, 6);
    }
  }

  otpBoxes.forEach((box, idx) => {
    box.addEventListener('input', () => {
      const digit = box.value.replace(/\D/g, '').slice(-1);
      box.value = digit;
      syncOtpHidden();
      if (digit && otpBoxes[idx + 1]) {
        otpBoxes[idx + 1].focus();
      }
    });

    box.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !box.value && otpBoxes[idx - 1]) {
        otpBoxes[idx - 1].focus();
      }
    });

    box.addEventListener('paste', (e) => {
      e.preventDefault();
      const raw = (e.clipboardData || window.clipboardData)?.getData('text') || '';
      const digits = raw.replace(/\D/g, '').slice(0, 6);
      if (!digits) {
        showGuardWarning('Verification code accepts digits (0–9) only.');
        return;
      }
      for (let i = 0; i < otpBoxes.length; i++) {
        otpBoxes[i].value = digits[i] || '';
      }
      syncOtpHidden();
      const focusIdx = Math.min(digits.length, otpBoxes.length - 1);
      otpBoxes[focusIdx]?.focus();
    });
  });

  function clearOtpBoxes() {
    otpBoxes.forEach((b) => { b.value = ''; });
    syncOtpHidden();
  }

  function startOtpTimers(expiresIn = 300, resendIn = 45) {
    clearInterval(resendTimerId);
    clearInterval(expiryTimerId);

    let rLeft = Math.max(0, Number(resendIn) || 0);
    if (resendBtn) {
      const tickResend = () => {
        if (rLeft > 0) {
          resendBtn.disabled = true;
          resendBtn.textContent = `Resend (${rLeft}s)`;
          rLeft--;
        } else {
          resendBtn.disabled = false;
          resendBtn.textContent = 'Resend code';
          clearInterval(resendTimerId);
        }
      };
      tickResend();
      resendTimerId = setInterval(tickResend, 1000);
    }

    let eLeft = Math.max(0, Number(expiresIn) || 0);
    if (otpTimerEl) {
      const tickExpiry = () => {
        const m = Math.floor(eLeft / 60);
        const s = String(eLeft % 60).padStart(2, '0');
        otpTimerEl.textContent = eLeft > 0 ? `${m}:${s}` : 'Expired';
        if (eLeft <= 0) clearInterval(expiryTimerId);
        eLeft--;
      };
      tickExpiry();
      expiryTimerId = setInterval(tickExpiry, 1000);
    }
  }

  function enterOtpStep(data) {
    if (otpMaskedEl && data.masked_email) {
      otpMaskedEl.textContent = data.masked_email;
    }
    clearOtpBoxes();
    switchView('otp');
    startOtpTimers(data.expires_in || 300, data.resend_in || 45);
    showMessage(data.message || 'Enter the 6-digit verification code.', 'success');
  }

  // If server rendered page straight into OTP view, start live countdowns
  if (root.dataset.initialTab === 'otp') {
    startOtpTimers(
      Number(root.dataset.otpExpires || 300),
      Number(root.dataset.otpResend || 45),
    );
  }

  // ---- Generic JSON Form Submit Helper ----
  async function submitJson(url, bodyObj, btnEl, busyText) {
    if (submitting) return;
    submitting = true;
    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = busyText;
    }

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        credentials: 'same-origin',
        body: JSON.stringify(bodyObj),
      });
      let data = {};
      try { data = await res.json(); } catch (_) { /* non-JSON fallback */ }

      submitting = false;
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origText;
      }
      return { res, data };
    } catch {
      submitting = false;
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origText;
      }
      showMessage('Network error. Please try again.', 'error', true);
      return null;
    }
  }

  // ---- Login Submit ----
  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const u = loginForm.querySelector('[name="username"]');
    const p = loginForm.querySelector('[name="password"]');
    const useOtp = loginForm.querySelector('[name="use_otp"]');
    const btn = loginForm.querySelector('button[type="submit"]');

    const result = await submitJson(
      loginForm.action,
      {
        csrf_token: getCsrf(),
        username: (u?.value || '').trim(),
        password: p?.value || '',
        use_otp: !!(useOtp && useOtp.checked),
      },
      btn,
      'Signing in…',
    );
    if (!result) return;
    const { res, data } = result;

    if (res.ok && data.ok) {
      if (data.step === 'otp') {
        enterOtpStep(data);
        return;
      }
      if (hooks.onLoginSuccess) hooks.onLoginSuccess(data.redirect || '/');
      else window.location.href = data.redirect || '/';
      return;
    }

    if (res.status === 401 && p) {
      p.value = '';
      u?.focus();
    }
    showMessage(data.error || 'Invalid username or password.', 'error', true);
  });

  // ---- Register Submit ----
  registerForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = registerForm.querySelector('[name="name"]');
    const username = registerForm.querySelector('[name="username"]');
    const email = registerForm.querySelector('[name="email"]');
    const password = registerForm.querySelector('[name="password"]');
    const confirm = registerForm.querySelector('[name="confirm_password"]');
    const roleEl = registerForm.querySelector('input[name="role"]:checked');
    const btn = registerForm.querySelector('button[type="submit"]');

    if ((password?.value || '') !== (confirm?.value || '')) {
      showMessage('Passwords do not match.', 'error', true);
      confirm?.focus();
      return;
    }

    const result = await submitJson(
      registerForm.action,
      {
        csrf_token: getCsrf(),
        name: (name?.value || '').trim(),
        username: (username?.value || '').trim(),
        email: (email?.value || '').trim(),
        role: roleEl ? roleEl.value : 'student',
        password: password?.value || '',
        confirm_password: confirm?.value || '',
      },
      btn,
      'Sending OTP…',
    );
    if (!result) return;
    const { res, data } = result;

    if (res.ok && data.ok && data.step === 'otp') {
      // Clear password fields from DOM memory right away after submission
      if (password) password.value = '';
      if (confirm) confirm.value = '';
      updateStrength();
      enterOtpStep(data);
      return;
    }
    showMessage(data.error || 'Could not start registration. Please check your details.', 'error', true);
  });

  // ---- OTP Verify Submit ----
  otpForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    syncOtpHidden();
    const otp = otpHiddenInput ? otpHiddenInput.value : '';
    if (!/^\d{6}$/.test(otp)) {
      showMessage('Please enter the complete 6-digit code.', 'error', true);
      return;
    }
    const btn = otpForm.querySelector('button[type="submit"]');
    const result = await submitJson(
      otpForm.action,
      { csrf_token: getCsrf(), otp },
      btn,
      'Verifying…',
    );
    if (!result) return;
    const { res, data } = result;

    if (res.ok && data.ok) {
      clearInterval(resendTimerId);
      clearInterval(expiryTimerId);
      if (hooks.onLoginSuccess) hooks.onLoginSuccess(data.redirect || '/');
      else window.location.href = data.redirect || '/';
      return;
    }
    clearOtpBoxes();
    otpBoxes[0]?.focus();
    showMessage(data.error || 'Invalid verification code.', 'error', true);
  });

  // ---- Resend OTP ----
  resendBtn?.addEventListener('click', async () => {
    const result = await submitJson(
      resendBtn.dataset.url || '/resend-otp',
      { csrf_token: getCsrf() },
      resendBtn,
      'Sending…',
    );
    if (!result) return;
    const { res, data } = result;
    if (res.ok && data.ok) {
      startOtpTimers(data.expires_in || 300, data.resend_in || 45);
      showMessage(data.message || 'New code sent.', 'success');
    } else {
      if (data.resend_in) startOtpTimers(300, data.resend_in);
      showMessage(data.error || 'Could not resend code.', 'error', true);
    }
  });

  // ---- Cancel OTP ----
  cancelBtn?.addEventListener('click', async () => {
    clearInterval(resendTimerId);
    clearInterval(expiryTimerId);
    await submitJson(cancelBtn.dataset.url || '/cancel-otp', { csrf_token: getCsrf() }, null, '');
    clearOtpBoxes();
    showMessage('');
    switchView('login');
  });
}

// Auto-bind static fallback card on load (safe & idempotent; 3D panel binds same node lazily)
const widget = document.querySelector('.auth-widget');
if (widget && !document.documentElement.classList.contains('scene-active')) {
  bindAuthWidget(widget);
}
