import { expect, test } from '@playwright/test';
import { codeFor, stepAt } from '../apps/api/src/lib/totp.ts';
import { stateOf } from './people.ts';

const people: [who: string, needsCode: boolean][] = [['achieng', false], ['otieno', false], ['nafula', false], ['principal', true], ['finance', true], ['clearance', true]];
for (const [who, needsCode] of people) {
  test(`${who} signs in${needsCode ? ' and sets up an authenticator app' : ''}`, async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Email').fill(`${who}@school.example`);
    await page.getByLabel('Password').fill('sample school password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    if (needsCode) {
      const secret = await page.getByText('Type this key:').locator('span').innerText();
      await page.getByLabel('Six-digit code').fill(codeFor(secret, stepAt(Date.now())));
      await page.getByRole('button', { name: 'Turn on' }).click();
      await page.getByRole('button', { name: 'I have saved them' }).click();
    }
    await expect(page.getByRole('heading', { name: /^Hello/ })).toBeVisible();
    await page.context().storageState({ path: stateOf(who) });
  });
}
