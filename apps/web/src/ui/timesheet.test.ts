import { describe, expect, it } from 'vitest';
import type { DayDriver, DayReport } from './dayReport';
import { wageFloorLow, holidayOffHours, payoutFor, duplicateCodes, payPerDay, leaveForMonth, wageFloor, ackText, breakCheck, correctionReasons, minWageCents, topupCents, datevUncoded, tariffCheck, cleanWageType, correctionCsv, correctionHistoryCsv, repeatCorrections, datevCorrections, datevLodas, datevSums, eauMissingDays, monthCashOpen, monthCheck, monthCorrections, monthRests, monthTotals, parsePersonnelCsv, payrollCsv, personnelCsv, sfnHours, sickHours, timesheet, timesheetCsv, yearAccountsCsv, bgSummaryCsv, payrollReadme, waitingHours, efzgWaiting, sickOverHours, nursingHours, banDaysInMonth } from './timesheet';

const row = (name: string, hours: number, more: Partial<DayDriver> = {}): DayDriver => ({
  driverId: `drv_${name.toLowerCase()}`,
  name,
  hours,
  delivered: Math.round(hours * 2),
  perHour: 2,
  km: 10,
  emptyKmShare: 0.3,
  avgDeliveryMin: 30,
  onTimeShare: 1,
  complaints: 0,
  tipsCents: 200,
  payCents: hours * 1400,
  ...more,
});
const day = (d: string, data: Partial<DayReport>) => ({ day: d, data: { day: d, ...data } as DayReport });

