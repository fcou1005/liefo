import { expect, test } from '@playwright/test';

// Offline alarm phone page (D-97): code entry only; the push itself is covered by the function tests.
test('alarm page asks for the 6-digit code from the console', async ({ page }) => {
  await page.goto('./#/alarm');
  await expect(page.getByTestId('alarm-page')).toContainText('länger als 2 Minuten');
  const send = page.getByTestId('alarm-enable');
  await expect(send).toBeDisabled();
  await page.getByTestId('alarm-code-input').fill('12a3 45');
  await expect(page.getByTestId('alarm-code-input')).toHaveValue('123 45');
  await expect(send).toBeDisabled();
  await page.getByTestId('alarm-code-input').fill('123 456');
  await expect(send).toBeEnabled();
});

test('the QR code of the console opens the alarm page with the code filled in (D-103)', async ({ page }) => {
  await page.goto('./#/alarm?code=482913');
  await expect(page.getByTestId('alarm-code-input')).toHaveValue('482 913');
  await expect(page.getByTestId('alarm-enable')).toBeEnabled();
});

test("today's shifts on a paired alarm phone, fresh every 2 minutes (D-308, D-332)", async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  // the phone's push subscription, as a paired alarm phone has it
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  const sent: unknown[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (path === '/alarm/today') {
      sent.push(JSON.parse(req.postData() ?? '{}'));
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({
          day: '2026-12-08',
          shifts: [
            { first_name: 'Lea', from_min: 660, to_min: 900, state: 'unterwegs' },
            { first_name: 'Can', from_min: 1080, to_min: 1320, state: 'kommt 15 min später' },
            { first_name: 'Ida', from_min: 1080, to_min: 1320, state: 'krank' },
          ],
          open: [{ from_min: 1080, to_min: 1320, bonus_cents: 300 }],
        }),
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
  });
  await page.goto('./#/alarm');
  const today = page.getByTestId('alarm-today');
  await expect(today.locator('tr')).toHaveText(['Lea11:00–15:00unterwegs', 'Can18:00–22:00kommt 15 min später', 'Ida18:00–22:00krank']);
  await expect(today).toContainText('Offen 18:00–22:00 (+3 €)');
  expect(sent).toEqual([{ endpoint: 'https://push.example.test/alarm-e2e' }]);
  await today.screenshot({ path: 'test-results/alarm-today.png' });
  // fresh every 2 minutes while open (D-332), with the way to the console
  await expect(today.getByTestId('alarm-today-at')).toContainText('lädt alle 2 Minuten neu');
  await expect(today.getByRole('link', { name: 'Zur Konsole' })).toHaveAttribute('href', '#/dispatch?live=1');
  await page.clock.fastForward(121_000);
  await expect.poll(() => sent.length).toBe(2);
});

test('the alarm phone offers the rest of a missing driver\'s shift (D-346)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  let opened = false;
  const sent: unknown[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (path === '/alarm/today-open') {
      sent.push(JSON.parse(req.postData() ?? '{}'));
      opened = true;
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({
        day: '2026-12-08',
        shifts: [{ driver_id: 'drv_can', first_name: 'Can', from_min: 1080, to_min: 1320, state: 'fehlt', can_open: !opened }],
        open: opened ? [{ from_min: 1110, to_min: 1320, bonus_cents: 0 }] : [],
      }),
    });
  });
  await page.goto('./#/alarm?today=1');
  const today = page.getByTestId('alarm-today');
  await today.getByTestId('alarm-today-open').click();
  await expect(today.getByTestId('alarm-today-note')).toHaveText('Für Can ausgeschrieben.');
  await expect(today).toContainText('Offen 18:30–22:00');
  await expect(today.getByTestId('alarm-today-open')).toHaveCount(0);
  expect(sent).toEqual([{ endpoint: 'https://push.example.test/alarm-e2e', driver_id: 'drv_can' }]);
  await today.screenshot({ path: 'test-results/alarm-open.png' });
});

