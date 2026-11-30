import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { store } from '../../state/store';
import { EXAMPLES } from '../examples';
import { openExample } from '../open-example';
import { LESSONS, lessonsForExample } from './lessons';
import { LessonPlayer } from './LessonPlayer';

/** The animated lesson(s) for one example, shown in the Examples & tutorials dialog. */
export function ExampleLessons({ exampleId }: { exampleId: string }) {
  const list = lessonsForExample(exampleId);
  const [sel, setSel] = useState(0);
  const lesson = list[Math.min(sel, list.length - 1)];
  if (!lesson) return null;
  return (
    <section aria-label="Animated lesson">
      <h4>Animated lesson — {lesson.title}</h4>
      {list.length > 1 && (
        <div className="seg lesson-pick" role="group" aria-label="Lessons for this example">
          {list.map((l, i) => (
            <button key={l.id} className={l === lesson ? 'on' : ''} aria-pressed={l === lesson} onClick={() => setSel(i)}>
              {l.title.split(':')[0]}
            </button>
          ))}
        </div>
      )}
      <LessonPlayer key={`${exampleId}:${lesson.id}`} lesson={lesson} />
    </section>
  );
}

/** Help ▸ Animated lessons: every lesson by subject, with a link to its worked example. */
export function LessonsDialog() {
  const [sel, setSel] = useState(LESSONS[0].id);
  const lesson = LESSONS.find((l) => l.id === sel)!;
  const example = EXAMPLES.find((e) => e.id === lesson.examples[0]);
  return (
    <Dialog
      title="Animated lessons"
      wide
      footer={
        <>
          <button className="btn" onClick={() => store.set({ dialog: null })}>Close</button>
          {example && <button className="btn btn-primary" onClick={() => openExample(example)}>Open example: {example.title}</button>}
        </>
      }
    >
      <div className="lessons-layout">
        <ul className="ex-list">
          {LESSONS.map((l) => (
            <li key={l.id} className={l.id === sel ? 'on' : ''}>
              <button aria-current={l.id === sel} onClick={() => setSel(l.id)}>
                <b>{l.title}</b>
                <span className="muted">{l.topic}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="ex-detail">
          <h3>{lesson.title}</h3>
          <LessonPlayer key={lesson.id} lesson={lesson} />
          <p className="note">Values are computed from the same formulas and constants as the simulator and the installation engine; switching times are slowed down so they can be followed, and the moving dots speed up with current but are not to scale. Open the example to simulate the full circuit.</p>
        </div>
      </div>
    </Dialog>
  );
}
