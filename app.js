(() => {
  'use strict';

  // ---------- Supabase ----------
  const SUPABASE_URL = 'https://onbnmpczhkzhbxqfirzb.supabase.co';
  // Chave pública (anon). Segura para o navegador: o acesso é limitado pelo RLS.
  const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9uYm5tcGN6aGt6aGJ4cWZpcnpiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQyOTg0MTMsImV4cCI6MjEwOTg3NDQxM30.8R0kQv6yNmWbAJeafACoziEA0XyuIgK08WiqV0jdxQk';
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

  // ---------- Estado ----------
  const store = { workouts: [], schedule: {}, sessions: [], active: null, profile: null, avatarUrl: null };
  let user = null;
  let loadedFor = null;
  let authMode = 'login'; // 'login' | 'signup'

  // ---------- Utilidades ----------
  const $ = (s, el = document) => el.querySelector(s);
  // IDs no formato UUID, porque são gravados como uuid no Postgres
  const uid = () => {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const fmtClock = ms => {
    const s = Math.ceil(ms / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  };
  const fmtDur = sec => {
    const m = Math.round((sec || 0) / 60);
    return m >= 60 ? `${Math.floor(m / 60)}h ${pad(m % 60)}min` : `${m} min`;
  };
  const isoDay = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayIso = () => isoDay(new Date());
  const DAYS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const DAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

  const weekStart = (d = new Date()) => {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    return x;
  };
  const workoutById = id => (id ? store.workouts.find(w => w.id === id) : undefined);
  const newEx = () => ({ id: uid(), name: '', sets: 3, reps: '10', weight: '', rest: 90, notes: '' });

  function calcStreak() {
    const days = new Set(store.sessions.map(s => s.date));
    const d = new Date();
    if (!days.has(isoDay(d))) d.setDate(d.getDate() - 1);
    let n = 0;
    while (days.has(isoDay(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }

  function nextScheduled() {
    const now = new Date();
    for (let i = 1; i <= 7; i++) {
      const dow = (now.getDay() + i) % 7;
      const w = workoutById(store.schedule[dow]);
      if (w) return { w, label: i === 1 ? 'Amanhã' : DAYS[dow] };
    }
    return null;
  }

  // ---------- Toast ----------
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
  }
  const fail = e => toast('Erro ao salvar: ' + (e?.message || 'tente de novo'));

  // ---------- Áudio e vibração do descanso ----------
  let audioCtx = null;
  function audioUnlock() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (_) { /* sem áudio */ }
  }
  function beep(freq, delay) {
    if (!audioCtx) return;
    setTimeout(() => {
      try {
        const o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.frequency.value = freq;
        o.connect(g); g.connect(audioCtx.destination);
        const t = audioCtx.currentTime;
        g.gain.setValueAtTime(0.3, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
        o.start(t); o.stop(t + 0.5);
      } catch (_) { /* ignorar */ }
    }, delay);
  }
  const alertRest = () => {
    beep(880, 0); beep(1100, 350); beep(1320, 700);
    if (navigator.vibrate) navigator.vibrate([250, 120, 250, 120, 400]);
  };

  // Alarme que toca até o usuário parar (ou por 60 s)
  let alarmOn = false, alarmInterval = null, alarmTimeout = null;
  function ring() {
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    beep(880, 0); beep(1100, 300); beep(1320, 600);
    if (navigator.vibrate) navigator.vibrate([400, 150, 400, 150, 400]);
  }
  function startAlarm() {
    stopAlarm();
    alarmOn = true;
    ring();
    alarmInterval = setInterval(ring, 1600);
    alarmTimeout = setTimeout(stopAlarm, 60000);
    notifyRest();
  }
  function stopAlarm() {
    clearInterval(alarmInterval);
    clearTimeout(alarmTimeout);
    alarmInterval = alarmTimeout = null;
    if (navigator.vibrate) navigator.vibrate(0);
    if (alarmOn) {
      alarmOn = false;
      const slot = $('#restSlot');
      if (slot) slot.innerHTML = '';
    }
  }

  // Notificação do sistema (aparece mesmo com o app em segundo plano, se permitido)
  function askNotifications() {
    try {
      if ('Notification' in window && Notification.permission === 'default') {
        const p = Notification.requestPermission();
        if (p && p.catch) p.catch(() => {});
      }
    } catch (_) { /* não suportado */ }
  }
  function notifyRest() {
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted' || !navigator.serviceWorker) return;
      navigator.serviceWorker.ready.then(reg => reg.showNotification('MY TRAINING', {
        body: 'Descanso concluído. Hora da próxima série!',
        tag: 'rest', renotify: true, vibrate: [400, 150, 400],
      }));
    } catch (_) { /* ignorar */ }
  }

  // Mantém a tela ligada durante o treino, para o cronômetro e o alarme continuarem rodando
  let wakeLock = null, wakePending = false;
  async function keepAwake() {
    if (!('wakeLock' in navigator) || wakeLock || wakePending) return;
    wakePending = true;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch (_) { /* sem suporte ou bloqueado */ } finally { wakePending = false; }
  }
  function releaseAwake() {
    try { if (wakeLock) wakeLock.release(); } catch (_) { /* ignorar */ }
    wakeLock = null;
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && store.active) keepAwake();
  });

  // Descanso entre exercícios: preferência guardada neste aparelho (padrão 120 s)
  const EX_REST_KEY = 'mt_ex_rest';
  function getExRest() {
    try {
      const raw = localStorage.getItem(EX_REST_KEY);
      if (raw === null) return 120;
      const v = Number(raw);
      return Number.isFinite(v) && v >= 0 ? v : 120;
    } catch (_) { return 120; }
  }
  function setExRest(v) {
    try { localStorage.setItem(EX_REST_KEY, String(v)); } catch (_) { /* ignorar */ }
  }

  // ---------- Carregamento e gravação no Supabase ----------
  async function loadAll() {
    const [w, s, ss, a, pr] = await Promise.all([
      sb.from('workouts').select('id,name,muscle,notes,position,exercises(id,name,sets,reps,weight,rest_seconds,notes,position)').order('position'),
      sb.from('schedule').select('dow,workout_id'),
      sb.from('sessions').select('id,workout_id,name,session_date,duration_sec,exercises').order('session_date', { ascending: false }),
      sb.from('active_sessions').select('data').maybeSingle(),
      sb.from('profiles').select('display_name,height_cm,weight_kg,avatar_path').maybeSingle(),
    ]);
    for (const r of [w, s, ss, a, pr]) if (r.error) throw r.error;

    store.profile = pr.data ? {
      name: pr.data.display_name, height: pr.data.height_cm, weight: pr.data.weight_kg, avatarPath: pr.data.avatar_path,
    } : null;
    store.avatarUrl = null;
    if (store.profile?.avatarPath) await refreshAvatar();

    store.workouts = w.data.map(row => ({
      id: row.id,
      name: row.name,
      muscle: row.muscle,
      notes: row.notes,
      exercises: (row.exercises || [])
        .sort((x, y) => x.position - y.position)
        .map(e => ({ id: e.id, name: e.name, sets: e.sets, reps: e.reps, weight: e.weight, rest: e.rest_seconds, notes: e.notes })),
    }));
    store.schedule = {};
    s.data.forEach(r => { if (r.workout_id) store.schedule[r.dow] = r.workout_id; });
    store.sessions = ss.data.map(r => ({
      id: r.id, workoutId: r.workout_id, name: r.name, date: r.session_date,
      durationSec: r.duration_sec, exercises: r.exercises || [],
    }));
    store.active = a.data?.data ?? null;
  }

  async function saveWorkoutRemote(w, position) {
    const { error: e1 } = await sb.from('workouts').upsert({
      id: w.id, user_id: user.id, name: w.name, muscle: w.muscle, notes: w.notes,
      position, updated_at: new Date().toISOString(),
    });
    if (e1) throw e1;
    const { error: e2 } = await sb.from('exercises').delete().eq('workout_id', w.id);
    if (e2) throw e2;
    if (w.exercises.length) {
      const rows = w.exercises.map((e, i) => ({
        id: e.id, user_id: user.id, workout_id: w.id, name: e.name, sets: e.sets,
        reps: String(e.reps ?? ''), weight: String(e.weight ?? ''), rest_seconds: e.rest,
        notes: e.notes ?? '', position: i,
      }));
      const { error: e3 } = await sb.from('exercises').insert(rows);
      if (e3) throw e3;
    }
  }

  async function saveWorkoutsOrder() {
    await Promise.all(store.workouts.map((w, i) =>
      sb.from('workouts').update({ position: i }).eq('id', w.id)));
  }

  async function deleteWorkoutRemote(id) {
    const { error } = await sb.from('workouts').delete().eq('id', id);
    if (error) throw error;
  }

  async function saveScheduleRemote(dow) {
    const wid = store.schedule[dow];
    if (wid) {
      const { error } = await sb.from('schedule').upsert(
        { user_id: user.id, dow: +dow, workout_id: wid }, { onConflict: 'user_id,dow' });
      if (error) throw error;
    } else {
      const { error } = await sb.from('schedule').delete().eq('user_id', user.id).eq('dow', +dow);
      if (error) throw error;
    }
  }

  async function saveSessionRemote(s) {
    const { error } = await sb.from('sessions').insert({
      id: s.id, user_id: user.id, workout_id: s.workoutId || null, name: s.name,
      session_date: s.date, duration_sec: s.durationSec, exercises: s.exercises,
    });
    if (error) throw error;
  }

  async function deleteSessionRemote(id) {
    const { error } = await sb.from('sessions').delete().eq('id', id);
    if (error) throw error;
  }

  async function saveActiveRemote() {
    if (store.active) {
      const { error } = await sb.from('active_sessions').upsert({
        user_id: user.id, data: store.active, updated_at: new Date().toISOString(),
      });
      if (error) throw error;
    } else {
      const { error } = await sb.from('active_sessions').delete().eq('user_id', user.id);
      if (error) throw error;
    }
  }

  // ---------- Perfil ----------
  async function refreshAvatar() {
    try {
      const { data } = await sb.storage.from('avatars').createSignedUrl(store.profile.avatarPath, 3600);
      store.avatarUrl = data?.signedUrl || null;
    } catch (_) { store.avatarUrl = null; }
  }

  // Meta de água: 35 ml por kg de peso, com +500 ml em dia de treino. Estimativa geral, não médica.
  function waterGoalL(p, trainingToday) {
    if (!p || !p.weight) return null;
    const ml = p.weight * 35 + (trainingToday ? 500 : 0);
    return Math.round(ml / 100) / 10;
  }
  const fmtL = v => `${v.toFixed(1).replace('.', ',')} L`;

  async function saveProfileRemote(p) {
    const { error } = await sb.from('profiles').upsert({
      user_id: user.id, display_name: p.name, height_cm: p.height, weight_kg: p.weight,
      avatar_path: p.avatarPath, updated_at: new Date().toISOString(),
    });
    if (error) throw error;
  }

  function resizeImage(file, max) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k);
        c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(b => (b ? resolve(b) : reject(new Error('Não foi possível processar a imagem.'))), 'image/jpeg', 0.85);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Arquivo de imagem inválido.')); };
      img.src = url;
    });
  }

  async function uploadAvatar(file) {
    if (!file) return;
    try {
      const blob = await resizeImage(file, 512);
      const path = `${user.id}/avatar.jpg`;
      const { error } = await sb.storage.from('avatars').upload(path, blob, { upsert: true, contentType: 'image/jpeg' });
      if (error) throw error;
      const p = { ...(store.profile || { name: '', height: null, weight: null }), avatarPath: path };
      await saveProfileRemote(p);
      store.profile = p;
      await refreshAvatar();
      toast('Foto atualizada.');
      route();
    } catch (e) { fail(e); }
  }

  async function saveProfile() {
    const name = $('#pName').value.trim();
    const h = $('#pHeight').value.trim();
    const w = $('#pWeight').value.trim();
    const height = h ? Number(h.replace(',', '.')) : null;
    const weight = w ? Number(w.replace(',', '.')) : null;
    if (height !== null && !(height > 50 && height < 260)) return toast('Altura deve estar entre 50 e 260 cm.');
    if (weight !== null && !(weight > 20 && weight < 400)) return toast('Peso deve estar entre 20 e 400 kg.');
    const p = { name, height, weight, avatarPath: store.profile?.avatarPath ?? null };
    try { await saveProfileRemote(p); } catch (e) { return fail(e); }
    store.profile = p;
    toast('Perfil salvo.');
    route();
  }

  function renderProfile() {
    const p = store.profile || {};
    const initial = (p.name || user?.email || '?').trim().charAt(0).toUpperCase();
    const avatar = store.avatarUrl
      ? `<img class="avatar" src="${esc(store.avatarUrl)}" alt="Sua foto">`
      : `<div class="avatar ph">${esc(initial)}</div>`;
    const goalBase = waterGoalL(p, false);
    const goalTrain = waterGoalL(p, true);
    return `
      <h1>Perfil</h1>

      <section class="card profile-head">
        ${avatar}
        <div class="stack" style="gap:8px">
          <strong>${esc(p.name || 'Sem nome')}</strong>
          <label class="btn ghost sm" for="avatarInput" style="margin:0;width:max-content">Trocar foto</label>
          <input id="avatarInput" type="file" accept="image/*" hidden>
        </div>
      </section>

      <form id="profileForm" class="card">
        <label for="pName">Nome</label>
        <input id="pName" value="${esc(p.name || '')}" placeholder="Como você quer ser chamado">
        <div class="grid2">
          <div><label for="pHeight">Altura (cm)</label><input id="pHeight" inputmode="decimal" value="${esc(p.height ?? '')}" placeholder="175"></div>
          <div><label for="pWeight">Peso (kg)</label><input id="pWeight" inputmode="decimal" value="${esc(p.weight ?? '')}" placeholder="75"></div>
        </div>
        <button class="btn primary" type="submit" style="margin-top:18px">Salvar perfil</button>
      </form>

      <section class="card">
        <h2>Água por dia</h2>
        ${goalBase
          ? `<div class="grid2">
               <div class="stat"><b>${fmtL(goalBase)}</b><span>dia sem treino</span></div>
               <div class="stat"><b>${fmtL(goalTrain)}</b><span>dia de treino</span></div>
             </div>
             <p class="note">Estimativa geral: 35 ml por kg de peso, com +0,5 L em dia de treino. Se você tiver alguma condição de saúde, consulte um médico.</p>`
          : `<p class="muted">Preencha seu peso para ver a meta de água.</p>`}
      </section>`;
  }

  // ---------- Navegação ----------
  const go = to => { if (location.hash === to) route(); else location.hash = to; };

  function route() {
    if (!user) return renderAuth();
    if (!loadedFor) return;
    const [name] = location.hash.replace(/^#\/?/, '').split('/');
    const app = $('#app');
    document.body.classList.toggle('in-session', name === 'sessao');

    if (name === 'sessao') {
      if (!store.active) return go('#/');
      app.innerHTML = renderSession();
      startTicker();
    } else {
      stopTicker();
      if (name === 'treinos') app.innerHTML = renderWorkouts();
      else if (name === 'treino') {
        if (!draft) return go('#/treinos');
        app.innerHTML = renderEditor();
      } else if (name === 'historico') app.innerHTML = renderHistory();
      else if (name === 'perfil') app.innerHTML = renderProfile();
      else app.innerHTML = renderHome();
    }

    const tab = name === 'treinos' || name === 'treino' ? 'workouts'
      : name === 'historico' ? 'history' : name === 'perfil' ? 'profile'
      : name === 'sessao' ? '' : 'home';
    document.querySelectorAll('#tabbar a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
    if (store.active) keepAwake(); else releaseAwake();
    window.scrollTo(0, 0);
  }

  // ---------- Login e cadastro ----------
  function renderAuth() {
    document.body.classList.add('logged-out');
    const signup = authMode === 'signup';
    $('#app').innerHTML = `
      <div class="auth">
        <div class="eyebrow">Treino pessoal</div>
        <h1>MY TRAINING</h1>
        <section class="card">
          <h2>${signup ? 'Criar conta' : 'Entrar'}</h2>
          <form id="authForm">
            <label for="a-email">E-mail</label>
            <input id="a-email" type="email" autocomplete="email" required>
            <label for="a-pass">Senha (mínimo 6 caracteres)</label>
            <input id="a-pass" type="password" minlength="6" autocomplete="${signup ? 'new-password' : 'current-password'}" required>
            <button class="btn primary" type="submit" style="margin-top:18px">${signup ? 'Criar conta' : 'Entrar'}</button>
          </form>
        </section>
        <div class="switch">
          <button class="link" data-act="toggleAuth">${signup ? 'Já tenho conta. Entrar' : 'Não tenho conta. Criar agora'}</button>
        </div>
      </div>`;
    $('#authForm').addEventListener('submit', submitAuth);
  }

  async function submitAuth(e) {
    e.preventDefault();
    const email = $('#a-email').value.trim();
    const password = $('#a-pass').value;
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      if (authMode === 'signup') {
        const { data, error } = await sb.auth.signUp({ email, password });
        if (error) throw error;
        if (!data.session) toast('Conta criada. Confirme o e-mail e depois entre.');
      } else {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
    } catch (err) {
      toast(traduzErro(err));
    } finally {
      btn.disabled = false;
    }
  }

  function traduzErro(err) {
    const m = (err?.message || '').toLowerCase();
    if (m.includes('invalid login')) return 'E-mail ou senha incorretos.';
    if (m.includes('already registered') || m.includes('already exists')) return 'Este e-mail já tem conta.';
    if (m.includes('password')) return 'A senha precisa de pelo menos 6 caracteres.';
    if (m.includes('email')) return 'Verifique o e-mail informado.';
    return err?.message || 'Não foi possível concluir.';
  }

  async function logout() {
    if (!confirm('Sair da conta?')) return;
    await sb.auth.signOut();
  }

  // ---------- Início (dashboard) ----------
  function renderHome() {
    const now = new Date();
    const h = now.getHours();
    const greet = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
    const dateStr = now.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
    const todayW = workoutById(store.schedule[now.getDay()]);
    const ws = isoDay(weekStart(now));
    const td = todayIso();
    const week = store.sessions.filter(s => s.date >= ws && s.date <= td);
    const doneDays = new Set(week.map(s => s.date)).size;
    const planned = Object.values(store.schedule).filter(Boolean).length;
    const weekSec = week.reduce((a, s) => a + (s.durationSec || 0), 0);
    const pct = planned ? Math.min(100, Math.round((doneDays / planned) * 100)) : 0;
    const streak = calcStreak();
    const next = nextScheduled();

    let cta;
    if (store.active) cta = `<button class="btn primary" data-act="resumeSession">Retomar treino em andamento</button>`;
    else if (todayW) cta = `<button class="btn primary" data-act="startWorkout" data-id="${todayW.id}">Iniciar treino</button>`;
    else cta = `<button class="btn ghost block" data-act="go" data-to="#/treinos">Programar um treino para hoje</button>`;

    const empty = !store.workouts.length;

    return `
      <p class="muted">${greet}! · ${esc(dateStr)}</p>
      <h1>MY TRAINING</h1>

      <section class="card hero">
        <div class="eyebrow">${todayW ? esc(DAYS[now.getDay()]) : 'Hoje'}</div>
        <div class="big">${todayW ? esc(todayW.name) : (empty ? 'Crie seu primeiro treino' : 'Dia de descanso')}</div>
        ${empty ? `<button class="btn primary" data-act="go" data-to="#/treinos">Criar treino</button>` : cta}
      </section>

      <section class="card">
        <div class="eyebrow">Água hoje</div>
        ${(() => {
          const g = waterGoalL(store.profile, !!todayW);
          return g
            ? `<div class="row between" style="margin-top:6px"><strong style="font-size:22px">${fmtL(g)}</strong><span class="muted">${todayW ? 'dia de treino' : 'dia sem treino'}</span></div>`
            : `<p class="muted">Preencha seu peso no Perfil para ver a meta de água.</p>`;
        })()}
      </section>

      <section class="card">
        <h2>Semana</h2>
        <div class="grid3">
          <div class="stat"><b>${planned ? `${Math.min(doneDays, planned)}/${planned}` : doneDays}</b><span>dias concluídos</span></div>
          <div class="stat"><b>${fmtDur(weekSec)}</b><span>tempo total</span></div>
          <div class="stat"><b>${streak}</b><span>dias em sequência</span></div>
        </div>
        ${planned ? `
          <div class="bar"><i style="width:${pct}%"></i></div>
          <p class="muted">Progresso semanal: ${Math.min(doneDays, planned)}/${planned} dias concluídos</p>`
          : `<p class="muted">Programe os dias da semana na aba Treinos.</p>`}
      </section>

      ${next ? `
      <section class="card">
        <div class="eyebrow">Próximo treino</div>
        <div class="row between" style="margin-top:6px">
          <strong>${esc(next.w.name)}</strong>
          <span class="pill">${esc(next.label)}</span>
        </div>
      </section>` : ''}
    `;
  }

  // ---------- Lista de treinos ----------
  function renderWorkouts() {
    const options = wid => `<option value="">Descanso</option>` +
      store.workouts.map(w => `<option value="${w.id}" ${w.id === wid ? 'selected' : ''}>${esc(w.name)}</option>`).join('');

    const schedule = WEEK_ORDER.map(dow => `
      <div class="sched-row">
        <span>${DAYS_SHORT[dow]}</span>
        <select data-sched="${dow}" aria-label="Treino de ${DAYS[dow]}">${options(store.schedule[dow])}</select>
      </div>`).join('');

    const list = store.workouts.length ? store.workouts.map((w, i) => `
      <div class="card">
        <div class="row between">
          <div>
            <h3>${esc(w.name)}</h3>
            <div class="muted">${esc(w.muscle || 'Sem grupo muscular')} · ${w.exercises.length} exercício(s)</div>
          </div>
        </div>
        <div class="row wrap" style="margin-top:12px">
          <button class="btn sm" data-act="edit" data-id="${w.id}">Editar</button>
          <button class="btn sm ghost" data-act="dup" data-id="${w.id}">Duplicar</button>
          <button class="btn sm ghost" data-act="wUp" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
          <button class="btn sm ghost" data-act="wDown" data-i="${i}" ${i === store.workouts.length - 1 ? 'disabled' : ''} aria-label="Descer">↓</button>
          <button class="btn sm danger" data-act="delWorkout" data-id="${w.id}">Excluir</button>
        </div>
      </div>`).join('') : `<p class="muted">Nenhum treino ainda.</p>`;

    return `
      <h1>Treinos</h1>
      <p class="muted">Monte sua semana e gerencie seus treinos.</p>

      <button class="btn primary" data-act="newWorkout">+ Novo treino</button>

      <h2 style="margin-top:22px">Programação semanal</h2>
      <section class="card">${schedule}</section>

      <h2 style="margin-top:22px">Treinos prontos</h2>
      ${window.MT.presets.map((p, i) => `
        <div class="card">
          <h3>${esc(p.name)}</h3>
          <div class="muted">${esc(p.muscle)} · ${p.exercises.length} exercício(s)</div>
          <div class="preset-demos">
            ${p.exercises.map(ex => `
              <div class="mini">
                ${window.MT.demoSvg(ex.name)}
                <span>${esc(ex.name)} · ${ex.sets}×${esc(ex.reps)}</span>
              </div>`).join('')}
          </div>
          <button class="btn sm primary auto" style="margin-top:12px" data-act="addPreset" data-i="${i}">Adicionar aos meus treinos</button>
        </div>`).join('')}

      <h2 style="margin-top:22px">Preferências</h2>
      <section class="card">
        <label for="exRest">Descanso entre exercícios (segundos)</label>
        <input id="exRest" type="number" inputmode="numeric" min="0" data-pref="exRest" value="${getExRest()}">
        <p class="note">Começa automaticamente ao concluir um exercício. Fica salvo neste aparelho. Use 0 para desligar.</p>
      </section>

      <h2>Meus treinos</h2>
      ${list}

      <button class="btn ghost block logout" data-act="logout">Sair da conta</button>
    `;
  }

  // ---------- Editor de treino ----------
  let draft = null;

  function openEditor(id) {
    if (id) {
      const w = workoutById(id);
      if (!w) return toast('Treino não encontrado.');
      draft = JSON.parse(JSON.stringify(w));
    } else {
      draft = { id: null, name: '', muscle: '', notes: '', exercises: [newEx()] };
    }
    go('#/treino/' + (id || 'novo'));
    route();
  }

  function renderEditor() {
    const d = draft;
    const isNew = !d.id;
    return `
      <div class="row between">
        <button class="btn sm ghost" data-act="back">← Voltar</button>
        <button class="btn sm primary auto" data-act="saveWorkout">Salvar</button>
      </div>
      <h1 style="margin-top:14px">${isNew ? 'Novo treino' : 'Editar treino'}</h1>

      <section class="card">
        <label for="f-name">Nome do treino</label>
        <input id="f-name" data-d="name" value="${esc(d.name)}" placeholder="Ex.: Treino A — Superior">
        <label for="f-muscle">Grupo muscular</label>
        <input id="f-muscle" data-d="muscle" value="${esc(d.muscle)}" placeholder="Ex.: Peito, costas e ombros">
        <label for="f-notes">Observações gerais</label>
        <textarea id="f-notes" data-d="notes" rows="2">${esc(d.notes)}</textarea>
      </section>

      <h2>Exercícios</h2>
      ${d.exercises.map((ex, i) => exerciseEditor(ex, i)).join('') || '<p class="muted">Nenhum exercício.</p>'}
      <button class="btn ghost block" data-act="addEx">+ Adicionar exercício</button>

      <button class="btn primary" data-act="saveWorkout" style="margin-top:18px">Salvar treino</button>
      ${isNew ? '' : `<button class="btn danger block" style="margin-top:10px" data-act="deleteDraft">Excluir treino</button>`}
    `;
  }

  function exerciseEditor(ex, i) {
    return `
      <div class="ex">
        <div class="row between">
          <strong>${i + 1}. ${esc(ex.name) || 'Novo exercício'}</strong>
          <div class="row">
            <button class="btn sm ghost" data-act="exUp" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
            <button class="btn sm ghost" data-act="exDown" data-i="${i}" ${i === draft.exercises.length - 1 ? 'disabled' : ''} aria-label="Descer">↓</button>
            <button class="btn sm danger" data-act="exDel" data-i="${i}">Remover</button>
          </div>
        </div>
        <label>Nome do exercício</label>
        <input data-ex="${i}" data-f="name" value="${esc(ex.name)}" placeholder="Ex.: Supino reto">
        <div class="grid4" style="margin-top:4px">
          <div><label>Séries</label><input type="number" inputmode="numeric" min="1" data-ex="${i}" data-f="sets" value="${esc(ex.sets)}"></div>
          <div><label>Reps</label><input data-ex="${i}" data-f="reps" value="${esc(ex.reps)}" placeholder="8-12"></div>
          <div><label>Carga (kg)</label><input inputmode="decimal" data-ex="${i}" data-f="weight" value="${esc(ex.weight)}"></div>
          <div><label>Descanso (s)</label><input type="number" inputmode="numeric" min="0" data-ex="${i}" data-f="rest" value="${esc(ex.rest)}"></div>
        </div>
        <label>Observações</label>
        <input data-ex="${i}" data-f="notes" value="${esc(ex.notes)}" placeholder="Ex.: pausa de 1s no fundo">
      </div>`;
  }

  async function saveWorkout() {
    const name = draft.name.trim();
    if (!name) return toast('Dê um nome ao treino.');
    if (draft.exercises.some(ex => !ex.name.trim())) return toast('Preencha o nome de todos os exercícios.');
    draft.exercises.forEach(ex => {
      ex.name = ex.name.trim();
      ex.sets = Math.max(1, Number(ex.sets) || 1);
      ex.rest = Math.max(0, Number(ex.rest) || 0);
    });
    draft.name = name;

    const isNew = !draft.id;
    if (isNew) draft.id = uid();
    const position = isNew ? store.workouts.length : store.workouts.findIndex(w => w.id === draft.id);
    try {
      await saveWorkoutRemote(draft, position < 0 ? store.workouts.length : position);
    } catch (e) { return fail(e); }

    if (isNew) store.workouts.push(draft);
    else store.workouts[position] = draft;
    draft = null;
    toast('Treino salvo.');
    go('#/treinos');
    route();
  }

  async function duplicateWorkout(id) {
    const w = workoutById(id);
    if (!w) return;
    const copy = JSON.parse(JSON.stringify(w));
    copy.id = uid();
    copy.name = `${w.name} (cópia)`;
    copy.exercises.forEach(ex => { ex.id = uid(); });
    try {
      await saveWorkoutRemote(copy, store.workouts.length);
    } catch (e) { return fail(e); }
    store.workouts.push(copy);
    toast('Treino duplicado.');
    route();
  }

  async function deleteWorkout(id) {
    const w = workoutById(id);
    if (!w || !confirm(`Excluir "${w.name}"?`)) return;
    try {
      await deleteWorkoutRemote(id);
    } catch (e) { return fail(e); }
    store.workouts = store.workouts.filter(x => x.id !== id);
    Object.keys(store.schedule).forEach(k => { if (store.schedule[k] === id) delete store.schedule[k]; });
    toast('Treino excluído.');
    route();
  }

  async function moveWorkout(i, dir) {
    const j = i + dir;
    [store.workouts[i], store.workouts[j]] = [store.workouts[j], store.workouts[i]];
    route();
    try { await saveWorkoutsOrder(); } catch (e) { fail(e); }
  }

  // ---------- Sessão de treino e cronômetros ----------
  const elapsedNow = () => {
    const a = store.active;
    return a.elapsed + (a.running ? Date.now() - a.startedAt : 0);
  };

  async function startSession(wid) {
    const w = workoutById(wid);
    if (!w) return;
    if (store.active && !confirm('Já existe um treino em andamento. Substituir?')) return;
    audioUnlock();
    const logs = {};
    w.exercises.forEach(ex => {
      logs[ex.id] = Array.from({ length: Math.max(1, Number(ex.sets) || 1) }, () => ({
        weight: ex.weight ?? '', reps: ex.reps ?? '', done: false,
      }));
    });
    store.active = { id: uid(), workoutId: wid, name: w.name, startedAt: Date.now(), elapsed: 0, running: true, logs, rest: null, exDone: {} };
    askNotifications();
    try { await saveActiveRemote(); } catch (e) { fail(e); }
    go('#/sessao');
    route();
  }

  function renderSession() {
    const a = store.active;
    const w = workoutById(a.workoutId);
    const exs = w ? w.exercises : [];
    return `
      <div class="row between" style="margin-bottom:4px">
        <div>
          <div class="eyebrow">Em treino</div>
          <h2 style="margin:4px 0 0;font-size:22px">${esc(a.name)}</h2>
        </div>
      </div>

      <section class="card clock-card" style="margin-top:12px">
        <div class="muted">Duração total</div>
        <div id="clock" class="clock">${fmtClock(elapsedNow())}</div>
        <div class="row">
          ${a.running
            ? `<button class="btn ghost" data-act="pause">Pausar</button>`
            : `<button class="btn primary auto" data-act="resume">Continuar</button>`}
          <button class="btn done" data-act="finish">Finalizar</button>
        </div>
      </section>

      <div id="restSlot">${a.rest ? restHtml() : (alarmOn ? alarmHtml() : '')}</div>

      ${exs.map((ex, i) => exerciseRun(ex, i, a.logs[ex.id] || [])).join('') || '<p class="muted">Este treino não tem exercícios.</p>'}

      <button class="btn danger block" data-act="cancelSession" style="margin-top:6px">Cancelar treino</button>
    `;
  }

  function exerciseRun(ex, i, sets) {
    const a = store.active;
    const doneCount = sets.filter(s => s.done).length;
    const finished = !!(a.exDone && a.exDone[ex.id]);
    const w = workoutById(a.workoutId);
    const isLast = !w || w.exercises[w.exercises.length - 1]?.id === ex.id;
    return `
      <section class="card ex-run ${finished ? 'concluido' : ''}">
        <div class="row between">
          <div>
            <div class="muted">Exercício ${i + 1}${finished ? ' · ✓ concluído' : ''}</div>
            <h3>${esc(ex.name)}</h3>
          </div>
          <span class="pill">${esc(ex.sets)}× ${esc(ex.reps)}${ex.rest ? ` · ${ex.rest}s` : ''}</span>
        </div>
        ${ex.notes ? `<p class="note">${esc(ex.notes)}</p>` : ''}
        ${window.MT.hasDemo(ex.name) ? `
          <div class="demo">
            ${window.MT.demoSvg(ex.name)}
            <p class="note">${esc(window.MT.dica(ex.name))}</p>
          </div>` : ''}
        <div class="row between contador">
          <div><span class="muted">Séries feitas</span> <strong>${doneCount} de ${sets.length}</strong></div>
          <div class="row">
            <button class="btn sm ghost" data-act="setMinus" data-ex="${ex.id}" ${doneCount === 0 ? 'disabled' : ''} aria-label="Desmarcar uma série">−</button>
            <button class="btn sm primary auto" data-act="setPlus" data-ex="${ex.id}" ${doneCount === sets.length ? 'disabled' : ''} aria-label="Marcar uma série feita">+ série</button>
          </div>
        </div>
        <div class="setrow" style="font-size:12px;color:var(--muted);margin-top:12px">
          <span></span><span style="text-align:center">Kg</span><span style="text-align:center">Reps</span><span></span>
        </div>
        ${sets.map((s, j) => `
          <div class="setrow ${s.done ? 'done' : ''}">
            <span class="num">${j + 1}</span>
            <input inputmode="decimal" placeholder="kg" value="${esc(s.weight)}" data-set="${ex.id}:${j}:weight" aria-label="Carga da série ${j + 1}">
            <input inputmode="numeric" placeholder="reps" value="${esc(s.reps)}" data-set="${ex.id}:${j}:reps" aria-label="Repetições da série ${j + 1}">
            <button class="check ${s.done ? 'on' : ''}" data-act="toggleSet" data-ex="${ex.id}" data-j="${j}" aria-label="Concluir série ${j + 1}">✓</button>
          </div>`).join('')}
        ${finished ? '' : `<button class="btn ghost block" style="margin-top:12px" data-act="exFinish" data-ex="${ex.id}">Concluir exercício${isLast ? '' : ' e descansar'}</button>`}
      </section>`;
  }

  const restHtml = () => {
    const r = store.active.rest;
    const label = r.kind === 'exercicio' ? 'Descanso entre exercícios' : 'Descanso entre séries';
    return `
    <div class="rest card" id="restCard">
      <div>
        <div class="eyebrow">${label}</div>
        <div class="restTime" id="restTime">${fmtClock(Math.max(0, r.endsAt - Date.now()))}</div>
      </div>
      <button class="btn ghost sm" data-act="skipRest">Pular</button>
    </div>`;
  };
  const alarmHtml = () => `
    <div class="rest card ok">
      <div>
        <div class="eyebrow">Descanso terminou</div>
        <strong>Hora de voltar ao treino!</strong>
      </div>
      <button class="btn sm primary auto" data-act="stopAlarm">Parar alarme</button>
    </div>`;

  function exerciseRestSec(exId) {
    const w = workoutById(store.active.workoutId);
    const ex = w && w.exercises.find(e => e.id === exId);
    return ex ? Math.max(0, Number(ex.rest) || 0) : 0;
  }

  function startRest(sec, kind) {
    if (!sec) return;
    audioUnlock();
    store.active.rest = { endsAt: Date.now() + sec * 1000, kind };
    stopAlarm();
    const slot = $('#restSlot');
    if (slot) slot.innerHTML = restHtml();
  }

  // Marca ou desmarca uma série e decide qual descanso começar
  function setDone(exId, j, done) {
    const a = store.active;
    a.logs[exId][j].done = done;
    if (!done) {
      if (a.exDone) delete a.exDone[exId];
    } else if (a.logs[exId].every(s => s.done)) {
      finishExercise(exId);
    } else {
      startRest(exerciseRestSec(exId), 'serie');
    }
    saveActiveDebounced();
    route();
  }

  // Encerra o exercício e, se não for o último, começa o descanso entre exercícios
  function finishExercise(exId) {
    const a = store.active;
    a.exDone = a.exDone || {};
    a.exDone[exId] = true;
    const w = workoutById(a.workoutId);
    const isLast = !w || w.exercises[w.exercises.length - 1]?.id === exId;
    if (!isLast) startRest(getExRest(), 'exercicio');
  }

  function finishRest() {
    store.active.rest = null;
    startAlarm();
    const slot = $('#restSlot');
    if (slot) slot.innerHTML = alarmHtml();
    saveActiveDebounced();
  }

  let ticker = null;
  const startTicker = () => { if (!ticker) ticker = setInterval(tick, 250); };
  const stopTicker = () => { clearInterval(ticker); ticker = null; };

  function tick() {
    const a = store.active;
    if (!a) return stopTicker();
    const clock = $('#clock');
    if (clock) clock.textContent = fmtClock(elapsedNow());
    if (a.rest) {
      const left = a.rest.endsAt - Date.now();
      if (left <= 0) return finishRest();
      if (!$('#restTime')) { const slot = $('#restSlot'); if (slot) slot.innerHTML = restHtml(); }
      const t = $('#restTime');
      if (t) t.textContent = fmtClock(left);
    }
  }

  async function finishSession() {
    const a = store.active;
    if (!confirm('Finalizar o treino e salvar no histórico?')) return;
    const durationSec = Math.round(elapsedNow() / 1000);
    const w = workoutById(a.workoutId);
    const exercises = (w ? w.exercises : []).map(ex => ({
      name: ex.name,
      sets: (a.logs[ex.id] || []).map(s => ({ weight: s.weight, reps: s.reps, done: s.done })),
    }));
    const session = { id: a.id, workoutId: a.workoutId, name: a.name, date: todayIso(), durationSec, exercises };
    try {
      await saveSessionRemote(session);
      stopAlarm();
      releaseAwake();
      store.active = null;
      await saveActiveRemote();
    } catch (e) { return fail(e); }
    store.sessions.unshift(session);
    alertRest();
    toast(`Treino concluído em ${fmtDur(durationSec)}!`);
    go('#/');
    route();
  }

  // ---------- Histórico ----------
  function renderHistory() {
    const list = store.sessions;
    if (!list.length) return `<h1>Histórico</h1><p class="muted">Nenhum treino concluído ainda.</p>`;
    return `
      <h1>Histórico</h1>
      <p class="muted">${list.length} treino(s) concluído(s)</p>
      ${list.map(s => {
        const [y, m, d] = s.date.split('-');
        const done = s.exercises.reduce((a, ex) => a + ex.sets.filter(x => x.done).length, 0);
        return `
        <section class="card">
          <div class="row between">
            <div>
              <div class="muted">${d}/${m}/${y}</div>
              <h3>${esc(s.name)}</h3>
            </div>
            <span class="pill">${fmtDur(s.durationSec)}</span>
          </div>
          <div class="stack" style="margin-top:12px">
            ${s.exercises.map(ex => {
              const ok = ex.sets.filter(x => x.done).length;
              const best = ex.sets.reduce((b, x) => Math.max(b, Number(String(x.weight).replace(',', '.')) || 0), 0);
              return `<div class="row between"><span>${esc(ex.name)}</span><span class="muted">${ok}/${ex.sets.length} séries${best ? ` · ${best} kg` : ''}</span></div>`;
            }).join('')}
          </div>
          <div class="row between" style="margin-top:12px">
            <span class="muted">${done} série(s) concluída(s)</span>
            <button class="btn sm danger" data-act="delSession" data-id="${s.id}">Excluir</button>
          </div>
        </section>`;
      }).join('')}
    `;
  }

  // ---------- Ações ----------
  const A = {
    go: el => go(el.dataset.to),
    back: () => { draft = null; go('#/treinos'); },
    newWorkout: () => openEditor(null),
    edit: el => openEditor(el.dataset.id),
    dup: el => duplicateWorkout(el.dataset.id),
    delWorkout: el => deleteWorkout(el.dataset.id),
    addPreset: async el => {
      const p = window.MT.presets[+el.dataset.i];
      const w = {
        id: uid(), name: p.name, muscle: p.muscle, notes: p.notes || '',
        exercises: p.exercises.map(e => ({ id: uid(), name: e.name, sets: e.sets, reps: e.reps, weight: '', rest: e.rest, notes: '' })),
      };
      try { await saveWorkoutRemote(w, store.workouts.length); } catch (e) { return fail(e); }
      store.workouts.push(w);
      toast('Treino adicionado à sua lista.');
      route();
    },
    wUp: el => moveWorkout(+el.dataset.i, -1),
    wDown: el => moveWorkout(+el.dataset.i, 1),
    deleteDraft: async () => {
      if (!confirm('Excluir este treino?')) return;
      try { await deleteWorkoutRemote(draft.id); } catch (e) { return fail(e); }
      store.workouts = store.workouts.filter(w => w.id !== draft.id);
      Object.keys(store.schedule).forEach(k => { if (store.schedule[k] === draft.id) delete store.schedule[k]; });
      draft = null; toast('Treino excluído.'); go('#/treinos'); route();
    },
    addEx: () => { draft.exercises.push(newEx()); route(); },
    exUp: el => { const i = +el.dataset.i; [draft.exercises[i - 1], draft.exercises[i]] = [draft.exercises[i], draft.exercises[i - 1]]; route(); },
    exDown: el => { const i = +el.dataset.i; [draft.exercises[i + 1], draft.exercises[i]] = [draft.exercises[i], draft.exercises[i + 1]]; route(); },
    exDel: el => { draft.exercises.splice(+el.dataset.i, 1); route(); },
    saveWorkout: () => saveWorkout(),
    startWorkout: el => startSession(el.dataset.id),
    resumeSession: () => go('#/sessao'),
    pause: async () => {
      const a = store.active; a.elapsed = elapsedNow(); a.running = false;
      route();
      try { await saveActiveRemote(); } catch (e) { fail(e); }
    },
    resume: async () => {
      const a = store.active; a.startedAt = Date.now(); a.running = true;
      route();
      try { await saveActiveRemote(); } catch (e) { fail(e); }
    },
    finish: () => finishSession(),
    cancelSession: async () => {
      if (!confirm('Cancelar este treino? Os dados não serão salvos.')) return;
      stopAlarm();
      releaseAwake();
      store.active = null;
      try { await saveActiveRemote(); } catch (e) { fail(e); }
      go('#/'); route();
    },
    toggleSet: el => {
      const j = +el.dataset.j;
      setDone(el.dataset.ex, j, !store.active.logs[el.dataset.ex][j].done);
    },
    setPlus: el => {
      const j = store.active.logs[el.dataset.ex].findIndex(s => !s.done);
      if (j >= 0) setDone(el.dataset.ex, j, true);
    },
    setMinus: el => {
      const j = store.active.logs[el.dataset.ex].map(s => s.done).lastIndexOf(true);
      if (j >= 0) setDone(el.dataset.ex, j, false);
    },
    exFinish: el => {
      finishExercise(el.dataset.ex);
      saveActiveDebounced();
      route();
    },
    skipRest: () => {
      store.active.rest = null;
      stopAlarm();
      saveActiveDebounced();
      route();
    },
    stopAlarm: () => stopAlarm(),
    delSession: async el => {
      if (!confirm('Excluir este registro do histórico?')) return;
      try { await deleteSessionRemote(el.dataset.id); } catch (e) { return fail(e); }
      store.sessions = store.sessions.filter(s => s.id !== el.dataset.id);
      route();
    },
    toggleAuth: () => { authMode = authMode === 'login' ? 'signup' : 'login'; renderAuth(); },
    logout: () => logout(),
  };

  let activeTimer;
  function saveActiveDebounced() {
    clearTimeout(activeTimer);
    activeTimer = setTimeout(() => saveActiveRemote().catch(fail), 400);
  }

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || !A[el.dataset.act]) return;
    A[el.dataset.act](el, e);
  });

  // Campos do editor e da sessão: atualiza o estado sem re-renderizar (preserva o foco)
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.set && store.active) {
      const [exId, j, f] = t.dataset.set.split(':');
      store.active.logs[exId][+j][f] = t.value;
      saveActiveDebounced();
    } else if (t.dataset.d && draft) {
      draft[t.dataset.d] = t.value;
    } else if (t.dataset.ex !== undefined && draft) {
      const ex = draft.exercises[+t.dataset.ex];
      const f = t.dataset.f;
      ex[f] = (f === 'sets' || f === 'rest') ? Number(t.value) : t.value;
    }
  });

  document.addEventListener('change', async e => {
    const t = e.target;
    if (t.id === 'avatarInput') {
      uploadAvatar(t.files[0]);
      t.value = '';
      return;
    }
    if (t.dataset.pref === 'exRest') {
      const v = Math.max(0, Number(t.value) || 0);
      setExRest(v);
      t.value = v;
      toast('Descanso entre exercícios salvo.');
      return;
    }
    if (t.dataset.sched !== undefined) {
      const dow = t.dataset.sched;
      if (t.value) store.schedule[dow] = t.value; else delete store.schedule[dow];
      try { await saveScheduleRemote(dow); toast('Programação atualizada.'); } catch (err) { fail(err); }
    }
  });

  document.addEventListener('submit', e => {
    if (e.target.id === 'profileForm') { e.preventDefault(); saveProfile(); }
  });

  // ---------- Inicialização ----------
  sb.auth.onAuthStateChange(async (_event, session) => {
    user = session?.user ?? null;
    if (user) {
      if (loadedFor !== user.id) {
        try {
          $('#app').innerHTML = '<p class="muted">Carregando seus treinos…</p>';
          await loadAll();
          loadedFor = user.id;
        } catch (e) {
          toast('Não foi possível carregar seus dados.');
          console.error(e);
        }
      }
      document.body.classList.remove('logged-out');
    } else {
      loadedFor = null;
      store.workouts = []; store.schedule = {}; store.sessions = []; store.active = null;
      draft = null;
      stopTicker();
    }
    if (!location.hash) history.replaceState(null, '', '#/');
    route();
  });

  window.addEventListener('hashchange', route);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
