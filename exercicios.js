// Biblioteca de exercícios e treinos prontos.
// As demonstrações são ilustrações animadas (bonecos em duas posições), desenhadas em SVG.
// Não são fotos nem GIFs reais.
(() => {
  'use strict';

  const L = { T: 58, UA: 38, FA: 34, TH: 52, SH: 50 }; // comprimentos dos segmentos
  const GROUND = 248;
  const ANKLE = [110, GROUND];
  const rad = d => (d * Math.PI) / 180;

  // Duas posições (A e B) por exercício, em graus.
  // t: tronco (0 = em pé, positivo = inclinado para a frente)
  // ua / fa: braço superior / antebraço (0 = para baixo, 90 = para a frente)
  // g / d: coxa / canela (0 = para baixo, positivo = para a frente)
  // hip: posição fixa do quadril (usado quando o corpo está deitado)
  const DEMOS = {
    'Agachamento livre': {
      a: { t: 4, ua: 70, fa: 70, g: 0, d: 0 },
      b: { t: 38, ua: 70, fa: 70, g: 92, d: -22 },
    },
    'Levantamento terra': {
      a: { t: 40, ua: 0, fa: 0, g: 60, d: -10 },
      b: { t: 4, ua: 0, fa: 0, g: 0, d: 0 },
    },
    'Remada curvada': {
      a: { t: 50, ua: 0, fa: 0, g: 60, d: -10 },
      b: { t: 50, ua: -80, fa: -140, g: 60, d: -10 },
    },
    'Supino reto': {
      bench: true,
      a: { hip: [160, 205], t: -90, ua: 180, fa: 180, g: 0, d: 0 },
      b: { hip: [160, 205], t: -90, ua: 95, fa: -80, g: 0, d: 0 },
    },
    'Desenvolvimento': {
      a: { t: 2, ua: 90, fa: 180, g: 0, d: 0 },
      b: { t: 2, ua: 170, fa: 178, g: 0, d: 0 },
    },
    'Tríceps na polia': {
      a: { t: 6, ua: 10, fa: 90, g: 0, d: 0 },
      b: { t: 6, ua: 10, fa: 10, g: 0, d: 0 },
    },
    'Rosca direta': {
      a: { t: 3, ua: 4, fa: 0, g: 0, d: 0 },
      b: { t: 3, ua: 4, fa: 160, g: 0, d: 0 },
    },
  };

  // Textos de execução (português)
  const LIB = {
    'Supino reto': {
      grupo: 'Peito',
      passos: [
        'Deite no banco com os pés firmes no chão e a barra sobre o peito, na largura dos ombros.',
        'Desça a barra devagar até encostar de leve no meio do peito.',
        'Empurre a barra para cima até os braços quase estenderem, sem travar os cotovelos.',
      ],
      dica: 'Escápulas juntas e para trás durante todo o movimento.',
    },
    'Desenvolvimento': {
      grupo: 'Ombros',
      passos: [
        'Sentado ou em pé, segure a barra na altura dos ombros.',
        'Empurre a barra para cima até os braços estenderem.',
        'Desça devagar de volta à altura dos ombros.',
      ],
      dica: 'Abdômen contraído e lombar sem arquear demais.',
    },
    'Tríceps na polia': {
      grupo: 'Tríceps',
      passos: [
        'De frente para a polia, cotovelos colados ao corpo.',
        'Empurre a barra para baixo até estender totalmente os braços.',
        'Volte devagar até o antebraço ficar quase na horizontal.',
      ],
      dica: 'Só os antebraços se movem; os cotovelos não saem do lugar.',
    },
    'Agachamento livre': {
      grupo: 'Pernas',
      passos: [
        'Pés na largura dos ombros, barra apoiada nas costas.',
        'Empurre o quadril para trás e dobre os joelhos até as coxas ficarem quase paralelas ao chão.',
        'Suba empurrando o chão com os pés.',
      ],
      dica: 'Joelhos seguem a direção dos pés e o peito fica erguido.',
    },
    'Levantamento terra': {
      grupo: 'Costas e posterior',
      passos: [
        'Pés na largura do quadril, barra junto às canelas, costas retas.',
        'Empurre o chão com as pernas e estenda o quadril levando a barra junto ao corpo.',
        'Desça controlando a barra de volta ao chão.',
      ],
      dica: 'Barra sempre rente ao corpo. Nunca arredonde a lombar.',
    },
    'Remada curvada': {
      grupo: 'Costas',
      passos: [
        'Incline o tronco à frente, costas retas e joelhos levemente flexionados.',
        'Puxe a barra em direção ao abdômen, com os cotovelos para trás.',
        'Desça devagar até os braços estenderem.',
      ],
      dica: 'Tronco parado; o movimento vem dos braços e das costas.',
    },
    'Rosca direta': {
      grupo: 'Bíceps',
      passos: [
        'Em pé, segure a barra na largura dos ombros, cotovelos colados ao corpo.',
        'Dobre os cotovelos e leve a barra até a altura dos ombros.',
        'Desça devagar até os braços quase estenderem.',
      ],
      dica: 'Não balance o corpo para ajudar.',
    },
  };

  // Treinos prontos
  const PRESETS = [
    {
      name: 'Treino A — Peito, ombro e tríceps',
      muscle: 'Peito, ombro e tríceps',
      notes: 'Treino pronto. Ajuste carga e descanso.',
      exercises: [
        { name: 'Supino reto', sets: 4, reps: '8-10', rest: 90 },
        { name: 'Desenvolvimento', sets: 3, reps: '8-10', rest: 90 },
        { name: 'Tríceps na polia', sets: 3, reps: '12', rest: 60 },
      ],
    },
    {
      name: 'Treino B — Pernas e posterior',
      muscle: 'Pernas e posterior',
      notes: 'Treino pronto. Ajuste carga e descanso.',
      exercises: [
        { name: 'Agachamento livre', sets: 4, reps: '8', rest: 120 },
        { name: 'Levantamento terra', sets: 3, reps: '6', rest: 150 },
      ],
    },
    {
      name: 'Treino C — Costas e bíceps',
      muscle: 'Costas e bíceps',
      notes: 'Treino pronto. Ajuste carga e descanso.',
      exercises: [
        { name: 'Remada curvada', sets: 4, reps: '10', rest: 90 },
        { name: 'Rosca direta', sets: 3, reps: '12', rest: 60 },
      ],
    },
  ];

  // ---------- Desenho do boneco ----------
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (name, attrs) => {
    const e = document.createElementNS(NS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  };

  function solve(p) {
    let hip, knee = null;
    if (p.hip) {
      hip = p.hip;
    } else {
      knee = [ANKLE[0] - L.SH * Math.sin(rad(p.d)), ANKLE[1] - L.SH * Math.cos(rad(p.d))];
      hip = [knee[0] - L.TH * Math.sin(rad(p.g)), knee[1] - L.TH * Math.cos(rad(p.g))];
    }
    const neck = [hip[0] + L.T * Math.sin(rad(p.t)), hip[1] - L.T * Math.cos(rad(p.t))];
    const elbow = [neck[0] + L.UA * Math.sin(rad(p.ua)), neck[1] + L.UA * Math.cos(rad(p.ua))];
    const hand = [elbow[0] + L.FA * Math.sin(rad(p.fa)), elbow[1] + L.FA * Math.cos(rad(p.fa))];
    const head = [neck[0] + 14 * Math.sin(rad(p.t)), neck[1] - 14 * Math.cos(rad(p.t))];
    return { hip, neck, elbow, hand, head, knee, ankle: ANKLE };
  }

  const lerp = (a, b, u) => a + (b - a) * u;
  function mix(A, B, u) {
    const o = {};
    for (const k of ['t', 'ua', 'fa', 'g', 'd']) o[k] = lerp(A[k], B[k], u);
    if (A.hip) o.hip = [lerp(A.hip[0], B.hip[0], u), lerp(A.hip[1], B.hip[1], u)];
    return o;
  }

  function build(svg, d) {
    const body = { fill: 'none', stroke: 'currentColor', 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    svg.appendChild(mk('line', { x1: 20, y1: GROUND, x2: 240, y2: GROUND, stroke: '#2a3039', 'stroke-width': 3 }));
    if (d.bench) {
      svg.appendChild(mk('rect', { x: 70, y: 214, width: 150, height: 10, rx: 4, fill: '#2a3039' }));
      svg.appendChild(mk('rect', { x: 140, y: 224, width: 10, height: 24, fill: '#2a3039' }));
    }
    const p = {
      torso: svg.appendChild(mk('line', body)),
      ua: svg.appendChild(mk('line', body)),
      fa: svg.appendChild(mk('line', body)),
      th: svg.appendChild(mk('line', body)),
      sh: svg.appendChild(mk('line', body)),
      ft: svg.appendChild(mk('line', body)),
      head: svg.appendChild(mk('circle', { r: 12, fill: 'currentColor' })),
      hand: svg.appendChild(mk('circle', { r: 6, fill: '#22d3ee' })),
    };
    if (d.bench) { p.th.style.display = 'none'; p.sh.style.display = 'none'; p.ft.style.display = 'none'; }
    svg._p = p;
  }

  function draw(svg, d, u) {
    if (!svg._p) build(svg, d);
    const p = svg._p;
    const s = solve(mix(d.a, d.b, u));
    const seg = (ln, a, b) => {
      ln.setAttribute('x1', a[0]); ln.setAttribute('y1', a[1]);
      ln.setAttribute('x2', b[0]); ln.setAttribute('y2', b[1]);
    };
    seg(p.torso, s.hip, s.neck);
    seg(p.ua, s.neck, s.elbow);
    seg(p.fa, s.elbow, s.hand);
    if (s.knee) {
      seg(p.th, s.hip, s.knee);
      seg(p.sh, s.knee, s.ankle);
      seg(p.ft, s.ankle, [s.ankle[0] + 18, s.ankle[1]]);
    }
    p.head.setAttribute('cx', s.head[0]); p.head.setAttribute('cy', s.head[1]);
    p.hand.setAttribute('cx', s.hand[0]); p.hand.setAttribute('cy', s.hand[1]);
  }

  // Um único laço de animação para todas as demonstrações da tela
  const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function loop(now) {
    const u = still ? 0.5 : (1 - Math.cos((2 * Math.PI * now) / 2400)) / 2;
    document.querySelectorAll('svg[data-demo]').forEach(svg => {
      const d = DEMOS[svg.dataset.demo];
      if (d) draw(svg, d, u);
    });
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // Markup de uma demonstração (vazio se o exercício não tiver ilustração)
  function demoSvg(name, cls = 'demo-svg') {
    if (!DEMOS[name]) return '';
    return `<svg class="${cls}" data-demo="${name}" viewBox="0 0 260 260" role="img" aria-label="Demonstração: ${name}"></svg>`;
  }

  window.MT = {
    lib: LIB,
    presets: PRESETS,
    hasDemo: name => !!DEMOS[name],
    demoSvg,
    dica: name => (LIB[name] ? LIB[name].dica : ''),
    steps: name => (LIB[name] ? LIB[name].passos : []),
  };
})();
