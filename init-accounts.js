import { provisionAccounts } from './auth.js';

try {
  provisionAccounts(process.env);
  console.log('Два аккаунта готовы к входу.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