describe('timesheet per driver and month (D-138)', () => {
  const reports = [
    day('2026-12-08', {
      driverRows: [row('Lea', 4, { firstStartMin: 672, cashCents: 4250, handedCents: 4000, breakMin: 30 }), row('Can', 3)],
      shiftPlan: [
        { driverId: 'drv_lea', name: 'Lea', from: 660, to: 900, cancelled: false, noShow: false },
        { driverId: 'drv_ida', name: 'Ida', from: 660, to: 900, cancelled: false, noShow: true, bonusCents: 300 },
      ],
    }),
    day('2026-12-09', { driverRows: [row('Lea', 2.5, { firstStartMin: 1080, breakMin: 15 })], shiftPlan: [{ driverId: 'drv_lea', name: 'Lea', from: 1080, to: 1260, cancelled: false, noShow: false, bonusCents: 500 }] }),
    day('2026-11-30', { driverRows: [row('Lea', 8)] }),
  ];

  it('adds up the month per driver, with planned against driven and the days behind it', () => {
    const t = timesheet(reports, '2026-12');
    expect(t.map((r) => r.name)).toEqual(['Can', 'Ida', 'Lea']);
    expect(t.find((r) => r.name === 'Lea')).toMatchObject({ days: 2, plannedHours: 7, drivenHours: 6.5, breakHours: 0.8, lateStarts: 1, missed: 0, payCents: 9100, tipsCents: 400, cashCents: 4250, handedCents: 4000 });
    // reports before breaks were kept: unknown, counted as none (D-155)
    expect(t.find((r) => r.name === 'Can')?.perDay[0]?.breakMin).toBeNull();
    expect(t.find((r) => r.name === 'Ida')).toMatchObject({ days: 0, plannedHours: 4, drivenHours: 0, missed: 1, payCents: 0 });
    expect(t.find((r) => r.name === 'Lea')?.perDay.map((d) => [d.day, d.plan?.status ?? null])).toEqual([
      ['2026-12-08', 'late'],
      ['2026-12-09', 'on_time'],
    ]);
  });

  it('adds the bonus of an open shift only when it was driven (D-157)', () => {
    const t = timesheet(reports, '2026-12');
    expect(t.find((r) => r.name === 'Lea')?.perDay.map((d) => d.bonusCents)).toEqual([0, 500]);
    expect(t.find((r) => r.name === 'Lea')?.bonusCents).toBe(500);
    // Ida did not come: no bonus
    expect(t.find((r) => r.name === 'Ida')?.bonusCents).toBe(0);
  });

  it('writes a CSV line per driver', () => {
    const csv = timesheetCsv(timesheet(reports, '2026-12')).trim().split('\r\n');
    expect(csv[0]).toBe(
      'Fahrer;Tage gefahren;Std. geplant;Std. gefahren;später gestartet;nicht erschienen;zugestellt;Verdienst EUR (inkl. Trinkgeld);davon Trinkgeld EUR;bar kassiert EUR;bar abgegeben EUR;vom Fahrer;Pausen Std.;Zuschläge EUR;krank (Tage);Kind krank (Tage)',
    );
    expect(csv[3]).toBe('"Lea";2;7;6,5;1;0;13;91,00;4,00;42,50;40,00;"offen";0,8;5,00;"";""');
  });

  it("adds the driver's confirmation and notes numbers that changed since (D-149)", () => {
    const at = Date.UTC(2026, 11, 9, 18);
    const acks = [
      { driver_id: 'drv_lea', month: '2026-12', status: 'ok' as const, reason: null, pay_cents: 9100, driven_min: 390, at },
      { driver_id: 'drv_can', month: '2026-12', status: 'disputed' as const, reason: 'Am 08.12. fehlt eine Stunde', pay_cents: 3000, driven_min: 120, at },
    ];
    const t = timesheet(reports, '2026-12', acks);
    expect(t.find((r) => r.name === 'Lea')).toMatchObject({ driverId: 'drv_lea', ackChanged: false });
    expect(ackText(t.find((r) => r.name === 'Lea')!)).toBe('bestätigt 09.12.2026');
    expect(ackText(t.find((r) => r.name === 'Can')!)).toBe('Einwand 09.12.2026: Am 08.12. fehlt eine Stunde (damals 30,00 EUR, 2 h; seitdem geändert)');
    expect(ackText(t.find((r) => r.name === 'Ida')!)).toBe('offen');
    expect(timesheetCsv(t).split('\r\n')[3]).toBe('"Lea";2;7;6,5;1;0;13;91,00;4,00;42,50;40,00;"bestätigt 09.12.2026";0,8;5,00;"";""');
  });

  it('writes one payroll line per driver and day with the break rule (D-245, D-246)', () => {
    const csv = payrollCsv(timesheet(reports, '2026-12'), { break_after_min: 240, break_min: 30 }).split('\r\n');
    expect(csv[0]).toBe(
      'Datum;Fahrer;Fahrer-ID;Personalnummer;geplant von;geplant bis;Std. gefahren;Pause Min.;Arbeitszeit Std.;Verdienst EUR (inkl. Trinkgeld);davon Trinkgeld EUR;Zuschlag EUR;Pausenregel;Std. ab 20 Uhr;Std. Sonntag;Std. Feiertag;Std. 150 % Weihnachten/1. Mai;Krank (Std. laut Plan);eAU fehlt;Kind krank (Std. laut Plan);Aufstockung Mindestlohn EUR;Kind krank Tage;Urlaubstage;Urlaubsentgelt EUR;Feiertag frei Std. (EFZG);Urlaubsabgeltung EUR;Krank in der Wartezeit Std. (EFZG);Zeitkonto Saldo Std.;Krank nach 6 Wochen Std. (EFZG);Mutterschutz gesperrt Std. (§ 18 MuSchG);Midijob-Hinweis;Stillzeit bezahlt Std. (§ 23 MuSchG);Beschäftigungsverbot Tage (§ 18 MuSchG);Zuschuss Mutterschaftsgeld EUR (§ 20 MuSchG)',
    );
    const line = (start: string) => csv.find((l) => l.startsWith(start));
    expect(line('08.12.2026;"Lea";drv_lea;;11:00;15:00;4;30;3,5;56,00;2,00;0,00;erfüllt;')).toBeDefined();
    expect(line('08.12.2026;"Can";drv_can;;;;3;;3;42,00;2,00;0,00;;')).toBeDefined();
    expect(line('09.12.2026;"Lea";drv_lea;;18:00;21:00;2,5;15;2,3;35,00;2,00;5,00;;')).toBeDefined();
    // missed: planned, nothing driven
    expect(line('08.12.2026;"Ida";drv_ida;;11:00;15:00;0;;0;0,00;0,00;0,00;;0;0;0;0')).toBeDefined();
    expect(csv.at(-1)).toBe('');
    expect(breakCheck(6, 20, { break_after_min: 360, break_min: 30 })).toBe('zu kurz (20 von 30 min)');
    expect(breakCheck(6, null, { break_after_min: 360, break_min: 30 })).toBe('unbekannt');
    expect(breakCheck(5, 0, { break_after_min: 360, break_min: 30 })).toBe('');
    expect(breakCheck(8, 0, undefined)).toBe('');
  });

  it('writes only the chosen columns with the chosen separator (D-274)', () => {
    const t = timesheet(reports, '2026-12');
    const comma = payrollCsv(t, { break_after_min: 240, break_min: 30 }, { columns: ['date', 'name', 'work', 'pay', 'rule'], sep: ',' }).split('\r\n');
    expect(comma[0]).toBe('Datum,Fahrer,Arbeitszeit Std.,Verdienst EUR (inkl. Trinkgeld),Pausenregel');
    expect(comma).toContain('08.12.2026,"Lea",3.5,56.00,erfüllt');
    expect(comma).toContain('09.12.2026,"Lea",2.3,35.00,');
    const tab = payrollCsv(t, undefined, { columns: ['id', 'hours'], sep: '\t' }).split('\r\n');
    expect(tab[0]).toBe('Fahrer-ID\tStd. gefahren');
    expect(tab).toContain('drv_lea\t2,5');
    // without options: as before
    expect(payrollCsv(t).split('\r\n')[0]?.split(';')).toHaveLength(34);
  });

  it('writes the personnel number per driver (D-336)', () => {
    const t = timesheet(reports, '2026-12');
    const day = payrollCsv(t, undefined, { columns: ['date', 'name', 'pno', 'hours'], personnel: { drv_lea: '1001' } }).split('\r\n');
    expect(day[0]).toBe('Datum;Fahrer;Personalnummer;Std. gefahren');
    expect(day).toContain('08.12.2026;"Lea";1001;4');
    expect(payrollCsv(t, undefined, { columns: ['name', 'pno', 'hours'], personnel: { drv_lea: '1001' }, perMonth: true }).split('\r\n')[0]).toBe('Fahrer;Personalnummer;Tage;Std. gefahren');
  });

  it('puts the wage type numbers over the amount columns (D-329)', () => {
    const t = timesheet(reports, '2026-12');
    // a number for the name column is ignored: only amounts and hours carry one
    const codes = { work: '1000', pay: '2000', name: '9' } as const;
    expect(payrollCsv(t, undefined, { columns: ['date', 'name', 'work', 'pay'], codes }).split('\r\n')[0]).toBe('Datum;Fahrer;1000;2000');
    expect(payrollCsv(t, undefined, { columns: ['name', 'work', 'pay'], codes, perMonth: true }).split('\r\n')[0]).toBe('Fahrer;Tage;1000;2000');
    expect(cleanWageType(' LA 12/34 ')).toBe('LA1234');
    expect(cleanWageType('12345678901')).toBe('1234567890');
  });

  it('counts hours from 20:00, on Sundays and holidays, and sick shifts by plan (D-306, D-313)', () => {
    const plan = (from: number, to: number) => ({ from, to, status: 'on_time' as const, startMin: from });
    // a Sunday evening 18:00 for 4 h: 2 h after 20:00, 4 h on Sunday
    expect(sfnHours({ day: '2026-12-13', hours: 4, startMin: 1080, plan: plan(1080, 1320) })).toEqual({ night: 2, sunday: 4, holiday: 0, high: 0 });
    // Christmas Day (a Friday) from 11:00 for 3,5 h: 150 % (D-476)
    expect(sfnHours({ day: '2026-12-25', hours: 3.5, startMin: 660, plan: null })).toEqual({ night: 0, sunday: 0, holiday: 0, high: 3.5 });
    // Christmas Eve from 12:00 for 4 h: 2 h from 14:00; New Year's Eve from 18:00: 125 %, 2 h from 20:00
    expect(sfnHours({ day: '2026-12-24', hours: 4, startMin: 720, plan: null })).toEqual({ night: 0, sunday: 0, holiday: 0, high: 2 });
    expect(sfnHours({ day: '2026-12-31', hours: 4, startMin: 1080, plan: null })).toEqual({ night: 2, sunday: 0, holiday: 4, high: 0 });
    // New Year 125 %; the 26th on a Sunday: 150 %, not Sunday
    expect(sfnHours({ day: '2027-01-01', hours: 2, startMin: 660, plan: null })).toEqual({ night: 0, sunday: 0, holiday: 2, high: 0 });
    expect(sfnHours({ day: '2027-12-26', hours: 2, startMin: 660, plan: null })).toEqual({ night: 0, sunday: 0, holiday: 0, high: 2 });
    // past midnight is cut, without a start nothing
    expect(sfnHours({ day: '2026-12-08', hours: 6, startMin: 1260, plan: null }).night).toBe(3);
    expect(sfnHours({ day: '2026-12-08', hours: 6, startMin: null, plan: null })).toEqual({ night: 0, sunday: 0, holiday: 0, high: 0 });
    expect(sickHours({ sick: true, plan: { from: 1080, to: 1320, status: 'cancelled', startMin: null } })).toBe(4);
    expect(sickHours({ plan: { from: 1080, to: 1320, status: 'cancelled', startMin: null } })).toBe(0);
    const sickReport = {
      day: '2026-12-10',
      data: { ...(reports[0] as { data: DayReport }).data, day: '2026-12-10', driverRows: [], shiftPlan: [{ driverId: 'drv_ida', name: 'Ida', from: 1080, to: 1320, cancelled: true, noShow: false, sick: true }] },
    };
    const t = timesheet([sickReport], '2026-12');
    expect(payrollCsv(t, undefined, { columns: ['date', 'name', 'sick'] }).split('\r\n')).toContain('10.12.2026;"Ida";4');
    expect(payrollCsv(t, undefined, { columns: ['name', 'sick'], perMonth: true }).split('\r\n')).toContain('"Ida";1;4');
  });

  it('sums the month per driver when asked (D-291)', () => {
    const t = timesheet(reports, '2026-12');
    const month = payrollCsv(t, { break_after_min: 120, break_min: 30 }, { perMonth: true, columns: ['date', 'name', 'hours', 'pay', 'rule'] }).split('\r\n');
    expect(month[0]).toBe('Monat;Fahrer;Tage;Std. gefahren;Verdienst EUR (inkl. Trinkgeld);Pausenregel zu kurz (Tage)');
    expect(month.find((l) => l.includes('"Lea"'))).toMatch(/^12\.2026;"Lea";2;/);
  });

  it('keeps a sick child apart from his own sickness (D-419)', () => {
    const kid = { day: '2026-12-10', data: { day: '2026-12-10', driverRows: [], shiftPlan: [{ driverId: 'drv_ida', name: 'Ida', from: 1080, to: 1320, cancelled: true, noShow: false, sick: true, childSick: true }] } as unknown as DayReport };
    const t = timesheet([kid], '2026-12');
    expect(payrollCsv(t, undefined, { columns: ['date', 'name', 'sick', 'child', 'eau'], eauMissing: { drv_ida: ['2026-12-10'] } }).split('\r\n')[1]).toBe('10.12.2026;"Ida";0;;4');
    expect(datevLodas(t, '2026-12', { codes: { sick: '300', child: '310' }, personnel: { drv_ida: '9' } }).rows.map((r) => [r.code, r.value])).toEqual([['310', '4,00']]);
  });

  it('marks sick days without the eAU (D-359)', () => {
    expect(eauMissingDays({ drv_ida: [{ from: '2026-12-09', until: '2026-12-12', eau_at: null }], drv_can: [{ from: '2026-12-01', until: '2026-12-05', eau_at: 1 }] })).toEqual({
      drv_ida: ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'],
    });
    const sickReport = { day: '2026-12-10', data: { day: '2026-12-10', driverRows: [], shiftPlan: [{ driverId: 'drv_ida', name: 'Ida', from: 1080, to: 1320, cancelled: true, noShow: false, sick: true }] } as unknown as DayReport };
    const t = timesheet([sickReport], '2026-12');
    const eauMissing = { drv_ida: ['2026-12-10'] };
    expect(payrollCsv(t, undefined, { columns: ['date', 'name', 'eau'], eauMissing }).split('\r\n')).toContain('10.12.2026;"Ida";fehlt');
    expect(payrollCsv(t, undefined, { columns: ['name', 'eau'], eauMissing, perMonth: true }).split('\r\n')).toEqual(['Fahrer;Tage;eAU fehlt (Tage)', '"Ida";1;1', '']);
  });

  it('checks the month before the payroll (D-357)', () => {
    const acks = [{ driver_id: 'drv_can', month: '2026-12', status: 'disputed' as const, reason: 'fehlt 1 h', pay_cents: 0, driven_min: 0, at: 0 }];
    const t = timesheet(reports, '2026-12', acks);
    expect(monthCheck(t, { month: '2026-12', personnel: { drv_lea: '1001' }, eauMissing: { drv_ida: ['2026-12-09', '2026-11-30'] }, rests: { drv_lea: { short: 2, long: 1 } } })).toEqual([
      'Einwand offen: Can („fehlt 1 h“)',
      'Ohne Personalnummer: Can',
      'Ruhe nicht ausgeglichen: Lea (2× unter 11 h, 1× ab 12 h)',
      'eAU fehlt: Ida (1 Tag)',
      // open cash and unconfirmed timesheets (D-376)
      'Bargeld offen: Lea 2,50 € (08.12.)',
      'Stundenzettel nicht bestätigt: Lea',
      // pay without tips per hour of work (D-477): Can 40 € in 3 h
      'Unter Mindestlohn (13,90 €/h, ohne Trinkgeld und Zuschläge): Can 13,33 €/h',
      // 3 h × 13,90 € less 40,00 € (D-496)
      'Aufstockung auf Mindestlohn: Can 1,70 €',
    ]);
    const okAcks = ['drv_lea', 'drv_can'].map((driver_id) => ({ driver_id, month: '2026-12', status: 'ok' as const, reason: null, pay_cents: 0, driven_min: 0, at: 0 }));
    expect(monthCheck(timesheet(reports, '2026-12', okAcks), { month: '2026-12', personnel: { drv_lea: '1', drv_can: '2' } })).toEqual([
      'Bargeld offen: Lea 2,50 € (08.12.)',
      'Unter Mindestlohn (13,90 €/h, ohne Trinkgeld und Zuschläge): Can 13,33 €/h',
      // 3 h × 13,90 € less 40,00 € (D-496)
      'Aufstockung auf Mindestlohn: Can 1,70 €',
    ]);
    const r = (d: string, from: number, to: number) => day(d, { shiftPlan: [{ driverId: 'drv_lea', name: 'Lea', from, to, cancelled: false, noShow: false }] });
    expect(monthRests([r('2026-12-01', 900, 1440), r('2026-12-02', 600, 1200), r('2026-12-03', 900, 1440)], '2026-12')).toEqual({ drv_lea: { short: 1, long: 1 } });
  });

  it('closes the month and lists what changed since (D-379)', () => {
    const t = timesheet(reports, '2026-12');
    const closed = monthTotals(t);
    expect(Object.keys(closed).sort()).toEqual(['drv_can', 'drv_ida', 'drv_lea']);
    expect(monthCorrections(closed, t)).toEqual([]);
    const lea = closed.drv_lea!;
    const before = { ...closed, drv_lea: { ...lea, hours: lea.hours - 0.5, pay_cents: lea.pay_cents - 700 } };
    expect(monthCorrections(before, t).map((x) => x.text)).toEqual(['Lea +0,5 h +7,00 €']);
    const more = { ...closed, drv_lea: { ...lea, sick_hours: lea.sick_hours + 1, hours: lea.hours + 1 } };
    expect(monthCorrections(more, t).map((x) => x.text)).toEqual(['Lea −1 h −1 h krank']);
    expect(monthCheck(t, { month: '2026-12', personnel: { drv_lea: '1', drv_can: '2' }, closed: { at: 1, totals: before } })).toContain('Seit dem Abschluss geändert: Lea +0,5 h +7,00 €');
  });

  it('writes only the differences since the month was closed, as CSV and for DATEV (D-396)', () => {
    const t = timesheet(reports, '2026-12');
    const lea = monthTotals(t).drv_lea!;
    const fix = monthCorrections({ ...monthTotals(t), drv_lea: { ...lea, hours: lea.hours - 0.5, pay_cents: lea.pay_cents + 700 } }, t);
    expect(correctionCsv(fix, '2026-12', { drv_lea: '17' }).replace(/^\uFEFF/, '').split('\r\n')).toEqual(['Korrektur 12/2026;Personalnummer;Stunden;Verdienst EUR;Krank Std.;Grund', '"Lea";17;0,5;-7,00;0;', '']);
    // with the reason (D-424)
    expect(correctionCsv(fix, '2026-12', { drv_lea: '17' }, 'Bericht 28.11. nachgetragen').split('\r\n')[1]).toBe('"Lea";17;0,5;-7,00;0;"Bericht 28.11. nachgetragen"');
    const d = datevCorrections(fix, '2026-12', { codes: { work: '100', pay: '200' }, personnel: { drv_lea: '17' }, berater: '1', mandant: '2' });
    expect(d.lines).toBe(2);
    expect(d.text).toContain('* Korrektur nach dem Monatsabschluss: nur Differenzen');
    expect(d.text.trim().split('\r\n').slice(-2)).toEqual(['10;17;01.12.2026;0,50;1;100;', '10;17;01.12.2026;-7,00;2;200;']);
    expect(datevCorrections(fix, '2026-12', { codes: { pay: '200' } }).skipped).toEqual(['Lea']);
  });

  it('names the open cash per driver and sums the DATEV lines against the month before (D-406, D-412)', () => {
    expect(monthCashOpen(timesheet(reports, '2026-12'))).toEqual([{ driverId: 'drv_lea', name: 'Lea', cents: 250 }]);
    const row = (code: string, value: string, bs = 1) => ({ code, column: code === '100' ? 'Arbeitszeit Std.' : 'Verdienst', bs, value });
    expect(datevSums([row('200', '91,00', 2), row('100', '5,75'), row('100', '4,25')], [row('100', '8,00')])).toEqual([
      { code: '100', column: 'Arbeitszeit Std.', bs: 1, total: 10, before: 8, change: 25 },
      { code: '200', column: 'Verdienst', bs: 2, total: 91, before: null, change: null },
    ]);
  });

  it('writes the personnel numbers back as CSV that reads in again (D-414)', () => {
    const csv = personnelCsv({ drv_can: '2', drv_lea: '1' }, new Map([['drv_lea', 'Lea'], ['drv_can', 'Can']]));
    expect(csv.replace(/^\uFEFF/, '').split('\r\n')).toEqual(['Fahrer;Nummer', 'Can;2', 'Lea;1', '']);
    expect(parsePersonnelCsv(csv, [{ id: 'drv_lea', name: 'Lea' }, { id: 'drv_can', name: 'Can' }]).entries).toEqual([
      { driver_id: 'drv_can', no: '2' },
      { driver_id: 'drv_lea', no: '1' },
    ]);
  });

  it('reads personnel numbers from a CSV by name or id (D-380)', () => {
    const drivers = [
      { id: 'drv_lea', name: 'Lea' },
      { id: 'drv_can', name: 'Can' },
    ];
    expect(parsePersonnelCsv('\uFEFFFahrer;Nummer\r\n"Lea";1001\r\ndrv_can,1002\r\nOtto;9\r\n\r\nnur', drivers)).toEqual({
      entries: [
        { driver_id: 'drv_lea', no: '1001' },
        { driver_id: 'drv_can', no: '1002' },
      ],
      unknown: ['Otto'],
    });
  });

  it('writes the month for DATEV LODAS with personnel number, wage type and value (D-356)', () => {
    const t = timesheet(reports, '2026-12');
    const d = datevLodas(t, '2026-12', { codes: { work: '100', pay: '200', tips: 'LA9' }, personnel: { drv_lea: '17', drv_can: 'A-1' }, berater: '12345', mandant: '678' });
    const lines = d.text.split('\r\n');
    expect(lines.slice(0, 5)).toEqual(['[Allgemein]', 'Ziel=LODAS', 'Version_SST=1.0', 'BeraterNr=12345', 'MandantenNr=678']);
    expect(lines).toContain('10;u_lod_bwd_buchung_standard;pnr#bwd;abrechnung_zeitraum#bwd;bs_wert_butab#bwd;bs_nr#bwd;la_eigene#bwd;');
    const data = lines.slice(lines.indexOf('[Bewegungsdaten]') + 1).filter(Boolean);
    // Lea: 6,5 h driven less 45 min breaks; 91 € with tips; tips have no number of digits, so left out
    expect(data).toEqual(['10;17;01.12.2026;5,75;1;100;', '10;17;01.12.2026;91,00;2;200;']);
    // the same lines for the preview table (D-393)
    expect(d.rows).toEqual([
      { name: 'Lea', pno: '17', column: 'Arbeitszeit Std.', code: '100', bs: 1, value: '5,75' },
      { name: 'Lea', pno: '17', column: 'Verdienst EUR (inkl. Trinkgeld)', code: '200', bs: 2, value: '91,00' },
    ]);
    expect(d.skipped).toEqual(['Can', 'Ida']);
    expect(d.text).toContain('* ohne Personalnummer (Ziffern), nicht enthalten: Can, Ida');
    expect(d.lines).toBe(2);
  });
});

