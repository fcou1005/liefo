import { Store, type Shift } from '@liefo/engine';
import { describe, expect, it } from 'vitest';
import { euro } from './format';
import { askResultText, breakHint, checkinText, checkinVia, coverDraft, coverDrafts, driverCardLines, partSuggestion, routesText, skipText, startRows, asksText, bonusExperience, callsText, coverCell, cellStatus, plannedFactor, previewText, rainText, weekAskText, confirmedExtra, hourCounts, needDiff, projectedPay, proposePlan, quietAnswers, reliabilityText, instructionCount, samePersonnelNo, childSickLimit, minijobCap, vacationDays, overWeekLaw, bonusRateNote, yearPay, leaveTakenDays, leaveCost, leaveRuleNote, yearOverCap, bonusCalendar, minijobForecast, ruleProblems, specialGapText, unreliable, weekMinutes, weekStartOf, yearChange, youthNotice, midijobHint, termsLeaveDays, probationNoticeEnd, workCertMonths, wageChangePages, nursingNote, uListsCsv, maternityMonths, noDismissal, parentalMonths, specialDays, payBaseMonths, netBaseMonths, parseNetCsv, icsBlocks, type PlanWish } from './shiftplan';

const wish = (driver_id: string, from_min: number, to_min: number, more: Partial<PlanWish> = {}): PlanWish => ({
  day: '2026-12-10',
  driver_id,
  from_min,
  to_min,
  confirmed_from: null,
  confirmed_to: null,
  ...more,
});

describe('shift plan counts (D-121, D-126, D-128, D-129)', () => {
  it('counts a confirmed shift with its window and nothing for a called-off one', () => {
    const list = [
      wish('a', 660, 1260, { confirmed_from: 660, confirmed_to: 900 }),
      wish('b', 720, 900),
      wish('c', 660, 900, { confirmed_from: 660, confirmed_to: 900, cancelled: true }),
      { ...wish('d', 660, 900), day: '2026-12-11' },
    ];
    expect(hourCounts(list, '2026-12-10', 11)).toEqual({ offered: 1, confirmed: 1 });
    expect(hourCounts(list, '2026-12-10', 12)).toEqual({ offered: 2, confirmed: 1 });
    // 16 o'clock: in Lea's wish but outside her confirmed window
    expect(hourCounts(list, '2026-12-10', 16)).toEqual({ offered: 0, confirmed: 0 });
  });

  it('marks a cell by what covers the need', () => {
    expect(cellStatus(0, 0, 0)).toBe('none');
    expect(cellStatus(2, 3, 2)).toBe('good');
    expect(cellStatus(2, 2, 1)).toBe('warning');
    expect(cellStatus(2, 1, 1)).toBe('critical');
  });

  it('adds confirmed shifts of today the engine does not plan yet', () => {
    const s = new Store();
    // Can already started a shift planned until 15:00
    s.put('shifts', { id: 'sh_1', driverId: 'can', plannedStart: 11 * 3600, plannedEnd: 15 * 3600, startedAt: 11 * 3600, endedAt: null } as Shift);
    const list = [
      { ...wish('lea', 660, 900, { confirmed_from: 720, confirmed_to: 900 }), day: '2026-12-09' },
      { ...wish('can', 660, 1200, { confirmed_from: 660, confirmed_to: 1200 }), day: '2026-12-09' },
      { ...wish('ida', 660, 900, { confirmed_from: 660, confirmed_to: 900, cancelled: true }), day: '2026-12-09' },
    ];
    expect(confirmedExtra(s, list, '2026-12-09', 12.5 * 3600)).toBe(1);
    // 16:30: Can's engine shift ended at 15:00 (planned), his confirmed window runs on; Lea is off
    expect(confirmedExtra(s, list, '2026-12-09', 16.5 * 3600)).toBe(1);
    expect(confirmedExtra(s, list, '2026-12-09', 11.5 * 3600)).toBe(0);
    // past midnight: the next calendar day's shifts (none before 10:00 there)
    expect(confirmedExtra(s, list, '2026-12-09', 24.5 * 3600)).toBe(0);
    expect(confirmedExtra(s, [{ ...list[0]!, day: '2026-12-10' }], '2026-12-09', 36.5 * 3600)).toBe(1);
  });
});

describe('pay against a monthly limit (D-133)', () => {
  const basis = {
    today: '2026-12-09',
    wishes: [
      wish('lea', 660, 900, { day: '2026-12-09', confirmed_from: 660, confirmed_to: 900 }),
      wish('lea', 660, 1260, { day: '2026-12-12', confirmed_from: 660, confirmed_to: 840 }),
      wish('lea', 660, 900, { day: '2026-12-13', confirmed_from: 660, confirmed_to: 900, cancelled: true }),
      wish('lea', 660, 900, { day: '2026-12-08', confirmed_from: 660, confirmed_to: 900 }),
      wish('can', 660, 900, { day: '2026-12-12', confirmed_from: 660, confirmed_to: 900 }),
    ],
    earnings: { lea: { months: { '2026-12': 30000 }, rate_cents_per_h: 1400 } },
    fleet_rate_cents_per_h: 1200,
  };

  it('adds what the reports paid, the confirmed shifts from today on and the candidate', () => {
    // 9.12. 4 h + 12.12. 3 h = 7 h × 14 € planned; the candidate 4 h on 14.12.
    expect(projectedPay(basis, 'lea', { day: '2026-12-14', fromMin: 660, toMin: 900 })).toEqual({
      month: '2026-12',
      rateCentsPerH: 1400,
      earnedCents: 30000,
      plannedCents: 9800,
      candidateCents: 5600,
      totalCents: 45400,
    });
    // confirming 12.12. again does not count that day twice
    expect(projectedPay(basis, 'lea', { day: '2026-12-12', fromMin: 660, toMin: 900 })?.plannedCents).toBe(5600);
  });

  it('uses the fleet rate without own data, a new month starts at zero, nothing without any rate', () => {
    expect(projectedPay(basis, 'can', null)).toMatchObject({ rateCentsPerH: 1200, earnedCents: 0, plannedCents: 4800 });
    expect(projectedPay(basis, 'lea', { day: '2027-01-02', fromMin: 660, toMin: 900 })).toMatchObject({ month: '2027-01', earnedCents: 0, plannedCents: 0, candidateCents: 5600 });
    expect(projectedPay({ today: '2026-12-09', wishes: [] }, 'lea', null)).toBeNull();
  });
});

