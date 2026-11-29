// The browser script of the listening site (copied to its root as app.js). Each page says what it
// is in <body data-page>: "sentence" (one day), "record" (every day sent) or "words" (word list).
// What a person marks or chooses (learned sentences, audio settings, order) stays in their own
// browser; nothing is sent anywhere.
(() => {
  const store = {
    get(key, fallback) {
      try {
        const value = localStorage.getItem(key);
        return value == null ? fallback : JSON.parse(value);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // private mode or blocked storage: the choice lasts for this visit only
      }
    },
  };
  const known = new Set(store.get('fr-known', []));
  const saveKnown = () => store.set('fr-known', [...known]);
  // A page brought back by the browser's Back button (or a tab coming to the front) is shown from
  // memory without running this script again, so it rereads the marks and redraws itself.
  const onReturn = (redraw) => {
    const refresh = () => {
      known.clear();
      for (const id of store.get('fr-known', [])) known.add(id);
      redraw();
    };
    window.addEventListener('pageshow', (e) => e.persisted && refresh());
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && refresh());
    window.addEventListener('storage', (e) => e.key === 'fr-known' && refresh());
  };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const norm = (s) => String(s).toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae').normalize('NFD').replace(/[̀-ͯ]/g, '');
  const WEEKDAYS = '일월화수목금토';
  const utc = (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)));
  const day = (d) => `${+d.slice(4, 6)}/${+d.slice(6, 8)}(${WEEKDAYS[utc(d).getUTCDay()]})`;
  const ymd = (t) => t.toISOString().slice(0, 10).replace(/-/g, '');
  const data = () => JSON.parse($('data').textContent);

  // One day: the six voices play one after another by default, each player staying under its line.
  function sentence() {
    const id = document.body.dataset.id;
    const players = [...document.querySelectorAll('audio')];
    const opt = { chain: true, rate: 1, loop: false, ...store.get('fr-audio', {}) };
    const setRate = (p) => {
      p.defaultPlaybackRate = opt.rate;
      p.playbackRate = opt.rate;
    };
    const paint = () => {
      $('chain').textContent = `${opt.chain ? '✓ ' : ''}이어 듣기`;
      $('chain').setAttribute('aria-pressed', String(opt.chain));
      $('loop').textContent = `${opt.loop ? '✓ ' : ''}반복`;
      $('loop').setAttribute('aria-pressed', String(opt.loop));
      $('rate').textContent = opt.rate === 1 ? '속도 1×' : '속도 0.75×';
      $('known').textContent = known.has(id) ? '✓ 외웠어요' : '외웠어요로 표시';
      $('known').classList.toggle('on', known.has(id));
      players.forEach(setRate);
    };
    // Phones let a page start a player only after a tap on it; the first tap anywhere unlocks them all
    // silently, so the next voice can start by itself.
    let unlocked = false;
    const unlock = (except) => {
      if (unlocked) return;
      unlocked = true;
      for (const p of players) {
        if (p === except) continue;
        p.muted = true;
        p.play()
          .then(() => {
            p.pause();
            p.currentTime = 0;
          })
          .catch(() => {})
          .finally(() => {
            p.muted = false;
          });
      }
    };
    document.addEventListener('pointerdown', (e) => unlock(e.target), { once: true, capture: true });
    players.forEach((p, i) => {
      p.addEventListener('play', () => {
        setRate(p);
        for (const other of players) if (other !== p) other.pause();
        document.querySelectorAll('.playing').forEach((el) => el.classList.remove('playing'));
        p.closest('.voice')?.classList.add('playing');
      });
      p.addEventListener('ended', () => {
        p.closest('.voice')?.classList.remove('playing');
        if (!opt.chain) return;
        const next = players[i + 1] ?? (opt.loop ? players[0] : null);
        if (next) {
          next.currentTime = 0;
          next.play().catch(() => {});
        }
      });
    });
    $('playall').onclick = () => {
      unlock(players[0]);
      players[0].currentTime = 0;
      players[0].play().catch(() => {});
    };
    const toggle = (key) => () => {
      opt[key] = !opt[key];
      store.set('fr-audio', opt);
      paint();
    };
    $('chain').onclick = toggle('chain');
    $('loop').onclick = toggle('loop');
    $('rate').onclick = () => {
      opt.rate = opt.rate === 1 ? 0.75 : 1;
      store.set('fr-audio', opt);
      paint();
    };
    $('known').onclick = () => {
      if (known.has(id)) known.delete(id);
      else known.add(id);
      saveKnown();
      paint();
    };
    $('tools').hidden = false;
    onReturn(paint);
    paint();
  }

  // Every day sent: search, kind, year, month, order, only the ones not learned yet, a week to review,
  // and review cards.
  function record() {
    const days = data();
    const week = new URLSearchParams(location.search).get('week');
    const weekFrom = week && /^\d{8}$/.test(week) ? ymd(new Date(utc(week).getTime() - 6 * 86400000)) : null;
    const f = { q: $('q'), kind: $('kind'), y: $('y'), m: $('m'), sort: $('sort'), todo: $('todo') };
    let asc = store.get('fr-sort', 'desc') === 'asc';
    if (weekFrom) {
      $('week').hidden = false;
      $('week-range').textContent = `${day(weekFrom)} ~ ${day(week)}`;
      asc = true;
    }
    const years = [...new Set(days.map((x) => x.d.slice(0, 4)))].sort().reverse();
    f.y.innerHTML = `<option value="">전체 연도</option>${years.map((v) => `<option value="${v}">${v}년</option>`).join('')}`;
    const months = () => {
      const list = [...new Set(days.filter((x) => !f.y.value || x.d.startsWith(f.y.value)).map((x) => x.d.slice(4, 6)))].sort();
      const current = f.m.value;
      f.m.innerHTML = `<option value="">전체 월</option>${list.map((v) => `<option value="${v}">${+v}월</option>`).join('')}`;
      f.m.value = list.includes(current) ? current : '';
    };
    const rows = () => {
      const words = norm(f.q.value).split(/\s+/).filter(Boolean);
      return days
        .filter(
          (x) =>
            (!weekFrom || (x.d >= weekFrom && x.d <= week)) &&
            (!f.kind.value || x.kind === f.kind.value) &&
            (!f.y.value || x.d.startsWith(f.y.value)) &&
            (!f.m.value || x.d.slice(4, 6) === f.m.value) &&
            (!f.todo.checked || !known.has(x.id)) &&
            words.every((w) => norm(`${x.fr} ${x.ko} ${x.by}`).includes(w)),
        )
        .sort((a, b) => (asc ? a.d.localeCompare(b.d) : b.d.localeCompare(a.d)));
    };
    const draw = () => {
      f.sort.textContent = asc ? '오래된순 ↑' : '최신순 ↓';
      const shown = rows();
      const learned = days.filter((x) => known.has(x.id)).length;
      $('count').textContent = `${shown.length}일${shown.length < days.length ? ` / 전체 ${days.length}일` : ''} · 외운 문장 ${learned}개`;
      const groups = new Map();
      for (const x of shown) {
        const key = `${x.d.slice(0, 4)}년 ${+x.d.slice(4, 6)}월`;
        groups.set(key, [...(groups.get(key) ?? []), x]);
      }
      $('list').innerHTML = shown.length
        ? [...groups]
            .map(
              ([key, xs]) =>
                `<section class="card"><h2>${key}</h2>${xs
                  .map(
                    (x) =>
                      `<a class="ex row-link" href="d/${encodeURIComponent(x.id)}.html"><span class="date">${day(x.d)}</span>` +
                      `<span class="tag">${esc(x.kind)}</span>${known.has(x.id) ? '<span class="tag on">✓ 외움</span>' : ''}` +
                      `<span class="f" lang="fr">${esc(x.fr)}</span><span class="k">${esc(x.ko)}</span></a>`,
                  )
                  .join('')}</section>`,
            )
            .join('')
        : '<section class="card"><p>찾는 문장이 없습니다.</p></section>';
    };
    f.q.addEventListener('input', draw);
    f.kind.addEventListener('change', draw);
    f.todo.addEventListener('change', draw);
    f.m.addEventListener('change', draw);
    f.y.addEventListener('change', () => {
      months();
      draw();
    });
    f.sort.addEventListener('click', () => {
      asc = !asc;
      if (!weekFrom) store.set('fr-sort', asc ? 'asc' : 'desc');
      draw();
    });

    // Review cards: French first, the meaning on a tap, from the days the filters show.
    let deck = [];
    let card = null;
    const deal = () => {
      if (!deck.length) deck = rows().sort(() => Math.random() - 0.5);
      card = deck.pop();
      if (!card) {
        $('card-fr').textContent = '보여 줄 문장이 없습니다. 검색·필터를 바꿔 보세요.';
        $('card-back').hidden = true;
        $('card-show').hidden = true;
        return;
      }
      $('card-fr').textContent = card.fr;
      $('card-ko').textContent = card.ko;
      $('card-by').textContent = `${day(card.d)} · ${card.by}`;
      $('card-link').href = `d/${encodeURIComponent(card.id)}.html`;
      $('card-back').hidden = true;
      $('card-show').hidden = false;
      $('card-known').textContent = known.has(card.id) ? '✓ 외웠어요' : '외웠어요';
    };
    $('cards').onclick = () => {
      deck = [];
      $('cardbox').hidden = false;
      deal();
    };
    $('card-show').onclick = () => {
      $('card-back').hidden = false;
      $('card-show').hidden = true;
    };
    $('card-next').onclick = deal;
    $('card-known').onclick = () => {
      if (card) {
        known.add(card.id);
        saveKnown();
        draw();
      }
      deal();
    };
    $('card-close').onclick = () => {
      $('cardbox').hidden = true;
    };

    $('bar').hidden = false;
    onReturn(draw);
    months();
    draw();
  }

  // Every word of the days sent, searchable, each linked to its day.
  function words() {
    const list = data();
    const draw = () => {
      const terms = norm($('q').value).split(/\s+/).filter(Boolean);
      const shown = list.filter((x) => terms.every((t) => norm(`${x.w} ${x.m}`).includes(t)));
      $('count').textContent = `${shown.length}개${shown.length < list.length ? ` / 전체 ${list.length}개` : ''}`;
      $('list').innerHTML = shown.length
        ? `<section class="card">${shown
            .map((x) => `<a class="ex row-link" href="d/${encodeURIComponent(x.id)}.html"><b lang="fr">${esc(x.w)}</b> — ${esc(x.m)}<span class="k">${day(x.d)}</span></a>`)
            .join('')}</section>`
        : '<section class="card"><p>찾는 단어가 없습니다.</p></section>';
    };
    $('q').addEventListener('input', draw);
    $('bar').hidden = false;
    draw();
  }

  const page = document.body.dataset.page;
  if (page === 'sentence') sentence();
  if (page === 'record') record();
  if (page === 'words') words();
})();
