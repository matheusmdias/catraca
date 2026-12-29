-- Fase 0 (esqueleto): contas de usuário.
-- A seed cria 2 organizadores e 1 participante; cadastro de participante, login e sessões são da F1.
-- E-mail é guardado sempre em minúsculas, o que torna a unicidade insensível a maiúsculas.
CREATE TABLE users (
  id            text PRIMARY KEY,
  name          text NOT NULL CHECK (length(btrim(name)) > 0),
  email         text NOT NULL UNIQUE CHECK (email = lower(email) AND position('@' IN email) > 1),
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('organizer', 'participant')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