test('the alarm phone sends an open shift to all at once (D-371)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  const sent: { path: string; body: unknown }[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    sent.push({ path, body: JSON.parse(req.postData() ?? '{}') });
    const view = { day: '2026-12-08', shifts: [{ first_name: 'Lea', from_min: 660, to_min: 900, state: 'unterwegs' }], open: [{ id: 41, from_min: 1080, to_min: 1320, bonus_cents: 0 }] };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(path === '/alarm/today-open-all' ? { ...view, asked: 7 } : view) });
  });
  await page.goto('./#/alarm');
  const today = page.getByTestId('alarm-today');
  await today.getByTestId('alarm-today-open-all').click();
  await expect(today.getByTestId('alarm-today-note')).toHaveText('An alle geschickt: 7 Fahrer gefragt.');
  expect(sent.find((x) => x.path === '/alarm/today-open-all')?.body).toEqual({ endpoint: 'https://push.example.test/alarm-e2e', id: 41 });
  await today.screenshot({ path: 'test-results/alarm-open-all.png' });
});

test('the alarm phone adds 5 € to an open shift today (D-388)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  const sent: { path: string; body: unknown }[] = [];
  let bonus = 0;
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    sent.push({ path, body: JSON.parse(req.postData() ?? '{}') });
    if (path === '/alarm/today-open-bonus') bonus += 500;
    const view = { day: '2026-12-08', shifts: [{ first_name: 'Lea', from_min: 660, to_min: 900, state: 'unterwegs' }], open: [{ id: 41, from_min: 1080, to_min: 1320, bonus_cents: bonus }] };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(path === '/alarm/today-open-bonus' ? { ...view, message: 'Zuschlag jetzt 5 €, 6 Fahrer gefragt.' } : view) });
  });
  await page.goto('./#/alarm');
  const today = page.getByTestId('alarm-today');
  await today.getByTestId('alarm-today-open-bonus').click();
  await expect(today.getByTestId('alarm-today-note')).toHaveText('Zuschlag jetzt 5 €, 6 Fahrer gefragt.');
  await expect(today.getByTestId('alarm-today-openlist')).toContainText('Offen 18:00–22:00 (+5 €)');
  expect(sent.find((x) => x.path === '/alarm/today-open-bonus')?.body).toEqual({ endpoint: 'https://push.example.test/alarm-e2e', id: 41, cents: 500 });
  await today.screenshot({ path: 'test-results/alarm-bonus.png' });
});

test('the alarm phone adds 10 € and takes the last step back (D-411)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  const sent: { path: string; body: unknown }[] = [];
  let steps: number[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = JSON.parse(req.postData() ?? '{}') as { cents?: number };
    sent.push({ path, body });
    if (path === '/alarm/today-open-bonus') steps = [...steps, body.cents ?? 500];
    if (path === '/alarm/today-open-bonus-undo') steps = steps.slice(0, -1);
    const bonus = steps.reduce((a, b) => a + b, 0);
    const view = { day: '2026-12-08', shifts: [], open: [{ id: 41, from_min: 1080, to_min: 1320, bonus_cents: bonus, ...(steps.length ? { bonus_undo: true } : {}) }] };
    const message = path === '/alarm/today-open-bonus' ? `Zuschlag jetzt ${(bonus / 100).toFixed(2).replace('.', ',')} €, 6 Fahrer gefragt.` : path === '/alarm/today-open-bonus-undo' ? `Zuschlag zurückgenommen, jetzt ${(bonus / 100).toFixed(2).replace('.', ',')} €.` : undefined;
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(message ? { ...view, message } : view) });
  });
  await page.goto('./#/alarm');
  const today = page.getByTestId('alarm-today');
  await today.getByTestId('alarm-today-open-bonus-1000').click();
  await expect(today.getByTestId('alarm-today-note')).toHaveText('Zuschlag jetzt 10,00 €, 6 Fahrer gefragt.');
  expect(sent.find((x) => x.path === '/alarm/today-open-bonus')?.body).toEqual({ endpoint: 'https://push.example.test/alarm-e2e', id: 41, cents: 1000 });
  await today.getByTestId('alarm-today-open-bonus-300').click();
  await expect(today.getByTestId('alarm-today-openlist')).toContainText('Offen 18:00–22:00 (+13 €)');
  await today.screenshot({ path: 'test-results/alarm-bonus-34.png' });
  await today.getByTestId('alarm-today-open-bonus-undo').click();
  await expect(today.getByTestId('alarm-today-note')).toHaveText('Zuschlag zurückgenommen, jetzt 10,00 €.');
  await expect(today.getByTestId('alarm-today-openlist')).toContainText('(+10 €)');
});