describe('corrections of all closed months (D-455)', () => {
  it('writes one line per correction with its reason, oldest month first', () => {
    const c = correctionHistoryCsv({
      '2026-12': { at: 1, history: [{ at: Date.UTC(2027, 0, 9, 10), reason: 'Tag "nachgetragen"', changes: 'Lea +0,5 h' }] },
      '2026-11': { at: 1, history: [{ at: Date.UTC(2026, 11, 3, 10), reason: 'Bericht 28.11.', changes: 'Can +1 h' }] },
      '2026-10': { at: 1 },
    });
    expect(c.lines).toBe(2);
    expect(c.text.replace(/^﻿/, '').split('\r\n')).toEqual([
      'Monat;neu abgeschlossen am;Änderung;Grund',
      '11/2026;03.12.2026;"Can +1 h";"Bericht 28.11."',
      '12/2026;09.01.2027;"Lea +0,5 h";"Tag ""nachgetragen"""',
      '',
    ]);
    expect(correctionHistoryCsv({}).lines).toBe(0);
  });
});

describe('the same personnel number, cash confirmed, drivers corrected again (D-458, D-459, D-464, D-474)', () => {
  const reports = [
    day('2026-12-08', {
      driverRows: [row('Lea', 4, { cashCents: 4250, handedCents: 4000 }), row('Can', 3)],
      shiftPlan: [{ driverId: 'drv_lea', name: 'Lea', from: 660, to: 900, cancelled: false, noShow: false }],
    }),
  ];
  it('checks the month for the same number and cash not confirmed in the app', () => {
    const okAcks = ['drv_lea', 'drv_can'].map((driver_id) => ({ driver_id, month: '2026-12', status: 'ok' as const, reason: null, pay_cents: 0, driven_min: 0, at: 0 }));
    const t = timesheet(reports, '2026-12', okAcks);
    expect(monthCheck(t, { month: '2026-12', personnel: { drv_lea: '7', drv_can: '7' } })).toContain('Gleiche Personalnummer: Can und Lea (7)');
    expect(monthCheck(t, { month: '2026-12', personnel: { drv_lea: '1', drv_can: '2' }, cashAcks: {} })).toContain('Bargeld nicht in der App bestätigt: Lea');
    expect(monthCheck(t, { month: '2026-12', personnel: { drv_lea: '1', drv_can: '2' }, cashAcks: { drv_lea: { '2026-12': { at: 1 } } } })).not.toContain('Bargeld nicht in der App bestätigt: Lea');
  });

  it('adds whether the cash was confirmed to the timesheet CSV', () => {
    const csv = timesheetCsv(timesheet(reports, '2026-12'), (id) => (id === 'drv_lea' ? 'ja, 01.01.2027' : ''));
    const [head, ...lines] = csv.split('\r\n');
    expect(head?.endsWith(';Zuschläge EUR;krank (Tage);Kind krank (Tage);Bargeld bestätigt')).toBe(true);
    expect(lines.find((l) => l.startsWith('"Lea"'))?.endsWith(';ja, 01.01.2027')).toBe(true);
    expect(timesheetCsv(timesheet(reports, '2026-12')).split('\r\n')[0]?.endsWith(';Kind krank (Tage)')).toBe(true);
  });

  it('names drivers corrected in more than one month', () => {
    const totals = { a: { name: 'Lea' }, b: { name: 'Can' }, c: { name: 'Leander' } };
    expect(
      repeatCorrections({
        '2026-10': { totals, history: [{ changes: 'Lea +1 h' }] },
        '2026-11': { totals, history: [{ changes: 'Can +1 h, Lea −0,5 h' }] },
        '2026-12': { totals, history: [{ changes: 'Leander +2 h' }] },
      }),
    ).toEqual([{ name: 'Lea', months: ['2026-10', '2026-11'] }]);
  });
});