describe('proposal for a day (D-137)', () => {
  const day = '2026-12-10';
  const w = (driver_id: string, first_name: string, from_min: number, to_min: number, more: Partial<PlanWish> = {}) => ({ ...wish(driver_id, from_min, to_min, more), first_name, day });
  const need = new Map([
    [12, 2],
    [13, 2],
    [18, 1],
    [19, 1],
  ]);

  it('fills the missing hours, the wish covering most first, cut to the span it fills', () => {
    const wishes = [
      w('lea', 'Lea', 660, 1260), // covers 12, 13, 18, 19
      w('can', 'Can', 660, 900), // covers 12, 13
      w('ida', 'Ida', 720, 840, { confirmed_from: 720, confirmed_to: 840 }), // already confirmed 12–14
      w('ben', 'Ben', 1080, 1260, { cancelled: true, confirmed_from: 1080, confirmed_to: 1260 }),
    ];
    const r = proposePlan({ today: '2026-12-09', wishes }, wishes, day, need);
    // Ida covers one of the two at 12 and 13: Lea fills 12, 13, 18, 19 in one window 12–20
    expect(r.proposals).toEqual([{ driver_id: 'lea', first_name: 'Lea', day, fromMin: 720, toMin: 1200, hours: [12, 13, 18, 19] }]);
    expect(r.gaps).toEqual([]);
  });

  it('skips a driver whose limit the shift would pass and leaves the gap open', () => {
    const wishes = [w('lea', 'Lea', 660, 1260), w('can', 'Can', 690, 900)];
    const r = proposePlan(
      { today: '2026-12-09', wishes, limits: { lea: 50000 }, earnings: { lea: { months: { '2026-12': 45000 }, rate_cents_per_h: 1400 } } },
      wishes,
      day,
      need,
    );
    expect(r.overLimit).toEqual(['Lea']);
    // Can 12–14 twice is not possible: one driver once; 12 and 13 still miss one, 18 and 19 one
    expect(r.proposals.map((p) => [p.first_name, p.fromMin, p.toMin])).toEqual([['Can', 720, 840]]);
    expect(r.gaps).toEqual([12, 13, 18, 19]);
  });

  it('prefers the driver with fewer hours this week and leaves out one past his weekly hours (D-144)', () => {
    // Thursday 10.12., week from Monday 07.12.: Lea drove 8 h on Monday (reports), Can has 4 h confirmed on Wednesday
    const wishes = [w('lea', 'Lea', 660, 900), w('can', 'Can', 660, 900), { ...wish('can', 660, 900, { confirmed_from: 660, confirmed_to: 900 }), first_name: 'Can', day: '2026-12-09' }];
    const week = { start: '2026-12-07', past: { lea: 480 }, max: {} as Record<string, number> };
    expect(weekMinutes(wishes, week, 'lea', day)).toBe(480);
    expect(weekMinutes(wishes, week, 'can', day)).toBe(240);
    // next week knows nothing of this one
    expect(weekMinutes(wishes, week, 'lea', '2026-12-14')).toBe(0);
    const one = new Map([[12, 1]]);
    expect(proposePlan({ today: '2026-12-09', wishes, week }, wishes, day, one).proposals.map((p) => p.first_name)).toEqual(['Can']);
    // Can wants 4 h a week at most: 4 h + 1 h is too much, Lea gets it
    const r = proposePlan({ today: '2026-12-09', wishes, week: { ...week, max: { can: 240 } } }, wishes, day, one);
    expect(r.overWeek).toEqual(['Can']);
    expect(r.proposals.map((p) => [p.first_name, p.fromMin, p.toMin])).toEqual([['Lea', 720, 780]]);
    expect(weekStartOf('2026-12-13')).toBe('2026-12-07');
    expect(weekStartOf('2026-12-14')).toBe('2026-12-14');
    // Lea wants at least 12 h a week and has 8: she comes first, ahead of Can with fewer hours (D-184)
    expect(proposePlan({ today: '2026-12-09', wishes, week: { ...week, min: { lea: 720 } } }, wishes, day, one).proposals.map((p) => p.first_name)).toEqual(['Lea']);
    // reached: no head start
    expect(proposePlan({ today: '2026-12-09', wishes, week: { ...week, min: { lea: 480 } } }, wishes, day, one).proposals.map((p) => p.first_name)).toEqual(['Can']);
  });

  it('prefers the driver who missed or called off fewer of his last shifts (D-163)', () => {
    const wishes = [w('ben', 'Ben', 660, 900), w('can', 'Can', 660, 900)];
    const one = new Map([[12, 1]]);
    // by name without numbers; Ben missed 2 of 4, Can 0 of 5
    expect(proposePlan({ today: '2026-12-09', wishes }, wishes, day, one).proposals.map((p) => p.first_name)).toEqual(['Ben']);
    const reliability = { ben: { shifts: 4, late: 0, missed: 1, cancelled: 1 }, can: { shifts: 5, late: 2, missed: 0, cancelled: 0 } };
    expect(proposePlan({ today: '2026-12-09', wishes, reliability }, wishes, day, one).proposals.map((p) => p.first_name)).toEqual(['Can']);
    // two shifts are too few to tell
    expect(unreliable({ shifts: 2, late: 0, missed: 2, cancelled: 0 })).toBe(0);
    expect(reliabilityText(reliability.ben)).toBe('4 Schichten in 30 Tagen · 1× nicht da · 1× abgesagt');
    expect(reliabilityText({ shifts: 1, late: 0, missed: 0, cancelled: 0 })).toBe('1 Schicht in 30 Tagen · alle wie geplant');
    expect(reliabilityText({ shifts: 2, late: 0, missed: 0, cancelled: 0, returned: 1 })).toBe('2 Schichten in 30 Tagen · alle wie geplant · 1× zurückgegeben');
    expect(reliabilityText(undefined)).toBeNull();
  });

  it('leaves out drivers over 46 h on average of 24 weeks (D-421)', () => {
    const wishes = [w('ben', 'Ben', 660, 900), w('can', 'Can', 660, 900)];
    const one = new Map([[12, 1]]);
    const r = proposePlan({ today: '2026-12-09', wishes, monthMinutes: { ben: 0, can: 1200 }, avg24: { ben: 47 * 60, can: 45 * 60 } }, wishes, day, one);
    expect(r.proposals.map((p) => p.first_name)).toEqual(['Can']);
    expect(r.overAvg).toEqual(['Ben']);
  });

  it('prefers the driver with fewer hours this month at equal week hours (D-175)', () => {
    const wishes = [w('ben', 'Ben', 660, 900), w('can', 'Can', 660, 900)];
    const one = new Map([[12, 1]]);
    expect(proposePlan({ today: '2026-12-09', wishes, monthMinutes: { ben: 1200, can: 300 } }, wishes, day, one).proposals.map((p) => p.first_name)).toEqual(['Can']);
    // before reliability: Can missed shifts but has fewer hours
    const reliability = { can: { shifts: 4, late: 0, missed: 2, cancelled: 0 } };
    expect(proposePlan({ today: '2026-12-09', wishes, monthMinutes: { ben: 1200, can: 300 }, reliability }, wishes, day, one).proposals.map((p) => p.first_name)).toEqual(['Can']);
  });

  it("checks the dispatcher's limits for shift length and rest, and leaves a driver out of the proposal (D-150)", () => {
    const rules = { maxShiftMin: 480, minRestMin: 660 };
    // Lea works until 24:00 the day before and from 11:00 the day after
    const lea = [
      w('lea', 'Lea', 660, 1260),
      { ...wish('lea', 1080, 1440, { confirmed_from: 1080, confirmed_to: 1440 }), first_name: 'Lea', day: '2026-12-09' },
      { ...wish('lea', 660, 900, { confirmed_from: 660, confirmed_to: 900 }), first_name: 'Lea', day: '2026-12-11' },
    ];
    // 11:00–21:00: 10 h long; 11 h rest before and 14 h after are fine
    expect(ruleProblems(lea, rules, 'lea', day, { fromMin: 660, toMin: 1260 })).toEqual([{ kind: 'length', minutes: 600, limit: 480 }]);
    expect(ruleProblems(lea, rules, 'lea', day, { fromMin: 600, toMin: 1080 })).toEqual([{ kind: 'rest_before', minutes: 600, limit: 660, day: '2026-12-09', at: 1440 }]);
    expect(ruleProblems(lea, rules, 'lea', day, { fromMin: 960, toMin: 1440 })).toEqual([]);
    // 16:00–24:00 with 12 h rest: only the 11 h to the next morning are too short
    expect(ruleProblems(lea, { maxShiftMin: null, minRestMin: 720 }, 'lea', day, { fromMin: 960, toMin: 1440 })).toEqual([{ kind: 'rest_after', minutes: 660, limit: 720, day: '2026-12-11', at: 660 }]);
    expect(ruleProblems(lea, undefined, 'lea', day, { fromMin: 660, toMin: 1260 })).toEqual([]);
    // 11:00–12:00 for Lea: 11 h rest is enough for 11 h, not for 12 h
    expect(proposePlan({ today: '2026-12-09', wishes: lea, rules }, lea, day, new Map([[11, 1]])).proposals.map((p) => p.first_name)).toEqual(['Lea']);
    const r = proposePlan({ today: '2026-12-09', wishes: lea, rules: { maxShiftMin: null, minRestMin: 720 } }, lea, day, new Map([[11, 1]]));
    expect(r.overRules).toEqual(['Lea']);
    expect(r.proposals).toEqual([]);
    expect(r.gaps).toEqual([11]);
  });

  it('makes a window at least one hour long inside the wish', () => {
    const wishes = [w('can', 'Can', 1050, 1200)];
    const r = proposePlan({ today: '2026-12-09', wishes }, wishes, day, new Map([[19, 1]]));
    expect(r.proposals[0]).toMatchObject({ fromMin: 1140, toMin: 1200 });
    const r2 = proposePlan({ today: '2026-12-09', wishes }, wishes, day, new Map([[17, 1]]));
    expect(r2.proposals[0]).toMatchObject({ fromMin: 1050, toMin: 1110 });
  });
});

