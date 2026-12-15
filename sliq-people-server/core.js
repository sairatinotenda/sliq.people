/* Sliq HR rules. Runs in the browser (demo) and in Node (server). Every change goes through act(). */
(function (root) {
'use strict';
const DEPTS = ['Engineering', 'Design', 'HR', 'Marketing', 'Sales', 'Finance', 'Operations'];
const GENDERS = ['Not stated', 'Female', 'Male', 'Other'];
const ROLES = ['employee', 'manager', 'hr'];
const STAGES = ['Applied', 'Interview', 'Offer', 'Hired', 'Rejected'];
const TASKS = ['To do', 'In progress', 'Done'];
const LEAVES = ['Casual', 'Sick', 'Earned', 'Unpaid'];

const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const clock = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

function fail(msg) { const e = new Error(msg); e.user = true; throw e; }
const text = (v, label, max = 200, required = true) => {
  const s = String(v == null ? '' : v).trim();
  if (required && !s) fail(label + ' is required.');
  if (s.length > max) fail(label + ' is too long.');
  return s;
};
const oneOf = (v, list, label) => list.includes(v) ? v : fail('Choose a valid ' + label + '.');
const date = (v, label) => {
  const s = String(v || '');
  const d = new Date(s + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(d) || d.toISOString().slice(0, 10) !== s) fail(label + ' must be a date (YYYY-MM-DD).');
  return s;
};
const num = (v, label, min, max) => {
  const n = Number(v);
  if (v === '' || v == null || !Number.isFinite(n) || n < min || n > max) fail(`${label} must be a number from ${min} to ${max}.`);
  return n;
};

function empty() {
  return { seq: 100, company: 'Sliq Group', leaveDays: 18, people: [], leave: [], attendance: [], tasks: [], events: [],
    announcements: [], messages: [], goals: [], reviews: [], candidates: [], tickets: [], log: [] };
}
const person = (s, id) => s.people.find(p => p.id === Number(id));
const nextId = s => ++s.seq;
const nameOf = (s, id) => (person(s, id) || { name: 'Unknown' }).name;

/* Validate an employee record. Used by the form and by CSV import. */
function cleanPerson(s, f, existing) {
  const e = existing || {};
  const get = k => f[k] !== undefined ? f[k] : e[k];
  const email = text(get('email'), 'Email', 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Email is not valid.');
  if (s.people.some(p => p.email === email && p.id !== e.id)) fail('Another employee already uses ' + email + '.');
  const ifsc = text(get('ifsc'), 'IFSC code', 11, false).toUpperCase();
  if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) fail('IFSC code should be 11 characters, like ABCD0123456.');
  const account = text(get('account'), 'Account number', 20, false);
  if (account && !/^\d{6,20}$/.test(account)) fail('Account number should be 6 to 20 digits.');
  const managerId = get('managerId') ? Number(get('managerId')) : null;
  if (managerId) {
    if (!person(s, managerId)) fail('Manager not found.');
    for (let m = person(s, managerId), n = 0; m && n < 100; m = person(s, m.managerId), n++)
      if (m.id === e.id) fail('That manager choice creates a reporting loop.');
  }
  return {
    name: text(get('name'), 'Name', 80), email,
    title: text(get('title'), 'Job title', 80),
    dept: oneOf(get('dept'), DEPTS, 'department'),
    role: oneOf(get('role') || 'employee', ROLES, 'access role'),
    gender: oneOf(get('gender') || 'Not stated', GENDERS, 'gender'),
    salary: num(get('salary') === '' || get('salary') === undefined ? 0 : get('salary'), 'Monthly salary', 0, 10000000),
    leaveBal: num(get('leaveBal') === '' || get('leaveBal') === undefined ? s.leaveDays : get('leaveBal'), 'Leave balance', 0, 365),
    joined: date(get('joined') || today(), 'Joining date'),
    phone: text(get('phone'), 'Phone', 20, false), account, ifsc, managerId
  };
}

const isHR = u => u.role === 'hr';
const reportsTo = (p, u) => p && p.managerId === u.id;
const needHR = u => isHR(u) || fail('Only HR can do this.');

function workdays(from, to) {
  let n = 0, i = 0;
  for (const d = new Date(from + 'T00:00:00Z'), end = new Date(to + 'T00:00:00Z'); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (++i > 92) fail('A single request can cover at most three months.');
    if (d.getUTCDay() % 6) n++;
  }
  return n;
}
const canDecide = (s, u, l) => l.status === 'Pending' && l.pid !== u.id && (isHR(u) || reportsTo(person(s, l.pid), u));

const A = {
  'emp.save'(s, u, f) {
    if (f.id) {
      const p = person(s, f.id) || fail('Employee not found.');
      if (!isHR(u)) {
        if (p.id !== u.id) fail('You can only edit your own details.');
        f = { phone: f.phone, account: f.account, ifsc: f.ifsc };
      }
      const c = cleanPerson(s, f, p);
      if (p.role === 'hr' && c.role !== 'hr' && s.people.filter(x => x.role === 'hr' && x.active).length < 2) fail('At least one HR administrator is required.');
      Object.assign(p, c);
      return `Saved ${p.name}`;
    }
    needHR(u);
    const p = { id: nextId(s), active: true, ...cleanPerson(s, f) };
    s.people.push(p);
    return `Added ${p.name}. Set a temporary password so they can sign in.`;
  },
  'emp.active'(s, u, f) {
    needHR(u);
    const p = person(s, f.id) || fail('Employee not found.');
    if (p.id === u.id) fail('You cannot deactivate yourself.');
    p.active = !p.active;
    return `${p.active ? 'Reactivated' : 'Deactivated'} ${p.name}`;
  },
  'emp.import'(s, u, f) {
    needHR(u);
    if (!Array.isArray(f.rows) || !f.rows.length) fail('The file has no employee rows.');
    if (f.rows.length > 2000) fail('Import at most 2,000 rows at a time.');
    let added = 0; const errors = [];
    f.rows.forEach((r, i) => {
      try {
        const mgr = String(r.manageremail || '').trim().toLowerCase();
        const m = mgr && (s.people.find(p => p.email === mgr) || fail(`Manager ${mgr} is not in the system. Put managers above their team.`));
        const dept = DEPTS.find(d => d.toLowerCase() === String(r.department || '').trim().toLowerCase()) || r.department;
        const gender = GENDERS.find(g => g.toLowerCase() === String(r.gender || '').trim().toLowerCase()) || r.gender;
        s.people.push({ id: nextId(s), active: true, ...cleanPerson(s, { name: r.name, email: r.email, title: r.title, dept, gender,
          salary: r.salary, joined: r.joined, phone: r.phone, account: r.account, ifsc: r.ifsc, role: 'employee', managerId: m ? m.id : null }) });
        added++;
      } catch (e) { if (!e.user) throw e; errors.push(`Row ${i + 2}: ${e.message}`); }
    });
    return { message: `Imported ${added} of ${f.rows.length} rows`, added, errors };
  },
  'leave.request'(s, u, f) {
    const type = oneOf(f.type, LEAVES, 'leave type'), from = date(f.from, 'From'), to = date(f.to, 'To');
    if (to < from) fail('The "To" date is before the "From" date.');
    const days = workdays(from, to);
    if (!days) fail('Those dates fall on a weekend.');
    if (s.leave.some(l => l.pid === u.id && ['Pending', 'Approved'].includes(l.status) && from <= l.to && to >= l.from)) fail('You already have a request covering these dates.');
    const held = s.leave.filter(l => l.pid === u.id && l.status === 'Pending' && l.type !== 'Unpaid').reduce((n, l) => n + l.days, 0);
    if (type !== 'Unpaid' && days + held > u.leaveBal) fail(`Not enough leave: ${u.leaveBal} days left, ${held} awaiting approval.`);
    s.leave.push({ id: nextId(s), pid: u.id, type, from, to, days, why: text(f.why, 'Reason'), status: 'Pending' });
    return 'Leave request sent for approval';
  },
  'leave.decide'(s, u, f) {
    const l = s.leave.find(x => x.id === Number(f.id)) || fail('Request not found.');
    if (!canDecide(s, u, l)) fail('You cannot decide this request.');
    const status = oneOf(f.status, ['Approved', 'Declined'], 'decision'), p = person(s, l.pid);
    if (status === 'Approved' && l.type !== 'Unpaid') { if (l.days > p.leaveBal) fail('Not enough leave balance.'); p.leaveBal -= l.days; }
    l.status = status; l.by = u.id;
    return `${status} leave for ${p.name}`;
  },
  'leave.cancel'(s, u, f) {
    const l = s.leave.find(x => x.id === Number(f.id) && x.pid === u.id && x.status === 'Pending') || fail('Only your own pending requests can be cancelled.');
    l.status = 'Cancelled';
    return 'Request cancelled';
  },
  'att.in'(s, u, f) {
    if (s.attendance.some(a => a.pid === u.id && a.date === today())) fail('You have already checked in today.');
    s.attendance.push({ id: nextId(s), pid: u.id, date: today(), in: clock(), out: '', mode: oneOf(f.mode, ['Office', 'Remote'], 'work location') });
    return 'Checked in';
  },
  'att.out'(s, u) {
    const a = s.attendance.find(x => x.pid === u.id && x.date === today() && !x.out) || fail('You are not checked in.');
    a.out = clock();
    return 'Checked out';
  },
  'att.close'(s, u, f) {
    const a = s.attendance.find(x => x.id === Number(f.id) && !x.out) || fail('Record not found.');
    if (a.pid === u.id || !(isHR(u) || reportsTo(person(s, a.pid), u))) fail('Your manager or HR must correct this.');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(f.out) || f.out <= a.in) fail('Enter a check-out time after ' + a.in + '.');
    a.out = f.out;
    return `Corrected attendance for ${nameOf(s, a.pid)}`;
  },
  'task.add'(s, u, f) {
    const pid = Number(f.pid || u.id), p = person(s, pid) || fail('Choose who the task is for.');
    if (pid !== u.id && !isHR(u) && !reportsTo(p, u)) fail('You can assign tasks to yourself or your team.');
    s.tasks.push({ id: nextId(s), pid, by: u.id, title: text(f.title, 'Task'), project: text(f.project, 'Project', 60, false), due: date(f.due, 'Due date'), status: TASKS[0] });
    return 'Task added';
  },
  'task.move'(s, u, f) {
    const t = s.tasks.find(x => x.id === Number(f.id)) || fail('Task not found.');
    if (!(isHR(u) || t.pid === u.id || t.by === u.id)) fail('This is not your task.');
    t.status = oneOf(f.status, TASKS, 'status');
    return 'Task updated';
  },
  'task.del'(s, u, f) {
    const t = s.tasks.find(x => x.id === Number(f.id)) || fail('Task not found.');
    if (!(isHR(u) || t.by === u.id)) fail('Only the person who created it can delete it.');
    s.tasks = s.tasks.filter(x => x !== t);
    return 'Task deleted';
  },
  'event.add'(s, u, f) {
    if (u.role === 'employee') fail('Only HR and managers can add events.');
    s.events.push({ id: nextId(s), by: u.id, title: text(f.title, 'Title', 80), date: date(f.date, 'Date'), time: text(f.time, 'Time', 5, false), place: text(f.place, 'Place', 80, false) });
    return 'Event added';
  },
  'event.del'(s, u, f) {
    const e = s.events.find(x => x.id === Number(f.id)) || fail('Event not found.');
    if (!(isHR(u) || e.by === u.id)) fail('Only HR or its creator can delete this.');
    s.events = s.events.filter(x => x !== e);
    return 'Event deleted';
  },
  'ann.add'(s, u, f) {
    needHR(u);
    const dept = f.dept === 'All' ? 'All' : oneOf(f.dept, DEPTS, 'audience');
    s.announcements.unshift({ id: nextId(s), title: text(f.title, 'Title', 100), body: text(f.body, 'Message', 2000), dept, date: today(), acks: [] });
    return 'Announcement posted';
  },
  'ann.ack'(s, u, f) {
    const a = s.announcements.find(x => x.id === Number(f.id) && (x.dept === 'All' || x.dept === u.dept)) || fail('Announcement not found.');
    if (!a.acks.includes(u.id)) a.acks.push(u.id);
    return 'Acknowledged';
  },
  'msg.send'(s, u, f) {
    const to = person(s, f.to);
    if (!to || !to.active || to.id === u.id) fail('Choose who to message.');
    s.messages.push({ id: nextId(s), from: u.id, to: to.id, text: text(f.text, 'Message', 2000), at: today() + ' ' + clock() });
    return 'Message sent';
  },
  'goal.add'(s, u, f) {
    const pid = Number(f.pid || u.id), p = person(s, pid) || fail('Choose an employee.');
    if (pid !== u.id && !isHR(u) && !reportsTo(p, u)) fail('You can set goals for yourself or your team.');
    s.goals.push({ id: nextId(s), pid, title: text(f.title, 'Goal'), progress: 0 });
    return 'Goal added';
  },
  'goal.progress'(s, u, f) {
    const g = s.goals.find(x => x.id === Number(f.id)) || fail('Goal not found.');
    if (!(isHR(u) || g.pid === u.id || reportsTo(person(s, g.pid), u))) fail('This is not your goal.');
    g.progress = num(f.progress, 'Progress', 0, 100);
    return 'Goal updated';
  },
  'review.add'(s, u, f) {
    const p = person(s, f.pid) || fail('Choose an employee.');
    if (p.id === u.id || !(isHR(u) || reportsTo(p, u))) fail('You can review your team members only.');
    const score = ['delivery', 'teamwork', 'growth'].reduce((n, k) => n + num(f[k], 'Each rating', 1, 5), 0) / 3;
    s.reviews.unshift({ id: nextId(s), pid: p.id, by: u.id, score: Math.round(score * 100) / 100, note: text(f.note, 'Comment', 2000), date: today() });
    return `Review saved for ${p.name}`;
  },
  'cand.add'(s, u, f) {
    needHR(u);
    const email = text(f.email, 'Email', 120).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Email is not valid.');
    s.candidates.push({ id: nextId(s), name: text(f.name, 'Name', 80), email, title: text(f.title, 'Role applied for', 80), dept: oneOf(f.dept, DEPTS, 'department'), source: text(f.source, 'Source', 60, false), stage: 'Applied' });
    return 'Candidate added';
  },
  'cand.move'(s, u, f) {
    needHR(u);
    const c = s.candidates.find(x => x.id === Number(f.id)) || fail('Candidate not found.');
    if (c.stage === 'Hired') fail('This candidate is already an employee.');
    const stage = oneOf(f.stage, STAGES, 'stage');
    if (stage === 'Hired') {
      const p = { id: nextId(s), active: true, ...cleanPerson(s, { name: c.name, email: c.email, title: c.title, dept: c.dept }) };
      s.people.push(p);
      ['Sign offer and upload documents', 'Set up laptop and accounts', 'Assign a buddy', 'Agree 30-60-90 day goals'].forEach(t =>
        s.tasks.push({ id: nextId(s), pid: u.id, by: u.id, title: `${t}: ${p.name}`, project: 'Onboarding', due: today(), status: TASKS[0] }));
    }
    c.stage = stage;
    return stage === 'Hired' ? `${c.name} is now an employee. Onboarding tasks were created.` : 'Candidate moved';
  },
  'ticket.add'(s, u, f) {
    s.tickets.unshift({ id: nextId(s), pid: u.id, text: text(f.text, 'Question', 2000), reply: '', open: true, date: today() });
    return 'Sent to HR';
  },
  'ticket.reply'(s, u, f) {
    needHR(u);
    const t = s.tickets.find(x => x.id === Number(f.id)) || fail('Ticket not found.');
    t.reply = text(f.reply, 'Reply', 2000); t.open = false;
    return 'Reply sent';
  },
  'company.save'(s, u, f) {
    needHR(u);
    s.company = text(f.company, 'Company name', 60);
    s.leaveDays = num(f.leaveDays, 'Yearly leave days', 0, 365);
    return 'Company settings saved';
  },
  'payroll.export'(s, u) { needHR(u); return 'Exported payroll file'; }
};

function act(s, uid, type, payload) {
  const u = person(s, uid);
  if (!u || !u.active) fail('Please sign in again.');
  if (!Object.prototype.hasOwnProperty.call(A, type)) fail('Unknown action.');
  const before = JSON.stringify(s);
  let r;
  try { r = A[type](s, u, payload || {}); }
  catch (e) { Object.assign(s, JSON.parse(before)); throw e; }
  const out = typeof r === 'string' ? { message: r } : r;
  if (type !== 'msg.send') { s.log.unshift({ at: today() + ' ' + clock(), who: u.name, what: out.message }); s.log.length = Math.min(s.log.length, 500); }
  return out;
}

/* What one signed-in person is allowed to see. Secrets never leave this function. */
function view(s, uid) {
  const u = person(s, uid), hr = isHR(u);
  const mine = id => hr || id === u.id || reportsTo(person(s, id), u);
  const strip = p => { const { pass, ...rest } = p; return { ...rest, hasPassword: !!pass }; };
  const people = s.people.map(p => {
    if (hr || p.id === u.id) return strip(p);
    const base = { id: p.id, name: p.name, email: p.email, title: p.title, dept: p.dept, role: p.role, managerId: p.managerId, active: p.active };
    return reportsTo(p, u) ? { ...base, joined: p.joined, phone: p.phone, leaveBal: p.leaveBal } : base;
  });
  return {
    me: u.id, today: today(), company: s.company, leaveDays: s.leaveDays, people,
    leave: s.leave.filter(l => mine(l.pid)).map(l => ({ ...l, canDecide: canDecide(s, u, l) })),
    attendance: s.attendance.filter(a => mine(a.pid)),
    tasks: s.tasks.filter(t => mine(t.pid) || t.by === u.id),
    events: s.events,
    announcements: s.announcements.filter(a => hr || a.dept === 'All' || a.dept === u.dept).map(a => ({ ...a,
      acked: a.acks.includes(u.id), mineToAck: a.dept === 'All' || a.dept === u.dept, acks: hr ? a.acks.length : 0,
      audience: s.people.filter(p => p.active && (a.dept === 'All' || p.dept === a.dept)).length })),
    messages: s.messages.filter(m => m.from === u.id || m.to === u.id),
    goals: s.goals.filter(g => mine(g.pid)),
    reviews: s.reviews.filter(r => mine(r.pid)),
    candidates: hr ? s.candidates : [],
    tickets: s.tickets.filter(t => hr || t.pid === u.id),
    log: hr ? s.log.slice(0, 100) : []
  };
}

const api = { DEPTS, GENDERS, ROLES, STAGES, TASKS, LEAVES, empty, act, view, today, cleanPerson };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(this);
