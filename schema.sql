-- Удаляем старую базу, если нужно (осторожно!)
-- DROP DATABASE IF EXISTS reader_db;
-- CREATE DATABASE reader_db;

-- Подключаемся к reader_db и создаём таблицы

DROP TABLE IF EXISTS chapters CASCADE;
DROP TABLE IF EXISTS books CASCADE;
DROP TABLE IF EXISTS users CASCADE;

CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT DEFAULT 'user',          -- 'user' или 'admin'
  is_verified BOOLEAN DEFAULT FALSE,
  verify_token TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE books (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  description TEXT,
  cover_url TEXT,
  is_free BOOLEAN DEFAULT TRUE,
  price_kzt INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE chapters (
  id SERIAL PRIMARY KEY,
  book_id INTEGER REFERENCES books(id) ON DELETE CASCADE,
  title TEXT,
  content TEXT NOT NULL,
  order_num INTEGER DEFAULT 0,       -- для сортировки, если захотим
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Индексы для быстрого поиска
CREATE INDEX idx_books_title_author ON books(LOWER(title), LOWER(author));
CREATE INDEX idx_chapters_book_id ON chapters(book_id);