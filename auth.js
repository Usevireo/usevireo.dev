/* Vireo sign-in / sign-up.
   Real authentication through Supabase Auth (Google, GitHub, email + password).
   Keys live in auth-config.js. See SETUP-LOGIN.md for the setup steps. */
(() => {
  const CFG = window.VIREO_AUTH || {};
  const configured = !!(CFG.supabaseUrl && CFG.supabaseAnonKey && !/YOUR_/.test(CFG.supabaseUrl + CFG.supabaseAnonKey));
  const NOT_CONFIGURED = 'Sign-in is not configured yet. Add your Supabase URL and anon key to auth-config.js.';

  const css = `
  .au-back{position:fixed;inset:0;z-index:200;background:rgba(14,13,22,.55);backdrop-filter:blur(3px);display:grid;place-items:center;opacity:0;visibility:hidden;transition:opacity .25s,visibility .25s}
  .au-back.open{opacity:1;visibility:visible}
  .au{width:min(420px,92vw);background:#f4f2ec;border:1.5px solid #1b1a22;box-shadow:6px 6px 0 rgba(0,0,0,.35);font-family:"Inter Tight",Arial,sans-serif;color:#1b1a22;transform:translateY(16px);transition:transform .3s cubic-bezier(.2,.8,.2,1)}
  .au-back.open .au{transform:none}
  .au-bar{background:#1b1a22;color:#f1efe8;font:17px "VT323",monospace;padding:3px 10px;display:flex;justify-content:space-between;align-items:center}
  .au-bar button{background:none;border:0;color:inherit;font:inherit;cursor:pointer;padding:0 2px}
  .au-in{padding:26px 26px 22px}
  .au h3{font-weight:500;font-size:28px;letter-spacing:-.03em;line-height:1.05}
  .au .sub{font-size:14px;opacity:.7;margin:6px 0 20px}
  .au-tabs{display:grid;grid-template-columns:1fr 1fr;border:1.5px solid #1b1a22;margin-bottom:20px}
  .au-tabs button{font:500 14px "Inter Tight",sans-serif;padding:8px;border:0;background:transparent;cursor:pointer;color:#1b1a22}
  .au-tabs button.on{background:#1b1a22;color:#f1efe8}
  .au-sso{display:grid;gap:8px}
  .au-sso button{display:flex;align-items:center;justify-content:center;gap:10px;font:500 14px "Inter Tight",sans-serif;padding:10px;border:1.5px solid #1b1a22;background:#fff;cursor:pointer;color:#1b1a22;transition:background .2s}
  .au-sso button:hover{background:#ffe2b3}
  .au-sso button[disabled]{cursor:wait;opacity:.75}
  .au-sso svg{width:16px;height:16px}
  .au-or{display:flex;align-items:center;gap:10px;font:11px "JetBrains Mono",monospace;text-transform:uppercase;opacity:.55;margin:18px 0}
  .au-or::before,.au-or::after{content:"";flex:1;border-top:1px solid currentColor}
  .au label{display:block;font:11px "JetBrains Mono",monospace;text-transform:uppercase;letter-spacing:.04em;margin:12px 0 5px}
  .au label span{float:right;text-transform:none;letter-spacing:0}
  .au label a{color:inherit;cursor:pointer;text-decoration:underline}
  .au input{width:100%;font:15px "Inter Tight",sans-serif;padding:10px 11px;border:1.5px solid #1b1a22;background:#fff;outline:none;color:#1b1a22}
  .au input:focus{box-shadow:3px 3px 0 #ffb547}
  .au input.bad{border-color:#d33b3b;box-shadow:3px 3px 0 rgba(211,59,59,.25)}
  .au .err{color:#c22d2d;font-size:12.5px;margin-top:5px}
  .au-alert{display:none;border:1.5px solid #c22d2d;background:#fde8e8;color:#8f1f1f;font-size:13.5px;line-height:1.45;padding:10px 12px;margin-bottom:14px}
  .au-alert.show{display:block}
  .au-alert.ok{border-color:#2f8f6a;background:#e7f6ee;color:#1d6b48}
  .au .meter{height:4px;background:#ddd;margin-top:6px;position:relative}
  .au .meter i{position:absolute;inset:0 auto 0 0;width:0;background:#d33b3b;transition:width .25s,background .25s}
  .au-submit{width:100%;margin-top:20px;font:500 15px "Inter Tight",sans-serif;padding:12px;border:0;background:#1b1a22;color:#fff;cursor:pointer;display:flex;justify-content:center;align-items:center;gap:10px;transition:background .2s}
  .au-submit:hover{background:#2f2d3a}
  .au-submit[disabled]{opacity:.7;cursor:wait}
  .au-spin{width:14px;height:14px;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;animation:auspin .7s linear infinite}
  @keyframes auspin{to{transform:rotate(360deg)}}
  .au-foot{font-size:12px;opacity:.65;margin-top:16px;line-height:1.45}
  .au-foot a{color:inherit}
  .au-user{position:relative;display:flex}
  [data-signin][hidden]{display:none!important}
  .au-user>button{font:500 15px "Inter Tight",sans-serif;background:#fff;border:0;padding:4px 10px 4px 5px;display:flex;align-items:center;gap:8px;cursor:pointer;color:#1b1a22;height:100%}
  .au-av{width:24px;height:24px;background:#ffb547 center/cover no-repeat;color:#1b1a22;display:grid;place-items:center;font:600 12px "Inter Tight",sans-serif;border:1.5px solid #1b1a22}
  .au-menu{position:absolute;right:0;top:calc(100% + 6px);width:260px;background:#f4f2ec;border:1.5px solid #1b1a22;box-shadow:4px 4px 0 rgba(0,0,0,.3);display:none;z-index:60;font-family:"Inter Tight",sans-serif}
  .au-menu.open{display:block}
  .au-menu .who{padding:12px 14px;border-bottom:1.5px solid #1b1a22;font-size:13px;line-height:1.4;word-break:break-all}
  .au-menu .who b{font-weight:500;font-size:15px;display:block;word-break:normal}
  .au-menu .who small{display:block;font:11px "JetBrains Mono",monospace;opacity:.6;margin-top:4px}
  .au-menu a,.au-menu button{display:block!important;width:100%;text-align:left;background:none!important;border:0;padding:9px 14px!important;font:14px "Inter Tight",sans-serif!important;color:#1b1a22!important;cursor:pointer;text-decoration:none}
  .au-menu a:hover,.au-menu button:hover{background:#ffe2b3!important}
  .au-toast{position:fixed;left:50%;bottom:26px;transform:translate(-50%,30px);background:#1b1a22;color:#fff;font:14px "Inter Tight",sans-serif;padding:11px 16px;z-index:300;opacity:0;transition:all .35s cubic-bezier(.2,.8,.2,1);box-shadow:4px 4px 0 rgba(0,0,0,.25);max-width:90vw}
  .au-toast.show{opacity:1;transform:translate(-50%,0)}`;
  document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`);

  const GH = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.4c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.840 1.19 3.1 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z"/></svg>';
  const GO = '<svg viewBox="0 0 24 24"><path fill="#4285F4" d="M23.5 12.27c0-.82-.07-1.6-.2-2.36H12v4.47h6.45a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.57-5.17 3.57-8.73Z"/><path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3c-1.07.72-2.45 1.15-4.060 1.15-3.13 0-5.78-2.11-6.72-4.95H1.27v3.1A12 12 0 0 0 12 24Z"/><path fill="#FBBC05" d="M5.28 14.29a7.2 7.2 0 0 1 0-4.58v-3.1H1.27a12 12 0 0 0 0 10.78l4.01-3.1Z"/><path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44A11.97 11.97 0 0 0 1.27 6.61l4.01 3.1C6.22 6.88 8.87 4.77 12 4.77Z"/></svg>';

  /* ---------- Supabase client ---------- */
  let sb = null;
  let user = null;
  const ready = new Promise((resolve) => {
    if (!configured) { console.warn('[Vireo auth] ' + NOT_CONFIGURED); return resolve(); }
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
    s.onload = async () => {
      sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
      });
      const { data } = await sb.auth.getSession();
      user = data.session?.user || null;
      paintNav();
      sb.auth.onAuthStateChange((event, session) => {
        const was = user;
        user = session?.user || null;
        paintNav();
        if (event === 'SIGNED_IN' && !was && user) toast('Signed in as ' + (user.email || displayName(user)));
        if (event === 'PASSWORD_RECOVERY') open('newpass');
      });
      resolve();
    };
    s.onerror = () => { console.error('[Vireo auth] Could not load supabase-js'); resolve(); };
    document.head.appendChild(s);
  });

  /* ---------- modal shell ---------- */
  const back = document.createElement('div');
  back.className = 'au-back';
  back.setAttribute('role', 'dialog');
  back.setAttribute('aria-modal', 'true');
  back.innerHTML = `<div class="au"><div class="au-bar"><span id="auTitle">Vireo Console · Sign in</span><button type="button" data-close aria-label="Close">×</button></div><div class="au-in" id="auBody"></div></div>`;
  document.body.appendChild(back);
  const body = back.querySelector('#auBody');
  const toastEl = document.createElement('div');
  toastEl.className = 'au-toast';
  document.body.appendChild(toastEl);

  const toast = (t) => { toastEl.textContent = t; toastEl.classList.add('show'); clearTimeout(toastEl._t); toastEl._t = setTimeout(() => toastEl.classList.remove('show'), 3200); };
  const emailOk = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const returnUrl = () => location.origin + location.pathname;
  const displayName = (u) => u?.user_metadata?.full_name || u?.user_metadata?.name || u?.user_metadata?.user_name || (u?.email || 'Account').split('@')[0];
  const providerOf = (u) => ({ google: 'Google', github: 'GitHub', email: 'Email' }[u?.app_metadata?.provider] || u?.app_metadata?.provider || 'Email');
  let lastFocus = null;

  function alertMsg(msg, ok) {
    const a = body.querySelector('.au-alert');
    if (!a) return;
    a.textContent = msg; a.classList.toggle('ok', !!ok); a.classList.add('show');
  }
  function friendly(err) {
    const m = (err?.message || String(err || '')).toLowerCase();
    if (m.includes('invalid login')) return 'Incorrect email or password.';
    if (m.includes('email not confirmed')) return 'Please confirm your email first. Check your inbox for the link.';
    if (m.includes('already registered')) return 'An account with this email already exists. Try signing in instead.';
    if (m.includes('provider is not enabled') || m.includes('unsupported provider')) return 'This sign-in provider is not enabled yet in Supabase (Authentication → Providers).';
    if (m.includes('rate limit')) return 'Too many attempts. Please wait a minute and try again.';
    if (m.includes('password')) return err.message;
    return err?.message || 'Something went wrong. Please try again.';
  }

  function open(mode) {
    lastFocus = document.activeElement;
    render(mode);
    back.classList.add('open');
    setTimeout(() => body.querySelector('input')?.focus(), 60);
  }
  function close() { back.classList.remove('open'); lastFocus?.focus?.(); }

  function busy(btn, label, light) {
    btn.dataset.html = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="au-spin" ${light ? 'style="border-color:rgba(0,0,0,.2);border-top-color:#1b1a22"' : ''}></span>${label}`;
  }
  function unbusy(btn) { btn.disabled = false; if (btn.dataset.html) btn.innerHTML = btn.dataset.html; }
  function fieldErr(input, msg) {
    input.classList.add('bad');
    let el = input.nextElementSibling;
    if (el?.classList.contains('meter')) el = el.nextElementSibling;
    if (el?.classList.contains('err')) el.textContent = msg;
    return false;
  }

  function render(mode) {
    const title = back.querySelector('#auTitle');

    if (mode === 'reset') {
      title.textContent = 'Vireo Console · Reset password';
      body.innerHTML = `<div class="au-alert"></div><h3>Reset your password</h3><p class="sub">Enter the email you signed up with and we will send you a reset link.</p>
        <form novalidate><label for="auE">Work email</label><input id="auE" type="email" autocomplete="email" placeholder="you@company.com"><div class="err"></div>
        <button class="au-submit" type="submit">Send reset link</button></form>
        <p class="au-foot"><a href="#" data-mode="signin">Back to sign in</a></p>`;
      body.querySelector('form').onsubmit = async (e) => {
        e.preventDefault();
        const i = body.querySelector('#auE'), btn = body.querySelector('.au-submit');
        if (!emailOk(i.value.trim())) return fieldErr(i, 'Enter a valid email address.');
        if (!sb) return alertMsg(NOT_CONFIGURED);
        busy(btn, 'Sending');
        const { error } = await sb.auth.resetPasswordForEmail(i.value.trim(), { redirectTo: returnUrl() });
        unbusy(btn);
        if (error) return alertMsg(friendly(error));
        body.innerHTML = `<h3>Check your inbox</h3><p class="sub">If an account exists for <b>${esc(i.value.trim())}</b>, a reset link is on its way.</p><button class="au-submit" data-mode="signin" type="button">Back to sign in</button>`;
      };
      return;
    }

    if (mode === 'newpass') {
      title.textContent = 'Vireo Console · New password';
      body.innerHTML = `<div class="au-alert"></div><h3>Choose a new password</h3><p class="sub">Use at least 10 characters.</p>
        <form novalidate><label for="auP">New password</label><input id="auP" type="password" autocomplete="new-password"><div class="err"></div>
        <button class="au-submit" type="submit">Update password</button></form>`;
      body.querySelector('form').onsubmit = async (e) => {
        e.preventDefault();
        const p = body.querySelector('#auP'), btn = body.querySelector('.au-submit');
        if (p.value.length < 10) return fieldErr(p, 'Use at least 10 characters.');
        busy(btn, 'Saving');
        const { error } = await sb.auth.updateUser({ password: p.value });
        unbusy(btn);
        if (error) return alertMsg(friendly(error));
        close(); toast('Password updated.');
      };
      return;
    }

    const signup = mode === 'signup';
    title.textContent = signup ? 'Vireo Console · Create account' : 'Vireo Console · Sign in';
    body.innerHTML = `
      <div class="au-tabs"><button type="button" data-mode="signin" class="${signup ? '' : 'on'}">Sign in</button><button type="button" data-mode="signup" class="${signup ? 'on' : ''}">Create account</button></div>
      <div class="au-alert"></div>
      <h3>${signup ? 'Start building with Vireo' : 'Welcome back'}</h3>
      <p class="sub">${signup ? '50M free input tokens every month. No card required.' : 'Sign in to manage API keys, usage and billing.'}</p>
      <div class="au-sso"><button type="button" data-sso="github">${GH}Continue with GitHub</button><button type="button" data-sso="google">${GO}Continue with Google</button></div>
      <div class="au-or">or with email</div>
      <form novalidate>
        ${signup ? '<label for="auN">Full name</label><input id="auN" autocomplete="name" placeholder="Ada Lovelace"><div class="err"></div>' : ''}
        <label for="auE">Work email</label><input id="auE" type="email" autocomplete="email" placeholder="you@company.com"><div class="err"></div>
        <label for="auP">Password ${signup ? '' : '<span><a data-mode="reset">Forgot password?</a></span>'}</label>
        <input id="auP" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" placeholder="${signup ? 'At least 10 characters' : 'Your password'}">
        ${signup ? '<div class="meter"><i></i></div>' : ''}<div class="err"></div>
        <button class="au-submit" type="submit">${signup ? 'Create account' : 'Sign in'}</button>
      </form>
      <p class="au-foot">${signup ? 'By creating an account you agree to our <a href="#">Terms of Service</a> and <a href="#">Privacy Policy</a>.' : 'Need SSO for your organisation? <a href="#">Contact sales</a>.'}</p>`;

    const pw = body.querySelector('#auP');
    const meter = body.querySelector('.meter i');
    if (meter) pw.addEventListener('input', () => {
      const v = pw.value; let s = 0;
      if (v.length >= 10) s++; if (/[A-Z]/.test(v) && /[a-z]/.test(v)) s++; if (/\d/.test(v)) s++; if (/[^A-Za-z0-9]/.test(v)) s++;
      meter.style.width = (v ? Math.max(15, s * 25) : 0) + '%';
      meter.style.background = ['#d33b3b', '#d33b3b', '#e8962a', '#8bbf3c', '#2f8f6a'][s];
    });
    body.querySelectorAll('input').forEach((i) => i.addEventListener('input', () => {
      i.classList.remove('bad');
      let el = i.nextElementSibling; if (el?.classList.contains('meter')) el = el.nextElementSibling;
      if (el?.classList.contains('err')) el.textContent = '';
    }));

    /* email + password */
    body.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const n = body.querySelector('#auN'), em = body.querySelector('#auE');
      let ok = true;
      if (n && n.value.trim().length < 2) ok = fieldErr(n, 'Please enter your name.');
      if (!emailOk(em.value.trim())) ok = fieldErr(em, 'Enter a valid email address.');
      if (signup && pw.value.length < 10) ok = fieldErr(pw, 'Use at least 10 characters.');
      if (!signup && !pw.value) ok = fieldErr(pw, 'Enter your password.');
      if (!ok) return;
      await ready;
      if (!sb) return alertMsg(NOT_CONFIGURED);
      const btn = body.querySelector('.au-submit');
      busy(btn, signup ? 'Creating account' : 'Signing in');
      const email = em.value.trim();
      const res = signup
        ? await sb.auth.signUp({ email, password: pw.value, options: { data: { full_name: n.value.trim() }, emailRedirectTo: returnUrl() } })
        : await sb.auth.signInWithPassword({ email, password: pw.value });
      unbusy(btn);
      if (res.error) return alertMsg(friendly(res.error));
      if (signup && !res.data.session) {
        body.innerHTML = `<h3>Confirm your email</h3><p class="sub">We sent a confirmation link to <b>${esc(email)}</b>. Open it to activate your account, then sign in.</p><button class="au-submit" data-mode="signin" type="button">Back to sign in</button>`;
        return;
      }
      close();
    };

    /* Google / GitHub OAuth */
    body.querySelectorAll('[data-sso]').forEach((b) => b.onclick = async () => {
      const provider = b.dataset.sso;
      const label = provider === 'github' ? 'GitHub' : 'Google';
      busy(b, 'Redirecting to ' + label, true);
      await ready;
      if (!sb) { unbusy(b); return alertMsg(NOT_CONFIGURED); }
      try {
        const st = await fetch(CFG.supabaseUrl + '/auth/v1/settings', { headers: { apikey: CFG.supabaseAnonKey } }).then((r) => r.json());
        if (st.external && !st.external[provider]) { unbusy(b); return alertMsg(`${label} sign-in is not available yet. Please use email for now.`); }
      } catch { /* if the check fails, try the redirect anyway */ }
      const { error } = await sb.auth.signInWithOAuth({
        provider,
        options: { redirectTo: returnUrl(), ...(provider === 'github' ? { scopes: 'read:user user:email' } : { queryParams: { prompt: 'select_account' } }) },
      });
      if (error) { unbusy(b); alertMsg(friendly(error)); }
      /* on success the browser leaves the page for the provider's consent screen */
    });
  }

  /* ---------- nav state ---------- */
  function paintNav() {
    document.querySelectorAll('[data-signin]').forEach((a) => {
      const wrap = a.closest('.au-user');
      if (user) {
        const name = displayName(user);
        const ini = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
        const pic = user.user_metadata?.avatar_url;
        const html = `<button type="button" aria-haspopup="true"><span class="au-av" ${pic ? `style="background-image:url('${esc(pic)}')"` : ''}>${pic ? '' : esc(ini)}</span>${esc(name.split(' ')[0])} ▾</button>
          <div class="au-menu"><div class="who"><b>${esc(name)}</b>${esc(user.email || '')}<small>via ${esc(providerOf(user))}</small></div>
          <a href="#">Console</a><a href="docs.html">Documentation</a><a href="#">Billing</a><button type="button" data-signout>Sign out</button></div>`;
        if (wrap) { wrap.querySelector('button')?.remove(); wrap.querySelector('.au-menu')?.remove(); wrap.insertAdjacentHTML('afterbegin', html); return; }
        const box = document.createElement('div');
        box.className = 'au-user';
        box.innerHTML = html;
        a.replaceWith(box);
        box.appendChild(a); a.hidden = true;
      } else if (wrap) {
        a.hidden = false; wrap.replaceWith(a);
      }
    });
    document.querySelectorAll('[data-signup]').forEach((a) => {
      if (!a.dataset.label) a.dataset.label = a.textContent;
      a.textContent = user && a.closest('nav,header') ? 'Console' : a.dataset.label;
    });
  }

  /* ---------- events ---------- */
  document.addEventListener('click', async (e) => {
    if (e.target === back) return close();
    const t = e.target.closest('[data-signin],[data-signup],[data-mode],[data-close],[data-signout],.au-user>button');
    if (!t) { document.querySelectorAll('.au-menu.open').forEach((m) => m.classList.remove('open')); return; }
    e.preventDefault();
    if (t.matches('.au-user>button')) return t.nextElementSibling.classList.toggle('open');
    if (t.hasAttribute('data-close')) return close();
    if (t.hasAttribute('data-mode')) return render(t.dataset.mode);
    if (t.hasAttribute('data-signout')) {
      t.closest('.au-menu')?.classList.remove('open');
      if (sb) await sb.auth.signOut();
      user = null; paintNav();
      return toast('You have been signed out.');
    }
    if (t.hasAttribute('data-signup')) { if (user) return toast('Console is coming soon.'); return open('signup'); }
    if (t.hasAttribute('data-signin')) return open('signin');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && back.classList.contains('open')) close();
    if (e.key === 'Tab' && back.classList.contains('open')) {
      const f = [...back.querySelectorAll('button,input,a[href],a[data-mode]')].filter((x) => !x.disabled && x.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    }
  });

  /* show provider errors returned in the redirect URL (e.g. user cancelled) */
  const qp = new URLSearchParams(location.search + '&' + location.hash.slice(1));
  if (qp.get('error_description')) {
    setTimeout(() => { open('signin'); alertMsg(qp.get('error_description').replace(/\+/g, ' ')); }, 300);
    history.replaceState(null, '', location.pathname);
  }

  localStorage.removeItem('vireo_session'); /* clean up the old demo session */
  paintNav();
})();
