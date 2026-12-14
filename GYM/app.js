(() => {
  'use strict';

  // ---------- Banco local (IndexedDB) ----------
  const DB = {
    db: null,
    open() {
      return new Promise((ok, err) => {
        const req = indexedDB.open('mytraining', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('kv');
        req.onsuccess = () => { this.db = req.result; ok(); };
        req.onerror = () => err(req.error);
      });
    },
    get(key) {
      return new Promise((ok, err) => {
        const r = this.db.transaction('kv').objectStore('kv').get(key);
        r.onsuccess = () => ok(r.result);
        r.onerror = () => err(r.error);
      });
    },
    put(key, value) {
      return new Promise((ok, err) => {
        const t = this.db.transaction('kv', 'readwrite');
        t.objectStore('kv').put(value, key);
        t.oncomplete = () => ok();
        t.onerror = () => err(t.error);
      });
    },
  };

  const store = { workouts: [], schedule: {}, sessions: [], active: null };
  const persist = key => DB.put(key, store[key]).catch(() => toast('Não foi possível salvar.'));

  // ---------- Utilidades ----------
  const $ = (s, el = document) => el.querySelector(s);
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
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
    toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
  }

  // ---------- Áudio e vibração do descanso ----------
  let audioCtx = null;
  function audioUnlock() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (_) { /* sem áudio */ }
  }
  function beep(freq = 880, delay = 0) {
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

  // ---------- Navegação ----------
  let ready = false;
  const go = to => { if (location.hash === to) route(); else location.hash = to; };

  function route() {
    if (!ready) return;
    const [name, id] = location.hash.replace(/^#\/?/, '').split('/');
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
      else app.innerHTML = renderHome();
    }

    const tab = name === 'treinos' || name === 'treino' ? 'workouts' : name === 'historico' ? 'history' : name === 'sessao' ? '' : 'home';
    document.querySelectorAll('#tabbar a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
    window.scrollTo(0, 0);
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

    const list = store.workouts.length ? store.workouts.map(w => `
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
          <button class="btn sm danger" data-act="delWorkout" data-id="${w.id}">Excluir</button>
        </div>
      </div>`).join('') : `<p class="muted">Nenhum treino ainda.</p>`;

    return `
      <h1>Treinos</h1>
      <p class="muted">Monte sua semana e gerencie seus treinos.</p>

      <button class="btn primary" data-act="newWorkout">+ Novo treino</button>

      <h2 style="margin-top:22px">Programação semanal</h2>
      <section class="card">${schedule}</section>

      <h2>Meus treinos</h2>
      ${list}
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
    const n = d => d; // mantém leitura clara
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

  function saveWorkout() {
    const name = draft.name.trim();
    if (!name) return toast('Dê um nome ao treino.');
    if (draft.exercises.some(ex => !ex.name.trim())) return toast('Preencha o nome de todos os exercícios.');
    draft.exercises.forEach(ex => {
      ex.sets = Math.max(1, Number(ex.sets) || 1);
      ex.rest = Math.max(0, Number(ex.rest) || 0);
    });
    draft.name = name;
    if (draft.id) {
      const i = store.workouts.findIndex(w => w.id === draft.id);
      if (i >= 0) store.workouts[i] = draft;
    } else {
      draft.id = uid();
      store.workouts.push(draft);
    }
    persist('workouts');
    draft = null;
    toast('Treino salvo.');
    go('#/treinos');
    route();
  }

  function duplicateWorkout(id) {
    const w = workoutById(id);
    if (!w) return;
    const copy = JSON.parse(JSON.stringify(w));
    copy.id = uid();
    copy.name = `${w.name} (cópia)`;
    copy.exercises.forEach(ex => { ex.id = uid(); });
    store.workouts.push(copy);
    persist('workouts');
    toast('Treino duplicado.');
    route();
  }

  function deleteWorkout(id) {
    const w = workoutById(id);
    if (!w || !confirm(`Excluir "${w.name}"?`)) return;
    store.workouts = store.workouts.filter(x => x.id !== id);
    Object.keys(store.schedule).forEach(k => { if (store.schedule[k] === id) delete store.schedule[k]; });
    persist('workouts');
    persist('schedule');
    toast('Treino excluído.');
    route();
  }

  // ---------- Sessão de treino e cronômetros ----------
  const elapsedNow = () => {
    const a = store.active;
    return a.elapsed + (a.running ? Date.now() - a.startedAt : 0);
  };

  function startSession(wid) {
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
    store.active = { id: uid(), workoutId: wid, name: w.name, startedAt: Date.now(), elapsed: 0, running: true, logs, rest: null };
    persist('active');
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

      <div id="restSlot">${a.rest ? restHtml() : ''}</div>

      ${exs.map((ex, i) => exerciseRun(ex, i, a.logs[ex.id] || [])).join('') || '<p class="muted">Este treino não tem exercícios.</p>'}

      <button class="btn danger block" data-act="cancelSession" style="margin-top:6px">Cancelar treino</button>
    `;
  }

  function exerciseRun(ex, i, sets) {
    return `
      <section class="card ex-run">
        <div class="row between">
          <div>
            <div class="muted">Exercício ${i + 1}</div>
            <h3>${esc(ex.name)}</h3>
          </div>
          <span class="pill">${esc(ex.sets)}× ${esc(ex.reps)}${ex.rest ? ` · ${ex.rest}s` : ''}</span>
        </div>
        ${ex.notes ? `<p class="note">${esc(ex.notes)}</p>` : ''}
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
      </section>`;
  }

  const restHtml = () => `
    <div class="rest card" id="restCard">
      <div>
        <div class="eyebrow">Descanso</div>
        <div class="restTime" id="restTime">${fmtClock(Math.max(0, store.active.rest.endsAt - Date.now()))}</div>
      </div>
      <button class="btn ghost sm" data-act="skipRest">Pular</button>
    </div>`;

  function exerciseRestSec(exId) {
    const w = workoutById(store.active.workoutId);
    const ex = w && w.exercises.find(e => e.id === exId);
    return ex ? Math.max(0, Number(ex.rest) || 0) : 0;
  }

  function startRest(sec) {
    const a = store.active;
    if (!sec) return;
    a.rest = { endsAt: Date.now() + sec * 1000 };
    persist('active');
    const slot = $('#restSlot');
    if (slot) slot.innerHTML = restHtml();
  }

  function finishRest() {
    const a = store.active;
    a.rest = null;
    persist('active');
    alertRest();
    const slot = $('#restSlot');
    if (slot) {
      slot.innerHTML = `<div class="rest card ok"><strong>Descanso concluído. Próxima série!</strong></div>`;
      setTimeout(() => {
        const s = $('#restSlot');
        if (s && s.querySelector('.ok')) s.innerHTML = '';
      }, 4000);
    }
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

  function finishSession() {
    const a = store.active;
    if (!confirm('Finalizar o treino e salvar no histórico?')) return;
    const durationSec = Math.round(elapsedNow() / 1000);
    const w = workoutById(a.workoutId);
    const exercises = (w ? w.exercises : []).map(ex => ({
      name: ex.name,
      sets: (a.logs[ex.id] || []).map(s => ({ weight: s.weight, reps: s.reps, done: s.done })),
    }));
    store.sessions.push({
      id: a.id, workoutId: a.workoutId, name: a.name, date: todayIso(), durationSec, exercises,
    });
    store.active = null;
    persist('sessions');
    persist('active');
    alertRest();
    toast(`Treino concluído em ${fmtDur(durationSec)}!`);
    go('#/');
    route();
  }

  // ---------- Histórico ----------
  function renderHistory() {
    const list = [...store.sessions].sort((x, y) => (y.date > x.date ? 1 : y.date < x.date ? -1 : 0));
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
    deleteDraft: () => {
      if (!confirm('Excluir este treino?')) return;
      store.workouts = store.workouts.filter(w => w.id !== draft.id);
      Object.keys(store.schedule).forEach(k => { if (store.schedule[k] === draft.id) delete store.schedule[k]; });
      persist('workouts'); persist('schedule');
      draft = null; toast('Treino excluído.'); go('#/treinos'); route();
    },
    addEx: () => { draft.exercises.push(newEx()); route(); },
    exUp: el => { const i = +el.dataset.i; [draft.exercises[i - 1], draft.exercises[i]] = [draft.exercises[i], draft.exercises[i - 1]]; route(); },
    exDown: el => { const i = +el.dataset.i; [draft.exercises[i + 1], draft.exercises[i]] = [draft.exercises[i], draft.exercises[i + 1]]; route(); },
    exDel: el => { draft.exercises.splice(+el.dataset.i, 1); route(); },
    saveWorkout: () => saveWorkout(),
    startWorkout: el => startSession(el.dataset.id),
    resumeSession: () => go('#/sessao'),
    pause: () => { const a = store.active; a.elapsed = elapsedNow(); a.running = false; persist('active'); route(); },
    resume: () => { const a = store.active; a.startedAt = Date.now(); a.running = true; persist('active'); route(); },
    finish: () => finishSession(),
    cancelSession: () => {
      if (!confirm('Cancelar este treino? Os dados não serão salvos.')) return;
      store.active = null; persist('active'); go('#/'); route();
    },
    toggleSet: el => {
      const s = store.active.logs[el.dataset.ex][+el.dataset.j];
      s.done = !s.done;
      el.classList.toggle('on', s.done);
      el.closest('.setrow').classList.toggle('done', s.done);
      persist('active');
      if (s.done) startRest(exerciseRestSec(el.dataset.ex));
    },
    skipRest: () => {
      store.active.rest = null;
      persist('active');
      const slot = $('#restSlot'); if (slot) slot.innerHTML = '';
    },
    delSession: el => {
      if (!confirm('Excluir este registro do histórico?')) return;
      store.sessions = store.sessions.filter(s => s.id !== el.dataset.id);
      persist('sessions'); route();
    },
  };

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || !A[el.dataset.act]) return;
    A[el.dataset.act](el, e);
  });

  // Campos do editor: atualiza o rascunho sem re-renderizar (preserva o foco)
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.set && store.active) {
      const [exId, j, f] = t.dataset.set.split(':');
      store.active.logs[exId][+j][f] = t.value;
      clearTimeout(document._pt);
      document._pt = setTimeout(() => persist('active'), 300);
    } else if (t.dataset.d && draft) {
      draft[t.dataset.d] = t.value;
    } else if (t.dataset.ex !== undefined && draft) {
      const ex = draft.exercises[+t.dataset.ex];
      const f = t.dataset.f;
      ex[f] = (f === 'sets' || f === 'rest') ? Number(t.value) : t.value;
    }
  });

  document.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.sched !== undefined) {
      const dow = t.dataset.sched;
      if (t.value) store.schedule[dow] = t.value; else delete store.schedule[dow];
      persist('schedule');
      toast('Programação atualizada.');
    }
  });

  // ---------- Inicialização ----------
  async function init() {
    await DB.open();
    const [w, s, ss, a] = await Promise.all([
      DB.get('workouts'), DB.get('schedule'), DB.get('sessions'), DB.get('active'),
    ]);
    store.workouts = w || [];
    store.schedule = s || {};
    store.sessions = ss || [];
    store.active = a || null;
    ready = true;
    if (!location.hash) history.replaceState(null, '', '#/');
    window.addEventListener('hashchange', route);
    route();
  }

  init().catch(() => {
    $('#app').innerHTML = `<p class="muted">Não foi possível abrir o armazenamento local deste navegador.</p>`;
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