describe('the minimum wage, cash changed since it was confirmed, sick days in the timesheet, the reasons of corrections (D-477, D-486, D-494, D-495)', () => {
  it('knows the minimum wage of a month (D-477) and names drivers under it', () => {
    expect([minWageCents('2025-06'), minWageCents('2026-12'), minWageCents('2027-01')]).toEqual([1282, 1390, 1460]);
    const jan = [day('2027-01-04', { driverRows: [row('Lea', 4, { payCents: 5600, tipsCents: 200 }), row('Can', 4, { payCents: 6400, tipsCents: 0 })] })];
    expect(monthCheck(timesheet(jan, '2027-01'), { month: '2027-01', personnel: { drv_lea: '1', drv_can: '2' } })).toContain(
      'Unter Mindestlohn (14,60 €/h, ohne Trinkgeld und Zuschläge): Lea 13,50 €/h',
    );
  });
  it('names cash changed since the driver confirmed it (D-486)', () => {
    const t = timesheet([day('2026-12-08', { driverRows: [row('Lea', 4, { cashCents: 4250, handedCents: 4000, payCents: 6000 })] })], '2026-12');
    const check = (a: { collected_cents: number; handed_cents: number }) => monthCheck(t, { month: '2026-12', personnel: { drv_lea: '1' }, cashAcks: { drv_lea: { '2026-12': { at: 1, ...a } } } });
    expect(check({ collected_cents: 4000, handed_cents: 4000 })).toContain('Bargeld seit der Bestätigung geändert: Lea (bestätigt 40,00/40,00 €, jetzt 42,50/40,00 €)');
    expect(check({ collected_cents: 4250, handed_cents: 4000 }).some((x) => x.startsWith('Bargeld seit'))).toBe(false);
  });
  it('lists the sick days in the timesheet CSV (D-494)', () => {
    const t = timesheet(
      [
        day('2026-12-10', { driverRows: [], shiftPlan: [{ driverId: 'drv_ida', name: 'Ida', from: 1080, to: 1320, cancelled: true, noShow: false, sick: true }] }),
        day('2026-12-11', { driverRows: [], shiftPlan: [{ driverId: 'drv_ida', name: 'Ida', from: 660, to: 900, cancelled: true, noShow: false, sick: true, childSick: true }] }),
      ],
      '2026-12',
    );
    expect(timesheetCsv(t).split('\r\n')[1]?.endsWith(';"10.12.";"11.12."')).toBe(true);
  });
  it('counts the reasons of corrections (D-495)', () => {
    expect(
      correctionReasons({
        '2026-11': { history: [{ reason: 'Tag nachgetragen' }, { reason: 'Bericht nachgetragen' }] },
        '2026-12': { history: [{ reason: 'Tag nachgetragen ' }, { reason: '' }] },
        '2026-10': {},
      }),
    ).toEqual([
      { reason: 'Tag nachgetragen', n: 2 },
      { reason: 'Bericht nachgetragen', n: 1 },
    ]);
  });
});

