// public/app.js
const API = "http://localhost:3000/api"; // backend

const state = {
  token: localStorage.getItem("token") || null,
  user: null,                 // { email, role, is_verified } ожидаем от /api/me
  currentBook: null,
  chapterList: null,          // [{id, book_id, title}]
  chapterIndex: 0,
};

const $ = (id) => document.getElementById(id);

function toast(msg, ms = 2200) {
  const t = $("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => t.classList.add("hidden"), ms);
}

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[m]));
}

function authHeaders() {
  return state.token ? { Authorization: `Bearer ${state.token}` } : {};
}

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
      ...(opts.headers || {}),
    },
    ...opts,
  });

  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }

  if (!res.ok) {
    throw new Error(data.message || data.error || `HTTP ${res.status}`);
  }
  return data;
}

/* ----------------- NAV / VIEWS ----------------- */
function showView(name) {
  document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
  const el = $(`view-${name}`);
  if (el) el.classList.remove("hidden");

  // активный пункт в сайдбаре
  document.querySelectorAll(".sidebar-item[data-view]").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === name);
  });
}

function bindSidebar() {
  document.querySelectorAll(".sidebar-item[data-view]").forEach((item) => {
    item.addEventListener("click", async () => {
      const view = item.dataset.view;
      showView(view);

      if (view === "catalog") await loadCatalog();
    });
  });
}

/* ----------------- AUTH ----------------- */
async function whoami() {
  const who = $("whoami");
  const logoutBtn = $("logoutBtn");
  const addBookBtn = $("addBookBtn");

  if (!state.token) {
    state.user = null;
    if (who) who.textContent = "Гость";
    if (logoutBtn) logoutBtn.classList.add("hidden");
    if (addBookBtn) addBookBtn.classList.add("hidden");
    return;
  }

  try {
    const me = await api("/me"); // должен вернуть {email, role, is_verified}
    state.user = me;

    if (who) who.textContent = me.email + (me.is_verified ? "" : " (не подтверждён)");
    if (logoutBtn) logoutBtn.classList.remove("hidden");

    // ➕ Книга показываем только админу
    if (addBookBtn) {
      const isAdmin = (me.role === "admin") || me.isAdmin === true;
      addBookBtn.classList.toggle("hidden", !isAdmin);
    }
  } catch (e) {
    // токен умер
    state.token = null;
    localStorage.removeItem("token");
    state.user = null;

    if (who) who.textContent = "Гость";
    if (logoutBtn) logoutBtn.classList.add("hidden");
    if ($("addBookBtn")) $("addBookBtn").classList.add("hidden");
  }
}

function bindAuth() {
  const loginBtn = $("loginBtn");
  const regBtn = $("regBtn");
  const verifyBtn = $("verifyBtn");
  const logoutBtn = $("logoutBtn");

  loginBtn?.addEventListener("click", async () => {
    try {
      const email = $("loginEmail").value.trim();
      const password = $("loginPass").value;

      const r = await api("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });

      state.token = r.token;
      localStorage.setItem("token", r.token);

      toast("Вход выполнен");
      await whoami();
      showView("catalog");
      await loadCatalog();
    } catch (e) {
      toast("Ошибка входа: " + e.message);
    }
  });

  regBtn?.addEventListener("click", async () => {
    try {
      const email = $("regEmail").value.trim();
      const password = $("regPass").value;

      const r = await api("/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });

      // MVP: сервер может вернуть verify_token
      if (r.verify_token && $("verifyToken")) {
        $("verifyToken").value = r.verify_token;
        toast("Аккаунт создан. Токен верификации вставлен.");
      } else {
        toast("Аккаунт создан. Введи токен верификации.");
      }
    } catch (e) {
      toast("Ошибка регистрации: " + e.message);
    }
  });

  verifyBtn?.addEventListener("click", async () => {
    try {
      const token = $("verifyToken").value.trim();
      await api("/auth/verify", {
        method: "POST",
        body: JSON.stringify({ token }),
      });
      toast("Email подтверждён");
      await whoami();
    } catch (e) {
      toast("Ошибка верификации: " + e.message);
    }
  });

  logoutBtn?.addEventListener("click", async () => {
    state.token = null;
    state.user = null;
    localStorage.removeItem("token");
    toast("Вышли");

    await whoami();
    showView("catalog");
    await loadCatalog();
  });
}

/* ----------------- CATALOG ----------------- */
function bookCard(b) {
  const div = document.createElement("div");
  div.className = "book";
  div.innerHTML = `
    <img class="thumb" src="${b.cover_url || ""}" alt="">
    <div>
      <h3>${escapeHtml(b.title)}</h3>
      <div class="meta">${escapeHtml(b.author)} • ${b.is_free ? "Бесплатно" : (b.price_kzt + " KZT")}</div>
      <div class="meta">${escapeHtml((b.description || "").slice(0, 90))}${(b.description || "").length > 90 ? "…" : ""}</div>
    </div>
  `;
  div.addEventListener("click", () => openModal(b));
  return div;
}

async function loadCatalog() {
  try {
    const qEl = $("searchInput") || $("q"); // на случай старого поля
    const q = (qEl?.value || "").trim();

    const data = await api(`/books?q=${encodeURIComponent(q)}`);
    const grid = $("catalogGrid");
    if (!grid) return;

    grid.innerHTML = "";
    (data.items || []).forEach((b) => grid.appendChild(bookCard(b)));
  } catch (e) {
    toast("Каталог: " + e.message);
  }
}

function bindSearch() {
  $("searchBtn")?.addEventListener("click", loadCatalog);
  $("searchInput")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") loadCatalog();
  });
}

