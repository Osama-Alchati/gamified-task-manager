'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { checklistStats, toggleChecklistLine } from '@/lib/markdown';
import {
  PRIORITIES,
  TASK_ICON,
  TASK_TYPES,
  bounty,
  isLevelDone,
  levelStatus,
  type Level,
  type Priority,
  type Task,
  type TaskType,
} from '@/lib/questline/engine';
import MarkdownNote from './MarkdownNote';

interface Props {
  level: Level | null;
  levels: Level[];
  builder: boolean;
  onClose: () => void;
  onToggle: (levelId: string, taskId: string, checkbox: HTMLInputElement) => void;
  onAddTask: (levelId: string, title: string, type: TaskType, p: Priority) => void;
  onUpdateTask: (levelId: string, taskId: string, patch: Partial<Task>) => void;
  onRemoveTask: (levelId: string, taskId: string) => void;
  onUpdateLevel: (levelId: string, patch: Partial<Pick<Level, 'title' | 'icon' | 'xp' | 'boss'>>) => void;
  onToggleDep: (levelId: string, depId: string) => void;
}

const dueText = (d: string) => {
  if (!d) return '';
  const days = Math.round(
    (new Date(d + 'T00:00').getTime() - new Date(new Date().toDateString()).getTime()) / 864e5,
  );
  return days < 0 ? 'Overdue' : days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : 'Due ' + d;
};

const STATUS_LABEL = { done: 'Completed', active: 'Active', locked: 'Locked' } as const;

function TaskDetails({
  levelId,
  task,
  onUpdateTask,
}: {
  levelId: string;
  task: Task;
  onUpdateTask: (levelId: string, taskId: string, patch: Partial<Task>) => void;
}) {
  const [mode, setMode] = useState<'edit' | 'preview'>(() => (task.note.trim() ? 'preview' : 'edit'));
  const [lastSyncedNote, setLastSyncedNote] = useState(task.note);
  const [noteDraft, setNoteDraft] = useState(task.note);

  if (task.note !== lastSyncedNote) {
    setLastSyncedNote(task.note);
    if (noteDraft === lastSyncedNote) {
      setNoteDraft(task.note);
    }
  }

  const timerRef = useRef<number>(0);
  const latestRef = useRef({ noteDraft, serverNote: task.note, levelId, taskId: task.id, onUpdateTask });
  useEffect(() => {
    latestRef.current = { noteDraft, serverNote: task.note, levelId, taskId: task.id, onUpdateTask };
  });

  const flushNote = (nextValue: string) => {
    window.clearTimeout(timerRef.current);
    timerRef.current = 0;
    if (nextValue !== latestRef.current.serverNote) {
      onUpdateTask(levelId, task.id, { note: nextValue });
    }
  };

  useEffect(() => {
    return () => {
      window.clearTimeout(timerRef.current);
      const cur = latestRef.current;
      if (cur.noteDraft !== cur.serverNote) {
        cur.onUpdateTask(cur.levelId, cur.taskId, { note: cur.noteDraft });
      }
    };
  }, []);

  const handleNoteChange = (nextValue: string) => {
    setNoteDraft(nextValue);
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = 0;
      if (nextValue !== latestRef.current.serverNote) {
        latestRef.current.onUpdateTask(levelId, task.id, { note: nextValue });
      }
    }, 350);
  };

  const handleToggleChecklist = (lineIndex: number) => {
    const nextNote = toggleChecklistLine(noteDraft, lineIndex);
    if (nextNote === noteDraft) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = 0;
    setNoteDraft(nextNote);
    onUpdateTask(levelId, task.id, { note: nextNote });
  };

  const stats = checklistStats(noteDraft);

  return (
    <div className="det">
      <div className="ql-note-bar">
        <div className="ql-note-tabs" role="tablist" aria-label="Task note mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'preview'}
            className={`mini${mode === 'preview' ? ' on' : ''}`}
            onClick={() => {
              flushNote(noteDraft);
              setMode('preview');
            }}
          >
            Preview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'edit'}
            className={`mini${mode === 'edit' ? ' on' : ''}`}
            onClick={() => setMode('edit')}
          >
            Edit
          </button>
        </div>
        {stats.total > 0 && (
          <span className="ql-chk-badge" title="Sub-checklist progress">
            ☑ {stats.done}/{stats.total}
          </span>
        )}
      </div>

      {mode === 'edit' ? (
        <textarea
          value={noteDraft}
          placeholder="Notes, [links](https://...), - [ ] sub-checklist (Markdown)"
          onChange={(e) => handleNoteChange(e.target.value)}
          onBlur={() => flushNote(noteDraft)}
        />
      ) : (
        <MarkdownNote note={noteDraft} onToggleChecklist={handleToggleChecklist} />
      )}

      <div>
        <label>
          Due{' '}
          <input
            type="date"
            value={task.due}
            onChange={(e) => onUpdateTask(levelId, task.id, { due: e.target.value })}
          />
        </label>
        <label>
          Est (min){' '}
          <input
            type="number"
            min={0}
            step={1}
            style={{ width: 70 }}
            value={task.est ?? ''}
            onChange={(e) => {
              const raw = e.target.value.trim();
              if (raw === '') {
                if (task.est !== null) {
                  onUpdateTask(levelId, task.id, { est: null });
                }
                return;
              }
              const parsed = Number(raw);
              if (!Number.isFinite(parsed)) return;
              const nextEst = Math.max(0, Math.round(parsed));
              if (nextEst !== task.est) {
                onUpdateTask(levelId, task.id, { est: nextEst });
              }
            }}
          />
        </label>
      </div>
    </div>
  );
}