describe('the top-up to the minimum wage, columns without a wage type, the tariff check, cash disputed (D-496, D-497, D-500, D-503)', () => {
  it('computes what is missing to the minimum wage (D-496) and writes it in the month CSV', () => {
    const t = timesheet([day('2026-12-08', { driverRows: [row('Can', 3, { payCents: 4200, tipsCents: 200 })] })], '2026-12');
    expect(topupCents(t[0]!.perDay)).toBe(170);
    expect(topupCents([])).toBe(0);
    const csv = payrollCsv(t, undefined, { perMonth: true }).split('\r\n');
    expect(csv[0]?.endsWith(';Aufstockung Mindestlohn EUR;Kind krank Tage;Urlaubstage;Urlaubsentgelt EUR;Feiertag frei Std. (EFZG);Urlaubsabgeltung EUR;Krank in der Wartezeit Std. (EFZG);Zeitkonto Saldo Std.;Krank nach 6 Wochen Std. (EFZG);Mutterschutz gesperrt Std. (§ 18 MuSchG);Midijob-Hinweis;Stillzeit bezahlt Std. (§ 23 MuSchG);Beschäftigungsverbot Tage (§ 18 MuSchG);Zuschuss Mutterschaftsgeld EUR (§ 20 MuSchG)')).toBe(true);
    expect(csv[1]?.endsWith(';1,70;0;0;0,00;0;0,00;0;;0;;;0;;')).toBe(true);
    expect(payrollCsv(t).split('\r\n')[1]?.endsWith(';0;;0;;;0;;')).toBe(true);
    // her standard week in the night ban as a sum of the month (D-651)
    expect(payrollCsv(t, undefined, { perMonth: true, mother: { [t[0]!.driverId!]: 150 } }).split('\r\n')[1]?.endsWith(';0;;0;2,5;;0;;')).toBe(true);
    // a mini job too often over the limit (D-668)
    expect(payrollCsv(t, undefined, { perMonth: true, midijob: [t[0]!.driverId!] }).split('\r\n')[1]?.endsWith(';0;;0;;ja;0;;')).toBe(true);
    // paid nursing time on the days worked (D-696): 1 hour, over 8 hours 1.5
    expect(payrollCsv(t, undefined, { nursing: { [t[0]!.driverId!]: { from: '2026-06-01', until: '2027-05-31' } } }).split('\r\n')[1]?.endsWith(';;1;;')).toBe(true);
    expect(payrollCsv(t, undefined, { nursing: { [t[0]!.driverId!]: { until: '2026-12-07' } } }).split('\r\n')[1]?.endsWith(';;0;;')).toBe(true);
    // the breaks she logged count as they were (D-724), the days of a ban in the month (D-720)
    expect(payrollCsv(t, undefined, { nursing: { [t[0]!.driverId!]: { until: '2027-05-31', log: { '2026-12-08': 45 } } } }).split('\r\n')[1]?.endsWith(';;0,8;;')).toBe(true);
    expect(payrollCsv(t, undefined, { perMonth: true, ban: { [t[0]!.driverId!]: { from: '2026-12-10', to: '2027-01-17' } } }).split('\r\n')[1]?.endsWith(';;0;22;')).toBe(true);
    // the supplement to the maternity pay of the month (D-782): 22 days of the protective period at 17 euros
    expect(payrollCsv(t, undefined, { perMonth: true, supplement: { [t[0]!.driverId!]: { day_cents: 1700, spans: [{ from: '2026-12-10', to: '2027-03-01' }] } } }).split('\r\n')[1]?.endsWith(';;0;;374,00')).toBe(true);
    expect([banDaysInMonth({ from: '2026-11-20', to: '2026-12-05' }, '2026-12'), banDaysInMonth({ from: '2027-01-01', to: '2027-02-01' }, '2026-12')]).toEqual([5, 0]);
    expect([nursingHours({ day: '2026-12-08', hours: 9, plan: { from: 600, to: 1140 } }, { until: '2027-01-01' }), nursingHours({ day: '2026-12-08', hours: 0 }, { until: '2027-01-01' })]).toEqual([1.5, 0]);
  });
  it('names columns with values but no wage type (D-500)', () => {
    const t = timesheet([day('2026-12-24', { driverRows: [row('Lea', 6.5, { firstStartMin: 720, payCents: 9100 })] })], '2026-12');
    const u = datevUncoded(t, '2026-12', { pay: '200', hours: '100', work: '101', tips: '210', night: '300', sunday: '301', holiday: '302' });
    expect(u.map((x) => x.column)).toContain('Std. 150 % Weihnachten/1. Mai');
    expect(u.find((x) => x.column.startsWith('Std. 150'))).toMatchObject({ column: 'Std. 150 % Weihnachten/1. Mai', value: 4.5, unit: 'Std.' });
  });
  it('checks the tariff against a minimum wage (D-497)', () => {
    const t = timesheet([day('2026-12-08', { driverRows: [row('Lea', 4, { payCents: 5600, tipsCents: 200 }), row('Can', 4, { payCents: 6000, tipsCents: 0 })] })], '2026-12');
    expect(tariffCheck(t, 1460)).toEqual([{ name: 'Lea', rate: 1350 }]);
  });
  it('names cash the driver disputed and does not call it changed (D-503)', () => {
    const t = timesheet([day('2026-12-08', { driverRows: [row('Lea', 4, { cashCents: 4250, handedCents: 4000, payCents: 6000 })] })], '2026-12');
    const issues = monthCheck(t, { month: '2026-12', personnel: { drv_lea: '1' }, cashAcks: { drv_lea: { '2026-12': { at: 1, collected_cents: 1, handed_cents: 1, disputed: 'Am 8.12. 42,50 € abgegeben' } } } });
    expect(issues).toContain('Bargeld vom Fahrer bestritten: Lea („Am 8.12. 42,50 € abgegeben“)');
    expect(issues.some((x) => x.startsWith('Bargeld seit'))).toBe(false);
  });
});