/* ----------------- MODAL + READER ----------------- */
function setAdminModeVisible(isAdmin) {
  $("editBookBox")?.classList.toggle("hidden", !isAdmin);
  $("chaptersBox")?.classList.toggle("hidden", !isAdmin);
  $("adminAddChapterBtn")?.classList.toggle("hidden", !isAdmin);

  // в твоём html deleteBookBtn лежит внутри chaptersBox
  $("deleteBookBtn")?.classList.toggle("hidden", !isAdmin);
}

async function renderTOC(bookId) {
  const toc = $("tocList");
  if (!toc) return;

  toc.innerHTML = "";
  const list = await api(`/books/${bookId}/chapters`);
  const items = list.items || [];

  if (!items.length) {
    toc.innerHTML = `<div class="muted">Глав пока нет</div>`;
    return;
  }

  items.forEach((ch, idx) => {
    const row = document.createElement("div");
    row.className = "item";
    row.innerHTML = `<div><b>${escapeHtml(ch.title || `Глава ${idx + 1}`)}</b></div>`;
    row.addEventListener("click", async () => {
      state.chapterList = items;
      state.chapterIndex = idx;
      $("bookModal")?.classList.add("hidden");
      await openChapterByIndex(idx);
    });
    toc.appendChild(row);
  });
}

function openModal(b) {
  state.currentBook = b;

  $("mTitle").textContent = b.title;
  $("mAuthor").textContent = b.author;
  $("mDesc").textContent = b.description || "";
  if ($("mCover")) $("mCover").src = b.cover_url || "";

  const isAdmin = !!state.user && (state.user.role === "admin" || state.user.isAdmin === true);
  setAdminModeVisible(isAdmin);

  // заполнить поля редактирования (если они есть)
  if (isAdmin) {
    if ($("eTitle")) $("eTitle").value = b.title || "";
    if ($("eAuthor")) $("eAuthor").value = b.author || "";
    if ($("eCover")) $("eCover").value = b.cover_url || "";
    if ($("eDesc")) $("eDesc").value = b.description || "";
    if ($("eFree")) $("eFree").checked = !!b.is_free;
    if ($("ePrice")) $("ePrice").value = String(b.price_kzt ?? 0);
  }

  $("bookModal")?.classList.remove("hidden");

  // оглавление
  renderTOC(b.id).catch(() => { });
}

$("closeModal")?.addEventListener("click", () => $("bookModal")?.classList.add("hidden"));

$("readBtn")?.addEventListener("click", async () => {
  try {
    if (!state.currentBook) return;

    const list = await api(`/books/${state.currentBook.id}/chapters`);
    const items = list.items || [];

    if (!items.length) {
      toast("У книги пока нет глав");
      return;
    }

    state.chapterList = items;
    state.chapterIndex = 0;

    $("bookModal")?.classList.add("hidden");
    await openChapterByIndex(0);
  } catch (e) {
    toast("Чтение: " + e.message);
  }
});

async function openChapterByIndex(i) {
  state.chapterIndex = i;
  const chMeta = state.chapterList[i];

  const data = await api(`/chapters/${chMeta.id}`);
  const ch = data.chapter;

  if ($("readerMeta")) {
    $("readerMeta").textContent =
      `${state.currentBook.title} • глава ${i + 1}/${state.chapterList.length}`;
  }

  $("readerTitle").textContent = ch.title || `Глава ${i + 1}`;
  $("readerContent").innerHTML = escapeHtml(ch.content || "").replace(/\n/g, "<br>");

  showView("reader");
}

$("prevBtn")?.addEventListener("click", async () => {
  if (!state.chapterList) return;
  if (state.chapterIndex <= 0) return;
  await openChapterByIndex(state.chapterIndex - 1);
});

$("nextBtn")?.addEventListener("click", async () => {
  if (!state.chapterList) return;
  if (state.chapterIndex >= state.chapterList.length - 1) return;
  await openChapterByIndex(state.chapterIndex + 1);
});

