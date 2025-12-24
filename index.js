import express from "express";
import { Pool } from "pg";
import dotenv from "dotenv";
import cors from "cors";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import crypto from "crypto";
import passport from "passport";
import { Strategy as GoogleStrategy } from "passport-google-oauth20";


dotenv.config();

const app = express();
app.use(express.json());
app.use(cors({ origin: true, credentials: true }));

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// Создаём админа при старте, если его нет
async function seedAdmin() {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const pass = process.env.ADMIN_PASSWORD;

    if (!email || !pass || pass.length < 8) {
        console.log("[seed] ADMIN_EMAIL или ADMIN_PASSWORD не настроены правильно — пропускаем");
        return;
    }

    try {
        const existing = await pool.query("SELECT email, role FROM users WHERE email = $1", [email]);

        if (existing.rows[0]) {
            if (existing.rows[0].role !== "admin") {
                await pool.query("UPDATE users SET role = 'admin', is_verified = TRUE WHERE email = $1", [email]);
                console.log(`[seed] Повышен до админа: ${email}`);
            } else {
                console.log(`[seed] Админ уже существует: ${email}`);
            }
            return;
        }

        const password_hash = await bcrypt.hash(pass, 10);
        await pool.query(
            "INSERT INTO users (email, password_hash, role, is_verified, verify_token) VALUES ($1, $2, 'admin', TRUE, NULL)",
            [email, password_hash]
        );
        console.log(`[seed] Создан админ: ${email}`);
    } catch (e) {
        console.log("[seed] Ошибка:", e.message);
    }
}

// Middleware для авторизации
function auth(req, res, next) {
    const header = req.headers.authorization;
    if (!header || !header.startsWith("Bearer ")) {
        return res.status(401).json({ message: "Нет токена" });
    }
    try {
        req.user = jwt.verify(header.slice(7), process.env.JWT_SECRET);
        next();
    } catch {
        return res.status(401).json({ message: "Неверный токен" });
    }
}

function requireAdmin(req, res, next) {
    if (req.user?.role !== "admin") {
        return res.status(403).json({ message: "Только для админа" });
    }
    next();
}

// Генератор токена верификации
function makeVerifyToken() {
    return crypto.randomBytes(24).toString("hex");
}

app.use(passport.initialize());

passport.use(new GoogleStrategy(
  {
    clientID: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackURL: process.env.GOOGLE_REDIRECT_URI,
  },
  async (accessToken, refreshToken, profile, done) => {
    try {
      const email = profile.emails?.[0]?.value?.toLowerCase();
      if (!email) return done(null, false);

      // найти/создать пользователя в твоей БД
      const r = await pool.query(`SELECT email, role, is_verified FROM users WHERE email=$1`, [email]);

      let user = r.rows[0];
      if (!user) {
        const ins = await pool.query(
          `INSERT INTO users (email, password_hash, role, is_verified, verify_token)
           VALUES ($1, $2, 'user', TRUE, NULL)
           RETURNING email, role, is_verified`,
          [email, "google"] // password_hash заглушка
        );
        user = ins.rows[0];
      } else if (!user.is_verified) {
        await pool.query(`UPDATE users SET is_verified=TRUE, verify_token=NULL WHERE email=$1`, [email]);
        user.is_verified = true;
      }

      return done(null, { email: user.email, role: user.role });
    } catch (e) {
      return done(e);
    }
  }
));

// API: Проверка здоровья
app.get("/api/health", (req, res) => res.json({ ok: true }));