describe('the guaranteed wage, leave and child days in the month CSV, work time not recorded, cash corrected (D-521, D-522, D-523, D-527, D-535)', () => {
  it('tops up to a guaranteed wage from its month on (D-522)', () => {
    expect(wageFloor('2026-12', [{ from: '2027-01', cents: 1500 }])).toBe(1390);
    expect(wageFloor('2027-03', [{ from: '2027-01', cents: 1500 }, { from: '2027-03', cents: 1600 }])).toBe(1600);
    const r = [day('2027-01-08', { driverRows: [row('Can', 4, { payCents: 5600, tipsCents: 0 })] })];
    expect(topupCents(timesheet(r, '2027-01')[0]!.perDay)).toBe(240);
    const t = timesheet(r, '2027-01', [], { floors: [{ from: '2027-01', cents: 1500 }] });
    expect(topupCents(t[0]!.perDay)).toBe(400);
    expect(monthCheck(t, { month: '2027-01', personnel: { drv_can: '1' } })).toContain('Aufstockung auf 15,00 €/h (Garantielohn): Can 4,00 €');
  });
  it('writes leave days and pay and the child sick days in the month CSV (D-527, D-535)', () => {
    const reports = [
      day('2026-11-02', { driverRows: [row('Lea', 4, { payCents: 6000, tipsCents: 400 })] }),
      day('2026-11-03', { driverRows: [row('Lea', 4, { payCents: 5000, tipsCents: 0 })] }),
      day('2026-12-08', { driverRows: [row('Lea', 4)], shiftPlan: [] }),
      day('2026-12-09', { driverRows: [], shiftPlan: [{ driverId: 'drv_lea', name: 'Lea', from: 660, to: 900, cancelled: true, noShow: false, sick: true, childSick: true }] }),
    ];
    // 21.12. to 27.12.: 4 working days; at 3 days a week 2; 5300 a day without tips
    const leave = leaveForMonth(reports, { drv_lea: [{ from: '2026-12-21', to: '2026-12-27' }] }, '2026-12', { drv_lea: 3 });
    expect(leave).toEqual({ drv_lea: { days: 2, payCents: 10600 } });
    const csv = payrollCsv(timesheet(reports, '2026-12'), undefined, { perMonth: true, columns: ['name', 'child_days', 'leave', 'leave_pay'], leave }).split('\r\n');
    expect(csv[0]).toBe('Fahrer;Tage;Kind krank Tage;Urlaubstage;Urlaubsentgelt EUR');
    expect(csv[1]).toBe('"Lea";2;1;2;106,00');
  });
  it('names work time not recorded and cash corrected (D-521, D-523)', () => {
    const t = timesheet([day('2026-12-08', { driverRows: [row('Lea', 4, { cashCents: 4250, handedCents: 4000, payCents: 6000 })] })], '2026-12');
    const issues = monthCheck(t, {
      month: '2026-12',
      personnel: { drv_lea: '1' },
      cashAcks: { drv_lea: { '2026-12': { at: 1, collected_cents: 4250, handed_cents: 4000, disputed: 'x', resolved: { at: 2, answer: 'fixed' } } } },
      recordGaps: [{ day: '2026-12-03', driver_id: 'drv_can', name: 'Can', due: '2026-12-10' }],
    });
    expect(issues).toContain('Bargeld korrigiert, neue Bestätigung fehlt: Lea');
    expect(issues.some((x) => x.startsWith('Bargeld vom Fahrer bestritten'))).toBe(false);
    expect(issues).toContain('Arbeitszeit nicht aufgezeichnet (§ 17 MiLoG): Can 03.12. (Frist 10.12.)');
  });
});

