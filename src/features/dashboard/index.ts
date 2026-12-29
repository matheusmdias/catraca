// F7 Painel: superfície pública consumida por outras features (ver docs/features/F7-painel/spec.md, §6).
// Outras features importam SOMENTE deste arquivo (checado por `npm run check:boundaries`).
export { getDashboardNumbers, type DashboardNumbers } from './numbers.js';
export { createDashboardSection } from './section.js';
