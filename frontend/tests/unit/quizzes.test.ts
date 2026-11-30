import { describe, expect, it } from 'vitest';
import { answerText, isCorrect, makeQuiz, parseAnswer, QUIZ_LESSONS, type Question } from '../../src/education/quizzes/quizzes';
import { LESSONS } from '../../src/education/lessons/lessons';
import { EXAMPLES } from '../../src/education/examples';

describe('quizzes', () => {
  it('every lesson (and so every subject) has a quiz', () => {
    expect(new Set(QUIZ_LESSONS)).toEqual(new Set(LESSONS.map((l) => l.id)));
    const topics = new Set(EXAMPLES.map((e) => e.topic));
    for (const t of topics) expect(LESSONS.some((l) => l.topic === t && makeQuiz(l.id, 1).length >= 3), t).toBe(true);
  });

  it('questions are well formed for 300 random seeds per lesson', () => {
    for (const id of QUIZ_LESSONS)
      for (let seed = 0; seed < 300; seed++) {
        const qs = makeQuiz(id, seed);
        expect(qs.length).toBeGreaterThanOrEqual(3);
        for (const q of qs) {
          expect(q.prompt.length, id).toBeGreaterThan(10);
          expect(q.steps.length, `${id}: ${q.prompt}`).toBeGreaterThan(0);
          for (const s of q.steps) expect(s, `${id}: ${q.prompt}`).not.toMatch(/NaN|undefined|Infinity/);
          expect(q.prompt).not.toMatch(/NaN|undefined|Infinity/);
          if (q.kind === 'numeric') {
            expect(Number.isFinite(q.answer), `${id}: ${q.prompt}`).toBe(true);
            // the displayed answer is accepted by the checker
            expect(isCorrect(q, answerText(q)), `${id}: ${answerText(q)}`).toBe(true);
          } else {
            expect(q.correct).toBeGreaterThanOrEqual(0);
            expect(q.correct).toBeLessThan(q.options.length);
            expect(new Set(q.options).size, `${id}: duplicate options in ${q.prompt}`).toBe(q.options.length);
            expect(isCorrect(q, q.correct)).toBe(true);
            expect(isCorrect(q, (q.correct + 1) % q.options.length)).toBe(false);
          }
        }
      }
  });

  it('answers match hand calculations', () => {
    const find = (id: string, re: RegExp) => {
      for (let s = 0; s < 500; s++) {
        const q = makeQuiz(id, s).find((x) => re.test(x.prompt));
        if (q) return q;
      }
      throw new Error('not found');
    };
    // Ohm: I = V/R, read the values back from the prompt
    const ohm = find('ohms-law', /drives a/) as Extract<Question, { kind: 'numeric' }>;
    const [, v, r, unit] = ohm.prompt.match(/A (\d+) V source drives a ([\d.]+) (k?)Ω/)!;
    expect(ohm.answer).toBeCloseTo(((Number(v) / (Number(r) * (unit ? 1000 : 1))) * 1000), 1);
    // RC: 95 % takes −ln(0.05) = 2.996 τ
    const rc = makeQuiz('rc-charging', 3);
    expect((rc[2] as { answer: number }).answer / (rc[0] as { answer: number }).answer).toBeCloseTo(-Math.log(0.05), 2);
    // TON: Q at t0 + PT
    const ton = find('plc-scan', /TON with PT/) as Extract<Question, { kind: 'numeric' }>;
    const [, pt, t0] = ton.prompt.match(/T#(\d+)s\. IN becomes TRUE at t = (\d+) s/)!;
    expect(ton.answer).toBe(Number(pt) + Number(t0));
    // earth fault: Zs = Ze + R1+R2 and If = 230/Zs within one quiz
    const ef = makeQuiz('earth-fault', 11) as Extract<Question, { kind: 'numeric' }>[];
    const ze = Number(ef[1].prompt.match(/Ze = ([\d.]+)/)![1]);
    expect(ef[1].answer).toBeCloseTo(ze + ef[0].answer, 2);
    expect(ef[2].answer).toBeCloseTo(230 / ef[1].answer, -1);
  });

  it('parses answers in common formats and applies the tolerance', () => {
    expect(parseAnswer('9.5')).toBe(9.5);
    expect(parseAnswer(' 9,5 mA')).toBe(9.5);
    expect(parseAnswer('-10')).toBe(-10);
    expect(parseAnswer('1e-3')).toBe(0.001);
    expect(parseAnswer('abc')).toBeNull();
    const q: Question = { kind: 'numeric', prompt: 'x', unit: 'mA', answer: 9, steps: ['s'] };
    expect(isCorrect(q, '9.1')).toBe(true); // 1.1 %
    expect(isCorrect(q, '9.3')).toBe(false); // 3.3 %
    expect(isCorrect(q, '')).toBe(false);
  });

  it('the same seed gives the same quiz; different seeds give new values', () => {
    expect(makeQuiz('ohms-law', 5)).toEqual(makeQuiz('ohms-law', 5));
    const prompts = new Set(Array.from({ length: 20 }, (_, s) => makeQuiz('ohms-law', s)[0].prompt));
    expect(prompts.size).toBeGreaterThan(5);
  });
});
