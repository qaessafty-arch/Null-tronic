import { useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { store } from '../../state/store';
import { EXAMPLES } from '../examples';
import { openExample } from '../open-example';
import { LESSONS, lessonsForExample } from './lessons';
import { LessonPlayer } from './LessonPlayer';
import { QuizPanel } from '../quizzes/QuizPanel';
import { makeQuiz } from '../quizzes/quizzes';
import type { Lesson } from './lessons';

type Tab = 'lesson' | 'quiz';

/** Lesson / Quiz switch shared by both views. */
function LessonOrQuiz({ lesson, tab, setTab, keyPrefix }: { lesson: Lesson; tab: Tab; setTab: (t: Tab) => void; keyPrefix: string }) {
  const n = makeQuiz(lesson.id, 1).length;
  return (
    <>
      <div className="seg lesson-pick" role="group" aria-label="Lesson or quiz">
        <button className={tab === 'lesson' ? 'on' : ''} aria-pressed={tab === 'lesson'} onClick={() => setTab('lesson')}>Animated lesson</button>
        <button className={tab === 'quiz' ? 'on' : ''} aria-pressed={tab === 'quiz'} onClick={() => setTab('quiz')}>Quiz ({n} questions)</button>
      </div>
      {tab === 'lesson' ? <LessonPlayer key={`${keyPrefix}:${lesson.id}`} lesson={lesson} /> : <QuizPanel key={`${keyPrefix}:${lesson.id}`} lessonId={lesson.id} />}
    </>
  );
}

/** The animated lesson(s) for one example, shown in the Examples & tutorials dialog. */
export function ExampleLessons({ exampleId }: { exampleId: string }) {
  const list = lessonsForExample(exampleId);
  const [sel, setSel] = useState(0);
  const [tab, setTab] = useState<Tab>('lesson');
  const lesson = list[Math.min(sel, list.length - 1)];
  if (!lesson) return null;
  return (
    <section aria-label="Animated lesson">
      <h4>Lesson and quiz — {lesson.title}</h4>
      {list.length > 1 && (
        <div className="seg lesson-pick" role="group" aria-label="Lessons for this example">
          {list.map((l, i) => (
            <button key={l.id} className={l === lesson ? 'on' : ''} aria-pressed={l === lesson} onClick={() => setSel(i)}>
              {l.title.split(':')[0]}
            </button>
          ))}
        </div>
      )}
      <LessonOrQuiz lesson={lesson} tab={tab} setTab={setTab} keyPrefix={exampleId} />
    </section>
  );
}

/** Help ▸ Animated lessons: every lesson by subject, with a link to its worked example. */
export function LessonsDialog({ initialTab = 'lesson' }: { initialTab?: Tab }) {
  const [sel, setSel] = useState(() => LESSONS.find((l) => l.id === store.get().dialogLesson)?.id ?? LESSONS[0].id);
  const [tab, setTab] = useState<Tab>(initialTab);
  const lesson = LESSONS.find((l) => l.id === sel)!;
  const example = EXAMPLES.find((e) => e.id === lesson.examples[0]);
  return (
    <Dialog
      title="Animated lessons and quizzes"
      wide
      footer={
        <>
          <button className="btn" onClick={() => store.set({ dialog: null })}>Close</button>
          {example && <button className="btn btn-primary" onClick={() => openExample(example)}>Open example: {example.title}</button>}
        </>
      }
    >
      <div className="lessons-layout">
        <select className="list-picker" aria-label="Lesson" value={sel} onChange={(e) => setSel(e.target.value)}>
          {LESSONS.map((l) => <option key={l.id} value={l.id}>{l.topic} — {l.title}</option>)}
        </select>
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
          <LessonOrQuiz lesson={lesson} tab={tab} setTab={setTab} keyPrefix="all" />
          <p className="note">Values are computed from the same formulas and constants as the simulator and the installation engine; switching times are slowed down so they can be followed, and the moving dots speed up with current but are not to scale. Open the example to simulate the full circuit.</p>
        </div>
      </div>
    </Dialog>
  );
}