export default function Drawer({
  level,
  levels,
  builder,
  onClose,
  onToggle,
  onAddTask,
  onUpdateTask,
  onRemoveTask,
  onUpdateLevel,
  onToggleDep,
}: Props) {
  const [title, setTitle] = useState('');
  const [type, setType] = useState<TaskType>('code');
  const [prio, setPrio] = useState<Priority>('Medium');
  const titleRef = useRef<HTMLInputElement>(null);

  if (!level) return <aside className="drawer" aria-label="Level tasks" aria-hidden="true" inert />;

  const status = levelStatus(level, levels);
  const done = level.tasks.filter((t) => t.done).length;
  const pct = level.tasks.length ? (done / level.tasks.length) * 100 : 0;
  const blockers = level.deps
    .map((id) => levels.find((l) => l.id === id))
    .filter((l): l is Level => !!l && !isLevelDone(l));

  const submit = () => {
    const trimmed = title.trim();
    if (!trimmed) return;
    onAddTask(level.id, trimmed, type, prio);
    setTitle('');
    titleRef.current?.focus();
  };

  return (
    <aside className="drawer open" aria-label="Level tasks">
      <button className="cl" onClick={onClose}>
        Close
      </button>
      <h2>
        {level.icon} {level.title}
      </h2>
      <div className="sub">
        {STATUS_LABEL[status]} &middot; {bounty(level)} XP bounty
      </div>
      <div className="pg">
        <i style={{ width: pct + '%' }} />
      </div>

      {builder && (
        <div className="edit" key={level.id}>
          <input
            key={`${level.id}-title-${level.title}`}
            defaultValue={level.title}
            aria-label="Level title"
            onBlur={(e) => {
              const trimmed = e.target.value.trim();
              if (!trimmed) {
                e.target.value = level.title;
                return;
              }
              e.target.value = trimmed;
              if (trimmed !== level.title) {
                onUpdateLevel(level.id, { title: trimmed });
              }
            }}
          />
          <input
            key={`${level.id}-icon-${level.icon}`}
            defaultValue={level.icon}
            style={{ width: 50 }}
            aria-label="Icon"
            onBlur={(e) => {
              const trimmed = e.target.value.trim();
              if (!trimmed) {
                e.target.value = level.icon;
                return;
              }
              let nextIcon: string;
              if (typeof Intl !== 'undefined' && Intl.Segmenter) {
                const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
                const first = seg.segment(trimmed)[Symbol.iterator]().next().value;
                nextIcon = (first?.segment ?? trimmed).trim();
              } else {
                nextIcon = trimmed.slice(0, 2).trim();
              }
              if (!nextIcon) {
                e.target.value = level.icon;
                return;
              }
              e.target.value = nextIcon;
              if (nextIcon !== level.icon) {
                onUpdateLevel(level.id, { icon: nextIcon });
              }
            }}
          />
          <input
            key={`${level.id}-xp-${level.xp ?? 'default'}-${bounty(level)}`}
            type="number"
            min={0}
            step={1}
            defaultValue={bounty(level)}
            style={{ width: 72 }}
            aria-label="XP bounty"
            onBlur={(e) => {
              const raw = e.target.value.trim();
              if (raw === '') {
                if (level.xp !== null) {
                  onUpdateLevel(level.id, { xp: null });
                } else {
                  e.target.value = String(bounty(level));
                }
                return;
              }
              const parsed = Number(raw);
              if (!Number.isFinite(parsed)) {
                e.target.value = String(bounty(level));
                return;
              }
              const nextXp = Math.max(0, Math.round(parsed));
              if (nextXp === bounty(level)) {
                e.target.value = String(bounty(level));
                return;
              }
              e.target.value = String(nextXp);
              onUpdateLevel(level.id, { xp: nextXp });
            }}
          />
          <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <input
              type="checkbox"
              checked={level.boss}
              onChange={() => onUpdateLevel(level.id, { boss: !level.boss })}
            />
            Boss level
          </label>
        </div>
      )}

      {builder && (
        <div className="edit" style={{ flexWrap: 'wrap' }}>
          <span style={{ fontSize: '.8rem', fontWeight: 700, width: '100%' }}>Prerequisites:</span>
          {levels
            .filter((o) => o.id !== level.id)
            .map((o) => (
              <label key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: '.85rem' }}>
                <input
                  type="checkbox"
                  checked={level.deps.includes(o.id)}
                  onChange={() => onToggleDep(level.id, o.id)}
                />
                {o.icon} {o.title}
              </label>
            ))}
        </div>
      )}

      {status === 'locked' && (
        <p>
          Finish these levels first: <b>{blockers.map((b) => b.title).join(', ')}</b>
        </p>
      )}

      {level.tasks.map((t) => {
        const stats = checklistStats(t.note);
        const checkMeta = stats.total > 0 ? `☑ ${stats.done}/${stats.total}` : '';
        const meta = [dueText(t.due), t.est ? t.est + 'm' : '', checkMeta].filter(Boolean).join(' · ');
        return (
          <div key={t.id} className={'task' + (t.done ? ' done' : '')}>
            <div className="row">
              <input
                type="checkbox"
                checked={t.done}
                disabled={status === 'locked'}
                aria-label="Complete task"
                onChange={(e: ChangeEvent<HTMLInputElement>) => onToggle(level.id, t.id, e.target)}
              />
              {builder ? (
                <>
                  <input
                    key={`${t.id}-title-${t.t}`}
                    className="tt"
                    defaultValue={t.t}
                    aria-label="Task title"
                    onBlur={(e) => {
                      const trimmed = e.target.value.trim();
                      if (!trimmed) {
                        e.target.value = t.t;
                        return;
                      }
                      e.target.value = trimmed;
                      if (trimmed !== t.t) {
                        onUpdateTask(level.id, t.id, { t: trimmed });
                      }
                    }}
                    style={{ flex: 1, minWidth: 0 }}
                  />
                  <select
                    value={t.type}
                    aria-label="Task type"
                    onChange={(e) => onUpdateTask(level.id, t.id, { type: e.target.value as TaskType })}
                    style={{ width: 80 }}
                  >
                    {TASK_TYPES.map((k) => (
                      <option key={k} value={k}>
                        {TASK_ICON[k]} {k}
                      </option>
                    ))}
                  </select>
                  <select
                    value={t.p}
                    aria-label="Priority"
                    onChange={(e) => onUpdateTask(level.id, t.id, { p: e.target.value as Priority })}
                    style={{ width: 80 }}
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                  <button
                    className="mini"
                    aria-label="Delete task"
                    onClick={() => onRemoveTask(level.id, t.id)}
                    style={{ color: 'var(--coral)' }}
                  >
                    ✕
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="tt"
                    aria-expanded={t.open}
                    onClick={() => onUpdateTask(level.id, t.id, { open: !t.open })}
                  >
                    {TASK_ICON[t.type]} {t.t}
                  </button>
                  <em className={`chip ${t.p}`}>{t.p}</em>
                </>
              )}
              <button
                className="mini"
                aria-expanded={t.open}
                aria-label="Task details"
                onClick={() => onUpdateTask(level.id, t.id, { open: !t.open })}
              >
                {t.open ? '▾' : '▸'}
              </button>
            </div>
            {meta && <div className="meta">{meta}</div>}
            {t.open && <TaskDetails levelId={level.id} task={t} onUpdateTask={onUpdateTask} />}
          </div>
        );
      })}

      {status !== 'locked' && (
        <div className="add">
          <input
            ref={titleRef}
            placeholder="New task"
            maxLength={80}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value as TaskType)}>
            {TASK_TYPES.map((k) => (
              <option key={k} value={k}>
                {TASK_ICON[k]} {k}
              </option>
            ))}
          </select>
          <select aria-label="Priority" value={prio} onChange={(e) => setPrio(e.target.value as Priority)}>
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <button onClick={submit}>Add</button>
        </div>
      )}
    </aside>
  );
}
