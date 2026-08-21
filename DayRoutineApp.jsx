// DayRoutineApp.jsx
// «Режим дня» — планировщик с таймерами для ребёнка (см. PRD.md)
// Без сборки: подключается в index.html через Babel standalone.

const { useState, useEffect, useRef, useCallback, useMemo } = React;

// ---------- Константы ----------

const ICONS = [
  '📚', '✏️', '🎒', '🎨', '🎵', '⚽', '🚴', '🎮',
  '🍽️', '🚿', '🧹', '📖', '🧩', '🐶', '🌳', '🛏️',
];

const STORAGE_TASKS_KEY = 'tasks-v1';

const DEFAULT_TASKS = [
  { id: 't1', name: 'Школа', icon: '🎒', start: '08:00', duration: 0 },
  { id: 't2', name: 'Обед', icon: '🍽️', start: '13:30', duration: 30 },
  { id: 't3', name: 'Уроки', icon: '📚', start: '14:30', duration: 90 },
  { id: 't4', name: 'Кружок', icon: '🎨', start: '16:30', duration: 60 },
  { id: 't5', name: 'Прогулка', icon: '⚽', start: '18:00', duration: 60 },
  { id: 't6', name: 'Свободное время', icon: '🎮', start: '19:30', duration: 60 },
  { id: 't7', name: 'Отбой', icon: '🛏️', start: '21:30', duration: 0 },
];

// ---------- Утилиты ----------

function pad2(n) {
  return String(n).padStart(2, '0');
}

