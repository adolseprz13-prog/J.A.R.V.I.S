import React, { useMemo, useState } from 'react';
import {
  Compass,
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Users,
  FolderPlus,
  Bell,
  Sparkles,
  Calendar,
} from 'lucide-react';

function addDays(dateStr, days) {
  const base = dateStr ? new Date(`${dateStr}T12:00:00`) : new Date();
  base.setDate(base.getDate() + days);
  return base.toISOString().slice(0, 10);
}

function diffDays(dateStr) {
  if (!dateStr) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${dateStr}T00:00:00`);
  return Math.round((target - today) / 86400000);
}

function buildGoogleCalendarUrl({ title, description = '', dateStr }) {
  const d = (dateStr || new Date().toISOString().slice(0, 10)).replace(/-/g, '');
  const nextD = addDays(dateStr || new Date().toISOString().slice(0, 10), 1).replace(/-/g, '');
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    details: description || 'Planificado desde J.A.R.V.I.S.',
    dates: `${d}/${nextD}`,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export default function PlannerPanel({ projects, tasks, googleStatus, onRefresh, onOpenProjects }) {
  const [calendarFeedback, setCalendarFeedback] = useState('');
  const [quickDates, setQuickDates] = useState({});
  const [quickResources, setQuickResources] = useState({});
  const [assignProjSelection, setAssignProjSelection] = useState({});

  const todayStr = new Date().toISOString().slice(0, 10);

  // KPI calculations
  const activeProjects = useMemo(() => projects.filter((p) => p.status !== 'completado'), [projects]);
  const avgProgress = useMemo(() => {
    if (projects.length === 0) return 0;
    return Math.round(projects.reduce((acc, p) => acc + (Number(p.progress) || 0), 0) / projects.length);
  }, [projects]);

  const unassignedTasks = useMemo(
    () => tasks.filter((t) => !t.projectId && t.status !== 'completada'),
    [tasks]
  );

  // Build proactive alerts & J.A.R.V.I.S. follow-up questions
  const alerts = useMemo(() => {
    const items = [];

    for (const p of activeProjects) {
      const days = diffDays(p.deadline);
      if (days !== null && days < 0) {
        items.push({
          id: `proj-overdue-${p.id}`,
          severity: 'high',
          kind: 'project',
          item: p,
          question: `El proyecto "${p.name}" venció hace ${Math.abs(days)} día(s) (${p.deadline}) y va en ${p.progress}%. ¿Lo marcamos completado o reprogramamos su fecha?`,
        });
      } else if (days !== null && days <= 3) {
        items.push({
          id: `proj-soon-${p.id}`,
          severity: 'medium',
          kind: 'project',
          item: p,
          question: `"${p.name}" vence ${days === 0 ? 'HOY' : `en ${days} día(s)`} (${p.deadline}) — avance actual: ${p.progress}%. ¿Agendamos bloque de trabajo en Calendar?`,
        });
      } else if (!p.deadline) {
        items.push({
          id: `proj-nodate-${p.id}`,
          severity: 'info',
          kind: 'project_nodate',
          item: p,
          question: `"${p.name}" aún no tiene fecha meta ni cronograma definido. ¿Qué fecha límite le asignamos?`,
        });
      }
    }

    for (const t of tasks.filter((x) => x.status !== 'completada')) {
      const days = diffDays(t.dueDate);
      if (days !== null && days <= 2) {
        items.push({
          id: `task-due-${t.id}`,
          severity: days < 0 ? 'high' : 'medium',
          kind: 'task',
          item: t,
          question: `¿Cómo avanzaste con "${t.title}"? ${
            days < 0 ? `Venció hace ${Math.abs(days)} día(s)` : days === 0 ? 'Vence HOY' : `Vence en ${days} día(s)`
          } (${t.dueDate}).`,
        });
      }
    }

    return items;
  }, [activeProjects, tasks]);

  // Resource workload breakdown
  const resourceMap = useMemo(() => {
    const map = {};
    const addEntry = (resName, type, title, progress) => {
      const key = resName.trim();
      if (!key) return;
      if (!map[key]) map[key] = { name: key, projects: [], tasks: [] };
      if (type === 'project') map[key].projects.push({ title, progress });
      else map[key].tasks.push({ title });
    };
    projects.forEach((p) => {
      (p.resources || []).forEach((r) => addEntry(r, 'project', p.name, p.progress));
    });
    tasks
      .filter((t) => t.status !== 'completada')
      .forEach((t) => {
        if (t.assignee) addEntry(t.assignee, 'task', t.title, 0);
      });
    return Object.values(map);
  }, [projects, tasks]);

  // Timeline (Gantt) window: from earliest startDate (or -3d) to latest deadline (or +28d)
  const timeline = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    let minMs = now.getTime() - 3 * 86400000;
    let maxMs = now.getTime() + 28 * 86400000;

    projects.forEach((p) => {
      if (p.startDate) {
        const ms = new Date(`${p.startDate}T00:00:00`).getTime();
        if (!Number.isNaN(ms)) minMs = Math.min(minMs, ms - 2 * 86400000);
      }
      if (p.deadline) {
        const ms = new Date(`${p.deadline}T00:00:00`).getTime();
        if (!Number.isNaN(ms)) maxMs = Math.max(maxMs, ms + 3 * 86400000);
      }
    });

    const totalMs = Math.max(maxMs - minMs, 7 * 86400000);
    const todayPct = Math.min(100, Math.max(0, ((now.getTime() - minMs) / totalMs) * 100));
    return { minMs, maxMs, totalMs, todayPct };
  }, [projects]);

  const scheduleInGoogleCalendar = async ({ title, description, dateStr }) => {
    setCalendarFeedback('');
    if (googleStatus?.isConnected && window.jarvis?.google?.calendarCreate) {
      try {
        const startIso = new Date(`${dateStr || todayStr}T09:00:00`).toISOString();
        await window.jarvis.google.calendarCreate({
          summary: `[J.A.R.V.I.S.] ${title}`,
          description: description || 'Agendado desde el Planificador de Proyectos J.A.R.V.I.S.',
          start: startIso,
        });
        setCalendarFeedback(`✅ "${title}" agendado directamente en tu Google Calendar.`);
        return;
      } catch (err) {
        setCalendarFeedback(`⚠️ No se pudo crear por API (${err.message}). Abriendo Google Calendar...`);
      }
    }
    const url = buildGoogleCalendarUrl({ title: `[J.A.R.V.I.S.] ${title}`, description, dateStr });
    window.jarvis?.window?.openExternal?.(url);
    setCalendarFeedback(`📅 Abriendo Google Calendar pre-llenado para "${title}".`);
  };

  const handleSaveQuickPlan = async (proj) => {
    const startDate = quickDates[proj.id]?.start ?? proj.startDate ?? todayStr;
    const deadline = quickDates[proj.id]?.end ?? proj.deadline ?? addDays(todayStr, 14);
    const resStr = quickResources[proj.id];
    const updates = { startDate, deadline };
    if (typeof resStr === 'string') {
      updates.resources = resStr
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    await window.jarvis.projects.update(proj.id, updates);
    onRefresh();
  };

  const handlePromoteTask = async (taskId) => {
    await window.jarvis.tasks.promoteToProject(taskId);
    onRefresh();
  };

  const handleAssignTaskToProject = async (taskId) => {
    const projectId = assignProjSelection[taskId];
    if (!projectId) return;
    await window.jarvis.tasks.update(taskId, { projectId });
    onRefresh();
  };

  const handleTestDesktopAlert = async () => {
    const msg =
      alerts.length > 0
        ? `Tienes ${alerts.length} alertas de planificación y ${unassignedTasks.length} tareas por asignar a proyectos.`
        : `Todos tus proyectos están al día (${avgProgress}% avance promedio).`;
    await window.jarvis?.notifications?.send?.('J.A.R.V.I.S. — Seguimiento Activo', msg);
    setCalendarFeedback(`🔔 Alerta enviada: ${msg}`);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div className="panel-title">
          <Compass size={20} /> CENTRO DE PLANIFICACIÓN, CRONOGRAMA Y ALERTAS
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-sm" onClick={handleTestDesktopAlert}>
            <Bell size={14} /> Enviar Alerta
          </button>
          <button className="btn btn-sm btn-primary" onClick={onOpenProjects}>
            Gestionar Proyectos
          </button>
        </div>
      </div>

      {calendarFeedback && (
        <div className="hud-card" style={{ padding: '10px 14px', borderColor: 'var(--green)', fontSize: 12.5, color: 'var(--green-dark)' }}>
          {calendarFeedback}
        </div>
      )}

      {/* KPI STRIP */}
      <div className="kpi-grid">
        <div className="hud-card kpi-card">
          <span className="kpi-label">Proyectos Activos</span>
          <strong className="kpi-value" style={{ color: 'var(--coffee-dark)' }}>
            {activeProjects.length} <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>/ {projects.length}</span>
          </strong>
        </div>
        <div className="hud-card kpi-card">
          <span className="kpi-label">Avance Global</span>
          <strong className="kpi-value" style={{ color: 'var(--green)' }}>
            {avgProgress}%
          </strong>
          <div className="progress-track" style={{ marginTop: 6 }}>
            <div className="progress-fill" style={{ width: `${avgProgress}%` }} />
          </div>
        </div>
        <div className="hud-card kpi-card">
          <span className="kpi-label">Alertas / Seguimiento</span>
          <strong className="kpi-value" style={{ color: alerts.some((a) => a.severity === 'high') ? 'var(--crimson)' : 'var(--gold)' }}>
            {alerts.length}
          </strong>
        </div>
        <div className="hud-card kpi-card">
          <span className="kpi-label">Tareas sin Proyecto</span>
          <strong className="kpi-value" style={{ color: 'var(--coffee)' }}>
            {unassignedTasks.length}
          </strong>
        </div>
      </div>

      {/* PROACTIVE J.A.R.V.I.S. QUESTIONS & ALERTS */}
      <div className="hud-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14.5, color: 'var(--coffee-dark)' }}>
            <Sparkles size={16} color="#1f7a4c" /> J.A.R.V.I.S. te pregunta y te alerta ({alerts.length})
          </h3>
        </div>

        {alerts.length === 0 ? (
          <div style={{ fontSize: 13, color: 'var(--green-dark)', padding: '6px 0' }}>
            ✅ Excelente: todos tus proyectos tienen planificación al día y no tienes vencimientos críticos.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {alerts.slice(0, 8).map((al) => (
              <div
                key={al.id}
                style={{
                  padding: '10px 12px',
                  borderRadius: 9,
                  background:
                    al.severity === 'high'
                      ? 'rgba(201, 59, 75, 0.08)'
                      : al.severity === 'medium'
                      ? 'rgba(184, 115, 51, 0.1)'
                      : 'var(--bg-surface-soft)',
                  border:
                    al.severity === 'high'
                      ? '1px solid rgba(201, 59, 75, 0.35)'
                      : al.severity === 'medium'
                      ? '1px solid rgba(184, 115, 51, 0.35)'
                      : '1px solid var(--border-light)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13 }}>
                  <AlertTriangle
                    size={16}
                    color={al.severity === 'high' ? '#c93b4b' : al.severity === 'medium' ? '#b87333' : '#6f4e37'}
                    style={{ flexShrink: 0, marginTop: 2 }}
                  />
                  <span>{al.question}</span>
                </div>

                {al.kind === 'project_nodate' ? (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', paddingLeft: 24 }}>
                    <input
                      className="input"
                      type="date"
                      style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                      value={quickDates[al.item.id]?.start ?? al.item.startDate ?? todayStr}
                      onChange={(e) =>
                        setQuickDates((prev) => ({
                          ...prev,
                          [al.item.id]: { ...(prev[al.item.id] || {}), start: e.target.value },
                        }))
                      }
                      title="Fecha inicio"
                    />
                    <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>→</span>
                    <input
                      className="input"
                      type="date"
                      style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                      value={quickDates[al.item.id]?.end ?? addDays(todayStr, 14)}
                      onChange={(e) =>
                        setQuickDates((prev) => ({
                          ...prev,
                          [al.item.id]: { ...(prev[al.item.id] || {}), end: e.target.value },
                        }))
                      }
                      title="Fecha meta"
                    />
                    <input
                      className="input"
                      style={{ width: 170, padding: '4px 8px', fontSize: 12 }}
                      placeholder="Recursos (ej. Adolfo, TI)"
                      value={quickResources[al.item.id] ?? (al.item.resources || []).join(', ')}
                      onChange={(e) => setQuickResources((prev) => ({ ...prev, [al.item.id]: e.target.value }))}
                    />
                    <button className="btn btn-sm btn-primary" onClick={() => handleSaveQuickPlan(al.item)}>
                      Guardar plan
                    </button>
                  </div>
                ) : al.kind === 'project' ? (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingLeft: 24 }}>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={async () => {
                        await window.jarvis.projects.update(al.item.id, { status: 'completado', progress: 100 });
                        onRefresh();
                      }}
                    >
                      <CheckCircle2 size={13} /> Completar
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={async () => {
                        await window.jarvis.projects.update(al.item.id, { deadline: addDays(al.item.deadline || todayStr, 3) });
                        onRefresh();
                      }}
                    >
                      <Clock size={13} /> +3 días
                    </button>
                    <button
                      className="btn btn-sm btn-gold"
                      onClick={() =>
                        scheduleInGoogleCalendar({
                          title: `Seguimiento Proyecto: ${al.item.name}`,
                          description: al.item.description,
                          dateStr: al.item.deadline || todayStr,
                        })
                      }
                    >
                      <CalendarPlus size={13} /> Agendar en Calendar
                    </button>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingLeft: 24 }}>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={async () => {
                        await window.jarvis.tasks.update(al.item.id, { status: 'completada' });
                        onRefresh();
                      }}
                    >
                      <CheckCircle2 size={13} /> Marcar completada
                    </button>
                    <button
                      className="btn btn-sm"
                      onClick={async () => {
                        await window.jarvis.tasks.update(al.item.id, { dueDate: addDays(al.item.dueDate || todayStr, 2) });
                        onRefresh();
                      }}
                    >
                      <Clock size={13} /> Reprogramar +2d
                    </button>
                    <button
                      className="btn btn-sm btn-gold"
                      onClick={() =>
                        scheduleInGoogleCalendar({
                          title: al.item.title,
                          description: al.item.description,
                          dateStr: al.item.dueDate || todayStr,
                        })
                      }
                    >
                      <CalendarPlus size={13} /> Agendar en Calendar
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* INTERACTIVE GANTT / TIMELINE */}
      <div className="hud-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14.5, color: 'var(--coffee-dark)' }}>
            <Calendar size={16} color="#1f7a4c" /> Cronograma Visual de Proyectos (Gantt)
          </h3>
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            Línea verde = HOY ({todayStr})
          </span>
        </div>

        <div className="gantt-container">
          {projects.map((p) => {
            const sDate = p.startDate || todayStr;
            const eDate = p.deadline || addDays(sDate, 14);
            const sMs = new Date(`${sDate}T00:00:00`).getTime();
            const eMs = Math.max(sMs + 86400000, new Date(`${eDate}T00:00:00`).getTime());
            const leftPct = Math.max(0, Math.min(94, ((sMs - timeline.minMs) / timeline.totalMs) * 100));
            const widthPct = Math.max(6, Math.min(100 - leftPct, ((eMs - sMs) / timeline.totalMs) * 100));

            return (
              <div key={p.id} className="gantt-row">
                <div className="gantt-meta">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13, color: 'var(--coffee-dark)' }}>{p.name}</strong>
                    <span className={`priority-badge priority-${p.priority || 'media'}`}>{p.priority || 'media'}</span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                    {p.startDate || 'Sin inicio'} → {p.deadline || 'Sin meta'}
                    {(p.resources || []).length > 0 ? ` • 👤 ${p.resources.join(', ')}` : ''}
                  </div>
                </div>

                <div className="gantt-track">
                  <div className="gantt-today-line" style={{ left: `${timeline.todayPct}%` }} title={`Hoy: ${todayStr}`} />
                  <div
                    className={`gantt-bar ${!p.deadline ? 'is-unplanned' : ''}`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    title={`${p.name}: ${p.progress}% (${sDate} → ${eDate})`}
                  >
                    <div className="gantt-bar-fill" style={{ width: `${p.progress}%` }} />
                    <span className="gantt-bar-label">{p.progress}%</span>
                  </div>
                </div>

                <button
                  className="btn btn-sm"
                  style={{ padding: '4px 8px', fontSize: 11.5, flexShrink: 0 }}
                  onClick={() =>
                    scheduleInGoogleCalendar({
                      title: `Hito / Meta: ${p.name}`,
                      description: p.description,
                      dateStr: p.deadline || todayStr,
                    })
                  }
                  title="Agendar en Google Calendar"
                >
                  <CalendarPlus size={13} />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* UNASSIGNED TASKS → CONVERT TO PROJECT OR LINK */}
      {unassignedTasks.length > 0 && (
        <div className="hud-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14.5, color: 'var(--coffee-dark)' }}>
            <FolderPlus size={16} color="#6f4e37" /> Tareas Pendientes sin Proyecto ({unassignedTasks.length}) — Organízalas como Proyectos
          </h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {unassignedTasks.map((t) => (
              <div
                key={t.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'var(--bg-surface-soft)',
                  border: '1px solid var(--border-light)',
                }}
              >
                <div style={{ flex: 1, minWidth: 180 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>{t.title}</span>
                  <span className={`priority-badge priority-${t.priority}`} style={{ marginLeft: 8 }}>
                    {t.priority}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                  <select
                    className="select"
                    style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
                    value={assignProjSelection[t.id] || ''}
                    onChange={(e) => setAssignProjSelection((prev) => ({ ...prev, [t.id]: e.target.value }))}
                  >
                    <option value="">Vincular a proyecto...</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    className="btn btn-sm"
                    disabled={!assignProjSelection[t.id]}
                    onClick={() => handleAssignTaskToProject(t.id)}
                  >
                    Vincular
                  </button>
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={() => handlePromoteTask(t.id)}
                    title="Convertir esta tarea en un proyecto completo"
                  >
                    <FolderPlus size={13} /> Hacer Proyecto
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* RESOURCES WORKLOAD MATRIX */}
      <div className="hud-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14.5, color: 'var(--coffee-dark)' }}>
          <Users size={16} color="#1f7a4c" /> Asignación de Recursos y Responsables
        </h3>
        {resourceMap.length === 0 ? (
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            Aún no hay recursos asignados. Edita cualquier proyecto o tarea (o dime en el chat quién se encarga de cada proyecto) para visualizar la carga por persona o equipo.
          </div>
        ) : (
          <div className="grid-cards">
            {resourceMap.map((r) => (
              <div
                key={r.name}
                style={{
                  padding: 12,
                  borderRadius: 10,
                  background: 'var(--bg-surface-soft)',
                  border: '1px solid var(--border-light)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <strong style={{ color: 'var(--coffee-dark)', fontSize: 13.5 }}>👤 {r.name}</strong>
                <span style={{ fontSize: 11.5, color: 'var(--green-dark)', fontWeight: 600 }}>
                  {r.projects.length} proyecto(s) • {r.tasks.length} tarea(s) activa(s)
                </span>
                {r.projects.map((pr, idx) => (
                  <div key={idx} style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    📁 {pr.title} ({pr.progress}%)
                  </div>
                ))}
                {r.tasks.map((tk, idx) => (
                  <div key={idx} style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    • {tk.title}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
