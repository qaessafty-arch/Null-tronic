import { useEffect, useMemo, useState } from 'react';
import { Field } from '../../components/Dialog';
import { quizDone } from '../progress';
import { answerText, isCorrect, makeQuiz, parseAnswer } from './quizzes';

const newSeed = () => Math.floor(Math.random() * 1e9);

/**
 * One quiz for a lesson: the questions in turn; after each answer the learner sees whether it was
 * right, the correct answer and a worked solution. "New values" draws fresh numbers for practice.
 */
export function QuizPanel({ lessonId }: { lessonId: string }) {
  const [seed, setSeed] = useState(newSeed);
  const questions = useMemo(() => makeQuiz(lessonId, seed), [lessonId, seed]);
  const [k, setK] = useState(0);
  const [text, setText] = useState('');
  const [pick, setPick] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  const [results, setResults] = useState<boolean[]>([]);

  const restart = () => {
    setSeed(newSeed());
    setK(0);
    setText('');
    setPick(null);
    setChecked(false);
    setResults([]);
  };
  const done = questions.length > 0 && k >= questions.length;
  const score = results.filter(Boolean).length;
  useEffect(() => {
    if (done) quizDone(lessonId, score, questions.length);
  }, [done, lessonId, score, questions.length]);
  if (questions.length === 0) return null;

  if (done)
    return (
      <div className="quiz" aria-live="polite">
        <div className={`finding ${score === questions.length ? 'st-valid' : score >= questions.length / 2 ? 'st-warning' : 'st-error'}`}>
          Quiz complete: {score} of {questions.length} correct.
        </div>
        <p className="note">{score === questions.length ? 'Well done. Try again with new values to practise.' : 'Replay the animated lesson, then try again with new values.'}</p>
        <div className="btn-row">
          <button className="btn btn-primary btn-sm" onClick={restart}>Try again with new values</button>
        </div>
      </div>
    );

  const q = questions[k];
  const parsed = q.kind === 'numeric' ? parseAnswer(text) : null;
  const canCheck = q.kind === 'choice' ? pick !== null : parsed !== null;
  const right = checked && isCorrect(q, q.kind === 'choice' ? pick! : text);
  const check = () => {
    if (!canCheck || checked) return;
    setChecked(true);
    setResults([...results, isCorrect(q, q.kind === 'choice' ? pick! : text)]);
  };
  const next = () => {
    setK(k + 1);
    setText('');
    setPick(null);
    setChecked(false);
  };

  return (
    <div className="quiz">
      <div className="quiz-head">
        <span className="muted">Question {k + 1} of {questions.length}</span>
        <span className="muted">Score {score} / {results.length}</span>
        <button className="btn btn-sm" onClick={restart} title="Start again with new numbers">New values</button>
      </div>
      <p className="quiz-prompt">{q.prompt}</p>
      <form onSubmit={(e) => { e.preventDefault(); if (checked) next(); else check(); }}>
        {q.kind === 'numeric' ? (
          <Field label={`Your answer${q.unit ? ` (${q.unit})` : ''}`} hint={q.tolerance ? `Accepted within ±${Math.round(q.tolerance * 100)} %` : 'Accepted within ±2 %'}>
            <input className="mono quiz-input" inputMode="decimal" value={text} disabled={checked} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.stopPropagation()} autoComplete="off" />
          </Field>
        ) : (
          <fieldset className="quiz-options" disabled={checked}>
            <legend className="field-label">Choose one answer</legend>
            {q.options.map((o, i) => (
              <label key={o} className={`quiz-option${checked && i === q.correct ? ' correct' : ''}${checked && i === pick && i !== q.correct ? ' wrong' : ''}`}>
                <input type="radio" name={`q-${lessonId}-${k}`} checked={pick === i} onChange={() => setPick(i)} />
                <span>{o}</span>
              </label>
            ))}
          </fieldset>
        )}
        {!checked ? (
          <div className="btn-row">
            <button type="submit" className="btn btn-primary btn-sm" disabled={!canCheck}>Check answer</button>
          </div>
        ) : (
          <div aria-live="polite">
            <div className={`finding ${right ? 'st-valid' : 'st-error'}`}>
              <span>
                {right ? 'Correct.' : q.kind === 'numeric' && parsed !== null ? `Not quite: you answered ${parsed}${q.unit ? ` ${q.unit}` : ''}.` : 'Not quite.'} The answer is <b className={q.kind === 'numeric' ? 'mono' : undefined}>{answerText(q)}</b>.
              </span>
            </div>
            <h5 className="quiz-solve">How to solve it</h5>
            <ol className="quiz-steps">{q.steps.map((s) => <li key={s}>{s}</li>)}</ol>
            <div className="btn-row">
              <button type="submit" className="btn btn-primary btn-sm" autoFocus>{k + 1 < questions.length ? 'Next question' : 'See result'}</button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