describe('need by hand against measured (D-180)', () => {
  it('counts the hours that differ and the driver hours more and less', () => {
    expect(needDiff({ 1: [1, 2, 3] }, { 1: [1, 4, 2], 2: [1, 0, 0] })).toEqual({ hours: 3, more: 3, less: 1 });
    expect(needDiff({ 1: [1, 2] }, { 1: [1, 2] })).toEqual({ hours: 0, more: 0, less: 0 });
  });
});

describe('special days and answers (D-197, D-200)', () => {
  it('names the hours of a special day the wishes and shifts do not cover, as the function does', () => {
    const need = [0, 1, 1, 0, 0, 0, 0, 2, 2, 1, 0, 0];
    const list = [wish('a', 720, 840), wish('b', 1020, 1320, { confirmed_from: 1080, confirmed_to: 1260 }), wish('c', 1080, 1200), wish('d', 1080, 1320, { cancelled: true })];
    expect(specialGapText(need, list, '2026-12-10')).toBe('');
    expect(specialGapText(need, list.slice(1), '2026-12-10')).toBe('12–14 Uhr');
    expect(specialGapText([...need.slice(0, 9), 3, 1, 0], list.slice(0, 2), '2026-12-10')).toBe('18–22 Uhr');
    expect(specialGapText([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1], [], '2026-12-10')).toBe('11–12 Uhr und 22–23 Uhr');
  });

  it('asks last who did not answer half of at least 3 asks', () => {
    expect(quietAnswers(undefined)).toBe(false);
    expect(quietAnswers({ asked: 2, timeout: 2 })).toBe(false);
    expect(quietAnswers({ asked: 4, timeout: 2 })).toBe(true);
    expect(quietAnswers({ asked: 5, timeout: 2 })).toBe(false);
  });
});

describe('the driver\'s requests today (D-215)', () => {
  it('names the count, the limit, the quiet time and a day without requests', () => {
    expect(asksText({ today: 1, limit: null, quiet_from_min: null, quiet_today: false })).toBe('Heute 1 Anfrage');
    expect(asksText({ today: 3, limit: null, quiet_from_min: 1260, quiet_today: false })).toBe('Heute 3 Anfragen · Ruhe ab 21:00');
    expect(asksText({ today: 1, limit: 4, quiet_from_min: null, quiet_today: false })).toBe('Heute 1 von höchstens 4 Anfragen');
    expect(asksText({ today: 4, limit: 4, quiet_from_min: 1290, quiet_today: false })).toBe('Heute 4 von höchstens 4 Anfragen · für heute keine weiteren · Ruhe ab 21:30');
    expect(asksText({ today: 0, limit: 4, quiet_from_min: 1260, quiet_today: true })).toBe('Heute 0 von höchstens 4 Anfragen · heute ist dein Tag ohne Anfragen');
    // "Heute keine Anfragen mehr" until tomorrow 8:00 Berlin (D-219)
    expect(asksText({ today: 2, limit: null, quiet_from_min: null, quiet_today: false, rest_until: Date.UTC(2026, 11, 9, 7, 0) })).toBe('Heute 2 Anfragen · keine weiteren bis morgen 08:00');
  });
});