describe('holiday hours, leave paid out, a wage per driver, wage types twice (D-540, D-541, D-547, D-553)', () => {
  it('counts the hours lost to a holiday by the same weekday of the 4 weeks before (D-541)', () => {
    // 06.01.2027 is a Wednesday; Lea worked 4 h on 3 of the 4 Wednesdays before, Can only once
    const reports = [
      day('2026-12-09', { driverRows: [row('Lea', 4, { breakMin: 0 }), row('Can', 3, { breakMin: 0 })] }),
      day('2026-12-16', { driverRows: [row('Lea', 5, { breakMin: 60 })] }),
      day('2026-12-30', { driverRows: [row('Lea', 4, { breakMin: 0 })] }),
    ];
    expect(holidayOffHours(reports, '2027-01')).toEqual({ drv_lea: 4 });
    expect(holidayOffHours([...reports, day('2027-01-06', { driverRows: [row('Lea', 2)] })], '2027-01')).toEqual({});
  });
  it('pays out the leave left at an exit in its month (D-540)', () => {
    const reports = [day('2026-12-01', { driverRows: [row('Lea', 4, { payCents: 6000, tipsCents: 1000 })] })];
    expect(payPerDay(reports, 'drv_lea', '2026-12-20')).toBe(5000);
    const p = payoutFor(reports, { drv_lea: { exit: '2026-12-20', payout: 1.5 }, drv_can: { exit: '2027-01-31', payout: 2 } }, '2026-12');
    expect(p).toEqual({ drv_lea: { days: 1.5, payCents: 7500, exit: '2026-12-20' } });
    const t = timesheet(reports, '2026-12');
    expect(monthCheck(t, { month: '2026-12', personnel: { drv_lea: '1' }, payout: p })).toContain('Austritt: Urlaub abgelten – Lea 20.12.: 1,5 Tage ≈ 75,00 €');
  });
  it('tops up to the guaranteed wage of one driver (D-547)', () => {
    const floors = [{ from: '2026-12', cents: 1500, driverId: 'drv_lea' }];
    expect(wageFloor('2026-12', floors)).toBe(1390);
    expect(wageFloor('2026-12', floors, 'drv_lea')).toBe(1500);
    const t = timesheet([day('2026-12-08', { driverRows: [row('Lea', 4, { payCents: 5600, tipsCents: 0 }), row('Can', 4, { payCents: 5600, tipsCents: 0 })] })], '2026-12', [], { floors });
    expect(t.map((r) => [r.name, topupCents(r.perDay)])).toEqual([
      ['Can', 0],
      ['Lea', 400],
    ]);
  });
  it('names a wage type given to two columns (D-553)', () => {
    expect(duplicateCodes({ pay: '200', tips: '200', topup: '250', night: '' })).toEqual([{ code: '200', columns: ['Verdienst EUR (inkl. Trinkgeld)', 'davon Trinkgeld EUR'] }]);
    expect(duplicateCodes({ pay: '200' })).toEqual([]);
  });
});

