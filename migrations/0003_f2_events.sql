-- F2 Gestão de eventos: a tabela de eventos, dona do contador de vagas ocupadas.
-- Todo evento nasce rascunho; a F2 publica e a F6 cancela (published → cancelled).
-- occupied_seats = ingressos pendentes + confirmados (R05). A F2 cria a coluna e a usa na trava de R03
-- (a lotação nunca fica menor que as ocupadas); a F3 a mantém (+1 na compra, −1 na recusa) e a F6 a
-- zera ao cancelar, sempre na mesma transação da mudança de status do ingresso. O CHECK é a última
-- barreira de R07: nenhuma escrita deixa as vagas ocupadas passarem da lotação.
CREATE TABLE events (
  id             text PRIMARY KEY,
  organizer_id   text NOT NULL REFERENCES users(id),
  name           text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  starts_at      timestamptz NOT NULL,
  venue          text NOT NULL CHECK (length(btrim(venue)) BETWEEN 1 AND 120),
  capacity       integer NOT NULL CHECK (capacity >= 1),
  price_cents    integer NOT NULL CHECK (price_cents > 0),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'cancelled')),
  occupied_seats integer NOT NULL DEFAULT 0,
  published_at   timestamptz,
  cancelled_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT events_occupied_seats_range CHECK (occupied_seats >= 0 AND occupied_seats <= capacity)
);
CREATE INDEX events_organizer_idx ON events (organizer_id, starts_at);
CREATE INDEX events_published_idx ON events (starts_at) WHERE status = 'published';
