-- ══════════════════════════════════════════════════════
--  SUPABASE SCHEMA - Xiaozhi AI Chat History
--  Chạy script này trong Supabase SQL Editor
--  https://supabase.com/dashboard → SQL Editor
-- ══════════════════════════════════════════════════════

-- Bảng lưu lịch sử tin nhắn
CREATE TABLE IF NOT EXISTS chat_messages (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  session_id  TEXT,
  role        TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content     TEXT NOT NULL,
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- Index để query nhanh theo session
CREATE INDEX IF NOT EXISTS idx_chat_messages_session 
  ON chat_messages(session_id, created_at DESC);

-- Bảng lưu cấu hình người dùng (tùy chọn)
CREATE TABLE IF NOT EXISTS user_configs (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  device_id   TEXT UNIQUE,
  ws_url      TEXT,
  settings    JSONB DEFAULT '{}',
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  updated_at  TIMESTAMPTZ DEFAULT NOW()
);

-- Row Level Security (cho phép anonymous user đọc/ghi)
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_configs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Allow anonymous insert" ON chat_messages
  FOR INSERT TO anon WITH CHECK (true);

CREATE POLICY "Allow anonymous select" ON chat_messages
  FOR SELECT TO anon USING (true);

CREATE POLICY "Allow anonymous all on user_configs" ON user_configs
  FOR ALL TO anon USING (true) WITH CHECK (true);

-- Xem trước dữ liệu mẫu
-- SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT 20;