test('the alarm phone shows overdue answers and who did not confirm (D-431)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const view = {
      day: '2026-12-08',
      shifts: [{ first_name: 'Lea', from_min: 660, to_min: 900, state: 'Kind krank' }],
      open: [],
      due_late: [{ name: 'Can', due_at: Date.UTC(2026, 11, 8, 13) }],
      notice_missing: { text: 'Ab Montag Helmpflicht.', missing: ['Can', 'Ida'] },
    };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(view) });
  });
  await page.goto('./#/alarm');
  const today = page.getByTestId('alarm-today');
  await expect(today.getByTestId('alarm-today-due')).toHaveText('Antwort überfällig: Can (bis 14:00)');
  await expect(today.getByTestId('alarm-today-notice')).toHaveText('„Ab Montag Helmpflicht.“ nicht bestätigt: Can, Ida');
  await expect(today).toContainText('Kind krank');
  await today.screenshot({ path: 'test-results/alarm-35.png' });
});

test('the alarm phone lists what is to do today (D-471)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const view = { day: '2026-12-08', shifts: [], open: [], due_late: [], todo: ['eAU fehlt: Ida', 'Monat 11/2026 abschließen', 'Sicherung prüfen'] };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(view) });
  });
  await page.goto('./#/alarm');
  const today = page.getByTestId('alarm-today');
  await expect(today.getByTestId('alarm-today-todo')).toHaveText('Zu tun: eAU fehlt: Ida · Monat 11/2026 abschließen · Sicherung prüfen');
  await today.screenshot({ path: 'test-results/alarm-37.png' });
});

test('the alarm phone backs up from its todo and opens the console for the rest (D-491)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  let backed: Record<string, unknown> | null = null;
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const view = { day: '2026-12-08', shifts: [], open: [], due_late: [], todo: backed ? ['Bargeld 11/2026 nicht bestätigt: Lea'] : ['Sicherung prüfen', 'Bargeld 11/2026 nicht bestätigt: Lea'] };
    if (path === '/alarm/today-backup') backed = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
    const body = path === '/alarm/today-backup' ? { ...view, todo: ['Bargeld 11/2026 nicht bestätigt: Lea'], message: 'Gesichert: liefo-2026-12-08-1600.json, lesbar.' } : view;
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
  await page.goto('./#/alarm');
  const today = page.getByTestId('alarm-today');
  await expect(today.getByTestId('alarm-today-todo')).toHaveText('Zu tun: Sicherung prüfen · Bargeld 11/2026 nicht bestätigt: Lea');
  await expect(today.getByTestId('alarm-todo-console')).toHaveAttribute('href', '#/dispatch?live=1');
  await today.screenshot({ path: 'test-results/alarm-38.png' });
  await today.getByTestId('alarm-todo-backup').click();
  await expect(today.getByTestId('alarm-today-note')).toHaveText('Gesichert: liefo-2026-12-08-1600.json, lesbar.');
  expect(backed).toEqual({ endpoint: 'https://push.example.test/alarm-e2e' });
  await expect(today.getByTestId('alarm-todo-backup')).toHaveCount(0);
});

test('the alarm phone ticks a late eAU (D-513)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  let ticked: Record<string, unknown> | null = null;
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (path === '/alarm/today-eau') ticked = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
    const view = ticked
      ? { day: '2026-12-15', shifts: [], open: [], due_late: [], message: 'eAU als abgerufen vermerkt.' }
      : { day: '2026-12-15', shifts: [], open: [], due_late: [], todo: ['eAU fehlt: Ida'], eau_open: [{ driver_id: 'drv_ida', name: 'Ida', from: '2026-12-08', until: '2026-12-11' }] };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(view) });
  });
  await page.goto('./#/alarm');
  const today = page.getByTestId('alarm-today');
  await expect(today.getByTestId('alarm-todo-eau-drv_ida')).toHaveText('eAU Ida (08.12.–11.12.) abgerufen');
  await today.screenshot({ path: 'test-results/alarm-eau-39.png' });
  await today.getByTestId('alarm-todo-eau-drv_ida').click();
  await expect(today.getByTestId('alarm-today-note')).toHaveText('eAU als abgerufen vermerkt.');
  expect(ticked).toEqual({ endpoint: 'https://push.example.test/alarm-e2e', driver_id: 'drv_ida', from: '2026-12-08' });
  await expect(today.getByTestId('alarm-todo-eau-drv_ida')).toHaveCount(0);
});