describe('a guaranteed wage the minimum wage catches up with, half days in the payroll (D-566, D-571)', () => {
  it('names the month a guaranteed wage is no longer above the minimum wage', () => {
    const all = [
      { from: '2026-03', cents: 1400 },
      { from: '2026-06', cents: 1500, driverId: 'a' },
      { from: '2027-03', cents: 1500 },
    ];
    expect(wageFloorLow(all[0]!, all)).toBe('2027-01');
    expect(wageFloorLow(all[1]!, all)).toBeNull();
    expect(wageFloorLow({ from: '2026-01', cents: 1390 }, [])).toBe('2026-01');
    // replaced before the minimum wage reaches it
    expect(wageFloorLow({ from: '2026-03', cents: 1400 }, [{ from: '2026-03', cents: 1400 }, { from: '2026-12', cents: 1500 }])).toBeNull();
  });

  it('counts half a day of leave in the month as half a day', () => {
    expect(leaveForMonth([], { a: [{ from: '2026-12-15', to: '2026-12-15', half: true }, { from: '2026-12-16', to: '2026-12-16' }] }, '2026-12', { a: 3 })).toEqual({ a: { days: 1, payCents: 0 } });
  });
});

describe('the year of all drivers and the note in the payroll package (D-588, D-589)', () => {
  it('writes one line per driver and month with something in it', () => {
    const empty = { days: 0, hours: 0, work: 0, pay_cents: 0, tips_cents: 0, topup_cents: 0, sick_days: 0, child_days: 0, leave_days: 0 };
    const csv = yearAccountsCsv({
      year: 2026,
      drivers: [{ driver_id: 'd1', name: 'Lea "L"', personnel_no: '1001', months: [{ month: '2026-01', ...empty }, { month: '2026-02', ...empty, days: 3, hours: 12.5, work: 12, pay_cents: 15050, leave_days: 0.5 }] }],
    });
    const lines = csv.replace('﻿', '').trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('"Lea ""L""";1001;d1;02/2026;3;12,5;12;150,5;0;0;0;0;0,5;0');
  });
  it('names each file of the package', () => {
    const t = payrollReadme('2026-11', ['liefo-lohn-2026-11.csv', 'liefo-datev-2026-11.txt'], Date.UTC(2026, 11, 3, 9), 'Edge · Mac');
    expect(t).toContain('Liefo – Lohnbüro-Paket 11/2026');
    expect(t).toContain('Erstellt 03.12.2026, 10:00 (Edge · Mac)');
    expect(t).toContain('liefo-lohn-2026-11.csv: Lohnarten je Fahrer');
    expect(t).toContain('liefo-datev-2026-11.txt: DATEV LODAS');
  });
});

describe('sick in the waiting time and the time account in the month CSV (D-597, D-611)', () => {
  it('takes sick hours of the first four weeks apart and writes the balance of the account', () => {
    const plan = [{ driverId: 'drv_lea', name: 'Lea', from: 660, to: 900, sick: true, cancelled: true, noShow: false }];
    const reps = [day('2026-12-08', { shiftPlan: plan }), day('2026-12-29', { shiftPlan: plan })];
    const t = timesheet(reps, '2026-12', [], { entries: { drv_lea: { entry: '2026-12-01' } } });
    expect(t[0]!.perDay.map((d) => [d.day, sickHours(d), waitingHours(d)])).toEqual([
      ['2026-12-08', 0, 4],
      ['2026-12-29', 4, 0],
    ]);
    expect([efzgWaiting('2026-12-01', '2026-12-28'), efzgWaiting('2026-12-01', '2026-12-29'), efzgWaiting(undefined, '2026-12-08')]).toEqual([true, false, false]);
    const csv = payrollCsv(t, undefined, { perMonth: true, columns: ['name', 'sick', 'sick_wait', 'account'], accounts: { drv_lea: { balance_min: 90 } } }).split('\r\n');
    expect(csv[0]).toBe('Fahrer;Tage;Krank (Std. laut Plan);Krank in der Wartezeit Std. (EFZG);Zeitkonto Saldo Std.');
    expect(csv[1]).toBe('"Lea";2;4;4;1,5');
  });
});

describe('sick past six weeks and night hours without their column (D-618, D-625)', () => {
  it('takes sick hours past the six weeks apart and names night hours the CSV would leave out', () => {
    const plan = [{ driverId: 'drv_lea', name: 'Lea', from: 660, to: 900, sick: true, cancelled: true, noShow: false }];
    const t = timesheet([day('2026-12-08', { shiftPlan: plan }), day('2026-12-02', { shiftPlan: plan })], '2026-12', [], { unpaid: { drv_lea: [{ from: '2026-12-05', to: '2026-12-10' }] } });
    expect(t[0]!.perDay.map((d) => [d.day, sickHours(d), sickOverHours(d)])).toEqual([
      ['2026-12-02', 4, 0],
      ['2026-12-08', 0, 4],
    ]);
    const csv = payrollCsv(t, undefined, { perMonth: true, columns: ['name', 'sick', 'sick_over'] }).split('\r\n');
    expect(csv[0]).toBe('Fahrer;Tage;Krank (Std. laut Plan);Krank nach 6 Wochen Std. (EFZG)');
    expect(csv[1]).toBe('"Lea";2;4;4');
    const late = timesheet([day('2026-12-08', { driverRows: [row('Can', 3, { firstStartMin: 1200 })] })], '2026-12');
    expect(monthCheck(late, { month: '2026-12', nightColumn: false })).toContainEqual('Nachtstunden ab 20 Uhr ohne Spalte „Nacht“ im Lohn-CSV: Can 3 h – für Nachtarbeitnehmer verlangt § 6 Abs. 5 ArbZG einen Zuschlag oder freie Tage');
    expect(monthCheck(late, { month: '2026-12', nightColumn: true }).some((x) => x.startsWith('Nachtstunden'))).toBe(false);
  });
});

describe('the year for the Berufsgenossenschaft (D-815)', () => {
  it('sums pay with the top-up but no tips, and the hours worked, per driver and in total', () => {
    const m = (pay: number, top: number, work: number) => ({ work, pay_cents: pay, topup_cents: top, tips_cents: 999 });
    const csv = bgSummaryCsv({
      year: 2026,
      drivers: [
        { driver_id: 'd1', name: 'Lea "L"', personnel_no: '7', months: [m(50_000, 1_000, 40), m(30_000, 0, 24.5)] },
        { driver_id: 'd2', name: 'Can', personnel_no: null, months: [m(0, 0, 0)] },
        { driver_id: 'd3', name: 'Ida', personnel_no: null, months: [m(12_345, 0, 10)] },
      ],
    });
    expect(csv.split('\r\n')).toEqual(['﻿Fahrer;Personalnr.;Fahrer-ID;Jahr;Arbeitsentgelt EUR;Arbeitsstunden', '"Lea ""L""";7;d1;2026;810;64,5', '"Ida";;d3;2026;123,45;10', '"Summe";;;2026;933,45;74,5', '']);
  });
});