// AUTH: Регистрация
app.post("/api/auth/register", async (req, res) => {
    try {
        const email = req.body.email?.trim().toLowerCase();
        const password = req.body.password;

        if (!email || !password || password.length < 8) {
            return res.status(400).json({ message: "Email и пароль (мин. 8 символов) обязательны" });
        }

        const password_hash = await bcrypt.hash(password, 10);
        const verify_token = makeVerifyToken();

        const r = await pool.query(
            "INSERT INTO users (email, password_hash, role, is_verified, verify_token) VALUES ($1, $2, 'user', FALSE, $3) RETURNING email, is_verified, verify_token",
            [email, password_hash, verify_token]
        );

        res.json(r.rows[0]);
    } catch (e) {
        if (e.code === "23505") { // unique violation
            return res.status(400).json({ message: "Email уже зарегистрирован" });
        }
        console.error("register error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// AUTH: Верификация
app.post("/api/auth/verify", async (req, res) => {
    try {
        const token = req.body.token?.trim();
        if (!token) return res.status(400).json({ message: "Токен обязателен" });

        const r = await pool.query(
            "UPDATE users SET is_verified = TRUE, verify_token = NULL WHERE verify_token = $1 RETURNING email, is_verified",
            [token]
        );

        if (!r.rows[0]) return res.status(400).json({ message: "Неверный токен" });
        res.json(r.rows[0]);
    } catch (e) {
        console.error("verify error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// AUTH: Вход (только для verified)
app.post("/api/auth/login", async (req, res) => {
    try {
        const email = req.body.email?.trim().toLowerCase();
        const password = req.body.password;

        if (!email || !password) return res.status(400).json({ message: "Email и пароль обязательны" });

        const r = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
        const user = r.rows[0];

        if (!user || !user.is_verified || !(await bcrypt.compare(password, user.password_hash))) {
            return res.status(401).json({ message: "Неверные данные или email не верифицирован" });
        }

        const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: "7d" });
        res.json({ token });
    } catch (e) {
        console.error("login error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// Me: Кто я?
app.get("/api/me", auth, async (req, res) => {
    res.json({ id: req.user.id, email: req.user.email, role: req.user.role });
});

// Книги: Список с поиском
app.get("/api/books", async (req, res) => {
    try {
        const q = req.query.q?.trim().toLowerCase() || "";
        const sql = `SELECT * FROM books WHERE LOWER(title) LIKE $1 OR LOWER(author) LIKE $1 ORDER BY id DESC`;
        const r = await pool.query(sql, [`%${q}%`]);
        res.json({ items: r.rows });
    } catch (e) {
        console.error("books list error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// Книги: Одна книга
app.get("/api/books/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);
        const r = await pool.query("SELECT * FROM books WHERE id = $1", [id]);
        if (!r.rows[0]) return res.status(404).json({ message: "Книга не найдена" });
        res.json({ book: r.rows[0] });
    } catch (e) {
        console.error("book get error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// Главы: Список для книги
app.get("/api/books/:id/chapters", async (req, res) => {
    try {
        const bookId = Number(req.params.id);
        const r = await pool.query("SELECT id, title FROM chapters WHERE book_id = $1 ORDER BY id", [bookId]);
        res.json({ items: r.rows });
    } catch (e) {
        console.error("chapters list error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// Главы: Одна глава
app.get("/api/chapters/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);
        const r = await pool.query("SELECT id, book_id, title, content FROM chapters WHERE id = $1", [id]);
        if (!r.rows[0]) return res.status(404).json({ message: "Глава не найдена" });
        res.json({ chapter: r.rows[0] });
    } catch (e) {
        console.error("chapter get error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// Admin: Добавить книгу
app.post("/api/admin/books", auth, requireAdmin, async (req, res) => {
    try {
        const { title, author, description, cover_url, is_free = true, price_kzt = 0 } = req.body;
        if (!title || !author) return res.status(400).json({ message: "Название и автор обязательны" });

        const r = await pool.query(
            "INSERT INTO books (title, author, description, cover_url, is_free, price_kzt) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
            [title.trim(), author.trim(), description?.trim() || null, cover_url?.trim() || null, !!is_free, Number(price_kzt)]
        );
        res.json({ book: r.rows[0] });
    } catch (e) {
        console.error("add book error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// Admin: Обновить книгу
app.put("/api/admin/books/:id", auth, requireAdmin, async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { title, author, description, cover_url, is_free, price_kzt } = req.body;
        if (!title || !author) return res.status(400).json({ message: "Название и автор обязательны" });

        const r = await pool.query(
            "UPDATE books SET title = $1, author = $2, description = $3, cover_url = $4, is_free = $5, price_kzt = $6 WHERE id = $7 RETURNING *",
            [title.trim(), author.trim(), description?.trim() || null, cover_url?.trim() || null, !!is_free, Number(price_kzt || 0), id]
        );
        if (!r.rows[0]) return res.status(404).json({ message: "Книга не найдена" });
        res.json({ book: r.rows[0] });
    } catch (e) {
        console.error("update book error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// Admin: Удалить книгу (главы удалятся автоматически)
app.delete("/api/admin/books/:id", auth, requireAdmin, async (req, res) => {
    try {
        const id = Number(req.params.id);
        const r = await pool.query("DELETE FROM books WHERE id = $1 RETURNING id", [id]);
        if (!r.rows[0]) return res.status(404).json({ message: "Книга не найдена" });
        res.json({ ok: true });
    } catch (e) {
        console.error("delete book error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// Admin: Добавить главу
app.post("/api/admin/books/:bookId/chapters", auth, requireAdmin, async (req, res) => {
    try {
        const bookId = Number(req.params.bookId);
        const { title, content } = req.body;
        if (!content) return res.status(400).json({ message: "Текст главы обязателен" });

        const r = await pool.query(
            "INSERT INTO chapters (book_id, title, content) VALUES ($1, $2, $3) RETURNING id, title",
            [bookId, title?.trim() || null, content]
        );
        res.json({ chapter: r.rows[0] });
    } catch (e) {
        console.error("add chapter error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// Admin: Обновить главу
app.put("/api/admin/chapters/:id", auth, requireAdmin, async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { title, content } = req.body;
        if (!content) return res.status(400).json({ message: "Текст главы обязателен" });

        const r = await pool.query(
            "UPDATE chapters SET title = $1, content = $2 WHERE id = $3 RETURNING id, title",
            [title?.trim() || null, content, id]
        );
        if (!r.rows[0]) return res.status(404).json({ message: "Глава не найдена" });
        res.json({ chapter: r.rows[0] });
    } catch (e) {
        console.error("update chapter error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});

// Admin: Удалить главу
app.delete("/api/admin/chapters/:id", auth, requireAdmin, async (req, res) => {
    try {
        const id = Number(req.params.id);
        await pool.query("DELETE FROM chapters WHERE id = $1", [id]);
        res.json({ ok: true });
    } catch (e) {
        console.error("delete chapter error:", e.message);
        res.status(500).json({ message: "Ошибка сервера" });
    }
});
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Отдаём статические файлы из папки public
app.use(express.static(path.join(__dirname, "public")));

// Fallback: для всех не-API маршрутов отдаём index.html (для SPA)
app.get("/{*splat}", (req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ message: "API not found" });
  }
  res.sendFile(path.join(__dirname, "public", "index.html"));
});
// Запуск сервера
const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
    await seedAdmin();
    console.log(`Сервер нежно шепчет на http://localhost:${PORT}`);
});