test('the alarm phone answers a leave request and names disputed cash (D-538, D-546)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  let answered: Record<string, unknown> | null = null;
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (path === '/alarm/today-leave') answered = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
    const todo = ['Bargeld bestritten: Lea – in der Konsole beantworten'];
    const view = answered
      ? { day: '2026-12-15', shifts: [], open: [], due_late: [], todo, message: 'Urlaub eingetragen, der Fahrer hat eine Nachricht.' }
      : { day: '2026-12-15', shifts: [], open: [], due_late: [], todo, leave_open: [{ driver_id: 'drv_can', name: 'Can', id: 77, from: '2027-01-04', to: '2027-01-08', note: 'Familie' }] };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(view) });
  });
  await page.goto('./#/alarm');
  const today = page.getByTestId('alarm-today');
  await expect(today.getByTestId('alarm-today-todo')).toHaveText('Zu tun: Bargeld bestritten: Lea – in der Konsole beantworten');
  await expect(today.getByTestId('alarm-leave')).toContainText('Can 04.01.–08.01. („Familie“)');
  await today.screenshot({ path: 'test-results/alarm-leave-41.png' });
  await today.getByTestId('alarm-leave-ok-77').click();
  await expect(today.getByTestId('alarm-today-note')).toHaveText('Urlaub eingetragen, der Fahrer hat eine Nachricht.');
  expect(answered).toEqual({ endpoint: 'https://push.example.test/alarm-e2e', driver_id: 'drv_can', id: 77, ok: true });
  await expect(today.getByTestId('alarm-leave')).toHaveCount(0);
});
test('the alarm phone enters missing work time and grants leave against the rules with a second tap (D-558, D-570)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  const sent: { path: string; body: Record<string, unknown> }[] = [];
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (path === '/alarm/today-record' || path === '/alarm/today-leave') sent.push({ path, body: JSON.parse(req.postData() ?? '{}') as Record<string, unknown> });
    const recorded = sent.some((x) => x.path === '/alarm/today-record');
    const granted = sent.some((x) => x.path === '/alarm/today-leave');
    const view = {
      day: '2026-12-15',
      shifts: [],
      open: [],
      due_late: [],
      ...(granted ? {} : { leave_open: [{ driver_id: 'drv_can', name: 'Can', id: 78, from: '2026-12-31', to: '2026-12-31', half: true, rule: 'Urlaubssperre Do., 31.12.–Fr., 01.01. (Silvester)' }] }),
      ...(recorded ? {} : { record_gaps: [{ day: '2026-12-12', driver_id: 'drv_lea', name: 'Lea', due: '2026-12-19' }] }),
      ...(granted ? { message: 'Urlaub eingetragen, der Fahrer hat eine Nachricht.' } : recorded ? { message: 'Arbeitszeit nachgetragen, der Fahrer hat eine Nachricht.' } : {}),
    };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(view) });
  });
  await page.goto('./#/alarm');
  const today = page.getByTestId('alarm-today');
  // missing work time typed on the phone (D-570)
  const gap = today.getByTestId('alarm-gap-drv_lea-2026-12-12');
  await expect(gap).toContainText('Lea 12.12. (bis 19.12.)');
  await gap.getByTestId('alarm-gap-from').fill('11:00');
  await gap.getByTestId('alarm-gap-to').fill('15:00');
  await gap.getByTestId('alarm-gap-break').fill('15');
  await expect(today.getByTestId('alarm-leave-rule-78')).toHaveText('(Urlaubssperre Do., 31.12.–Fr., 01.01. (Silvester))');
  await expect(today.getByTestId('alarm-leave')).toContainText('Can 31.12. (halber Tag)');
  await today.screenshot({ path: 'test-results/alarm-gaps-42.png' });
  await gap.getByTestId('alarm-gap-save').click();
  await expect(today.getByTestId('alarm-today-note')).toHaveText('Arbeitszeit nachgetragen, der Fahrer hat eine Nachricht.');
  expect(sent[0]).toEqual({ path: '/alarm/today-record', body: { endpoint: 'https://push.example.test/alarm-e2e', driver_id: 'drv_lea', day: '2026-12-12', start_min: 660, end_min: 900, break_min: 15 } });
  await expect(today.getByTestId('alarm-gaps')).toHaveCount(0);
  // against the leave rules: a second tap (D-558)
  await today.getByTestId('alarm-leave-ok-78').click();
  await expect(today.getByTestId('alarm-leave-ok-78')).toHaveText('Trotzdem genehmigen');
  expect(sent).toHaveLength(1);
  await today.getByTestId('alarm-leave-ok-78').click();
  await expect(today.getByTestId('alarm-today-note')).toHaveText('Urlaub eingetragen, der Fahrer hat eine Nachricht.');
  expect(sent[1]).toEqual({ path: '/alarm/today-leave', body: { endpoint: 'https://push.example.test/alarm-e2e', driver_id: 'drv_can', id: 78, ok: true, force: true } });
});