describe('texts for open shifts, requests, rain and special days (D-217, D-228, D-230, D-231, D-235)', () => {
  it('previews who an open shift reaches', () => {
    expect(previewText({ drivers: 0, reach: 0, quiet: 0, over: 0, catch_up_at: null }, () => '')).toBe('Niemand ohne Schicht an dem Tag.');
    expect(previewText({ drivers: 5, reach: 2, quiet: 2, over: 1, catch_up_at: 1 }, () => 'Mi., 08:00')).toBe('Erreicht jetzt 2 von 5 Fahrern · 2 in Ruhezeit, hören Mi., 08:00 davon · 1 an der Tagesgrenze');
    // with names (D-253)
    expect(previewText({ drivers: 3, reach: 1, quiet: 1, over: 1, catch_up_at: null, quiet_names: ['Lena'], over_names: ['Jonas'] }, () => '')).toBe('Erreicht jetzt 1 von 3 Fahrern · 1 in Ruhezeit (Lena) · 1 an der Tagesgrenze (Jonas)');
    expect(previewText({ drivers: 1, reach: 0, quiet: 1, over: 0, catch_up_at: null }, () => '')).toBe('Erreicht jetzt 0 von 1 Fahrer · 1 in Ruhezeit');
  });
  it('tells how fast open shifts went by bonus and in the week', () => {
    expect(bonusExperience([])).toBe('');
    expect(bonusExperience([{ bonus_cents: 0, n: 6, median_min: 95 }, { bonus_cents: 500, n: 3, median_min: 40 }])).toBe('Erfahrung (60 Tage): ohne Zuschlag nach 95 min (6×) · +5 € nach 40 min (3×)');
    expect(weekAskText({ pushes: 0, drivers: 0 }, { n: 0, median_min: null })).toBe('');
    expect(weekAskText({ pushes: 34, drivers: 9 }, { n: 6, median_min: 35 })).toBe('Letzte 7 Tage: 34 Anfragen an 9 Fahrer · 6 offene Schichten übernommen, im Mittel nach 35 min');
  });
  it('names the hours with rain and the factor a special day was planned with', () => {
    expect(rainText([{ day: '2026-12-09', rain: [17, 19] }, { day: '2026-12-10' }], 30)).toBe('Regen erwartet: Mi. 17, 19 Uhr · Bedarf dort +30 %');
    expect(rainText([{ day: '2026-12-09', rain: [17] }], null)).toBe('');
    expect(plannedFactor([2, 4], [1, 2])).toBe(2);
    expect(plannedFactor([1], [0])).toBeNull();
  });

  it('says the invocations against the free plan and marks the cells of the cover grid (D-237, D-249)', () => {
    expect(callsText({ today: 4000, month: 104000, projection: 403000, limit: 500000, warn_share: 0.8 })).toEqual({
      text: 'Function-Aufrufe: heute 4.000, diesen Monat 104.000, hochgerechnet 403.000 von 500.000 im Free-Plan (81 %)',
      warn: false,
    });
    expect(callsText({ today: 1, month: 100000, projection: 520000, limit: 500000, warn_share: 0.8 }).warn).toBe(true);
    expect(callsText({ today: 1, month: 400000, projection: 450000, limit: 500000, warn_share: 0.8 }).warn).toBe(true);
    expect(coverCell({ planned: 0, needed: 0 })).toBe('none');
    expect(coverCell({ planned: 1, needed: 1.5 })).toBe('short');
    expect(coverCell({ planned: 1.2, needed: 1.5 })).toBe('ok');
    expect(coverCell({ planned: 3, needed: 2 })).toBe('over');
  });
});

describe('round 27 helpers (D-256 to D-275)', () => {
  it('turns a red cell into an open shift on the next such day (D-262)', () => {
    const days = ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'];
    const hours = [
      { hour: 11, planned: 1, needed: 2 },
      { hour: 12, planned: 1, needed: 2 },
      { hour: 13, planned: 1, needed: 2 },
      { hour: 14, planned: 2, needed: 2 },
    ];
    // Thursday = 4 → 17.12.; 11 to 14 because 12 and 13 are short too
    expect(coverDraft(days, 4, hours, 11)).toEqual({ day: '2026-12-17', fromMin: 660, toMin: 840 });
    // one short hour: still 2 h
    expect(coverDraft(days, 4, hours, 13)).toEqual({ day: '2026-12-17', fromMin: 780, toMin: 900 });
    // at most until 23:00
    expect(coverDraft(days, 6, [{ hour: 22, planned: 0, needed: 1 }], 22)).toEqual({ day: '2026-12-12', fromMin: 1320, toMin: 1380 });
    expect(coverDraft([], 4, hours, 11)).toBeNull();
  });

  it('suggests the part the weekly hours leave (D-272)', () => {
    expect(partSuggestion(660, 1080, null)).toBe(780);
    expect(partSuggestion(660, 1080, 30)).toBe(780);
    expect(partSuggestion(660, 1080, 200)).toBe(840);
    expect(partSuggestion(660, 900, 600)).toBe(900);
  });

  it('notes a short break at the end of the shift (D-268)', () => {
    const rule = { after_min: 360, min: 30 };
    expect(breakHint(rule, 420, 10)).toBe('Heute 10 min Pause. Die Disposition sieht ab 6 h Schicht 30 min vor; bitte beim nächsten Mal einplanen.');
    expect(breakHint(rule, 420, 30)).toBe('');
    expect(breakHint(rule, 300, 0)).toBe('');
    expect(breakHint(null, 600, 0)).toBe('');
    expect(breakHint({ after_min: 270, min: 15 }, 300, 0)).toContain('ab 4,5 h Schicht');
  });

  it('reads check-ins, requests, routes and skipped days', () => {
    expect(checkinText(undefined)).toBe('–');
    expect(checkinText({ reminded: 5, checked: 4 })).toBe('4/5');
    expect(checkinText({ reminded: 4, checked: 1 })).toBe('1/4 · später gefragt');
    expect(checkinText({ reminded: 2, checked: 0 })).toBe('0/2');
    expect(checkinVia('gps')).toBe(' (Standort)');
    expect(checkinVia('button')).toBe('');
    expect(askResultText('took')).toBe('übernommen');
    expect(askResultText('timeout')).toBe('keine Antwort');
    expect(routesText({ console: 60, driver: 30, cron: 10, tick: 0 })).toBe('Konsole 60 %, Fahrer-App 30 %, Cron-Jobs 10 %');
    expect(routesText({})).toBe('');
    expect(skipText(['2026-12-24', '2026-12-31'], (d) => d.slice(8))).toBe('24, 31');
  });
});

describe('round 28 helpers (D-276 to D-295)', () => {
  it('lists today\'s shifts around their start (D-276)', () => {
    const w = (driver_id: string, from: number, extra: Record<string, unknown> = {}) => ({ day: '2026-12-08', driver_id, first_name: driver_id, confirmed_from: from, ...extra });
    const rows = startRows(
      [
        w('Lea', 1080, { checked_in_at: 1, checkin_via: 'gps' }),
        w('Can', 1080, { late_min: 15 }),
        w('Ida', 1080),
        w('Max', 1200),
        w('Ole', 1080, { cancelled: true }),
        { ...w('Tim', 1080), day: '2026-12-09' },
      ],
      '2026-12-08',
      1070,
    );
    expect(rows.map((r) => r.text)).toEqual(['18:00 Can: kommt 15 min später', '18:00 Ida: noch keine Rückmeldung, Beginn in 10 min', '18:00 Lea: dabei (Standort)']);
    // 5 minutes after the start Ida is missing; 20 minutes after it she is no longer listed, Can (later by 15) still is
    expect(startRows([w('Ida', 1080)], '2026-12-08', 1085)[0]?.state).toBe('missing');
    expect(startRows([w('Ida', 1080), w('Can', 1080, { late_min: 15 })], '2026-12-08', 1100).map((r) => r.driverId)).toEqual(['Can']);
  });

  it('turns every red stretch into an open shift once (D-285)', () => {
    const days = ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'];
    const hours = (short: number[]) => Array.from({ length: 12 }, (_, i) => ({ hour: 11 + i, planned: short.includes(11 + i) ? 0 : 1, needed: 1 }));
    const cover = [
      { weekday: 4, hours: hours([12, 13, 19]) },
      { weekday: 6, hours: hours([18, 19, 20]) },
    ];
    expect(coverDrafts(days, cover, [])).toEqual([
      { day: '2026-12-12', fromMin: 1080, toMin: 1260 },
      { day: '2026-12-17', fromMin: 720, toMin: 840 },
      { day: '2026-12-17', fromMin: 1140, toMin: 1260 },
    ]);
    expect(coverDrafts(days, cover, [{ day: '2026-12-12', from_min: 1140, to_min: 1200 }])).toHaveLength(2);
  });

  it('sums up a driver for the card (D-287)', () => {
    expect(
      driverCardLines({
        drivenMin: 600,
        plannedMin: 240,
        checkin: { reminded: 5, checked: 4, late: 1 },
        asked: 7,
        answers: { took: 2, declined: 1, timeout: 1 },
        rel: { shifts: 6, late: 1, missed: 0, cancelled: 1 },
      }),
    ).toEqual([
      'Monat: 10 h gefahren, 4 h noch geplant',
      '„Bin dabei“ 30 Tage: 4 von 5, 1× später gemeldet',
      'Anfragen 30 Tage: 7',
      'einzeln gefragt: 2 übernommen, 1 abgelehnt, 1 ohne Antwort',
      'Schichten 30 Tage: 6, davon 1 zu spät, 0 verpasst, 1 abgesagt',
    ]);
    expect(checkinText({ reminded: 4, checked: 3, late: 2 })).toBe('3/4 · 2× später');
  });

  it('writes the break hint in the driver\'s language (D-282)', () => {
    const rule = { after_min: 270, min: 30 };
    expect(breakHint(rule, 300, 10, 'en')).toBe('Today 10 min break. Dispatch plans 30 min for shifts from 4.5 h; please plan it next time.');
    expect(breakHint(rule, 300, 10, 'tr')).toContain('4,5 saat');
    expect(breakHint(rule, 300, 10, 'ar')).toContain('30 دقيقة');
  });
});


