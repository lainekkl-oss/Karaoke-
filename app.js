// Ссылка на экспорт CSV из вашей Google Таблицы "Караоке-каталог"
// (Чтобы ссылка работала без ограничений, таблица должна быть открыта для просмотра по ссылке
// или опубликована через Файл -> Поделиться -> Опубликовать в интернете -> CSV)
const CSV_URL = "https://docs.google.com/spreadsheets/d/12HBui-FLucIcnGDAeeKshuiRGL804qLdi2fKcrb0Q-M/export?format=csv";
const PAGE_SIZE = 100;
const DEFAULT_PRICE = "100 ₽";

const state = {
  songs: [],
  query: "",
  genre: "",
  vocal: "",
  language: "",
  limit: PAGE_SIZE,
};

const els = {
  searchInput: document.getElementById("searchInput"),
  clearBtn: document.getElementById("clearBtn"),
  genreFilter: document.getElementById("genreFilter"),
  vocalFilter: document.getElementById("vocalFilter"),
  languageFilter: document.getElementById("languageFilter"),
  statusBar: document.getElementById("statusBar"),
  catalogBody: document.getElementById("catalogBody"),
  loadMoreBtn: document.getElementById("loadMoreBtn"),
  toggleRulesBtn: document.getElementById("toggleRulesBtn"),
  rulesPanel: document.getElementById("rulesPanel"),
};

if (els.toggleRulesBtn && els.rulesPanel) {
  els.toggleRulesBtn.addEventListener("click", () => {
    const isOpen = !els.rulesPanel.hidden;
    els.rulesPanel.hidden = isOpen;
    els.toggleRulesBtn.setAttribute("aria-expanded", String(!isOpen));
  });
}

function normalize(str = "") {
  return String(str)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  if (Math.abs(m - n) > 3) return 4;

  const prev = new Array(n + 1);
  const curr = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n" || (ch === "\r" && next === "\n")) {
      row.push(field.trim());
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
      field = "";
      if (ch === "\r") i++;
    } else {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field.trim());
    if (row.some((v) => v !== "")) rows.push(row);
  }
  return rows;
}

function formatPrice(raw) {
  const val = String(raw || "").trim();
  if (!val) return DEFAULT_PRICE;
  if (/^\d+([.,]\d+)?$/.test(val)) return `${val} ₽`;
  return val;
}

function rowsToSongs(rows) {
  if (!rows.length) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const idx = (name) => headers.indexOf(name);

  return rows.slice(1).map((r, i) => {
    const artist = r[idx("artist")] || "";
    const title = r[idx("title")] || "";
    const tags = r[idx("tags")] || "";
    const aliases = r[idx("search_aliases")] || "";
    const priceIdx = idx("price");
    const rawPrice = priceIdx >= 0 ? r[priceIdx] : "";

    const normArtist = normalize(artist);
    const normTitle = normalize(title);
    const normCombined = normalize(`${artist} ${title} ${tags} ${aliases}`);

    return {
      id: r[idx("id")] || String(i + 1),
      artist,
      title,
      genre: r[idx("genre")] || "",
      vocal_type: r[idx("vocal_type")] || "",
      language: r[idx("language")] || "",
      tags,
      price: formatPrice(rawPrice),
      normArtist,
      normTitle,
      normCombined,
      tokens: normCombined.split(" ").filter(Boolean),
    };
  });
}

function scoreSong(song, q, qTokens) {
  if (!q) return 0;

  if (song.normTitle === q || song.normArtist === q) return 100;
  if (song.normCombined.includes(q)) return 80;

  let matchedTokens = 0;
  let bestDist = Infinity;

  for (const qt of qTokens) {
    const maxDist = qt.length <= 3 ? 1 : qt.length <= 6 ? 2 : 3;
    let ok = false;

    for (const tt of song.tokens) {
      if (tt.startsWith(qt)) {
        ok = true;
        bestDist = Math.min(bestDist, 0);
        break;
      }
      if (Math.abs(tt.length - qt.length) <= maxDist) {
        const d = levenshtein(qt, tt);
        if (d <= maxDist) {
          ok = true;
          bestDist = Math.min(bestDist, d);
        }
      }
    }
    if (ok) matchedTokens++;
  }

  if (matchedTokens === qTokens.length) {
    return Math.max(20, 60 - bestDist * 10);
  }
  return -1;
}