test('the alarm phone names who is on leave today, half days with their half (D-607)', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-08T15:00:00Z') });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const body = path === '/alarm/today' ? { day: '2026-12-08', shifts: [{ first_name: 'Ida', from_min: 660, to_min: 900, state: 'unterwegs' }], open: [], leave_today: [{ name: 'Lea', half: 'pm' }, { name: 'Can' }] } : {};
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
  await page.goto('./#/alarm');
  await expect(page.getByTestId('alarm-leave-today')).toHaveText('Heute Urlaub: Lea (nachmittags), Can');
  await page.getByTestId('alarm-leave-today').screenshot({ path: 'test-results/alarm-leave-44.png' });
});

test('the alarm phone shows an emergency call and acknowledges it (D-716)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  let acked: Record<string, unknown> | null = null;
  const at = Date.UTC(2026, 11, 15, 12, 4);
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/.*\/liefo/, '');
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    if (path === '/alarm/sos-ack') acked = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>;
    const view = acked
      ? { day: '2026-12-15', shifts: [], open: [], due_late: [], message: 'Notruf quittiert – der Fahrer sieht, dass du dich meldest.' }
      : { day: '2026-12-15', shifts: [], open: [], due_late: [], sos_open: [{ driver_id: 'drv_lea', name: 'Lea', at, lat: 48.7758, lng: 9.1829 }] };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(view) });
  });
  await page.goto('./#/alarm');
  const today = page.getByTestId('alarm-today');
  await expect(today.getByTestId('alarm-sos')).toContainText('NOTRUF Lea 13:04 Standort');
  await today.getByTestId('alarm-sos').screenshot({ path: 'test-results/alarm-sos-50.png' });
  await today.getByTestId('alarm-sos-ack').click();
  await expect(today.getByTestId('alarm-today-note')).toHaveText('Notruf quittiert – der Fahrer sieht, dass du dich meldest.');
  expect(acked).toEqual({ endpoint: 'https://push.example.test/alarm-e2e', driver_id: 'drv_lea', at });
  await expect(today.getByTestId('alarm-sos')).toHaveCount(0);
});

test('the alarm phone marks a probe and a position shared live (D-739, D-751)', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example.test/alarm-e2e' }) } }), register: async () => ({}) },
    });
  });
  const at = Date.UTC(2026, 11, 15, 12, 4);
  await page.route('**/functions/v1/liefo/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    const view = {
      day: '2026-12-15',
      shifts: [],
      open: [],
      due_late: [],
      sos_open: [
        { driver_id: 'drv_can', name: 'Can', at: at - 600_000, test: true },
        { driver_id: 'drv_lea', name: 'Lea', at, lat: 48.7761, lng: 9.1834, tracked: true },
      ],
    };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(view) });
  });
  await page.goto('./#/alarm');
  const sos = page.getByTestId('alarm-today').getByTestId('alarm-sos');
  await expect(sos.locator('p').first()).toContainText('Notruf-Probe Can 12:54');
  await expect(sos.getByTestId('alarm-sos-ack').first()).toHaveText('Probe quittieren');
  await expect(sos.getByTestId('alarm-sos-where')).toHaveText('Standort (live)');
  await expect(sos.getByTestId('alarm-sos-where')).toHaveAttribute('href', /mlat=48.7761&mlon=9.1834/);
  await sos.screenshot({ path: 'test-results/alarm-sos-51.png' });
});
