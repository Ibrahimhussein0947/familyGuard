'use strict';
// The AI Educational Dataset Manager. Uses the helpers of app.js; server text only ever reaches the page as text.
let datasetTab = 'classes';
let datasetOpen = null; // the resource being reviewed
let datasetRun = null; // the test run being read
let datasetPage = 1;
let datasetClass = 6; // the class being arranged
let datasetFolder = null; // the category of it that is open
let datasetFolders = []; // every class's categories, for the pickers
let datasetFilter = { status: '', categories: '', format: '', folder: '', grade: '', search: '' };
let analysisFilter = { subject: '', grade: '', examType: '' };

const CATEGORY_NAMES = {
  TEXTBOOK: 'Textbook', LECTURE_NOTES: 'Lecture notes', HANDOUT: 'Handout', COURSE_MATERIAL: 'Course material', CURRICULUM: 'Curriculum document',
  EXERCISE: 'Practical exercises', LAB: 'Laboratory material', PROGRAMMING: 'Programming exercises', RESEARCH: 'Research material', DATASET: 'Subject dataset',
  QA_COLLECTION: 'Question and answer collection', EXAM_PREVIOUS: 'Previous-year examination', EXAM_NATIONAL: 'National examination',
  EXAM_UNIVERSITY_ENTRANCE: 'University entrance examination', EXAM_MODEL: 'Model examination', ANSWER_KEY: 'Answer key', MARKING_GUIDE: 'Marking guideline',
  VIDEO: 'Video lesson', AUDIO: 'Audio lesson', PICTURE: 'Picture or poster',
};
const RIGHTS_NAMES = {
  OWNED: 'We own it', LICENSED: 'Licensed to us', OPEN_LICENSE: 'Open licence', PUBLIC_DOMAIN: 'Public domain',
  PERMISSION_PENDING: 'Permission not yet given (cannot be published)', INTERNAL_ONLY: 'Internal use only (cannot be published)',
};
const STATUS_NAMES = { UPLOADED: 'Uploaded', PROCESSING: 'Processing', NEEDS_REVIEW: 'Needs review', APPROVED: 'Approved', REJECTED: 'Rejected', PUBLISHED: 'Published', ARCHIVED: 'Archived' };
const ANSWER_NAMES = { OFFICIAL: 'Official answer', TEACHER: 'Teacher-verified answer', UNVERIFIED: 'ANSWER NOT VERIFIED' };
const ORIGIN_NAMES = { ORIGINAL: 'Original examination question', TEACHER: 'Teacher-created', AI_GENERATED: 'AI-generated practice' };
const Q_TYPES = { MULTIPLE_CHOICE: 'Multiple choice', TRUE_FALSE: 'True or false', SHORT_ANSWER: 'Short answer', ESSAY: 'Essay' };
const KIND_NAMES = { STANDARD: 'Standard', MATH: 'Mathematical problem', PROGRAMMING: 'Programming', PRACTICAL: 'Practical', DIAGRAM: 'Diagram-based' };
const LANGUAGE_NAMES = { en: 'English', am: 'Amharic', om: 'Afaan Oromo' };
const pairs = (names) => Object.entries(names);
const percentText = (n) => (n === null || n === undefined ? '-' : `${n}%`);
const card = (label, value) => el('div', { class: 'card' }, el('b', {}, String(value)), el('span', {}, label));
const wrapped = (text) => el('div', { class: 'wrap' }, text);
const button = (label, onclick, attributes = {}) => el('button', { type: 'button', ...attributes, onclick }, label);
const say = (text) => { $('#message').textContent = text; };

/** A change that reloads the view and says what happened; errors are shown, not thrown. */
async function datasetChange(request, done) {
  try {
    say('Working...');
    const result = await request();
    await load();
    say(typeof done === 'function' ? done(result) : done);
  } catch (e) { say(e.message); }
}

async function sendForm(path, values, file) {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) form.append(key, String(value));
  form.append('file', file);
  const res = await fetch(window.API_BASE + path, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(res.status === 413 ? 'The file is too large: 10 MB for documents, 300 MB for video and audio.' : res.status === 429 ? 'Too many uploads at once. Wait a minute.' : [data.message].flat().join(', '));
  return data;
}