describe('sick and more hours on the driver card (D-296, D-303)', () => {
  it('names sick shifts and more hours, and counts sick apart from reliability', () => {
    expect(driverCardLines({ drivenMin: 600, plannedMin: 0, sickDays: ['2026-12-08', '2026-12-09'], moreUntil: '2026-12-20' })).toEqual([
      'Monat: 10 h gefahren, 0 h noch geplant',
      'Krank diesen Monat: 2 Schichten (08.12., 09.12.)',
      'Will mehr Stunden bis 20.12.',
    ]);
    expect(reliabilityText({ shifts: 0, late: 0, missed: 0, cancelled: 0, sick: 1 })).toBe('0 Schichten in 30 Tagen · 1× krank');
    expect(reliabilityText({ shifts: 2, late: 0, missed: 0, cancelled: 0, sick: 1 })).toBe('2 Schichten in 30 Tagen · alle wie geplant · 1× krank');
  });
});

describe('child sick apart, instructions per driver, the same personnel number (D-436, D-440, D-441)', () => {
  it('names a sick child on its own (D-436)', () => {
    expect(reliabilityText({ shifts: 2, late: 0, missed: 0, cancelled: 0, sick: 1, child: 2 })).toBe('2 Schichten in 30 Tagen · alle wie geplant · 1× krank · 2× Kind krank');
    expect(reliabilityText({ shifts: 0, late: 0, missed: 0, cancelled: 0, child: 1 })).toBe('0 Schichten in 30 Tagen · 1× Kind krank');
  });

  it('counts the important notices for a driver and those he confirmed (D-440)', () => {
    const now = Date.UTC(2026, 11, 8);
    const day = 86_400_000;
    const list: { at: number; all: boolean; targets: string[]; read: Record<string, number> }[] = [
      { at: now - 10 * day, all: true, targets: ['a'], read: { a: now } },
      { at: now - 400 * day, all: true, targets: ['a'], read: {} },
      // to all, a year ago: also for b, who came later
      { at: now - 100 * day, all: true, targets: ['a'], read: {} },
      { at: now - 5 * day, all: false, targets: ['c'], read: {} },
    ];
    expect(instructionCount(list, 'a', now)).toEqual({ ok: 1, of: 3 });
    expect(instructionCount(list, 'b', now)).toEqual({ ok: 0, of: 2 });
    expect(instructionCount(undefined, 'a', now)).toEqual({ ok: 0, of: 0 });
  });

  it('finds the same personnel number at another driver (D-441)', () => {
    expect(samePersonnelNo({ a: '17', b: ' 17', c: '18' }, 'a', '17')).toEqual(['b']);
    expect(samePersonnelNo({ a: '17' }, 'a', '')).toEqual([]);
  });
});

describe('instructions by vehicle, the days of Kinderkrankengeld (D-461, D-473)', () => {
  it('counts an instruction to e-bikes for an e-bike driver who came later, not for others', () => {
    const now = Date.UTC(2026, 11, 8);
    const list = [{ at: now - 5 * 86_400_000, all: false, targets: ['a'], read: {}, vehicle: 'ebike' }];
    expect(instructionCount(list, 'b', now, 'ebike')).toEqual({ ok: 0, of: 1 });
    expect(instructionCount(list, 'b', now, 'bike')).toEqual({ ok: 0, of: 0 });
  });

  it('knows 15 days per child for 2024 to 2026 and 10 otherwise', () => {
    expect(childSickLimit(2026)).toBe(15);
    expect(childSickLimit(2027)).toBe(10);
  });
});

describe('the mini job limit, leave by law, the Kinderkrankengeld for his children, instructions to a group (D-478, D-483, D-490, D-492)', () => {
  it('follows the minimum wage with the mini job limit (D-478)', () => {
    expect([2024, 2025, 2026, 2027, 2030].map(minijobCap)).toEqual([53800, 55600, 60300, 63300, 63300]);
  });
  it('gives the leave by law for days per week (D-490)', () => {
    expect(vacationDays(6)).toBe(24);
    expect(vacationDays(5)).toBe(20);
    expect(vacationDays(2.3)).toBe(9);
    expect(vacationDays(0.4)).toBe(1.5);
    expect(vacationDays(9)).toBe(24);
  });
  it('counts the days of Kinderkrankengeld for several children and single parents (D-492)', () => {
    expect(childSickLimit(2026, 2)).toBe(30);
    expect(childSickLimit(2026, 3)).toBe(35);
    expect(childSickLimit(2026, 1, true)).toBe(30);
    expect(childSickLimit(2026, 3, true)).toBe(70);
    expect(childSickLimit(2027, 3)).toBe(25);
    expect(childSickLimit(2027, 1, true)).toBe(20);
  });
  it('counts an instruction to a group for a driver put into it later (D-483)', () => {
    const now = Date.UTC(2026, 11, 8);
    const list = [{ at: now - 86_400_000, all: false, targets: ['a'], read: { a: now }, group: 'Nacht' }];
    expect(instructionCount(list, 'b', now, null, { Nacht: ['a', 'b'] })).toEqual({ ok: 0, of: 1 });
    expect(instructionCount(list, 'b', now, null, { Nacht: ['a'] })).toEqual({ ok: 0, of: 0 });
  });
});