function todayKey(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function completionStorageKey(d = new Date()) {
  return `completion-${todayKey(d)}`;
}

function parseHHMM(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function minutesNow(d = new Date()) {
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
}

function formatClock(d) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function formatDateHuman(d) {
  const days = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  return `${days[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]}`;
}

function formatMMSS(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${pad2(m)}:${pad2(sec)}`;
}

function readStorage(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    // хранилище недоступно (приватный режим и т.п.) — молча игнорируем
  }
}

function uid() {
  return 'id-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Короткий звуковой сигнал через Web Audio API — без внешних файлов.
function playBeep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const now = ctx.currentTime;
    [0, 0.22, 0.44].forEach((offset, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = i === 2 ? 990 : 660;
      gain.gain.setValueAtTime(0, now + offset);
      gain.gain.linearRampToValueAtTime(0.25, now + offset + 0.02);
      gain.gain.linearRampToValueAtTime(0, now + offset + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.2);
    });
    setTimeout(() => ctx.close(), 900);
  } catch (e) {
    // звук недоступен — не критично
  }
}

// ---------- Вычисление состояния дела ----------
// 'upcoming' | 'current' | 'past' | 'done'
function getTaskState(task, done, nowMin) {
  if (done) return 'done';
  const start = parseHHMM(task.start);
  const effDuration = task.duration > 0 ? task.duration : 1; // метки — «окно» в 1 минуту
  const end = start + effDuration;
  if (nowMin < start) return 'upcoming';
  if (nowMin >= start && nowMin < end) return 'current';
  return 'past';
}

// ---------- Кольцевой таймер ----------

function TimerRing({ fraction, size = 220, children }) {
  const stroke = 14;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - fraction);
  return (
    <div className="timer-ring-wrap" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          className="ring-track"
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          fill="none"
        />
        <circle
          className="ring-progress"
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          fill="none"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div className="timer-ring-content">{children}</div>
    </div>
  );
}

// ---------- Форма добавления/редактирования дела ----------

function TaskForm({ initial, onSave, onCancel, onDelete }) {
  const [name, setName] = useState(initial ? initial.name : '');
  const [icon, setIcon] = useState(initial ? initial.icon : ICONS[0]);
  const [start, setStart] = useState(initial ? initial.start : '08:00');
  const [duration, setDuration] = useState(initial ? String(initial.duration) : '0');
  const [error, setError] = useState('');

  function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim()) {
      setError('Введите название дела');
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(start)) {
      setError('Укажите время начала');
      return;
    }
    const dur = Math.max(0, parseInt(duration, 10) || 0);
    onSave({
      id: initial ? initial.id : uid(),
      name: name.trim(),
      icon,
      start,
      duration: dur,
    });
  }

  return (
    <form className="task-form" onSubmit={handleSubmit}>
      <h3 className="task-form-title">{initial ? 'Редактировать дело' : 'Новое дело'}</h3>

      <label className="field">
        <span>Название</span>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Например, Уроки"
          maxLength={40}
        />
      </label>

      <div className="field">
        <span>Иконка</span>
        <div className="icon-grid">
          {ICONS.map((ic) => (
            <button
              type="button"
              key={ic}
              className={'icon-btn' + (ic === icon ? ' icon-btn--active' : '')}
              onClick={() => setIcon(ic)}
              aria-label={`Иконка ${ic}`}
            >
              {ic}
            </button>
          ))}
        </div>
      </div>

      <div className="field-row">
        <label className="field">
          <span>Начало</span>
          <input
            type="time"
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>

        <label className="field">
          <span>Длительность, мин</span>
          <input
            type="number"
            min="0"
            step="5"
            value={duration}
            onChange={(e) => setDuration(e.target.value)}
            placeholder="0 = без таймера"
          />
        </label>
      </div>
      <p className="field-hint">0 минут — дело-метка без таймера (только галочка).</p>

      {error && <p className="form-error">{error}</p>}

      <div className="task-form-actions">
        {initial && (
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => onDelete(initial.id)}
          >
            Удалить
          </button>
        )}
        <div className="task-form-actions-right">
          <button type="button" className="btn btn-ghost" onClick={onCancel}>
            Отмена
          </button>
          <button type="submit" className="btn btn-primary">
            Сохранить
          </button>
        </div>
      </div>
    </form>
  );
}

// ---------- Модалка таймера ----------

function TimerModal({ task, timer, onStart, onPause, onResume, onReset, onStop, onClose }) {
  const totalSeconds = task.duration * 60;
  const remaining = timer ? timer.remainingSeconds : totalSeconds;
  const fraction = totalSeconds > 0 ? 1 - remaining / totalSeconds : 0;
  const running = !!(timer && timer.running);
  const started = !!timer;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal timer-modal" onClick={(e) => e.stopPropagation()}>
        <button className="modal-close" onClick={onClose} aria-label="Закрыть">✕</button>
        <div className="timer-modal-header">
          <span className="timer-modal-icon">{task.icon}</span>
          <span className="timer-modal-name">{task.name}</span>
        </div>

        <TimerRing fraction={Math.min(1, Math.max(0, fraction))}>
          <span className="timer-time">{formatMMSS(remaining)}</span>
          <span className="timer-total">из {formatMMSS(totalSeconds)}</span>
        </TimerRing>

        <div className="timer-controls">
          {!started && (
            <button className="btn btn-primary btn-lg" onClick={onStart}>
              ▶ Начать таймер
            </button>
          )}
          {started && running && (
            <button className="btn btn-primary btn-lg" onClick={onPause}>
              ⏸ Пауза
            </button>
          )}
          {started && !running && remaining > 0 && (
            <button className="btn btn-primary btn-lg" onClick={onResume}>
              ▶ Продолжить
            </button>
          )}
          {started && (
            <div className="timer-controls-row">
              <button className="btn btn-ghost" onClick={onReset}>↺ Сброс</button>
              <button className="btn btn-danger" onClick={onStop}>⏹ Стоп</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- Строка дела на шкале ----------

function TaskRow({ task, state, done, onToggleDone, onOpenTimer, onEdit }) {
  const endMin = parseHHMM(task.start) + task.duration;
  const endLabel = task.duration > 0
    ? `${task.start}–${pad2(Math.floor(endMin / 60) % 24)}:${pad2(endMin % 60)}`
    : task.start;

  return (
    <li className={`task-row task-row--${state}`}>
      <div className="task-row-rail">
        <span className="task-row-dot" />
      </div>

      <div className="task-row-body">
        <button
          className="task-row-main"
          onClick={() => onEdit(task)}
          title="Редактировать дело"
        >
          <span className="task-row-icon">{task.icon}</span>
          <span className="task-row-text">
            <span className="task-row-name">{task.name}</span>
            <span className="task-row-time">{endLabel}</span>
          </span>
        </button>

        <div className="task-row-actions">
          {task.duration > 0 && !done && (
            <button className="btn btn-ring" onClick={() => onOpenTimer(task)} title="Таймер">
              ⏱
            </button>
          )}
          <button
            className={'check-btn' + (done ? ' check-btn--done' : '')}
            onClick={() => onToggleDone(task.id)}
            aria-pressed={done}
            title={done ? 'Снять отметку' : 'Отметить выполненным'}
          >
            {done ? '✓' : ''}
          </button>
        </div>
      </div>
    </li>
  );
}

// ---------- Прогресс дня ----------

function ProgressBar({ done, total }) {
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div className="progress-block">
      <div className="progress-segments">
        {Array.from({ length: total }).map((_, i) => (
          <span key={i} className={'progress-seg' + (i < done ? ' progress-seg--done' : '')} />
        ))}
      </div>
      <div className="progress-label">
        <span>{done} / {total} дел</span>
        <span>{pct}%</span>
      </div>
    </div>
  );
}

// ---------- Главный компонент ----------

function DayRoutineApp() {
  const [tasks, setTasks] = useState(() => readStorage(STORAGE_TASKS_KEY, DEFAULT_TASKS));
  const [now, setNow] = useState(new Date());
  const [dayKey, setDayKey] = useState(todayKey());
  const [completion, setCompletion] = useState(() => readStorage(completionStorageKey(), {}));

  const [activeTimerTaskId, setActiveTimerTaskId] = useState(null);
  const [timer, setTimer] = useState(null); // { remainingSeconds, running }
  const [openTimerTaskId, setOpenTimerTaskId] = useState(null);

  const [editingTask, setEditingTask] = useState(null); // task | 'new' | null
  const reducedMotion = useMemo(() => prefersReducedMotion(), []);

  const tickRef = useRef(null);

  // Живые часы, раз в секунду
  useEffect(() => {
    const id = setInterval(() => {
      const d = new Date();
      setNow(d);
      const k = todayKey(d);
      setDayKey((prev) => {
        if (prev !== k) {
          // Наступил новый день — новая карта отметок
          setCompletion(readStorage(completionStorageKey(d), {}));
          return k;
        }
        return prev;
      });
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Сохранение дел
  useEffect(() => {
    writeStorage(STORAGE_TASKS_KEY, tasks);
  }, [tasks]);

  // Сохранение отметок текущего дня
  useEffect(() => {
    writeStorage(completionStorageKey(new Date(dayKey)), completion);
  }, [completion, dayKey]);

  // Тик таймера
  useEffect(() => {
    if (timer && timer.running) {
      tickRef.current = setInterval(() => {
        setTimer((t) => {
          if (!t) return t;
          const next = t.remainingSeconds - 1;
          if (next <= 0) {
            return { ...t, remainingSeconds: 0, running: false };
          }
          return { ...t, remainingSeconds: next };
        });
      }, 1000);
      return () => clearInterval(tickRef.current);
    }
  }, [timer && timer.running]);

  // Завершение таймера — звук + автоотметка
  useEffect(() => {
    if (timer && timer.remainingSeconds === 0 && !timer.running && activeTimerTaskId) {
      playBeep();
      setCompletion((c) => ({ ...c, [activeTimerTaskId]: true }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timer && timer.remainingSeconds, timer && timer.running]);

  const sortedTasks = useMemo(
    () => [...tasks].sort((a, b) => parseHHMM(a.start) - parseHHMM(b.start)),
    [tasks]
  );

  const nowMin = minutesNow(now);
  const doneCount = sortedTasks.filter((t) => completion[t.id]).length;

  function handleToggleDone(taskId) {
    setCompletion((c) => ({ ...c, [taskId]: !c[taskId] }));
    if (activeTimerTaskId === taskId) {
      setTimer(null);
      setActiveTimerTaskId(null);
    }
  }

  function openTimerFor(task) {
    // Только один активный таймер одновременно: переключение на другое дело сбрасывает предыдущий.
    if (activeTimerTaskId !== task.id) {
      setTimer(null);
      setActiveTimerTaskId(task.id);
    }
    setOpenTimerTaskId(task.id);
  }

  function startTimer(task) {
    setTimer({ remainingSeconds: task.duration * 60, running: true });
  }
  function pauseTimer() {
    setTimer((t) => (t ? { ...t, running: false } : t));
  }
  function resumeTimer() {
    setTimer((t) => (t ? { ...t, running: true } : t));
  }
  function resetTimer(task) {
    setTimer({ remainingSeconds: task.duration * 60, running: false });
  }
  function stopTimer() {
    setTimer(null);
    setActiveTimerTaskId(null);
    setOpenTimerTaskId(null);
  }

  function handleSaveTask(task) {
    setTasks((list) => {
      const exists = list.some((t) => t.id === task.id);
      if (exists) return list.map((t) => (t.id === task.id ? task : t));
      return [...list, task];
    });
    setEditingTask(null);
  }

  function handleDeleteTask(taskId) {
    setTasks((list) => list.filter((t) => t.id !== taskId));
    setCompletion((c) => {
      const { [taskId]: _, ...rest } = c;
      return rest;
    });
    if (activeTimerTaskId === taskId) {
      setTimer(null);
      setActiveTimerTaskId(null);
      setOpenTimerTaskId(null);
    }
    setEditingTask(null);
  }

  const openTimerTask = openTimerTaskId ? tasks.find((t) => t.id === openTimerTaskId) : null;

  return (
    <div className={'app' + (reducedMotion ? ' app--reduced-motion' : '')}>
      <header className="app-header">
        <div>
          <p className="app-title">Режим дня</p>
          <p className="app-date">{formatDateHuman(now)}</p>
        </div>
        <div className="app-clock">{formatClock(now)}</div>
      </header>

      <ProgressBar done={doneCount} total={sortedTasks.length} />

      <ul className="timeline">
        {sortedTasks.length === 0 && (
          <li className="timeline-empty">Пока нет ни одного дела — добавьте первое.</li>
        )}
        {sortedTasks.map((task) => (
          <TaskRow
            key={task.id}
            task={task}
            state={getTaskState(task, !!completion[task.id], nowMin)}
            done={!!completion[task.id]}
            onToggleDone={handleToggleDone}
            onOpenTimer={openTimerFor}
            onEdit={setEditingTask}
          />
        ))}
      </ul>

      <button className="fab" onClick={() => setEditingTask('new')} aria-label="Добавить дело">
        +
      </button>

      {editingTask && (
        <div className="modal-backdrop" onClick={() => setEditingTask(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <button className="modal-close" onClick={() => setEditingTask(null)} aria-label="Закрыть">✕</button>
            <TaskForm
              initial={editingTask === 'new' ? null : editingTask}
              onSave={handleSaveTask}
              onCancel={() => setEditingTask(null)}
              onDelete={handleDeleteTask}
            />
          </div>
        </div>
      )}

      {openTimerTask && (
        <TimerModal
          task={openTimerTask}
          timer={activeTimerTaskId === openTimerTask.id ? timer : null}
          onStart={() => startTimer(openTimerTask)}
          onPause={pauseTimer}
          onResume={resumeTimer}
          onReset={() => resetTimer(openTimerTask)}
          onStop={stopTimer}
          onClose={() => setOpenTimerTaskId(null)}
        />
      )}
    </div>
  );
}
