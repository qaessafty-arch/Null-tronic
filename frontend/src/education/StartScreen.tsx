import { useMemo } from 'react';
import { createProject } from '../project-model/factory';
import { dispatchCommand } from '../input-system/input';
import { emptyBounds, primitiveBounds } from '../drawing/primitives';
import { scenePrimitives } from '../drawing/scene';
import { primitivesToSvgElements } from '../export/svg';
import { loadProject } from '../history/history';
import { Icon } from '../components/Icon';
import { store } from '../state/store';
import type { ProjectType } from '../project-model/types';
import { CHALLENGES } from './challenges';
import { openChallenge } from './ChallengeViews';
import { EXAMPLES, type ExampleDef } from './examples';
import { LESSONS } from './lessons/lessons';
import { openExample } from './open-example';
import { quizPassed, resetProgress, useProgress } from './progress';

const thumbs = new Map<string, string>();
/** The example's own drawing, as SVG markup in the current text colour. */
function thumbnail(ex: ExampleDef): string {
  let s = thumbs.get(ex.id);
  if (!s) {
    const prims = scenePrimitives(ex.build(), { labels: false }).flatMap((e) => e.prims).filter((p) => p.k !== 'text');
    const b = primitiveBounds(prims, emptyBounds());
    const pad = 0.06 * Math.max(b.maxX - b.minX, b.maxY - b.minY);
    s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.minX - pad} ${b.minY - pad} ${b.maxX - b.minX + 2 * pad} ${b.maxY - b.minY + 2 * pad}" aria-hidden="true" focusable="false">${primitivesToSvgElements(prims, { monochrome: true, defaultColor: 'currentColor' })}</svg>`;
    thumbs.set(ex.id, s);
  }
  return s;
}

const blank = (type: ProjectType, name: string) => {
  loadProject(createProject(type, name), 'untitled.ntcs.json');
  store.set({ tool: 'select' });
};
const openLesson = (id: string, quiz = false) => store.set({ dialogLesson: id, dialog: quiz ? 'quizzes' : 'lessons' });

/** First screen: start a drawing, carry on learning, or open a worked circuit. */
export function StartScreen() {
  const progress = useProgress();
  const pics = useMemo(() => new Map(EXAMPLES.map((e) => [e.id, thumbnail(e)])), []);
  const lessonsDone = LESSONS.filter((l) => progress.lessons.includes(l.id)).length;
  const quizzesDone = LESSONS.filter((l) => quizPassed(progress, l.id)).length;
  const challengesDone = CHALLENGES.filter((c) => progress.challenges.includes(c.id)).length;
  const started = lessonsDone + Object.keys(progress.quizzes).length + challengesDone > 0;
  const nextLesson = LESSONS.find((l) => !progress.lessons.includes(l.id));
  const nextQuiz = LESSONS.find((l) => progress.lessons.includes(l.id) && !quizPassed(progress, l.id));
  const nextChallenge = CHALLENGES.find((c) => !progress.challenges.includes(c.id));
  return (
    <div className="start" role="region" aria-label="Start">
      <div className="start-in">
        <header className="start-head">
          <h1>Start a project</h1>
          <button className="btn btn-sm" onClick={() => store.set({ start: false })}>Go to the drawing</button>
        </header>
        <div className="start-new">
          <button onClick={() => blank('electronic', 'Untitled circuit')}><Icon name="live" size={20} /><span><b>Electronic circuit</b>Draw a schematic and watch it work</span></button>
          <button onClick={() => blank('control', 'Untitled control system')}><Icon name="layers" size={20} /><span><b>Control system</b>Relays, contactors and PLC wiring</span></button>
          <button onClick={() => blank('installation', 'Untitled installation')}><Icon name="home" size={20} /><span><b>Building installation</b>Floor plan, circuits and cable sizes</span></button>
          <button onClick={() => dispatchCommand('open')}><Icon name="open" size={20} /><span><b>Open a file</b>Continue a saved project</span></button>
        </div>

        <section aria-labelledby="start-learn">
          <h2 id="start-learn">Learn</h2>
          <div className="start-learn">
            {([
              ['Lessons', lessonsDone, LESSONS.length, nextLesson ? { text: nextLesson.title, go: () => openLesson(nextLesson.id) } : null],
              ['Quizzes passed', quizzesDone, LESSONS.length, nextQuiz ? { text: nextQuiz.title, go: () => openLesson(nextQuiz.id, true) } : null],
              ['Challenges solved', challengesDone, CHALLENGES.length, nextChallenge ? { text: nextChallenge.title, go: () => openChallenge(nextChallenge) } : null],
            ] as const).map(([name, done, total, next]) => (
              <div key={name} className="start-track">
                <div className="start-track-head"><b>{name}</b><span className="mono">{done} / {total}</span></div>
                <progress value={done} max={total} aria-label={name} />
                {next ? (
                  <button className="link-btn" onClick={next.go}>Next: {next.text}</button>
                ) : (
                  <span className="muted">{done === total ? 'All done' : 'Finish a lesson, then take its quiz'}</span>
                )}
              </div>
            ))}
          </div>
          <p className="note">
            Progress is saved in this browser only. A quiz counts as passed from 70 % correct.{' '}
            {started && <button className="link-btn" onClick={() => window.confirm('Clear your saved lesson, quiz and challenge progress in this browser?') && resetProgress()}>Clear progress</button>}
          </p>
        </section>

        <section aria-labelledby="start-ex">
          <h2 id="start-ex">Open a working circuit</h2>
          <ul className="start-grid">
            {EXAMPLES.map((e) => (
              <li key={e.id}>
                <button onClick={() => openExample(e)} title={e.summary}>
                  <span className="start-pic" dangerouslySetInnerHTML={{ __html: pics.get(e.id)! }} />
                  <b>{e.title}</b>
                  <span className="muted">{e.topic}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