describe('the law in the proposal, wishes over 60 h, the rates of the days, a mini job year, leave taken (D-499, D-501, D-504, D-508, D-510)', () => {
  const day = '2026-12-10';
  const w = (driver_id: string, first_name: string, from_min: number, to_min: number, more: Partial<PlanWish> = {}) => ({ ...wish(driver_id, from_min, to_min, more), first_name, day });
  it('leaves out a driver the shift would take over 60 h in the week (D-501)', () => {
    const wishes = [w('lea', 'Lea', 660, 1260), w('can', 'Can', 690, 900)];
    const r = proposePlan({ today: '2026-12-09', wishes, weekLaw: { lea: { '2026-12-07': 3580 } } }, wishes, day, new Map([[12, 2]]));
    expect(r.overLaw).toEqual(['Lea']);
    expect(r.proposals.map((p) => p.driver_id)).toEqual(['can']);
  });
  it('marks wishes over 60 h (D-508)', () => {
    const law = { lea: { '2026-12-07': 3300 } };
    expect(overWeekLaw(law, wish('lea', 660, 1080, { day }))).toBe(true);
    expect(overWeekLaw(law, wish('lea', 660, 900, { day }))).toBe(false);
    expect(overWeekLaw(law, wish('lea', 660, 1080, { day, confirmed_from: 660, confirmed_to: 1080 }))).toBe(false);
    expect(overWeekLaw(undefined, wish('lea', 0, 1440, { day }))).toBe(false);
  });
  it('names the rate of the special days (D-510)', () => {
    expect(['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01', '2027-05-01', '2026-12-10'].map(bonusRateNote)).toEqual(['150 % ab 14 Uhr', '150 %', '125 % ab 14 Uhr', '125 %', '150 %', null]);
  });
  it('sums the pay of a year from the reports and the closed months (D-504)', () => {
    const earnings = { lea: { months: { '2026-11': 30000, '2026-12': 20000 }, rate_cents_per_h: 1400 } };
    const closed = { '2026-10': { totals: { lea: { pay_cents: 50000 } } }, '2026-11': { totals: { lea: { pay_cents: 1 } } }, '2025-12': { totals: { lea: { pay_cents: 99999 } } } };
    expect(yearPay(earnings, closed, 'lea', 2026, '2026-12')).toBe(100000);
    expect(yearPay(earnings, closed, 'lea', 2026, '2026-11')).toBe(80000);
  });
  it('counts leave taken as the server does (D-499)', () => {
    expect(leaveTakenDays([{ from: '2026-12-21', to: '2026-12-27' }], 2026, 3)).toBe(2);
    expect(leaveTakenDays([{ from: '2026-12-28', to: '2027-01-03' }], 2026, 6)).toBe(4);
    expect(leaveTakenDays(undefined, 2026, 3)).toBe(0);
  });
});


describe('leave in the proposal, the mini job year without tips and with a shift, the days with a rate (D-518, D-524, D-525, D-531)', () => {
  const day = '2026-12-10';
  const w = (driver_id: string, first_name: string, from_min: number, to_min: number) => ({ ...wish(driver_id, from_min, to_min), first_name, day });
  it('does not propose a driver on leave (D-518)', () => {
    const wishes = [w('lea', 'Lea', 660, 900), w('can', 'Can', 660, 900)];
    const r = proposePlan({ today: '2026-12-09', wishes, leave: { lea: [{ from: '2026-12-10', to: '2026-12-11' }] } }, wishes, day, new Map([[12, 2]]));
    expect(r.onLeave).toEqual(['Lea']);
    expect(r.proposals.map((p) => p.driver_id)).toEqual(['can']);
  });
  it('sums the year without the tips when asked (D-525)', () => {
    const earnings = { lea: { months: { '2026-11': 30000, '2026-12': 20000 }, rate_cents_per_h: 1400, tips: { '2026-11': 1000 } } };
    expect(yearPay(earnings, undefined, 'lea', 2026, '2026-12')).toBe(50000);
    expect(yearPay(earnings, undefined, 'lea', 2026, '2026-12', { tips: false })).toBe(49000);
  });
  it('warns when a shift would take a mini job year over 12 times the limit (D-524)', () => {
    const basis = { today: '2026-12-09', wishes: [], earnings: { lea: { months: { '2026-11': 7150_00 }, rate_cents_per_h: 1400 } }, limits: { lea: 60300 } };
    expect(yearOverCap(basis, 'lea', { day, fromMin: 660, toMin: 1260 }, true)).toEqual({ total: 7150_00 + 14000, cap: 12 * 60300 });
    expect(yearOverCap(basis, 'lea', { day, fromMin: 660, toMin: 720 }, true)).toBeNull();
    expect(yearOverCap({ ...basis, limits: { lea: 100000 } }, 'lea', { day, fromMin: 660, toMin: 1260 }, true)).toBeNull();
  });
  it('lists the days with a § 3b rate of a year (D-531)', () => {
    const c = bonusCalendar(2027);
    expect(c[0]).toEqual({ day: '2027-01-01', name: 'Neujahr', rate: '125 %' });
    expect(c.find((x) => x.day === '2027-05-01')?.rate).toBe('150 %');
    expect(c.slice(-4).map((x) => [x.day, x.rate])).toEqual([
      ['2027-12-24', '150 % ab 14 Uhr'],
      ['2027-12-25', '150 %'],
      ['2027-12-26', '150 %'],
      ['2027-12-31', '125 % ab 14 Uhr'],
    ]);
  });
});

describe('the mini job year at the pace of 60 days (D-548)', () => {
  it('names the month the yearly limit would be passed', () => {
    // 6.000 € so far, 1.200 € in the last 60 days: 20 € a day for 22 days to the end of December = 6.440 €, under 7.236 €
    const earnings = { lea: { months: { '2026-11': 600_00, '2026-12': 600_00 }, rate_cents_per_h: 1400 } };
    const closed = { '2026-10': { totals: { lea: { pay_cents: 4800_00 } } } };
    expect(minijobForecast(earnings, closed, 'lea', '2026-12-09', true)).toEqual({ total: 6000_00 + 22 * 2000, overMonth: null });
    // 3.000 € in 60 days: 50 € a day; from 7.200 € the limit falls on 10.12.
    const fast = { lea: { months: { '2026-11': 1200_00, '2026-12': 1800_00 }, rate_cents_per_h: 1400 } };
    const closed2 = { '2026-10': { totals: { lea: { pay_cents: 4200_00 } } } };
    expect(minijobForecast(fast, closed2, 'lea', '2026-12-09', true).overMonth).toBe('2026-12');
  });
});

describe('half days, the cost of a request and the leave rules in the console and the app (D-558, D-561, D-571)', () => {
  it('counts half a day as half a day and a request over the turn of the year', () => {
    expect(leaveTakenDays([{ from: '2026-12-15', to: '2026-12-15', half: true }], 2026, 2)).toBe(0.5);
    expect(leaveCost({ from: '2026-12-28', to: '2027-01-02' }, 6)).toBe(5);
    expect(leaveCost({ from: '2026-12-21', to: '2026-12-21', half: true }, 6)).toBe(0.5);
  });

  it('names the days without leave and the days already full', () => {
    const leave = { a: [{ from: '2026-12-21', to: '2026-12-23' }] };
    const rules = { max: 1, blocked: [{ from: '2026-12-31', to: '2027-01-01', note: 'Silvester' }] };
    expect(leaveRuleNote(leave, rules, 'b', '2026-12-23', '2026-12-31')).toBe('Urlaubssperre 31.12.–01.01. (Silvester); schon 1 im Urlaub am 23.12.');
    expect(leaveRuleNote(leave, rules, 'a', '2026-12-22', '2026-12-22')).toBeNull();
    expect(leaveRuleNote(leave, undefined, 'b', '2026-12-22', '2026-12-22')).toBeNull();
  });
});

