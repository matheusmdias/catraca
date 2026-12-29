-- F3 Vitrine e compra: ingressos e cobranças do gateway simulado.
-- Cada compra é de um ingresso (R06): nasce 'pending', já ocupando vaga (events.occupied_seats + 1 na mesma
-- transação). price_cents é o preço pago, o vigente no momento da compra (R03), e é o que a Receita do
-- painel (R12) soma. checked_in_at é do modelo do ingresso (check-in não é status): a F3 cria a coluna, a F5
-- grava e a F4 (checkedIn) e a F7 (Check-ins) leem. A F6 muda o status para 'cancelled'/'refunded'.
CREATE TABLE tickets (
  id            text PRIMARY KEY,
  code          text NOT NULL UNIQUE CHECK (code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  event_id      text NOT NULL REFERENCES events(id),
  user_id       text REFERENCES users(id),
  buyer_email   text,
  channel       text NOT NULL CHECK (channel IN ('showcase', 'partner')),
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'confirmed', 'declined', 'cancelled', 'refunded')),
  price_cents   integer NOT NULL CHECK (price_cents > 0),
  checked_in_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT tickets_buyer CHECK (
    (channel = 'showcase' AND user_id IS NOT NULL) OR (channel = 'partner' AND buyer_email IS NOT NULL)
  )
);
CREATE INDEX tickets_event_status_idx ON tickets (event_id, status);
CREATE INDEX tickets_user_idx ON tickets (user_id, created_at DESC);

-- Uma cobrança por ingresso. O resultado e o instante da resposta são sorteados na compra pelo final do
-- cartão (só os 4 últimos dígitos ficam guardados); o worker do processo web entrega as vencidas e as
-- aplica com UPDATE condicional (WHERE status = 'pending'), então resposta tardia não muda nada (R11).
CREATE TABLE gateway_charges (
  id           text PRIMARY KEY,
  ticket_id    text NOT NULL UNIQUE REFERENCES tickets(id),
  card_last4   text NOT NULL CHECK (card_last4 ~ '^[0-9]{4}$'),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  outcome      text NOT NULL CHECK (outcome IN ('approved', 'declined')),
  respond_at   timestamptz NOT NULL,
  delivered_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gateway_charges_due_idx ON gateway_charges (respond_at) WHERE delivered_at IS NULL;

-- Antes desta migração não existe ingresso, então as vagas ocupadas (R05: pendentes + confirmados) de todo
-- evento são zero. Um banco que vem da W2 pode ter o contador alterado à mão (a F2 simulou vagas ocupadas
-- direto nele para testar R03); zerar aqui faz a invariante occupied_seats = pendentes + confirmados valer
-- desde o primeiro ingresso. Num banco novo, não muda nada.
UPDATE events SET occupied_seats = 0 WHERE occupied_seats <> 0;