function fillSelect(selectEl, values, placeholder) {
  const current = selectEl.value;
  const unique = [...new Set(values.map((v) => v.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "ru")
  );
  selectEl.innerHTML = `<option value="">${placeholder}</option>`;
  for (const v of unique) {
    const opt = document.createElement("option");
    opt.value = v;
    opt.textContent = v;
    selectEl.appendChild(opt);
  }
  if (unique.includes(current)) selectEl.value = current;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function render() {
  const q = normalize(state.query);
  const qTokens = q ? q.split(" ").filter(Boolean) : [];

  const filtered = state.songs
    .filter((s) => (!state.genre || s.genre === state.genre))
    .filter((s) => (!state.vocal || s.vocal_type === state.vocal))
    .filter((s) => (!state.language || s.language === state.language))
    .map((s) => ({ song: s, score: scoreSong(s, q, qTokens) }))
    .filter((item) => item.score >= 0);

  if (q) {
    filtered.sort((a, b) => b.score - a.score || a.song.artist.localeCompare(b.song.artist, "ru"));
  }

  const total = filtered.length;
  const slice = filtered.slice(0, state.limit);

  els.catalogBody.innerHTML = slice
    .map(({ song }) => {
      const tagsHtml = song.tags
        ? song.tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
            .map((t) => `<span class="tag-chip">${escapeHtml(t)}</span>`)
            .join("")
        : "";

      return `
        <tr>
          <td class="col-id">${escapeHtml(song.id)}</td>
          <td class="col-artist">${escapeHtml(song.artist)}</td>
          <td class="col-title">${escapeHtml(song.title)}</td>
          <td class="col-price">${escapeHtml(song.price)}</td>
          <td class="col-genre">${escapeHtml(song.genre)}</td>
          <td class="col-vocal">${escapeHtml(song.vocal_type)}</td>
          <td class="col-lang">${escapeHtml(song.language)}</td>
          <td class="col-tags"><div class="tags-cell">${tagsHtml}</div></td>
        </tr>
      `;
    })
    .join("");

  if (!state.songs.length) {
    els.statusBar.textContent = "Каталог пока пуст. Добавьте песни в Google Таблицу.";
  } else if (!total) {
    els.statusBar.textContent = "Ничего не найдено. Попробуйте изменить запрос или фильтры.";
  } else {
    els.statusBar.textContent = `Найдено: ${total} из ${state.songs.length} песен`;
  }

  els.loadMoreBtn.hidden = total <= state.limit;
}

function bindEvents() {
  let timer;
  els.searchInput.addEventListener("input", (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.query = e.target.value;
      state.limit = PAGE_SIZE;
      render();
    }, 150);
  });

  els.clearBtn.addEventListener("click", () => {
    els.searchInput.value = "";
    els.genreFilter.value = "";
    els.vocalFilter.value = "";
    els.languageFilter.value = "";
    state.query = "";
    state.genre = "";
    state.vocal = "";
    state.language = "";
    state.limit = PAGE_SIZE;
    render();
  });

  els.genreFilter.addEventListener("change", (e) => {
    state.genre = e.target.value;
    state.limit = PAGE_SIZE;
    render();
  });

  els.vocalFilter.addEventListener("change", (e) => {
    state.vocal = e.target.value;
    state.limit = PAGE_SIZE;
    render();
  });

  els.languageFilter.addEventListener("change", (e) => {
    state.language = e.target.value;
    state.limit = PAGE_SIZE;
    render();
  });

  els.loadMoreBtn.addEventListener("click", () => {
    state.limit += PAGE_SIZE;
    render();
  });
}

async function init() {
  bindEvents();
  try {
    const res = await fetch(CSV_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const csvText = await res.text();
    const rows = parseCSV(csvText);
    state.songs = rowsToSongs(rows);

    fillSelect(els.genreFilter, state.songs.map((s) => s.genre), "Все жанры");
    fillSelect(els.vocalFilter, state.songs.map((s) => s.vocal_type), "Любой вокал");
    fillSelect(els.languageFilter, state.songs.map((s) => s.language), "Все языки");

    render();
  } catch (err) {
    console.error(err);
    els.statusBar.textContent = "Ошибка загрузки каталога. Проверьте доступ к Google Таблице.";
  }
}

init();