describe('the turn of the year for pay and the notice for drivers under 18 (D-616, D-630)', () => {
  it('names drivers under next year\'s minimum wage and the hours a mini job allows then', () => {
    const earnings = { a: { months: {}, rate_cents_per_h: 1400 }, b: { months: {}, rate_cents_per_h: 1600 }, c: { months: {}, rate_cents_per_h: 1700 }, d: { months: {}, rate_cents_per_h: null } };
    const drivers = [
      { id: 'a', name: 'Ali' },
      { id: 'b', name: 'Bea' },
      { id: 'c', name: 'Cem' },
      { id: 'd', name: 'Dan' },
    ];
    expect(yearChange(earnings, { b: 60300, c: 120000, a: 60300 }, drivers, 2026, 1460)).toEqual([
      { id: 'a', name: 'Ali', rate: 1400, under: true, hours: 43.3 },
      { id: 'b', name: 'Bea', rate: 1600, under: false, hours: 39.5 },
    ]);
  });
  it('lists the confirmed shifts of the days with the break of § 11 JArbSchG, under 18 only', () => {
    const w = (driver_id: string, day: string, from: number, to: number, first_name: string) => ({ driver_id, day, from_min: from, to_min: to, confirmed_from: from, confirmed_to: to, first_name });
    expect(
      youthNotice(
        [w('y', '2026-12-08', 660, 960, 'Yui'), w('y', '2026-12-09', 600, 1020, 'Yui'), w('y', '2026-12-10', 600, 840, 'Yui'), w('o', '2026-12-08', 600, 900, 'Olaf'), w('y', '2026-12-20', 600, 900, 'Yui')],
        { y: '2010-03', o: '2000-01' },
        ['2026-12-08', '2026-12-09', '2026-12-10'],
      ),
    ).toEqual([{ name: 'Yui', shifts: ['Di 11:00–16:00, Pause 30 min', 'Mi 10:00–17:00, Pause 60 min', 'Do 10:00–14:00'] }]);
  });

  it('sees mini jobs over the limit again and again (D-650)', () => {
    const closed = { '2026-09': { totals: { a: { pay_cents: 70000 }, b: { pay_cents: 50000 } } }, '2026-10': { totals: { a: { pay_cents: 61000 } } } };
    const earnings = { a: { months: { '2026-11': 65000, '2026-12': 20000 }, rate_cents_per_h: 1400 }, b: { months: { '2026-11': 90000 }, rate_cents_per_h: 1400 } };
    const drivers = [
      { id: 'a', name: 'Ali' },
      { id: 'b', name: 'Bea' },
      { id: 'c', name: 'Cem' },
    ];
    expect(midijobHint(earnings, closed, { a: 60300, b: 60300 }, drivers, '2026-12-08')).toEqual([{ id: 'a', name: 'Ali', months: ['2026-09', '2026-10', '2026-11'] }]);
    expect(midijobHint(earnings, closed, { a: 200000 }, drivers, '2026-12-08')).toEqual([]);
  });

  it('names the leave in the written terms and the end of a notice in the probation (D-665, D-674)', () => {
    // four weeks by § 3 BUrlG for 5 days a week, more under 18 by § 19 JArbSchG
    expect([termsLeaveDays(5, undefined, 2027), termsLeaveDays(6, '2011-05', 2027), termsLeaveDays(3, '2009-05', 2027), termsLeaveDays(5, '2000-01', 2027)]).toEqual([20, 30, 12.5, 20]);
    expect(probationNoticeEnd('2026-12-15', '2026-12-31')).toEqual({ end: '2026-12-29', late: false });
    expect(probationNoticeEnd('2027-01-02', '2026-12-31')).toEqual({ end: '2027-01-16', late: true });
  });

  it('picks the months for the Arbeitsbescheinigung, the letters for the new minimum wage, the nursing time and the refund lists (D-682, D-689, D-690, D-695)', () => {
    const m = (month: string, pay: number) => ({ month, days: pay ? 4 : 0, hours: pay ? 20 : 0, work: 0, pay_cents: pay, tips_cents: 500, topup_cents: 100, sick_days: 0, child_days: 0, leave_days: 0 });
    const months = ['2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'].map((x) => m(x, x === '2026-02' ? 0 : 30000));
    expect(workCertMonths(months, '2026-12-15').map((x) => x.month)).toEqual(['2025-11', '2025-12', '2026-01', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']);
    expect(workCertMonths(months, '2026-12-31').map((x) => x.month).slice(-2)).toEqual(['2026-11', '2026-12']);
    expect(workCertMonths(months, '2026-12-31')[0]).toEqual({ month: '2025-12', days: 4, hours: 20, gross_cents: 29600 });
    // the new minimum wage (D-682): those at the floor change, a higher guaranteed wage does not
    const drivers = [
      { id: 'a', name: 'Ali' },
      { id: 'b', name: 'Bea' },
    ];
    expect(wageChangePages(drivers, [{ from: '2026-01', cents: 1600, driverId: 'b' }], 2027)).toEqual([{ name: 'Ali', from: '2027-01-01', items: [{ what: 'Stundenlohn brutto', before: euro(1390), after: euro(1460) }] }]);
    expect([nursingNote('2027-05-31', '2026-12-09', 300), nursingNote('2027-05-31', '2026-12-09', 540), nursingNote(undefined, '2026-12-09', 300)]).toEqual(['Stillzeit 2× 30 min bezahlt', 'Stillzeit 2× 45 min bezahlt', null]);
    const csv = uListsCsv({
      month: '2026-11',
      u1: [{ first_name: 'Can', last_name: 'K', personnel_no: '7', from: '2026-10-20', until: '2026-12-10', days: 30, paid_days: 30, paid_from: '2026-11-01', paid_to: '2026-11-30' }],
      u2: [{ first_name: 'Ida', last_name: '', personnel_no: null, from: '2026-11-29', to: '2027-03-06', days: 2 }],
      block: [{ first_name: 'Ida', last_name: '', personnel_no: null, min: 450 }],
    });
    expect(csv.split('\r\n').slice(1, 4)).toEqual(['U1 Krankheit;7;Can K;20.10.2026;10.12.2026;30;30;01.11.2026;30.11.2026;;;;;;;', 'U2 Schutzfrist;;Ida;29.11.2026;06.03.2027;2;;;;;;;;;;', 'U2 Mutterschutzlohn (Nachtverbot);;Ida;;;;;;;7,5;;;;;;']);
  });

  it('sums the sick pay for U1, names a ban on work and picks the months for the maternity benefit (D-702, D-712, D-713)', () => {
    const csv = uListsCsv({
      month: '2026-11',
      u1: [{ first_name: 'Lea', last_name: 'M', personnel_no: '3', from: '2026-11-02', until: '2026-11-20', days: 19, paid_days: 19, paid_from: '2026-11-02', paid_to: '2026-11-20', paid_min: 300, paid_cents: 6950 }],
      u2: [{ first_name: 'Ida', last_name: '', personnel_no: null, from: '2026-12-10', to: '2027-01-17', days: 22, kind: 'ban' }],
      block: [],
    });
    expect(csv.split('\r\n')[0]?.endsWith(';Std. laut Plan fortgezahlt;Entgelt mind. EUR;Mutterschutzlohn geschätzt EUR;Grundlage;Krankenkasse;Erstattung EUR')).toBe(true);
    expect(csv.split('\r\n').slice(1, 3)).toEqual(['U1 Krankheit;3;Lea M;02.11.2026;20.11.2026;19;19;02.11.2026;20.11.2026;;5;69,50;;;;', 'U2 Beschäftigungsverbot;;Ida;10.12.2026;17.01.2027;22;;;;;;;;;;']);
    // the three months before the protective period (due 1 March: from 18 January), a month without pay skipped
    const m = (month: string, pay: number) => ({ month, days: pay ? 4 : 0, hours: pay ? 20 : 0, pay_cents: pay, tips_cents: 500, topup_cents: 0 });
    const months = ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'].map((x) => m(x, x === '2026-11' ? 0 : 40000));
    expect(maternityMonths(months, '2027-03-01')).toEqual([
      { month: '2026-09', days: 4, hours: 20, gross_cents: 39500 },
      { month: '2026-10', days: 4, hours: 20, gross_cents: 39500 },
      { month: '2026-12', days: 4, hours: 20, gross_cents: 39500 },
    ]);
  });

  it('estimates the pay of a ban, knows the protection against dismissal, parental months and special days (D-718, D-719, D-722, D-731)', () => {
    const csv = uListsCsv({ month: '2026-12', u1: [], u2: [{ first_name: 'Ida', last_name: '', personnel_no: null, from: '2026-12-10', to: '2027-01-17', days: 22, kind: 'ban', pay_cents: 2200 }], block: [] });
    expect(csv.split('\r\n')[1]).toBe('U2 Beschäftigungsverbot;;Ida;10.12.2026;17.01.2027;22;;;;;;;22,00;;;');
    expect([noDismissal({ due: '2027-03-01' }, '2026-12-08'), noDismissal({ due: '2027-03-01' }, '2027-07-02'), noDismissal({ parentalFrom: '2027-08-01', parentalUntil: '2028-07-31' }, '2027-06-06')]).toEqual([
      '2027-07-01',
      null,
      '2028-07-31',
    ]);
    expect([parentalMonths('2027-08-01', '2028-07-31'), parentalMonths('2027-08-15', '2027-11-20')]).toEqual([12, 2]);
    expect(specialDays([{ name: 'Burgerwerk', hours: { '4': [690, 1320], '2026-12-24': [690, 840], '2026-12-31': null, '2027-01-02': [600, 700] } }], ['2026-12-24', '2026-12-31'])).toEqual([
      'Burgerwerk 24.12. 11:30–14:00',
      'Burgerwerk 31.12. zu',
    ]);
  });

  it('knows the real birth, miscarriages and parental sections, the months of pay, block lessons from a calendar and the refunds (D-736 to D-754)', () => {
    // the birth 14 days early keeps the end, the second section protects 8 weeks before, a miscarriage four months (D-736 to D-744)
    expect([noDismissal({ due: '2027-03-01', delivered: '2027-01-01' }, '2027-07-02'), noDismissal({ miscarriage: '2027-01-10', miscarriageWeek: 14 }, '2027-05-10'), noDismissal({ miscarriage: '2027-01-10', miscarriageWeek: 12 }, '2027-02-01')]).toEqual([
      null,
      '2027-05-10',
      null,
    ]);
    const two = { parentalFrom: '2027-08-01', parentalUntil: '2027-09-30', parentalMore: [{ from: '2028-03-01', until: '2028-04-30' }] };
    expect([noDismissal(two, '2027-12-01'), noDismissal(two, '2028-01-05'), noDismissal({ parentalFrom: '2027-08-01', parentalUntil: '2027-09-30', parentalAsked: '2027-07-01' }, '2027-06-30')]).toEqual([null, '2028-04-30', null]);
    expect(payBaseMonths('2027-03-01')).toEqual(['2026-02', '2026-03', '2026-04']);
    // a school calendar: two all-day weeks joined across the weekend, a timed day on its own (D-748)
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART;VALUE=DATE:20270111',
      'DTEND;VALUE=DATE:20270116',
      'SUMMARY:Block 1',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART;VALUE=DATE:20270118',
      'DTEND;VALUE=DATE:20270123',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'DTSTART;TZID=Europe/Berlin:20270301T080000',
      'DTEND;TZID=Europe/Berlin:20270301T150000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    expect(icsBlocks(ics)).toEqual([
      { from: '2027-01-11', to: '2027-01-22' },
      { from: '2027-03-01', to: '2027-03-01' },
    ]);
    expect(icsBlocks('kein Kalender')).toEqual([]);
    // the refund columns (D-741, D-754)
    const csv = uListsCsv({
      month: '2026-12',
      u1: [{ first_name: 'Lea', last_name: '', personnel_no: null, from: '2026-12-01', until: '2026-12-03', days: 3, paid_days: 3, paid_from: '2026-12-01', paid_to: '2026-12-03', paid_min: 600, paid_cents: 13900, kasse: 'AOK BW', refund_pct: 70, refund_cents: 9730 }],
      u2: [{ first_name: 'Ida', last_name: '', personnel_no: null, from: '2026-12-14', to: '2026-12-31', days: 18, kind: 'ban', pay_cents: 1800, pay_source: 'real', kasse: 'TK', refund_cents: 1800 }],
      block: [],
    });
    expect(csv.split('\r\n').slice(1, 3).map((r) => r.split(';').slice(-4).join(';'))).toEqual([';;AOK BW;97,30', '18,00;Lohnbüro;TK;18,00']);
  });

  it('counts to the end of the week, names the net months and the miscarriage in U2 (D-756, D-757, D-762)', () => {
    // to the end of the eighth week (D-756)
    expect([noDismissal({ due: '2027-03-01' }, '2027-07-01'), noDismissal({ due: '2027-03-01' }, '2027-07-02')]).toEqual(['2027-07-01', null]);
    expect(netBaseMonths('2027-03-01')).toEqual(['2026-10', '2026-11', '2026-12']);
    const csv = uListsCsv({ month: '2026-12', u1: [], u2: [{ first_name: 'Ida', last_name: '', personnel_no: null, from: '2026-12-01', to: '2027-01-12', days: 31, kind: 'miscarriage' }], block: [] });
    expect(csv.split('\r\n')[1]?.startsWith('U2 Schutzfrist (Fehlgeburt);;Ida;01.12.2026;12.01.2027;31')).toBe(true);
  });

  it('reads the net pay from the payroll office CSV (D-794)', () => {
    const csv = '\uFEFFMonat;Personalnr.;Brutto;Netto\r\n10/2026;1001;2.900,00;2.100,00\r\n11.2026;1001;3.000,00;2.170,50\r\nfoo\r\n';
    expect(parseNetCsv(csv, ['2026-10', '2026-11', '2026-12'])).toEqual({ values: ['2100,00', '2170,50', ''], missing: ['2026-12'] });
    expect(parseNetCsv('2026-12;1980.4', ['2026-12']).values).toEqual(['1980,40']);
  });
});
