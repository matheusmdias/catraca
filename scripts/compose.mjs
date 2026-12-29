// npm run compose -- <args>: `docker compose` com o nome de projeto desta cópia.
// Exemplos: npm run compose -- ps | npm run compose -- logs -f web
//           npm run -s psql -- -c "SELECT id, status FROM events"
import { assertDocker, compose } from './lib/instance.mjs';

assertDocker();
const result = compose(process.argv.slice(2));
process.exit(result.status ?? 1);