async function download(path, name) {
  try {
    const res = await fetch(window.API_BASE + path, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error('The file could not be downloaded.');
    saveBlob(await res.blob(), name);
  } catch (e) { say(e.message); }
}

function saveBlob(blob, name) {
  const link = el('a', { download: name });
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

const metaFields = (r = {}, bulk = false) => [
  { name: 'title', label: bulk ? 'Resource title (leave empty to use each file name)' : 'Resource title', value: r.title || '', optional: bulk },
  { name: 'category', label: 'Resource category', options: pairs(CATEGORY_NAMES), value: r.category },
  { name: 'country', label: 'Country', value: r.country || 'Ethiopia' },
  { name: 'curriculum', label: 'Educational curriculum', value: r.curriculum || '' },
  { name: 'level', label: 'Education level', value: r.level || '', optional: true },
  { name: 'grade', label: 'Grade (use 12 for university entrance)', options: Array.from({ length: 12 }, (_, i) => [String(i + 1), `Grade ${i + 1}`]), value: r.grade || 12 },
  { name: 'academicYear', label: 'Academic year', value: r.academicYear || '', optional: true },
  { name: 'institution', label: 'Institution', value: r.institution || '', optional: true },
  { name: 'subject', label: 'Subject (math, english, science, physics, chemistry and biology also feed the tutor)', value: r.subject || '' },
  { name: 'chapter', label: 'Chapter', value: r.chapter || '', optional: true },
  { name: 'topic', label: 'Topic', value: r.topic || '', optional: true },
  { name: 'examYear', label: 'Examination year (examinations)', value: r.examYear || '', optional: true },
  { name: 'examType', label: 'Examination type (examinations)', value: r.examType || '', optional: true },
  { name: 'durationMinutes', label: 'Time allowed in minutes (examinations)', value: r.durationMinutes || '', optional: true },
  { name: 'language', label: 'Language', options: pairs(LANGUAGE_NAMES), value: r.language },
  { name: 'publisher', label: 'Source or publisher', value: r.publisher || '', optional: true },
  { name: 'publicationDate', label: 'Publication date (year, or YYYY-MM-DD)', value: r.publicationDate || '', optional: true },
  { name: 'rights', label: 'Usage rights', options: pairs(RIGHTS_NAMES), value: r.rights || 'PERMISSION_PENDING' },
  { name: 'rightsNote', label: 'Owner and licence details', value: r.rightsNote || '', optional: true },
  { name: 'trainingAllowed', label: 'The licence also allows use as model training data', type: 'checkbox', value: !!r.trainingAllowed },
  { name: 'folderId', label: 'Class category (must belong to the grade above)', options: folderOptions(), value: r.folderId || '' },
  { name: 'position', label: 'Lesson number within the category', value: r.position || '', optional: true },
  { name: 'notes', label: 'Description or transcript (the tutor learns videos and pictures only from this)', multiline: true, rows: 5, optional: true, value: r.notes || '' },
];

const folderOptions = () => [['', 'No category'], ...datasetFolders.map((f) => [f.id, `Grade ${f.grade}: ${f.name}`])];
const loadFolders = async () => { datasetFolders = await api('/admin/dataset/folders'); return datasetFolders; };
const MEDIA = ['VIDEO', 'AUDIO', 'PICTURE'];
const isMediaFile = (file) => /^(video|audio|image)\//.test(file.type) || /\.(mp4|webm|mp3|m4a)$/i.test(file.name);

/** Uploads one or many files with the same details, then reads each. One failure does not stop the others. */
async function uploadResources(replaces) {
  const bulk = !replaces;
  await loadFolders();
  const values = await fill(replaces ? 'Upload a new version' : 'Upload resources',
    'PDF, Word (.docx), Excel (.xlsx), CSV, text, JPEG or PNG, up to 10 MB each. Question sheets need a "question" column. Only upload what you have the right to use.',
    [{ name: 'files', label: replaces ? 'File' : 'Files (choose several for bulk upload)', type: 'file', multiple: bulk, accept: '.pdf,.docx,.xlsx,.csv,.txt,.md,image/jpeg,image/png,video/mp4,video/webm,audio/mpeg,audio/mp4' }, ...metaFields(replaces || {}, bulk)]);
  if (!values) return;
  const { files, ...meta } = values;
  const list = bulk ? files : [files];
  const done = [];
  const failed = [];
  for (const [i, file] of list.entries()) {
    say(`Uploading and reading ${i + 1} of ${list.length}: ${file.name}`);
    try {
      const title = meta.title && list.length === 1 ? meta.title : `${meta.title ? `${meta.title}: ` : ''}${file.name.replace(/\.[^.]+$/, '')}`.slice(0, 160);
      const media = replaces ? MEDIA.includes(replaces.category) : MEDIA.includes(meta.category);
      const made = await uploadOne(replaces, { ...meta, title }, file, media);
      done.push(made.id);
    } catch (e) { failed.push(`${file.name}: ${e.message}`); }
  }
  if (done.length === 1) datasetOpen = done[0];
  await load();
  say(`${done.length} of ${list.length} uploaded.${failed.length ? ` Problems: ${failed.join('; ')}` : ''}`);
}

/** One file: media is stored as it is, a document is stored and then read. */
async function uploadOne(replaces, meta, file, media) {
  const path = replaces ? `/admin/dataset/resources/${replaces.id}/${media ? 'media-versions' : 'versions'}` : `/admin/dataset/${media ? 'media' : 'resources'}`;
  const made = await patiently(() => sendForm(path, meta, file));
  if (!media) await patiently(() => api(`/admin/dataset/resources/${made.id}/process`, {}));
  return made;
}

/** A large batch can pass the server's per-minute limit: wait it out instead of losing the rest of the files. */
async function patiently(request) {
  for (let tries = 0; ; tries++) {
    try { return await request(); } catch (e) {
      if (tries >= 3 || !/Wait a minute/.test(e.message)) throw e;
      say('Many files at once: waiting a minute, then carrying on. Keep this page open.');
      await new Promise((resolve) => setTimeout(resolve, 61_000));
    }
  }
}

// ── the quick way in: drop files or paste a lesson, answer a few questions ──
let datasetRecent = []; // what the last upload made, so each can be opened and checked
const QUICK_KINDS = ['TEXTBOOK', 'LECTURE_NOTES', 'HANDOUT', 'EXERCISE', 'QA_COLLECTION', 'EXAM_PREVIOUS', 'EXAM_NATIONAL', 'EXAM_MODEL', 'ANSWER_KEY', 'MARKING_GUIDE'];
const ACCEPTED = '.pdf,.docx,.xlsx,.csv,.txt,.md,image/jpeg,image/png,video/mp4,video/webm,audio/mpeg,audio/mp4';
const REMEMBER = ['grade', 'subject', 'category', 'language', 'publisher', 'rights', 'curriculum'];

const lastUsed = () => { try { return JSON.parse(localStorage.getItem('datasetLast')) || {}; } catch { return {}; } };

/** The few details that matter; everything else can be added later under "Edit details". */
function quickFields() {
  const last = lastUsed();
  return [
    { name: 'grade', label: 'Class', options: Array.from({ length: 12 }, (_, i) => [String(i + 1), `Grade ${i + 1}`]), value: last.grade || datasetClass },
    { name: 'subject', label: 'Subject (math, english, science, physics, chemistry or biology also feed the tutor)', value: last.subject || '' },
    { name: 'category', label: 'What is it? (videos, audio and pictures are recognised by themselves)', options: QUICK_KINDS.map((c) => [c, CATEGORY_NAMES[c]]), value: last.category || 'TEXTBOOK' },
    { name: 'topic', label: 'Topic', optional: true },
    { name: 'language', label: 'Language', options: pairs(LANGUAGE_NAMES), value: last.language || 'en' },
    { name: 'publisher', label: 'Source or publisher (who wrote it)', value: last.publisher || '' },
    { name: 'rights', label: 'Usage rights', options: pairs(RIGHTS_NAMES), value: last.rights || 'PERMISSION_PENDING' },
    { name: 'curriculum', label: 'Curriculum', value: last.curriculum || 'Ethiopian national curriculum' },
    { name: 'examYear', label: 'Examination year (past papers only)', optional: true },
    { name: 'examType', label: 'Examination type (past papers only)', optional: true },
  ];
}

async function sendQuick(details, files) {
  localStorage.setItem('datasetLast', JSON.stringify(Object.fromEntries(REMEMBER.map((k) => [k, details[k]]))));
  const { title, ...rest } = details;
  datasetRecent = [];
  for (const [i, file] of files.entries()) {
    say(`Uploading and reading ${i + 1} of ${files.length}: ${file.name}. Keep this page open.`);
    // a photographed page is a document to be read, not a lesson picture
    const media = isMediaFile(file) && !file.name.startsWith('camera-page-');
    const own = file.name.replace(/\.[^.]+$/, '');
    const name = (title ? (files.length > 1 ? `${title}: ${own}` : title) : own).slice(0, 160);
    try {
      const made = await uploadOne(null, { ...rest, title: name, country: 'Ethiopia', category: media ? 'VIDEO' : rest.category }, file, media);
      datasetRecent.push({ name, id: made.id });
    } catch (e) { datasetRecent.push({ name, problem: e.message }); }
  }
  await load();
  const ok = datasetRecent.filter((r) => r.id).length;
  say(`${ok} of ${files.length} uploaded. ${ok ? 'Open each one, check the text, then publish it.' : ''}`);
}

async function quickUpload(files = []) {
  const values = await fill('Upload material', 'Documents up to 10 MB; video, audio and pictures up to 300 MB. Choose several at once. Only upload what you have the right to use.', [
    { name: 'files', label: 'Files', type: 'file', multiple: true, accept: ACCEPTED, value: files },
    { name: 'title', label: 'Title (leave empty to use each file name)', optional: true },
    ...quickFields(),
    { name: 'notes', label: 'Description or transcript (the tutor learns videos and pictures only from this)', multiline: true, rows: 3, optional: true },
  ]);
  if (!values) return;
  const { files: chosen, ...details } = values;
  await sendQuick(details, chosen);
}

/** For a lesson that is not in a file yet: typed or copied, and kept as a text file. */
async function pasteLesson() {
  const values = await fill('Write or paste a lesson', 'Put [page 12] before the text of each page if it comes from a book, so the tutor can name the page.', [
    { name: 'title', label: 'Lesson title' },
    { name: 'text', label: 'Lesson text', multiline: true, rows: 12 },
    ...quickFields(),
  ]);
  if (!values) return;
  const { text, ...details } = values;
  await sendQuick(details, [new File([text], `${details.title.replace(/[\\/:*?"<>|]+/g, ' ')}.txt`, { type: 'text/plain' })]);
}

async function importLink() {
  const values = await fill('Import from a link', 'A web page, or a direct link to a document, picture, video or recording. Only import what you have the right to use. Video sites such as YouTube do not allow copying.', [
    { name: 'url', label: 'Link (https://...)' },
    { name: 'title', label: 'Title' },
    ...quickFields(),
  ]);
  if (!values) return;
  localStorage.setItem('datasetLast', JSON.stringify(Object.fromEntries(REMEMBER.map((k) => [k, values[k]]))));
  const details = Object.fromEntries(Object.entries({ ...values, country: 'Ethiopia' }).filter(([, v]) => v !== '' && v !== null));
  say('Downloading the link. Keep this page open.');
  let done = 'Imported. Open it, check the text, then publish it.';
  try {
    const made = await api('/admin/dataset/link', details);
    datasetRecent = [{ name: details.title, id: made.id }];
    if (!made.media) await api(`/admin/dataset/resources/${made.id}/process`, {});
  } catch (e) { done = e.message; }
  await load();
  say(done);
}

/** The computer's or phone's own camera, for photographing a book page or recording a short lesson. */
async function useCamera() {
  let stream;
  const want = { video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } };
  try {
    stream = await navigator.mediaDevices.getUserMedia({ ...want, audio: true }).catch(() => navigator.mediaDevices.getUserMedia(want));
  } catch { say('The camera could not be opened. Allow camera access for this page, or choose a file instead.'); return; }
  const view = el('video', { class: 'camera' });
  view.srcObject = stream;
  view.muted = true;
  view.playsInline = true;
  let recorder = null;
  let chosen = null;
  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const box = el('dialog', { class: 'camera-box' });
  const finish = (file) => { chosen = file; box.close(); };
  const photo = (prefix) => {
    if (!view.videoWidth) return;
    const canvas = el('canvas', {});
    canvas.width = view.videoWidth; canvas.height = view.videoHeight;
    canvas.getContext('2d').drawImage(view, 0, 0);
    canvas.toBlob((blob) => finish(new File([blob], `${prefix}-${stamp()}.jpg`, { type: 'image/jpeg' })), 'image/jpeg', 0.85);
  };
  const record = button('Record video', () => {
    if (recorder) { recorder.stop(); return; }
    const parts = [];
    recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    recorder.ondataavailable = (e) => parts.push(e.data);
    recorder.onstop = () => { if (box.open) finish(new File(parts, `camera-video-${stamp()}.webm`, { type: 'video/webm' })); };
    recorder.start();
    record.textContent = 'Stop and use video';
  });
  box.append(view, el('div', { class: 'actions' },
    button('Photo of a book page', () => photo('camera-page'), { class: 'primary' }), button('Lesson picture', () => photo('camera-picture')),
    record, button('Cancel', () => box.close())));
  box.addEventListener('close', () => {
    if (recorder?.state === 'recording') recorder.stop();
    stream.getTracks().forEach((t) => t.stop());
    box.remove();
    if (chosen) quickUpload([chosen]);
  });
  document.body.append(box);
  box.showModal();
  view.play().catch(() => {});
}

function uploadBox() {
  if (!canWrite()) return '';
  return el('div', { class: 'dropzone' },
    el('b', {}, 'Drop files here to teach from them'),
    el('span', {}, 'Books, notes, past papers, video or audio. Pupils and the tutor learn from them after you check and publish; the AI model itself is not retrained.'),
    el('div', { class: 'actions' }, button('Choose files', () => quickUpload(), { class: 'primary' }), button('Write or paste a lesson', pasteLesson), button('Use camera', useCamera), button('Import from a link', importLink)),
    datasetRecent.length ? el('ul', { class: 'recent' }, ...datasetRecent.map((r) => el('li', {}, el('span', {}, r.problem ? `${r.name}: ${r.problem}` : r.name),
      r.id ? button('Check it', () => { datasetOpen = r.id; load(); }) : ''))) : '');
}

// a file dropped anywhere on the section opens the upload form, and never makes the browser leave the panel
for (const type of ['dragover', 'drop']) {
  window.addEventListener(type, (event) => {
    const zone = document.querySelector('.dropzone');
    if (!zone || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    zone.classList.toggle('over', type === 'dragover');
    if (type === 'drop' && !document.querySelector('dialog[open]')) quickUpload([...event.dataTransfer.files]);
  });
}

async function editMetadata(r) {
  await loadFolders();
  const values = await fill('Edit details', 'Changing approved material sends it back to review.', metaFields(r));
  if (values) await datasetChange(() => api(`/admin/dataset/resources/${r.id}`, { ...values, grade: Number(values.grade) }, 'PUT'), 'Details saved');
}

async function editDatasetQuestion(resource, q) {
  const right = !q ? '' : q.answerIndex !== null ? String.fromCharCode(65 + q.answerIndex) : q.answerText || '';
  const v = await fill(q ? `Question ${q.number || ''}` : 'Add a teacher question', 'Compare with the original file. It waits for approval again after saving.', [
    { name: 'number', label: 'Number on the paper', value: q?.number || '', optional: true },
    { name: 'text', label: 'Question (write equations in plain text)', multiline: true, rows: 5, value: q?.text },
    { name: 'type', label: 'Format', options: pairs(Q_TYPES), value: q?.type },
    { name: 'kind', label: 'Kind', options: pairs(KIND_NAMES), value: q?.kind },
    { name: 'options', label: 'Choices, one per line (multiple choice only)', multiline: true, rows: 5, optional: true, value: q?.type === 'MULTIPLE_CHOICE' ? q.options.join('\n') : '' },
    { name: 'right', label: 'Answer: the choice letter, true/false, or the words. Empty if not known.', value: q?.type === 'TRUE_FALSE' && q.answerIndex !== null ? ['true', 'false'][q.answerIndex] : right, optional: true },
    { name: 'answerStatus', label: 'Who says this is the answer', options: [['UNVERIFIED', 'Nobody yet (not verified)'], ['TEACHER', 'A teacher checked it'], ['OFFICIAL', 'Official answer key or marking guide']], value: q?.answerStatus },
    { name: 'explanation', label: 'Explanation', multiline: true, rows: 3, optional: true, value: q?.explanation },
    { name: 'topic', label: 'Topic', value: q?.topic || resource.topic || '' },
    { name: 'chapter', label: 'Chapter', value: q?.chapter || '', optional: true },
    { name: 'objective', label: 'Curriculum learning objective', value: q?.objective || '', optional: true },
    { name: 'difficulty', label: 'Difficulty', options: [['EASY', 'Easy'], ['MEDIUM', 'Medium'], ['HARD', 'Hard']], value: q?.difficulty || 'MEDIUM' },
    { name: 'marks', label: 'Marks', value: q?.marks || '', optional: true },
    { name: 'hasFigure', label: 'Cannot be answered without a picture (children will not see it)', type: 'checkbox', value: !!q?.hasFigure },
  ]);
  if (!v) return;
  const { right: answer, marks, ...body } = v;
  body.options = v.options.split('\n').map((o) => o.trim()).filter(Boolean);
  if (marks) body.marks = Number(marks);
  if (answer) {
    if (v.type === 'MULTIPLE_CHOICE') body.answerIndex = /^[a-h]$/i.test(answer) ? answer.toUpperCase().charCodeAt(0) - 65 : body.options.findIndex((o) => o.toLowerCase() === answer.toLowerCase());
    else if (v.type === 'TRUE_FALSE') body.answerIndex = { true: 0, a: 0, false: 1, b: 1 }[answer.toLowerCase()];
    else body.answerText = answer;
    if ((v.type === 'MULTIPLE_CHOICE' || v.type === 'TRUE_FALSE') && !(body.answerIndex >= 0)) return say('The answer is not one of the choices. Nothing was saved.');
  }
  const base = `/admin/dataset/resources/${resource.id}/questions`;
  await datasetChange(() => api(q ? `${base}/${q.id}` : base, body, q ? 'PUT' : 'POST'), 'Saved. Approve it when you have checked it.');
}

async function applyKey(resource) {
  const keys = (await api('/admin/dataset/resources?status=NEEDS_REVIEW&category=ANSWER_KEY')).items;
  const v = await fill('Apply an answer key', 'One answer per line, such as "1. C". Answers are matched by question number and must then be approved.', [
    { name: 'from', label: 'Use an uploaded answer key', options: [['', 'No, I will paste it'], ...keys.map((k) => [k.id, k.title])] },
    { name: 'text', label: 'Or paste the key', multiline: true, rows: 10, optional: true },
    { name: 'official', label: 'This is the examining body\'s official key or marking guide', type: 'checkbox', value: false },
  ]);
  if (!v) return;
  const body = { official: v.official, ...(v.from ? { fromResourceId: v.from } : { text: v.text }) };
  const list = (label, items) => (items.length ? ` ${label}: ${items.join(', ')}.` : '');
  await datasetChange(() => api(`/admin/dataset/resources/${resource.id}/answer-key`, body),
    (r) => `${r.applied} answer(s) added.${list('Differed from the earlier answer, check', r.differedFromBefore)}${list('Do not fit the choices', r.doesNotFit)}${list('Numbers not in this paper', r.notInPaper)}${list('Still without an answer', r.stillUnanswered)}`);
}

async function resourceView(id) {
  const [r, { issues }] = await Promise.all([api(`/admin/dataset/resources/${id}`), api(`/admin/dataset/resources/${id}/issues`)]);
  const write = canWrite();
  const review = canReview();
  const base = `/admin/dataset/resources/${id}`;
  const open = ['NEEDS_REVIEW', 'APPROVED'].includes(r.status);
  const drafts = r.questions.filter((q) => q.status === 'DRAFT');

  const actions = el('div', { class: 'actions' },
    button('Back to list', () => { datasetOpen = null; load(); }),
    button('Download original', () => download(`${base}/file`, r.fileName)),
    MEDIA.includes(r.category) ? button('Preview', () => preview(`${base}/file`, r.category)) : '',
    write && !MEDIA.includes(r.category) && ['UPLOADED', 'NEEDS_REVIEW', 'REJECTED'].includes(r.status)
      ? button(r.status === 'UPLOADED' ? 'Read file' : 'Read again (discards corrections)', () => datasetChange(() => api(`${base}/process`, {}), 'File read')) : '',
    write && !['PUBLISHED', 'ARCHIVED', 'PROCESSING'].includes(r.status) ? button('Edit details', () => editMetadata(r)) : '',
    write ? button('Upload new version', () => uploadResources(r)) : '',
    review && r.status === 'NEEDS_REVIEW' && !['PERMISSION_PENDING', 'INTERNAL_ONLY'].includes(r.rights) ? button('Approve and publish', async () => {
      const v = await fill('Approve and publish?', 'Pupils will learn from it at once. Do this only after comparing it with the original file.', []);
      if (!v) return;
      await datasetChange(async () => {
        await api(`${base}/decision`, { decision: 'APPROVE' });
        return api(`${base}/publish`, {});
      }, (p) => `Published: ${p.passages} teaching passage(s), ${p.questions} question(s).`);
    }, { class: 'primary' }) : '',
    review && r.status === 'NEEDS_REVIEW' ? button('Approve resource', () => datasetChange(() => api(`${base}/decision`, { decision: 'APPROVE' }), 'Approved. It can now be published.')) : '',
    review && open ? button('Reject resource', async () => {
      const v = await fill('Reject this resource?', 'The reason is kept in the review history.', [{ name: 'note', label: 'Reason' }]);
      if (v) await datasetChange(() => api(`${base}/decision`, { decision: 'REJECT', note: v.note }), 'Rejected');
    }) : '',
    review && (r.status === 'APPROVED' || (r.status === 'ARCHIVED' && r.approvedAt))
      ? button(r.status === 'ARCHIVED' ? 'Restore this version' : 'Publish to students', () => datasetChange(() => api(`${base}/publish`, {}), (p) => `Published: ${p.passages} teaching passage(s), ${p.questions} question(s).`)) : '',
    review && !['ARCHIVED', 'PROCESSING'].includes(r.status) ? button('Archive', () => datasetChange(() => api(`${base}/archive`, {}), 'Archived. Students no longer see it.')) : '',
    write && ['VIDEO', 'AUDIO'].includes(r.category) && ['UPLOADED', 'NEEDS_REVIEW', 'REJECTED'].includes(r.status)
      ? button('Break into parts and explain', () => datasetChange(() => api(`${base}/process`, {}), 'Working through the recording. This takes a few minutes: open it again later, then check each part under Edit details.')) : '',
    write && r.category === 'PICTURE' && ['UPLOADED', 'NEEDS_REVIEW', 'REJECTED'].includes(r.status)
      ? button('Let AI describe this picture', () => datasetChange(() => api(`${base}/process`, {}), 'Described. Check the description under Edit details.')) : '',
    write && r.category.startsWith('EXAM_') && r.questions.some((q) => q.status === 'APPROVED')
      ? button('Make new questions like this paper', () => datasetChange(() => api(`${base}/similar-questions`, {}),
        (made) => `${made.added} new question(s) drafted. Check and approve each under Lessons, Questions, before pupils get them.`)) : '',
    write && r.questions.some((q) => q.status === 'APPROVED' && q.answerStatus !== 'UNVERIFIED')
      ? button('Use as test questions', () => datasetChange(() => api(`/admin/dataset/tests/from-paper/${id}`, {}), (t) => `${t.added} test question(s) added`)) : '');

  const facts = [
    ['Status', STATUS_NAMES[r.status]], ['Category', CATEGORY_NAMES[r.category]], ['Version', String(r.version)],
    ['Where', [r.country, r.curriculum, r.level, `Grade ${r.grade}`, r.subject, r.chapter, r.topic].filter(Boolean).join(' › ')],
    ['Examination', [r.examType, r.examYear, r.durationMinutes && `${r.durationMinutes} min`].filter(Boolean).join(', ') || '-'],
    ['Source', [r.publisher, r.publicationDate, r.institution].filter(Boolean).join(', ') || '-'],
    ['Rights', `${RIGHTS_NAMES[r.rights]}${r.rightsNote ? ` (${r.rightsNote})` : ''}`],
    ['File', `${r.fileName}, ${Math.ceil(r.size / 1024)} KB, ${r.pageCount} page(s)`],
    ['Uploaded by', `${r.uploadedByEmail || '-'}, ${date(r.createdAt)}`], ['Approved by', r.approvedAt ? `${r.approvedByEmail || '-'}, ${date(r.approvedAt)}` : '-'],
    ['In use', `${r.usage.tutorPassages} tutor passage(s), ${r.usage.liveQuestions} live question(s), ${r.usage.examAttempts} student attempt(s)`],
  ];

  const questionRows = r.questions.map((q) => [
    wrapped(`${q.number || '-'}${q.marks ? ` (${q.marks} marks)` : ''}`),
    el('div', { class: 'wrap passage' }, [q.text, ...q.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}${i === q.answerIndex ? '  ←' : ''}`), q.answerText && `Answer: ${q.answerText}`, q.explanation && `Why: ${q.explanation}`].filter(Boolean).join('\n')),
    el('div', { class: 'wrap' }, [ANSWER_NAMES[q.answerStatus], ORIGIN_NAMES[q.origin], `${Q_TYPES[q.type]}, ${q.difficulty.toLowerCase()}`, `Topic: ${q.topic}`, q.objective && `Objective: ${q.objective}`, q.hasFigure && 'Needs a picture'].filter(Boolean).join(' · ')),
    q.status,
    el('span', { class: 'actions' },
      review && open && q.status !== 'APPROVED' ? button('Approve', () => datasetChange(() => api(`${base}/questions-review`, { ids: [q.id], status: 'APPROVED' }), 'Question approved')) : '',
      review && open && q.status !== 'REJECTED' ? button('Reject', () => datasetChange(() => api(`${base}/questions-review`, { ids: [q.id], status: 'REJECTED' }), 'Question rejected')) : '',
      write && open ? button('Correct', () => editDatasetQuestion(r, q)) : ''),
  ]);
  const hasQuestions = r.questions.length || r.category.startsWith('EXAM_') || r.category === 'QA_COLLECTION';

  return el('div', { class: 'stack' },
    el('h2', {}, `${r.title} (version ${r.version})`), actions, el('div', { id: 'preview' }),
    issues.length ? el('div', { class: 'note' }, el('b', {}, 'Check before approving'), ...issues.map((i) => el('div', {}, i))) : el('p', {}, 'The automatic checks found nothing. Still compare with the original.'),
    table(['Detail', 'Value'], facts.map(([a, b]) => [a, wrapped(b)])),
    hasQuestions ? el('div', {},
      el('h2', {}, `Questions (${r.questions.length})`),
      el('div', { class: 'actions' },
        write && open ? button('Add question', () => editDatasetQuestion(r, null)) : '',
        write && open ? button('Apply answer key', () => applyKey(r).catch((e) => say(e.message))) : '',
        review && open && drafts.length ? button(`Approve all ${drafts.length} waiting`, async () => {
          const v = await fill(`Approve ${drafts.length} questions?`, 'Do this only after comparing every one with the original file.', []);
          if (v) await datasetChange(() => api(`${base}/questions-review`, { ids: drafts.map((q) => q.id), status: 'APPROVED' }), 'Questions approved');
        }) : ''),
      table(['No.', 'Question', 'About', 'Status', 'Actions'], questionRows)) : '',
    el('details', {}, el('summary', {}, 'Extracted text'), ...r.preview.map((p) => el('pre', {}, `[page ${p.page}]\n${p.text}`))),
    el('h2', {}, 'Versions'),
    table(['Version', 'Status', 'File', 'Uploaded', ''], r.versions.map((v) => [String(v.version), STATUS_NAMES[v.status], v.fileName, date(v.createdAt), v.id === id ? 'Shown' : button('Open', () => { datasetOpen = v.id; load(); })])),
    el('h2', {}, 'Review history'),
    table(['When', 'Who', 'What', 'Detail'], r.events.map((e) => [date(e.at), e.by || '-', e.action.replaceAll('_', ' ').toLowerCase(), wrapped(e.detail || '-')])));
}

async function preview(path, category) {
  try {
    say('Loading the file...');
    const res = await fetch(window.API_BASE + path, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error('The file could not be loaded.');
    const node = el({ VIDEO: 'video', AUDIO: 'audio', PICTURE: 'img' }[category], { class: 'preview', controls: '' });
    node.src = URL.createObjectURL(await res.blob());
    $('#preview').replaceChildren(node);
    say('');
  } catch (e) { say(e.message); }
}

// ── classes: your own categories for each grade, and the material in them ──
async function editFolder(folder) {
  const v = await fill(folder ? 'Rename this category' : `Add a category for grade ${datasetClass}`, 'For example "Biology videos", "Maths practice" or "Revision posters".', [
    { name: 'name', label: 'Name', value: folder?.name || '' },
    { name: 'about', label: 'What students find in it', value: folder?.about || '', optional: true },
    { name: 'position', label: 'Order (1 is shown first)', type: 'number', value: folder?.position ?? datasetFolders.filter((f) => f.grade === datasetClass).length + 1 },
  ]);
  if (v) await datasetChange(() => api(`/admin/dataset/folders${folder ? `/${folder.id}` : ''}`, { ...v, grade: datasetClass }, folder ? 'PUT' : 'POST'), 'Category saved');
}

async function copyFolders() {
  const v = await fill(`Copy the categories of grade ${datasetClass}`, 'Only the category names are copied, not the material.', [{ name: 'to', label: 'To these grades, separated by commas (like 7, 8)' }]);
  if (!v) return;
  const to = v.to.split(',').map(Number).filter((g) => Number.isInteger(g) && g >= 1 && g <= 12);
  if (!to.length) return say('Write grade numbers from 1 to 12.');
  await datasetChange(() => api('/admin/dataset/folders/copy', { from: datasetClass, to }), (r) => `${r.added} categories added`);
}

/** The quick way in: the class and category are already known, and the kind of file decides what it is. */
async function addToClass(folder) {
  const v = await fill(`Add to grade ${datasetClass}: ${folder.name}`, 'Videos (MP4, WebM), recordings (MP3, M4A) and pictures up to 300 MB; documents up to 10 MB. Choose several at once. Only upload what you have the right to use.', [
    { name: 'files', label: 'Files', type: 'file', multiple: true, accept: 'video/mp4,video/webm,audio/mpeg,audio/mp4,image/jpeg,image/png,.pdf,.docx,.xlsx,.csv,.txt' },
    { name: 'title', label: 'Title (leave empty to use each file name)', optional: true },
    { name: 'subject', label: 'Subject (math, english, science, physics, chemistry and biology also feed the tutor)' },
    { name: 'topic', label: 'Topic', optional: true },
    { name: 'documents', label: 'Documents are', options: ['TEXTBOOK', 'LECTURE_NOTES', 'HANDOUT', 'COURSE_MATERIAL', 'EXERCISE', 'LAB', 'PROGRAMMING', 'RESEARCH'].map((c) => [c, CATEGORY_NAMES[c]]) },
    { name: 'notes', label: 'Description or transcript (the tutor learns videos and pictures only from this)', multiline: true, rows: 4, optional: true },
    { name: 'position', label: 'Lesson number of the first file', type: 'number', value: folder.resources + 1 },
    { name: 'curriculum', label: 'Curriculum', value: 'Ethiopian national curriculum' },
    { name: 'publisher', label: 'Source or publisher' },
    { name: 'language', label: 'Language', options: pairs(LANGUAGE_NAMES) },
    { name: 'rights', label: 'Usage rights', options: pairs(RIGHTS_NAMES), value: 'PERMISSION_PENDING' },
  ]);
  if (!v) return;
  const { files, documents, title, position, ...rest } = v;
  const failed = [];
  for (const [i, file] of files.entries()) {
    say(`Uploading ${i + 1} of ${files.length}: ${file.name}`);
    const media = isMediaFile(file);
    const own = file.name.replace(/\.[^.]+$/, '');
    const meta = {
      ...rest, title: (title ? (files.length > 1 ? `${title}: ${own}` : title) : own).slice(0, 160), grade: datasetClass, folderId: folder.id,
      position: position + i, country: 'Ethiopia', category: media ? 'VIDEO' : documents, // the server names media by what the file really is
    };
    try { await uploadOne(null, meta, file, media); } catch (e) { failed.push(`${file.name}: ${e.message}`); }
  }
  await load();
  say(`${files.length - failed.length} of ${files.length} added. Check each, then approve and publish.${failed.length ? ` Problems: ${failed.join('; ')}` : ''}`);
}

async function classesView() {
  if (datasetOpen) return resourceView(datasetOpen);
  await loadFolders();
  const mine = datasetFolders.filter((f) => f.grade === datasetClass);
  const open = mine.find((f) => f.id === datasetFolder);
  const grade = el('select', {}, ...Array.from({ length: 12 }, (_, i) => el('option', { value: String(i + 1) }, `Grade ${i + 1}`)));
  grade.value = String(datasetClass);
  grade.addEventListener('change', () => { datasetClass = Number(grade.value); datasetFolder = null; load(); });
  const top = el('div', { class: 'actions' }, el('span', {}, 'Class'), grade,
    canWrite() ? button('Add category', () => editFolder(null)) : '', canWrite() && mine.length ? button('Copy categories to other classes', copyFolders) : '');
  const categories = table(['Order', 'Category', 'Material', ''], mine.map((f) => [
    String(f.position), wrapped(f.about ? `${f.name}: ${f.about}` : f.name), String(f.resources),
    el('span', { class: 'actions' },
      button('Show', () => { datasetFolder = f.id; datasetPage = 1; load(); }),
      canWrite() ? button('Add material', () => addToClass(f)) : '',
      canWrite() ? button('Rename', () => editFolder(f)) : '',
      canWrite() ? button('Delete', async () => {
        const v = await fill(`Delete the category "${f.name}"?`, 'Its material is kept, without a category.', []);
        if (v) await datasetChange(() => api(`/admin/dataset/folders/${f.id}`, undefined, 'DELETE'), 'Category deleted');
      }) : '')]));
  if (!open) return el('div', { class: 'stack' }, uploadBox(), top, categories);
  const data = await api(`/admin/dataset/resources?${new URLSearchParams({ folderId: open.id, page: datasetPage })}`);
  const rows = [...data.items].sort((a, b) => a.position - b.position);
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return el('div', { class: 'stack' }, top, categories, el('h2', {}, `${open.name} (${data.total})`),
    table(['Lesson', 'Title', 'Kind', 'Subject', 'Status', ''], rows.map((r) => [String(r.position || '-'), wrapped(r.title), CATEGORY_NAMES[r.category], r.subject, STATUS_NAMES[r.status], button('Open', () => { datasetOpen = r.id; load(); })])),
    pages > 1 ? el('div', { class: 'actions' },
      button('Previous', () => { datasetPage -= 1; load(); }, data.page <= 1 ? { disabled: '' } : {}), el('span', {}, `Page ${data.page} of ${pages}`),
      button('Next', () => { datasetPage += 1; load(); }, data.page >= pages ? { disabled: '' } : {})) : '');
}

/** A line icon drawn from path data; the page's security policy allows no inline styles or outside images. */
function icon(d) {
  const make = (tag, attributes) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v);
    return node;
  };
  const svg = make('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  svg.append(make('path', { d }));
  return svg;
}

const KINDS = [
  ['Textbooks', 'The book the lessons come from', 'M4 5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2zM4 20a2 2 0 0 0 2 1h13v-3'],
  ['Past examinations', 'Show which topics are asked most', 'M9 4h6v3H9zM9 5H5v16h14V5h-4M8 13l3 3 5-6'],
  ['Notes and handouts', 'Short explanations from teachers', 'M5 3h10l4 4v14H5zM14 3v5h5M8 12h8M8 16h6'],
  ['Video and audio', 'Lessons pupils can watch or hear', 'M3 5h18v14H3zM10 9l5 3-5 3z'],
];

/** What the list shows before there is anything in it, or when a filter matches nothing. */
function noResources() {
  const filtered = Object.values(datasetFilter).some(Boolean);
  return el('div', { class: 'welcome' },
    el('div', { class: 'welcome-icon' }, icon('M12 16V4M7 9l5-5 5 5M4 16v4h16v-4')),
    el('h2', {}, filtered ? 'Nothing matches these filters' : 'Add your first book or past paper'),
    el('p', {}, filtered ? 'Choose "Every status", "Everything" and class "All", or clear the search.' : 'Pupils learn only from what you upload, check and publish.'),
    filtered ? '' : el('ul', { class: 'kinds' }, ...KINDS.map(([name, about, d]) => el('li', {}, icon(d), el('b', {}, name), el('span', {}, about)))),
    !filtered && canWrite() ? button('Upload resources', () => uploadResources(null), { class: 'primary big' }) : '',
    filtered ? '' : el('p', {}, 'PDF, Word, Excel, CSV, text, pictures, video or audio, up to 10 MB each.'));
}

const SHELVES = [
  ['Everything', '', '#6366f1'],
  ['Books', 'TEXTBOOK,CURRICULUM,COURSE_MATERIAL', '#8b5cf6'],
  ['Notes and handouts', 'LECTURE_NOTES,HANDOUT', '#22c55e'],
  ['Videos', 'VIDEO', '#ec4899'],
  ['Audio', 'AUDIO', '#f97316'],
  ['Pictures', 'PICTURE', '#14b8a6'],
  ['Exams', 'EXAM_MODEL,EXAM_PREVIOUS', '#06b6d4'],
  ['Final-year and national exams', 'EXAM_NATIONAL,EXAM_UNIVERSITY_ENTRANCE', '#ef4444'],
  ['Answers and marking', 'ANSWER_KEY,MARKING_GUIDE', '#eab308'],
  ['Exercises and questions', 'EXERCISE,LAB,PROGRAMMING,QA_COLLECTION', '#3b82f6'],
  ['Research and data', 'RESEARCH,DATASET', '#94a3b8'],
];

/** The staff's own categories of the chosen class, or of every class; one name is one box. */
function ownCategories() {
  const byName = new Map();
  for (const f of datasetFolders.filter((x) => !datasetFilter.grade || String(x.grade) === datasetFilter.grade)) {
    const key = f.name.toLowerCase();
    const c = byName.get(key) || { key, name: f.name, ids: [], resources: 0 };
    c.ids.push(f.id);
    c.resources += f.resources;
    byName.set(key, c);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function addCategory() {
  const v = await fill('Add a category', 'For example "Biology videos", "Maths practice" or "Revision posters". Choose it when you upload, and the material appears in its box.', [
    { name: 'name', label: 'Name' },
    { name: 'about', label: 'What students find in it', optional: true },
    { name: 'grade', label: 'For which class', options: [['', 'Every class'], ...Array.from({ length: 12 }, (_, i) => [String(i + 1), `Grade ${i + 1}`])], value: datasetFilter.grade },
  ]);
  if (!v) return;
  const grades = v.grade ? [Number(v.grade)] : Array.from({ length: 12 }, (_, i) => i + 1);
  await datasetChange(async () => {
    let made = 0;
    let problem = null;
    for (const grade of grades) {
      // a class that already has the name is skipped, so the others still get it
      try { await api('/admin/dataset/folders', { name: v.name, about: v.about, grade }, 'POST'); made += 1; } catch (e) { problem = e; }
    }
    if (!made) throw problem;
    return made;
  }, (made) => `Category added to ${made} ${made === 1 ? 'class' : 'classes'}`);
}

/** Everything uploaded, sorted onto shelves by kind and class, each with how much is on it. */
function shelves(counts) {
  const open = (change) => () => { Object.assign(datasetFilter, change); datasetPage = 1; load(); };
  const total = Object.values(counts.categories).reduce((a, b) => a + b, 0);
  const shelf = (name, number, on, colour, change) => {
    const b = button('', open(change), { class: on ? 'shelf on' : 'shelf' });
    b.append(el('b', {}, String(number)), el('span', {}, name));
    b.style.setProperty('--tint', colour);
    return b;
  };
  const kinds = SHELVES.map(([name, list, colour]) => shelf(name,
    list ? list.split(',').reduce((n, c) => n + (counts.categories[c] || 0), 0) : total,
    !datasetFilter.format && !datasetFilter.folder && datasetFilter.categories === list, colour, { categories: list, format: '', folder: '' }));
  kinds.push(shelf('PDF files', counts.pdf, datasetFilter.format === 'pdf', '#f43f5e', { categories: '', format: 'pdf', folder: '' }));
  for (const c of ownCategories()) kinds.push(shelf(c.name, c.resources, datasetFilter.folder === c.key, '#a855f7', { categories: '', format: '', folder: c.key }));
  if (canWrite()) {
    const add = button('', addCategory, { class: 'shelf add' });
    add.append(el('b', {}, '+'), el('span', {}, 'Add category'));
    kinds.push(add);
  }
  const chip = (grade, label) => button(label, open({ grade }), { class: datasetFilter.grade === grade ? 'chip on' : 'chip' });
  return el('div', { class: 'stack' }, el('div', { class: 'shelves' }, ...kinds),
    el('div', { class: 'chips' }, el('span', {}, 'Class'), chip('', 'All'),
      ...Array.from({ length: 12 }, (_, i) => chip(String(i + 1), `Grade ${i + 1} (${counts.grades[i + 1] || 0})`))));
}

async function resourcesView() {
  if (datasetOpen) return resourceView(datasetOpen);
  await loadFolders();
  const own = ownCategories().find((c) => c.key === datasetFilter.folder);
  if (!own) datasetFilter.folder = ''; // the chosen class does not have it
  const { folder, ...filter } = datasetFilter;
  const query = new URLSearchParams({ page: datasetPage, ...Object.fromEntries(Object.entries(filter).filter(([, v]) => v)), ...(own ? { folderIds: own.ids.join(',') } : {}) });
  const data = await api(`/admin/dataset/resources?${query}`);
  const select = (name, all, names) => {
    const s = el('select', { name }, el('option', { value: '' }, all), ...pairs(names).map(([v, l]) => el('option', { value: v }, l)));
    s.value = datasetFilter[name];
    s.addEventListener('change', () => { datasetFilter[name] = s.value; datasetPage = 1; load(); });
    return s;
  };
  const search = el('input', { type: 'search', placeholder: 'Title or subject' });
  search.value = datasetFilter.search;
  search.addEventListener('change', () => { datasetFilter.search = search.value.trim(); datasetPage = 1; load(); });
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return el('div', { class: 'stack' }, uploadBox(),
    el('div', { class: 'actions toolbar' }, canWrite() ? button('Upload resources', () => uploadResources(null), { class: 'primary' }) : '', select('status', 'Every status', STATUS_NAMES), search),
    shelves(data.shelves),
    !data.total ? noResources() : table(['Title', 'Category', 'Where', 'Year', 'Version', 'Status', 'Questions', ''], data.items.map((r) => [
      wrapped(r.title), CATEGORY_NAMES[r.category], wrapped(`${r.country}, grade ${r.grade}, ${r.subject}`), String(r.examYear || '-'), String(r.version), STATUS_NAMES[r.status], String(r.questions),
      button('Open', () => { datasetOpen = r.id; load(); })])),
    !data.total ? '' : el('div', { class: 'actions' },
      button('Previous', () => { datasetPage -= 1; load(); }, data.page <= 1 ? { disabled: '' } : {}),
      el('span', {}, `Page ${data.page} of ${pages} (${data.total})`),
      button('Next', () => { datasetPage += 1; load(); }, data.page >= pages ? { disabled: '' } : {})));
}

async function analysisView() {
  const query = new URLSearchParams(Object.fromEntries(Object.entries(analysisFilter).filter(([, v]) => v)));
  const a = await api(`/admin/dataset/analysis?${query}`);
  const select = (name, all, options) => {
    const s = el('select', {}, el('option', { value: '' }, all), ...options.map(([v, l]) => el('option', { value: v }, l)));
    s.value = analysisFilter[name];
    s.addEventListener('change', () => { analysisFilter[name] = s.value; load(); });
    return s;
  };
  const counts = (obj, names = {}) => table(['', 'Questions'], Object.entries(obj).map(([k, n]) => [names[k] || k.toLowerCase(), String(n)]));
  return el('div', { class: 'stack' },
    el('div', { class: 'actions' },
      select('subject', 'Every subject', a.subjects.map((s) => [s, s])),
      select('grade', 'Every grade', Array.from({ length: 12 }, (_, i) => [String(i + 1), `Grade ${i + 1}`])),
      select('examType', 'Every examination type', a.examTypes.map((s) => [s, s]))),
    el('p', { class: 'note' }, a.disclaimer),
    el('div', { class: 'cards' }, card('Approved original questions', a.total), card('Papers', a.papers), card('Years', a.years.join(', ') || '-'), card('Without a topic', a.unclassified), card('Curriculum objectives covered', a.objectivesCovered)),
    el('h2', {}, 'Topics'),
    table(['Topic', 'Representation', 'Questions', 'Share', ...a.years.map(String)], a.topics.map((t) => [wrapped(t.topic), t.representation, String(t.questions), `${t.share}%`, ...t.byYear.map(String)])),
    el('p', {}, `Asked in two or more years: ${a.recurring.join(', ') || 'none'}.`),
    el('p', {}, `Limited coverage: ${a.limited.join(', ') || 'none'}.`),
    el('h2', {}, 'Question formats'), counts(a.formats, Q_TYPES),
    el('h2', {}, 'Difficulty'), counts(a.difficulty),
    el('h2', {}, 'How answers are verified'), counts(a.answers, ANSWER_NAMES));
}

async function knowledgeView() {
  const nodes = await api('/admin/dataset/knowledge');
  const levels = ['Country', 'Curriculum', 'Education level', 'Grade', 'Subject', 'Chapter', 'Topic', 'Objective'];
  const rows = [];
  let last = [];
  for (const node of nodes) {
    let differs = false;
    node.path.forEach((part, depth) => {
      if (!differs && part === last[depth]) return;
      differs = true;
      if (!part) return;
      const row = el('div', { class: 'level' }, `${levels[depth]}: ${part}`);
      row.style.setProperty('--depth', depth);
      rows.push(row);
    });
    const leaf = el('div', { class: 'level' }, `${node.passages} passage(s), ${node.questions} question(s): ${node.materials.join('; ') || 'no named material'}`);
    leaf.style.setProperty('--depth', 8);
    rows.push(leaf);
    last = node.path;
  }
  return el('div', { class: 'stack' }, el('p', {}, 'What students can currently learn from: published and approved material only.'), rows.length ? el('div', {}, ...rows) : el('p', {}, 'Nothing is published yet.'));
}

async function addTestCase() {
  const v = await fill('Add a test question', 'The tutor will be asked this, using the material that is published.', [
    { name: 'grade', label: 'Grade', options: Array.from({ length: 12 }, (_, i) => [String(i + 1), `Grade ${i + 1}`]), value: 8 },
    { name: 'subject', label: 'Subject', value: 'science' },
    { name: 'language', label: 'Language', options: pairs(LANGUAGE_NAMES) },
    { name: 'question', label: 'Question', multiline: true, rows: 4 },
    { name: 'expected', label: 'Words a right answer must contain (alternatives separated by |)', optional: true },
    { name: 'expectedSource', label: 'Book and page it should come from, e.g. "Biology, page 12"', optional: true },
  ]);
  if (v) await datasetChange(() => api('/admin/dataset/tests', { ...v, grade: Number(v.grade) }), 'Test question added');
}

async function runTests() {
  const candidates = [...(await api('/admin/dataset/resources?status=APPROVED')).items, ...(await api('/admin/dataset/resources?status=NEEDS_REVIEW')).items];
  const v = await fill('Run the tests', 'Run once as things are, and once including a resource, to compare before and after. Up to 20 newest questions; this can take a few minutes.', [
    { name: 'label', label: 'Name for this run' },
    { name: 'previewId', label: 'Include an unpublished resource', options: [['', 'No: published material only'], ...candidates.map((r) => [r.id, r.title])] },
  ]);
  if (!v) return;
  await datasetChange(() => api('/admin/dataset/test-runs', { label: v.label, ...(v.previewId && { previewId: v.previewId }) }), 'Run finished');
}

const scoreRow = (s) => [String(s.cases), percentText(s.accuracy), percentText(s.sourceRelevance), percentText(s.withSources), String(s.unsupported), String(s.unanswered), percentText(s.language), String(s.flagged)];
const SCORE_HEADINGS = ['Questions', 'Accuracy', 'Expected source found', 'Had a source', 'Unsupported claims', 'Unanswered', 'Right language', 'Flagged'];

async function runView(id) {
  const run = await api(`/admin/dataset/test-runs/${id}`);
  const verdict = (index, value) => async () => {
    const v = value === 'INCORRECT' ? await fill('Flag as incorrect', 'It stays flagged on this run for a reviewer.', [{ name: 'note', label: 'What is wrong' }]) : { note: '' };
    if (v) await datasetChange(() => api(`/admin/dataset/test-runs/${id}/verdict`, { index, verdict: value, note: v.note }), 'Saved');
  };
  const yes = (x) => (x === null ? '-' : x ? 'yes' : 'NO');
  return el('div', { class: 'stack' },
    el('div', { class: 'actions' }, button('Back to tests', () => { datasetRun = null; load(); })),
    el('h2', {}, `${run.label}, ${date(run.createdAt)}`),
    table(SCORE_HEADINGS, [scoreRow(run.summary)]),
    table(['Question', 'Answer', 'Checks', 'Your verdict'], run.results.map((r, i) => [
      wrapped(r.question), el('div', { class: 'wrap passage' }, r.answer || 'No answer'),
      wrapped(`Correct: ${yes(r.correct)} · Supported: ${yes(r.supported)} · Language: ${yes(r.languageOk)} · Sources: ${r.sources.join('; ') || 'none'}`),
      el('div', {}, el('div', {}, r.verdict ? `${r.verdict.toLowerCase()} ${r.note || ''}` : 'not reviewed'),
        el('span', { class: 'actions' }, button('Correct', verdict(i, 'CORRECT')), button('Incorrect', verdict(i, 'INCORRECT'))))])));
}

async function testsView() {
  if (datasetRun) return runView(datasetRun);
  const t = await api('/admin/dataset/tests');
  return el('div', { class: 'stack' },
    el('div', { class: 'cards' }, card('Extraction accuracy (approved without correction)', percentText(t.extraction.accuracy)), card('Extracted questions reviewed', t.extraction.reviewed)),
    el('div', { class: 'actions' }, button('Add test question', addTestCase), button('Run tests', () => runTests().catch((e) => say(e.message)))),
    el('h2', {}, 'Runs'),
    table(['Run', ...SCORE_HEADINGS, ''], t.runs.map((r) => [wrapped(`${r.label}${r.previewId ? ' (with unpublished resource)' : ''}, ${date(r.createdAt)}`), ...scoreRow(r.summary), button('Open', () => { datasetRun = r.id; load(); })])),
    el('h2', {}, 'Test questions'),
    table(['Where', 'Question', 'Expected', ''], t.cases.map((c) => [`Grade ${c.grade} ${c.subject}`, wrapped(c.question), wrapped(c.expected || '-'),
      button('Remove', () => datasetChange(() => api(`/admin/dataset/tests/${c.id}`, undefined, 'DELETE'), 'Removed'))])));
}

async function exportTrainingData() {
  try {
    const data = await api('/admin/dataset/training-export');
    if (!data.count) return say('Nothing to export: it needs published questions with verified answers from resources whose licence allows training.');
    saveBlob(new Blob([data.lines], { type: 'application/x-ndjson' }), 'familyguard-training-data.jsonl');
    say(`Exported ${data.count} question(s). Nothing was trained: fine-tuning is a separate, authorised step.`);
  } catch (e) { say(e.message); }
}

/** How material travels from a file to a pupil. */
const journey = () => el('ol', { class: 'journey' }, ...[['Upload', 'Books, notes, past papers'], ['Check', 'Read the text and fix it'], ['Approve', 'A reviewer signs it off'], ['Publish', 'Pupils can learn from it']]
  .map(([step, about]) => el('li', {}, el('b', {}, step), el('span', {}, about))));

views.dataset = async () => {
  const tab = (name, label) => button(label, () => { datasetTab = name; datasetOpen = null; datasetRun = null; load(); }, datasetTab === name ? { class: 'on' } : {});
  const body = await ({ classes: classesView, resources: resourcesView, analysis: analysisView, knowledge: knowledgeView, tests: testsView }[datasetTab])();
  return el('div', { class: 'stack' },
    el('div', { class: 'actions tabs' }, tab('classes', 'Classes'), tab('resources', 'Resources'), tab('analysis', 'Examination analysis'), tab('knowledge', 'Knowledge base'), tab('tests', 'Quality testing'),
      role === 'ADMIN' ? button('Export training data', exportTrainingData) : ''),
    datasetOpen || datasetRun ? '' : journey(),
    body);
};

// runs before app.js's own click handler, so the section always opens on its list
document.querySelector('[data-view=dataset]').addEventListener('click', () => { datasetOpen = null; datasetRun = null; datasetPage = 1; }, true);
