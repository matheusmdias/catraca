-- F1 Contas e acesso: sessões de login (cookie catraca_session).
-- O cookie leva um token opaco; aqui fica só o SHA-256 dele, então um vazamento do banco não entrega
-- sessões. Logout apaga a linha (invalidação no servidor); a sessão vale até expires_at (7 dias).
CREATE TABLE sessions (
  id         text PRIMARY KEY,                         -- sha256(token) em hex
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