$("backBtn")?.addEventListener("click", async () => {
  showView("catalog");
  await loadCatalog();
});

/* ----------------- ADMIN: add book + chapters + edit/delete book ----------------- */
/**
 * ВАЖНО:
 * Эти эндпоинты должны быть на бэке:
 * POST   /api/admin/books
 * PATCH  /api/admin/books/:id
 * DELETE /api/admin/books/:id
 * POST   /api/admin/books/:id/chapters
 */
$("addBookBtn")?.addEventListener("click", () => {
  const isAdmin = !!state.user && (state.user.role === "admin" || state.user.isAdmin === true);
  if (!isAdmin) return toast("Нужны права админа");

  // создаём "пустую книгу" в модалке как форму
  openModal({
    id: null,
    title: "",
    author: "",
    description: "",
    cover_url: "",
    is_free: true,
    price_kzt: 0,
  });

  $("mTitle").textContent = "Новая книга";
  if ($("tocList")) $("tocList").innerHTML = `<div class="muted">Сначала сохрани книгу</div>`;
});

$("saveBookBtn")?.addEventListener("click", async () => {
  try {
    const isAdmin = !!state.user && (state.user.role === "admin" || state.user.isAdmin === true);
    if (!isAdmin) return toast("Нужны права админа");

    const payload = {
      title: $("eTitle")?.value.trim(),
      author: $("eAuthor")?.value.trim(),
      cover_url: $("eCover")?.value.trim() || null,
      description: $("eDesc")?.value.trim() || "",
      is_free: !!$("eFree")?.checked,
      price_kzt: Number($("ePrice")?.value || 0),
      status: "published",
    };

    if (!payload.title || !payload.author) {
      return toast("Название и автор обязательны");
    }

    if (!state.currentBook?.id) {
      // create
      const r = await api(`/admin/books`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      toast("Книга создана");
      state.currentBook = r.book || r; // как вернёт сервер
    } else {
      // update
      await api(`/admin/books/${state.currentBook.id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      toast("Книга обновлена");
    }

    await loadCatalog();
  } catch (e) {
    toast("Сохранение книги: " + e.message);
  }
});

$("deleteBookBtn")?.addEventListener("click", async () => {
  try {
    const isAdmin = !!state.user && (state.user.role === "admin" || state.user.isAdmin === true);
    if (!isAdmin) return toast("Нужны права админа");

    if (!state.currentBook?.id) return toast("Нечего удалять");
    if (!confirm("Удалить книгу?")) return;

    await api(`/admin/books/${state.currentBook.id}`, { method: "DELETE" });
    toast("Удалено");
    $("bookModal")?.classList.add("hidden");
    await loadCatalog();
  } catch (e) {
    toast("Удаление: " + e.message);
  }
});

$("saveChapterBtn")?.addEventListener("click", async () => {
  try {
    const isAdmin = !!state.user && (state.user.role === "admin" || state.user.isAdmin === true);
    if (!isAdmin) return toast("Нужны права админа");

    const bookId = state.currentBook?.id;
    if (!bookId) return toast("Сначала сохрани книгу");

    const title = $("chTitle")?.value.trim() || "Глава";
    const content = $("chContent")?.value.trim();
    if (!content) return toast("Текст главы обязателен");

    await api(`/admin/books/${bookId}/chapters`, {
      method: "POST",
      body: JSON.stringify({ title, content }),
    });

    toast("Глава добавлена");
    if ($("chTitle")) $("chTitle").value = "";
    if ($("chContent")) $("chContent").value = "";

    await renderTOC(bookId);
  } catch (e) {
    toast("Глава: " + e.message);
  }
});

/* ----------------- INIT ----------------- */
(async function init() {
  bindSidebar();
  bindSearch();
  bindAuth();

  await whoami();
  showView("catalog");
  await loadCatalog();
})();
const bookModal = document.getElementById("bookModal");
const modalCard = bookModal?.querySelector(".modal-card");

// закрытие по кнопке X
document.getElementById("closeModal")?.addEventListener("click", () => {
  bookModal?.classList.add("hidden");
});

// закрытие по клику на пустое место (фон)
bookModal?.addEventListener("click", (e) => {
  // если кликнули НЕ по карточке, а по фону — закрываем
  if (modalCard && !modalCard.contains(e.target)) {
    bookModal.classList.add("hidden");
  }
});

// чтобы клики внутри карточки НЕ всплывали (на всякий)
modalCard?.addEventListener("click", (e) => e.stopPropagation());

// закрытие по Esc
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && bookModal && !bookModal.classList.contains("hidden")) {
    bookModal.classList.add("hidden");
  }
});
document.addEventListener("keydown", (e) => {
  if (e.code === "Space" && bookModal && !bookModal.classList.contains("hidden")) {
    e.preventDefault(); // чтобы не скроллило
    bookModal.classList.add("hidden");
  }
});
