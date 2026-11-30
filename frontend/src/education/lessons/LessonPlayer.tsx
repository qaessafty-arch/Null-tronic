import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { Field } from '../../components/Dialog';
import { captionAt, defaultParams, type Lesson, type Params } from './lessons';

const SPEEDS = [0.5, 1, 2] as const;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Plays one lesson: a looping timeline with play/pause, restart, speed and a scrubber, the lesson's
 * parameters as sliders, and a caption that follows the timeline. With reduced motion requested by
 * the system, it starts paused on an explanatory frame; the learner can still play or scrub.
 */
export function LessonPlayer({ lesson }: { lesson: Lesson }) {
  const reduced = prefersReducedMotion();
  const [t, setT] = useState(() => (reduced ? lesson.duration * 0.75 : 0));
  const [playing, setPlaying] = useState(!reduced);
  const [speed, setSpeed] = useState<number>(1);
  const [p, setP] = useState<Params>(() => defaultParams(lesson));
  const last = useRef<number | null>(null);

  useEffect(() => {
    if (!playing) {
      last.current = null;
      return;
    }
    let raf = 0;
    const tick = (now: number) => {
      const prev = last.current ?? now;
      last.current = now;
      const dt = Math.min(0.1, (now - prev) / 1000); // a background tab must not jump ahead
      setT((x) => (x + dt * speed) % lesson.duration);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, lesson.duration]);

  const caption = captionAt(lesson, p, t);
  const Stage = lesson.Stage;
  return (
    <div className="lesson">
      <svg className="lesson-stage" viewBox="0 0 640 320" role="img" aria-label={`${lesson.title}. ${caption.text}`}>
        <Stage t={t} p={p} />
      </svg>
      <div className="lesson-controls">
        <button className="btn btn-sm" onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause lesson' : 'Play lesson'}>
          <Icon name={playing ? 'pause' : 'play'} size={14} />
          {playing ? 'Pause' : 'Play'}
        </button>
        <button className="btn btn-sm" onClick={() => { setT(0); setPlaying(true); }} aria-label="Restart lesson">
          <Icon name="rotate" size={14} />
        </button>
        <div className="seg" role="group" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button key={s} className={speed === s ? 'on' : ''} aria-pressed={speed === s} onClick={() => setSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
        <input className="lesson-scrub" type="range" min={0} max={lesson.duration} step={0.01} value={t} aria-label="Lesson time" onChange={(e) => { setT(Number(e.target.value)); setPlaying(false); }} />
        <span className="mono muted">{t.toFixed(1)} / {lesson.duration} s</span>
      </div>
      <p className="lesson-caption" aria-live="polite">{caption.text}</p>
      {lesson.params.length > 0 && (
        <div className="lesson-params">
          {lesson.params.map((q) =>
            q.options ? (
              <Field key={q.key} label={q.label}>
                <div className="seg" role="group" aria-label={q.label}>
                  {q.options.map((o) => (
                    <button key={o} className={p[q.key] === o ? 'on' : ''} aria-pressed={p[q.key] === o} onClick={() => setP({ ...p, [q.key]: o })}>
                      {o}
                    </button>
                  ))}
                </div>
              </Field>
            ) : (
              <Field key={q.key} label={`${q.label} (${p[q.key]}${q.unit ? ` ${q.unit}` : ''})`}>
                <input type="range" min={q.min} max={q.max} step={q.step} value={Number(p[q.key])} onChange={(e) => setP({ ...p, [q.key]: Number(e.target.value) })} />
              </Field>
            ),
          )}
        </div>
      )}
      <ul className="lesson-formulas">{lesson.formulas(p, t).map((x) => <li key={x} className="mono">{x}</li>)}</ul>
    </div>
  );
}
