import {calendarFor,defaultEditors,editorKey,finishDelta,forecast,normalizeEditorName,progressFor,releaseEditor,releaseNumber,resolveShoots,statuses,today,validEditorName,materialsField} from './schedule.mjs?v=27';

const main = document.querySelector('#main');
const workspaceScroll = document.querySelector('#workspace-scroll') || document.scrollingElement;
const nav = document.querySelector('#nav');
const dialog = document.querySelector('#dialog');
const syncBadge = document.querySelector('#sync');
const toast = document.querySelector('#toast');
const sanitize = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const fmt = value => value ? value.split('-').reverse().join('.') : '—';
const state = {data:null, pending:[], page:'home', selected:null, search:'', season:1, online:false, last:'', busy:false, team:[]};
let notification;
let viewNeedsRefresh=false;
let preparedPdf;
let pdfBusy=false;
const onPages = location.origin === 'https://czbjcp2yqw-dot.github.io';
const apiRoot = onPages ? 'https://svoyaki-postproduction.v7gfckmnr2.chatgpt.site/api/' : '/api/';
if (location.hash) history.replaceState(null,'',location.pathname+location.search);
let teamSession = '';
let sessionMember = null;
const day = () => today();
function notify(message) {
  toast.textContent = message;
  clearTimeout(notification);
  notification = setTimeout(() => {toast.textContent = '';}, 4500);
}
const database = new Promise((resolve,reject) => {
  const req = indexedDB.open('svoyaki-accounts-v2',1);
  req.onupgradeneeded = () => req.result.createObjectStore('kv');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
async function disk(mode, run) {
  const db = await database;
  return new Promise((resolve,reject) => {
    const tx = db.transaction('kv',mode);
    const req = run(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req?.result);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
  });
}
const get = key => disk('readonly', store => store.get(key));
const put = (key,value) => disk('readwrite', store => store.put(value,key));
const remove = key => disk('readwrite', store => store.delete(key));
const retiredStageField = row => /^stage\/[^/]+\/(?:shoot\/[^/]+|[^/]+\/owner)$/.test(row.field);
const changeList = async () => (await disk('readonly',store => store.getAll(IDBKeyRange.bound('op:','op;'))))
  .filter(row=>!retiredStageField(row));
function savedOrQueued(field) {
  return state.pending.findLast(op=>op.field===field && (!op.error || !/\/(create|number|materialsReceived)$/.test(field)))?.value ?? state.data.fields[field]?.value;
}
const read = field => savedOrQueued(field) ?? '';
const shoots = () => resolveShoots(state.data.episodes,state.data.shoots,savedOrQueued)
  .sort((a,b)=>releaseNumber(a.number,read)-releaseNumber(b.number,read));
const planFor = number => state.data.episodes.find(episode => episode.number === number);
const episodeNumber = number => (releaseNumber(number,read)-1)%10+1;
const seasonLabel = season => season===1 ? 'Сезон 1 · 2026' : 'Сезон 2';
const seasonPicker = () => `<div class="season-picker" role="group" aria-label="Сезон">${[1,2].map(season=>
  `<button data-season="${season}" aria-pressed="${state.season===season}"><strong>${seasonLabel(season)}</strong><small>10 выпусков</small></button>`).join('')}</div>`;
const newButton = number => manager() ? `<button class="primary add-release" aria-label="Добавить выпуск" data-action="add-release"${number ? ` data-number="${number}"` : ''}>+</button>` : '';
const compute = (episode,shoot) => forecast(episode,shoot,read);
const assignedEditor = (episode,shoot) => releaseEditor(episode,shoot,savedOrQueued);
const editorName = key => defaultEditors[key] || savedOrQueued(key) || 'Не назначен';
const editorLabel = (episode,shoot) => editorName(assignedEditor(episode,shoot));
const editorField = (episode,shoot) => shoot ? `shoot/${shoot.id}/editor` : `release/${episode.number}/editor`;
const materialsChange = field => field.endsWith('/materialsReceived');
function canConfirmMaterials(episode,shoot) {
  const member=state.data.member;
  return member.role==='editor' && Boolean(member.editorKey) && assignedEditor(episode,shoot)===member.editorKey;
}
function materialsStatus(episode,shoot,interactive=false) {
  const editor=assignedEditor(episode,shoot);
  if (!editor) return '';
  const received=savedOrQueued(materialsField(episode,shoot))===editor;
  if (interactive && canConfirmMaterials(episode,shoot)) {
    return `<button type="button" role="checkbox" aria-checked="${received}" data-action="materials-received">${received?'✓':'□'} Все исходники получены</button>`;
  }
  return `<span class="muted card-editor">${received?'✓ Исходники получены':'Получение исходников не подтверждено'}</span>`;
}
const manager = () => Boolean(state.data?.member.canEdit);
const pill = value => `<span class="pill">${sanitize(value)}</span>`;
const title = (overline,heading,desc) => `<div class="eyebrow">${sanitize(overline)}</div><h1>${sanitize(heading)}</h1><p class="muted tagline">${sanitize(desc)}</p>`;
const validLink = value => {try {return new URL(value).protocol === 'https:';}catch{return false;}};
const external = (value,label) => validLink(value) ? `<a href="${sanitize(value)}" target="_blank" rel="noopener noreferrer">${sanitize(label)}</a>` : '';

async function api(path,body) {
  const headers = new Headers();
  if (body !== undefined) headers.set('Content-Type','application/json');
  if (teamSession) headers.set('X-Svoyaki-Session',teamSession);
  const response = await fetch(apiRoot+path,{
    method:body === undefined ? 'GET' : 'POST', cache:'no-store',
    headers, credentials:onPages?'omit':'same-origin', redirect:'error',
    body:body === undefined ? undefined : JSON.stringify(body), signal:AbortSignal.timeout(20000),
  });
  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    const status = response.ok ? 401 : response.status;
    throw Object.assign(new Error('Не удалось открыть рабочее пространство.'),{status});
  }
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Ошибка сервера'),{status:response.status,data});
  return data;
}
async function loadTeam() {
  try {state.team = await api('team'); render();}
  catch (error) {notify(error.message);}
}
function syncLabel() {
  const conflicts = state.pending.filter(op => op.error).length;
  syncBadge.textContent = conflicts ? `Требуется сверка · ${conflicts}` :
    state.pending.length ? `Ждёт отправки · ${state.pending.length}` :
    state.data ? state.online ? 'Синхронизировано' : 'Офлайн' : '';
}
async function synchronize() {
  if (state.busy || !navigator.onLine || !teamSession) {syncLabel();return;}
  state.busy = true;
  const viewState = () => JSON.stringify([state.data?.member,state.data?.fields,state.pending]);
  const before = viewState();
  try {
    const remote = await api('state');
    const permissionChanged=state.data && (state.data.member.accessVersion!==remote.member.accessVersion || state.data.member.canEdit!==remote.member.canEdit);
    if (permissionChanged) {
      if (dialog.open) dialog.close();
      notify(remote.member.canEdit ? 'Редактирование разрешено администратором.' : 'Администратор отключил редактирование.');
    }
    if (state.data && remote.member.id !== state.data.member.id) {
      clearCalendarPdf();
      await disk('readwrite',store=>store.delete(IDBKeyRange.bound('op:','op;')));
      state.pending = [];
    }
    state.data = remote;
    state.online = true;
    const waiting = (await changeList()).filter(op => op.member === remote.member.id).sort((a,b)=>a.order-b.order);
    for (const op of waiting) {
      if (!materialsChange(op.field) && (!remote.member.canEdit || op.accessVersion!==remote.member.accessVersion)) {
        op.error='Право редактирования изменилось. Эта правка не отправлена.';
        await put('op:'+op.id,op);
        continue;
      }
      if (op.error || waiting.some(earlier => earlier.field === op.field && earlier.order < op.order && earlier.error)) continue;
      try {
        const saved = await api('change',op);
        state.data.fields[op.field] = saved;
        await remove('op:'+op.id);
      } catch (error) {
        if (![400,403,409,422].includes(error.status)) throw error;
        op.error = error.message;
        op.server = error.data;
        await put('op:'+op.id,op);
      }
    }
    state.pending = (await changeList()).filter(op => op.member === remote.member.id).sort((a,b)=>a.order-b.order);
    await put('snapshot:'+remote.member.id,state.data);
    if (state.page==='settings' && remote.member.role==='owner') state.team=await api('team');
    if (permissionChanged) render();
    state.last = new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  } catch (error) {
    state.online = false;
    if (error.status===401) await clearSession();
    if (error.status===428) {
      state.data=null;
      const result=await api('me');
      sessionMember=result.member;
      if (dialog.open) dialog.close();
      render();
    }
  } finally {
    state.busy = false;
    syncLabel();
    viewNeedsRefresh ||= before !== viewState();
    if (viewNeedsRefresh && !dialog.open && !document.activeElement?.matches('input,textarea,select')) render();
  }
}
async function change(entries) {
  if (!manager() && entries.some(([field])=>!materialsChange(field))) throw Error('Администратор отключил редактирование.');
  for (const [field,value] of entries) {
    const previousValue=savedOrQueued(field);
    if (value===previousValue || (value==='' && previousValue==null && !field.endsWith('/editor'))) continue;
    const previous = state.pending.findLast(item => item.field === field);
    const op = {id:crypto.randomUUID(),field,value,version:previous ? previous.version+1 : state.data.fields[field]?.version || 0,
      order:Math.max(Date.now(),(state.pending.at(-1)?.order || 0)+1),member:state.data.member.id,accessVersion:state.data.member.accessVersion};
    await put('op:'+op.id,op);
    state.pending.push(op);
  }
  render();
  synchronize();
}
async function clearSession() {
  clearCalendarPdf();
  teamSession='';
  sessionMember=null;
  state.data=null;
  state.pending=[];
  state.team=[];
  state.page='home';
  if (dialog.open) dialog.close();
  await disk('readwrite',store=>store.clear());
}
function passwordInputs(changing) {
  return `<label>${changing?'Текущий пароль':'Пароль'}<input type="password" name="password" autocomplete="${changing?'current-password':'current-password'}" maxlength="200" required></label>
    ${changing?'<label>Новый пароль<input type="password" name="newPassword" autocomplete="new-password" minlength="12" maxlength="200" required></label><label>Повторите новый пароль<input type="password" name="confirmPassword" autocomplete="new-password" minlength="12" maxlength="200" required></label>':''}
    <label class="password-visibility"><input type="checkbox" data-show-password> Показать пароль</label>`;
}
async function saveSession(result) {
  teamSession=result.token;
  sessionMember=result.member;
  await put('account-session',{token:teamSession,id:sessionMember.id,authVersion:sessionMember.authVersion});
}
function login() {
  nav.hidden=true;
  syncBadge.textContent='';
  main.innerHTML=`<section class="panel narrow">${title('РАБОЧЕЕ ПРОСТРАНСТВО','СВОЯКИ','Войдите под своей учётной записью.')}
    <form class="fields" id="account-login"><label>Логин<input name="login" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
    ${passwordInputs(false)}<button class="primary">Войти</button></form></section>`;
  const form=document.querySelector('#account-login');
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const input=form.elements;
    const submit=form.querySelector('button');
    submit.disabled=true;
    try {
      const result=await api('login',{login:input.login.value,password:input.password.value});
      await disk('readwrite',store=>store.clear());
      await saveSession(result);
      form.reset();
      state.data=null;
      await synchronize();
      render();
    } catch (error) {notify(error.message);}
    finally {submit.disabled=false;}
  });
}
function card(shoot,episode) {
  const number = shoot?.number || episode?.number;
  const progress = shoot && episode ? progressFor(compute(episode,shoot).items) : null;
  return `<button class="card" data-card="${shoot?.id || 'p'+number}">${pill(number ? `СЕЗОН ${episode.season} · №${episodeNumber(number)}` : 'НУЖНО СВЯЗАТЬ С КПП')}
    <h3>${sanitize(shoot?.guest || 'Выпуск №'+episodeNumber(number))}</h3><span class="muted">${shoot ? (shoot.shot?'Снято ':'Съёмка запланирована ')+fmt(shoot.date) : 'Дата съёмки не задана'}</span>
    <span class="muted card-editor">Монтажёр: ${sanitize(editorLabel(episode,shoot))}</span>
    ${materialsStatus(episode,shoot)}
    ${progress == null ? '' : `<p class="muted">${progress.percent}% · ${progress.closed} из ${progress.total} этапов</p>`}</button>`;
}
function overview() {
  const shots = shoots();
  const tasks = shots.filter(shoot=>shoot.number && shoot.shot).flatMap(shoot => {
    const next = compute(planFor(shoot.number),shoot).items.find(item=>!['done','skipped'].includes(item.status));
    return next ? [{...next,shoot}] : [];
  });
  const due = task => task.end;
  const now = day();
  const overdue = tasks.filter(task=>due(task)<now && !task.waiting && task.status!=='waiting');
  const upcoming = tasks.filter(task=>due(task)>=now && !task.waiting && task.status!=='waiting');
  const waiting = tasks.filter(task=>task.waiting || ['waiting','review'].includes(task.status));
  const taskCards = items => items.length ? items.map(task=>`<button class="card" data-card="${task.shoot.id}"><b>${sanitize(task.label)}</b><small>${sanitize(task.shoot.guest)} · ${fmt(due(task))}</small></button>`).join('') : '<p class="muted">Пока пусто</p>';
  return title('ПРОИЗВОДСТВО · 2026/2027','СВОЯКИ','Съёмки, монтаж, согласование и сдача выпусков.')+
    `<div class="grid"><div class="card stat"><small>Проведённые съёмки</small><strong>${shots.filter(s=>s.shot).length}</strong></div><div class="card stat"><small>Выпуски в КПП</small><strong>${state.data.episodes.length}</strong></div></div>
    <h2>Сегодня</h2><div class="grid">${taskCards(upcoming.filter(task=>due(task)===now))}</div>
    <h2>Просрочено</h2><div class="grid">${taskCards(overdue)}</div><h2>Ближайшие 7 дней</h2><div class="grid">${taskCards(upcoming.filter(task=>due(task)>now && (Date.parse(due(task))-Date.parse(now))/86400000<=7))}</div>
    <h2>Ожидаем материалы или согласование</h2><div class="grid">${taskCards(waiting)}</div><h2>Отснятые выпуски</h2><div class="grid">${shots.filter(s=>s.shot).map(shoot=>card(shoot,planFor(shoot.number))).join('')}</div>`;
}
function list() {
  const shots = shoots();
  const q = state.search.toLowerCase().trim();
  const match = (shoot,episode) => `${shoot?.guest || ''} ${episode ? episodeNumber(episode.number) : ''} ${shoot?.date || ''} ${shoot ? fmt(shoot.date) : ''}`.toLowerCase().includes(q);
  const seasonEpisodes = state.data.episodes.filter(episode=>episode.season===state.season)
    .sort((a,b)=>episodeNumber(a.number)-episodeNumber(b.number));
  const registered = shots.filter(shoot=>seasonEpisodes.some(e=>e.number===shoot.number))
    .filter(shoot=>match(shoot,planFor(shoot.number)));
  const unlinked = shots.filter(shoot=>!shoot.number && match(shoot,null));
  const plans = seasonEpisodes.filter(e=>!shots.some(s=>s.number===e.number) && match(null,e));
  return title('КАТАЛОГ','Выпуски','В каждом сезоне по 10 выпусков. Выберите выпуск, чтобы открыть его этапы.')+
    seasonPicker()+
    `<div class="split release-toolbar"><input class="search" id="search" aria-label="Поиск" placeholder="Имя, номер или дата" value="${sanitize(state.search)}">${newButton()}</div>
    <h2>Добавленные выпуски</h2><div class="grid">${registered.map(s=>card(s,planFor(s.number))).join('') || '<p class="muted">Пока пусто</p>'}</div>
    <h2>Выпуски без даты съёмки</h2><div class="grid">${plans.map(e=>card(null,e)).join('') || '<p class="muted">Нет совпадений</p>'}</div>
    ${unlinked.length?`<h2>Съёмки без номера</h2><div class="grid">${unlinked.map(s=>card(s,null)).join('')}</div>`:''}`;
}
function graph() {
  const shots = shoots();
  const episodes = state.data.episodes.filter(e=>e.season===state.season)
    .sort((a,b)=>episodeNumber(a.number)-episodeNumber(b.number));
  const rows = episodes.map(episode=>{
    const shoot = shots.find(item=>item.number===episode.number);
    const {percent,closed,total,current} = progressFor(compute(episode,shoot).items);
    const number = episodeNumber(episode.number);
    const label = shoot?.guest || `Выпуск №${number}`;
    const stage = current ? `${current.label} · ${statuses[current.status]}` : 'Все этапы закрыты';
    return `<button class="graph-row" data-card="${shoot?.id || 'p'+episode.number}">
      <span class="graph-heading"><span><small>ВЫПУСК ${String(number).padStart(2,'0')}</small><strong>${sanitize(label)}</strong></span><span class="graph-percent ${percent===100?'complete':''}">${percent}%</span></span>
      <progress class="${percent===100?'complete':''}" max="100" value="${percent}" aria-label="${sanitize(label)} · выполнено этапов"></progress>
      <span class="graph-caption"><span>${sanitize(stage)}</span><small>${closed} из ${total}</small></span>
    </button>`;
  }).join('');
  const unlinked = shots.filter(shoot=>!shoot.number);
  return title('ПРОГРЕСС ПРОИЗВОДСТВА','График','Выполненные этапы по каждому выпуску, от 0 до 100%. Нажмите на строку, чтобы открыть карточку.')+
    seasonPicker()+`<div class="graph-scale" aria-hidden="true"><span>0%</span><span>25%</span><span>50%</span><span>75%</span><span>100%</span></div>
    <div class="graph-grid">${rows}</div>
    ${unlinked.length?`<h2>Съёмки без номера</h2><p class="muted">Прогресс появится после привязки к выпуску.</p><div class="grid">${unlinked.map(shoot=>card(shoot,null)).join('')}</div>`:''}`;
}
function clearCalendarPdf() {
  if (preparedPdf) URL.revokeObjectURL(preparedPdf.href);
  preparedPdf = undefined;
}
async function prepareCalendarPdf(season) {
  if (pdfBusy) return;
  const memberId = state.data.member.id;
  pdfBusy = true;
  render();
  try {
    const [snapshot,{renderCalendarPdf},{calendarFont}]=await Promise.all([
      api('state'),
      import('./calendar-pdf.mjs?v=28'),
      import('./calendar-font.mjs'),
    ]);
    if (state.data?.member.id!==memberId || snapshot.member.id!==memberId) return;
    const readSaved=field=>snapshot.fields[field]?.value;
    const shootsSaved=resolveShoots(snapshot.episodes,snapshot.shoots,readSaved);
    const plan=calendarFor(snapshot.episodes,shootsSaved,readSaved,season);
    const name=`svoyaki-kpp-${season ? 'season-'+season+'-' : ''}${today()}.pdf`;
    const file=new File([renderCalendarPdf(plan,calendarFont)],name,{type:'application/pdf'});
    const href=URL.createObjectURL(file);
    clearCalendarPdf();
    preparedPdf={file,href,season};
  } finally {
    pdfBusy = false;
    if (state.page==='calendar' && state.data) render();
  }
}
function calendarPdfActions() {
  if (!preparedPdf) return '';
  const {file,href,season}=preparedPdf;
  const canShare=navigator.share && navigator.canShare?.({files:[file]});
  return `<section class="panel">
    <h3 role="status">PDF готов · ${season ? 'сезон '+season : 'оба сезона'}</h3>
    <div class="calendar-download">
      <a class="download primary" href="${sanitize(href)}" download="${sanitize(file.name)}">Скачать PDF</a>
      <a class="download" href="${sanitize(href)}" target="_blank" rel="noopener">Открыть PDF</a>
      ${canShare?'<button class="download" data-action="share-calendar-pdf">Поделиться PDF</button>':''}
    </div>
    ${canShare?'<small>На iPhone в меню «Поделиться» выберите «Сохранить в Файлы».</small>':''}
  </section>`;
}
function calendar() {
  const {releases,unlinked}=calendarFor(state.data.episodes,shoots(),read,state.season);
  const milestone=(item,name,hasShoot)=>{
    const original=item.originalEnd;
    const projected=hasShoot ? item.end : '';
    const dateLine=(label,date)=>`<small>${label} · ${fmt(date)}${date ? ' ('+finishDelta(date,original)+')' : ''}</small>`;
    return `<span><span>${name}</span><small>Исходный КПП · ${fmt(original)}</small>
      ${dateLine('Прогноз',projected)}${dateLine('Завершено',item.actual)}</span>`;
  };
  const highlights=[['fish','Рыба'],['premaster','Предмастер'],['delivery','Сдача мастера']];
  return title('КПП · 2026/2027','Календарный план','Прогноз пересчитывается от даты съёмки выпуска. Плюс означает позже исходного КПП, минус — раньше.')+
    seasonPicker()+`<div class="calendar-download"><button data-action="calendar-pdf" data-season-download="${state.season}" class="download ${preparedPdf?'':'primary'}" ${pdfBusy?'disabled':''}>Подготовить PDF сезона ${state.season}</button><button data-action="calendar-pdf" class="download" ${pdfBusy?'disabled':''}>Подготовить оба сезона</button></div>
    ${pdfBusy?'<p role="status">Готовлю календарный план…</p>':calendarPdfActions()}
    <p class="muted">${state.pending.length?'Есть правки в очереди. В PDF попадут данные, которые уже сохранены на сервере.':'PDF формируется из сохранённых данных на момент подготовки.'}</p>
    <div class="grid">${releases.map(release=>{
      const label=release.shoot?.guest || 'Гость уточняется';
      const number=episodeNumber(release.number);
      return `<button class="card calendar-card" data-card="${release.shoot?.id || 'p'+release.number}">
        <span class="split">${pill('ВЫПУСК №'+number)}<small>${release.percent}%</small></span>
        <strong>${sanitize(label)}</strong>
        <small>${release.shoot ? (release.shoot.shot ? 'Факт съёмки · ' : 'План съёмки · ')+fmt(release.shoot.date) : 'Дата съёмки не задана'}</small>
        <span class="calendar-dates">${highlights.map(([key,name])=>milestone(release.items.find(item=>item.key===key),name,Boolean(release.shoot))).join('')}</span>
        <small>${sanitize(release.current?.label || 'Все этапы закрыты')}</small>
      </button>`;
    }).join('')}</div>
    ${unlinked.length?`<h2>Съёмки без номера</h2><div class="grid">${unlinked.map(shoot=>card(shoot,null)).join('')}</div>`:''}`;
}
function selection() {
  const shoot = shoots().find(s=>s.id===state.selected);
  return {shoot,episode:planFor(shoot ? shoot.number : Number(state.selected?.slice(1)))};
}
function detail() {
  const {shoot,episode} = selection();
  if (!shoot && !episode) return list();
  const calc = episode ? compute(episode,shoot) : null;
  const overline = episode ? `СЕЗОН ${episode.season} · ВЫПУСК №${episodeNumber(episode.number)}` : 'СЪЁМКА · НУЖНО СВЯЗАТЬ С КПП';
  return `<button data-page="episodes">← Выпуски</button><div class="actions">${title(overline,shoot?.guest || 'Выпуск №'+episodeNumber(episode.number),
    shoot ? `${shoot.shot?'Факт':'План'} съёмки ${fmt(shoot.date)}` : 'Дата съёмки не задана')}</div>
    ${episode && manager()?'<div class="actions"><button data-action="renumber">Изменить номер выпуска</button></div>':''}
    <div class="panel editor-panel"><div class="split"><div><small>Монтажёр выпуска</small><div><strong>${sanitize(editorLabel(episode,shoot))}</strong></div>${materialsStatus(episode,shoot,true)}</div>${manager()?'<button data-action="editor">Изменить монтажёра</button>':''}</div></div>
    ${shoot ? `<div class="panel"><div class="split"><div><h3>Материалы и входящие</h3><p class="muted">Монтажный план ${fmt(shoot.plan)} · расшифровка ${fmt(shoot.transcript)}</p>${external(shoot.link,'Открыть папку материалов') || '<small>Ссылка на папку пока не добавлена</small>'}</div>${manager()?'<button data-action="shoot">Изменить</button>':''}</div></div>` : ''}
    ${!shoot && episode ? `<div class="actions">${newButton(episode.number)}</div>` : ''}
    ${!episode ? `<div class="notice">Календарь появится после подтверждения номера выпуска.</div>${manager()?'<button class="primary" data-action="bind">Связать с КПП</button>':''}` :
    `<h2>Этапы производства</h2><div class="stack">${calc.items.map(item=>{
      const locked = !shoot || !manager();
      const done = item.status==='done';
      return `<div class="stage ${done?'done':''}">
        ${locked?'':`<button class="check" aria-label="${done?'Снять отметку':'Отметить готовым'}" data-check="${item.key}">${done?'✓':'□'}</button>`}
        <button data-stage="${item.key}" ${locked?'disabled':''}><strong>${sanitize(item.label)} · ${sanitize(statuses[item.status])}</strong>
        ${shoot?`<small>Прогноз · ${fmt(item.start)}–${fmt(item.end)}</small>`:''}
        <small>Дата начала · ${fmt(item.actualStart)}</small>
        <small>Дата завершения · ${fmt(item.actual)}</small>
        ${item.waiting?'<small>Ожидается монтажный план. Прогноз предварительный.</small>':''}
        </button></div>`;
    }).join('')}</div>`}`;
}
const roleLabel=role=>({owner:'Администратор',editor:'Монтажёр',manager:'Менеджер'})[role] || 'Участник';
function settings() {
  const member=state.data.member;
  return title('ДОСТУП И IPHONE','Команда',`${member.name} · ${roleLabel(member.role)} · ${member.canEdit?'Редактирование разрешено':'Только просмотр'}`)+
    `<div class="panel"><h3>Ваш аккаунт</h3><p>Логин · ${sanitize(member.login)}</p>
      ${member.role==='owner'?'<button data-action="change-password">Сменить пароль</button>':''} <button data-action="logout">Выйти</button></div>
    ${member.role==='owner'?`<h2>Участники</h2><button data-action="team">Обновить список</button><div class="stack">${state.team.map(account=>`<div class="panel fields">
      <strong>${sanitize(account.name)}</strong><small>${sanitize(account.login)} · ${roleLabel(account.role)}</small>
      <label class="password-visibility"><input type="checkbox" data-account-edit="${account.id}" data-revision="${account.revision}" ${account.canEdit?'checked':''} ${account.disabled?'disabled':''}> Разрешить редактирование</label>
      <label class="password-visibility"><input type="checkbox" data-account-block="${account.id}" data-revision="${account.revision}" ${account.disabled?'checked':''}> Аккаунт заблокирован</label>
      <div class="row"><button data-account-name="${account.id}">Изменить имя</button><button data-account-copy="${account.id}">Скопировать логин</button><button data-account-credentials="${account.id}">Логин и пароль</button><button data-account-reset="${account.id}">Сгенерировать пароль</button></div>
    </div>`).join('')}</div>`:''}
    <div class="panel"><h3>Установить на iPhone</h3><p>Откройте приложение в Safari. Нажмите «Поделиться» и выберите «На экран Домой».</p><p class="muted">Изменения синхронизируются при подключении к интернету.</p><button data-action="sync">Синхронизировать</button></div>
    ${state.pending.some(op=>op.error)?`<h2>Изменения для сверки</h2>${state.pending.filter(op=>op.error).map(op=>`<div class="notice"><b>${sanitize(fieldLabel(op.field))}</b><p>${sanitize(op.error)}</p><button data-discard="${op.id}">Удалить из очереди</button> ${manager() && op.server?.version!==undefined && op.accessVersion===member.accessVersion && !/\/(number|create|materialsReceived)$/.test(op.field)?`<button data-keep="${op.id}">Повторить мою правку</button>`:''}</div>`).join('')}`:''}`;
}
async function updateAccount(account,action,value) {
  try {return await api('account',{id:account.id,revision:account.revision,requestId:crypto.randomUUID(),action,value});}
  finally {await loadTeam();}
}
function showCopyDetails(login, password='') {
  if (state.data?.member.role!=='owner') return;
  const title= password ? 'Данные для входа' : 'Логин участника';
  const label= password ? 'Скопировать логин и пароль' : 'Скопировать логин';
  dialog.innerHTML=`<section class="fields" data-copy-details>
    <div class="split"><h2>${title}</h2><button type="button" data-action="close" aria-label="Закрыть">×</button></div>
    <textarea readonly aria-label="${title}" rows="${password ? 3 : 1}"></textarea>
    <button type="button" class="primary" data-copy-details-button>${label}</button>
    <span class="muted" role="status"></span>
  </section>`;
  const field=dialog.querySelector('textarea');
  field.value=password ? `Логин: ${login}\nПароль: ${password}` : login;
  if (!dialog.open) dialog.showModal();
}
dialog.addEventListener('close',()=>{
  if (!dialog.open && dialog.querySelector('[data-copy-details]')) dialog.replaceChildren();
});
async function copyDetails() {
  const panel=dialog.querySelector('[data-copy-details]');
  if (!panel || state.data?.member.role!=='owner') return;
  const field=panel.querySelector('textarea');
  const status=panel.querySelector('[role="status"]');
  try {
    await navigator.clipboard.writeText(field.value);
    status.textContent='Скопировано';
  } catch {
    field.focus();
    field.select();
    status.textContent='Нажмите «Копировать» в меню выделения текста.';
  }
}
function ownPassword() {
  modal('Сменить пароль',passwordInputs(true),async form=>{
    if (form.get('newPassword')!==form.get('confirmPassword')) throw Error('Новые пароли не совпадают.');
    const result=await api('password',{currentPassword:form.get('password'),password:form.get('newPassword')});
    await saveSession(result);
    await synchronize();
    notify('Пароль изменён. Другие сессии завершены.');
  },false);
}
function fieldLabel(field) {
  if (materialsChange(field)) return 'Получение исходников';
  if (field==='release-order') return 'Нумерация выпусков';
  const [group,id,key,prop] = field.split('/');
  if (group==='editor') return 'Добавлен монтажёр';
  if (group==='release') {
    const episode=planFor(Number(id));
    return `Сезон ${episode?.season} · №${episodeNumber(Number(id))} · монтажёр`;
  }
  if (group==='shoot') return `${shoots().find(x=>x.id===id)?.guest || id} · ${({number:'привязка к КПП',date:'съёмка',plan:'сценарий',transcript:'расшифровка',link:'материалы',create:'добавление выпуска',shot:'статус съёмки',editor:'монтажёр'})[key]}`;
  const stage = planFor(Number(id))?.stages.find(x=>x.key===key);
  return `Сезон ${planFor(Number(id))?.season} · №${episodeNumber(Number(id))} · ${stage?.label || key} · ${({status:'статус',actualStart:'дата начала',actual:'дата завершения',due:'ранее заданный срок',note:'заметка',link:'ссылка'})[prop]}`;
}
function render() {
  viewNeedsRefresh=false;
  syncLabel();
  if (!state.data) return login();
  nav.hidden = false;
  for (const button of nav.querySelectorAll('button')) {
    if (button.dataset.page === (state.page==='detail'?'episodes':state.page)) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  main.innerHTML = ({home:overview,episodes:list,calendar,graph,detail,settings}[state.page] || overview)();
}
function modal(heading,html,save,requiresEdit=true) {
  const accessVersion=state.data?.member.accessVersion;
  dialog.innerHTML = `<form class="fields"><div class="split"><h2>${sanitize(heading)}</h2><button type="button" data-action="close" aria-label="Закрыть">×</button></div>${html}<button class="primary">Сохранить</button></form>`;
  const form = dialog.querySelector('form');
  const editorPicker=form.elements.editor;
  if (editorPicker) editorPicker.addEventListener('change',()=>{
    const adding=editorPicker.value==='__add';
    const field=form.elements.editorName;
    field.disabled=!adding;
    field.closest('[data-editor-name]').hidden=!adding;
    if (adding) field.focus();
  });
  form.onsubmit = async event => {
    event.preventDefault();
    try {
      if (requiresEdit && (!manager() || state.data.member.accessVersion!==accessVersion)) throw Error('Право редактирования изменилось. Откройте форму заново.');
      await save(new FormData(event.target));
      if (form.isConnected) dialog.close();
    }
    catch (error) {notify(error.message);}
  };
  if (!dialog.open) dialog.showModal();
}
const input = (label,key,value,type='text') => `<label>${sanitize(label)}<input name="${key}" type="${type}" value="${sanitize(value)}"></label>`;
function editorSelect(selected='') {
  const keys=new Set([...Object.keys(defaultEditors),...Object.keys(state.data.fields),...state.pending.map(op=>op.field)]);
  const options=[...keys].filter(key=>key.startsWith('editor/')).map(key=>
    `<option value="${sanitize(key)}" ${key===selected?'selected':''}>${sanitize(editorName(key))}</option>`);
  return `<label>Монтажёр<select name="editor"><option value="">Не назначен</option>${options.join('')}<option value="__add">＋ Добавить монтажёра</option></select></label>
    <label data-editor-name hidden>Имя нового монтажёра<input name="editorName" maxlength="60" disabled></label>`;
}
function readEditorForm(form) {
  const selected=form.get('editor');
  if (selected!=='__add') return {selected,entries:[]};
  const name=normalizeEditorName(String(form.get('editorName') || ''));
  if (!validEditorName(name)) throw Error('Введите имя монтажёра, до 60 символов.');
  const key=editorKey(name);
  if (Object.hasOwn(defaultEditors,key) || savedOrQueued(key)) throw Error('Это имя уже есть в списке. Выберите его.');
  return {selected:key,entries:[[key,name]]};
}
function openEditor() {
  if (!manager()) return;
  const {shoot,episode}=selection();
  const current=assignedEditor(episode,shoot);
  modal('Монтажёр выпуска',editorSelect(current),async form=>{
    const {selected,entries}=readEditorForm(form);
    if (selected!==current) entries.push([editorField(episode,shoot),selected]);
    await change(entries);
  });
}
function openStage(key) {
  if (!manager()) return;
  const {shoot,episode} = selection();
  const item = compute(episode,shoot).items.find(x=>x.key===key);
  const prefix = `stage/${episode.number}/${key}/`;
  modal(item.label,`<label>Статус<select name="status">${Object.entries(statuses).map(([id,label])=>`<option value="${id}" ${item.status===id?'selected':''}>${label}</option>`).join('')}</select></label>
    ${input('Дата начала','actualStart',item.actualStart,'date')}${input('Дата завершения','actual',item.actual,'date')}
    ${input('Ссылка на материалы этапа','link',item.link,'url')}${external(item.link,'Открыть ссылку этапа')}
    <label>Комментарий или причина ожидания<textarea name="note" maxlength="2000">${sanitize(item.note)}</textarea></label>`,async form=>{
    const entries = [...form.entries()];
    if (form.get('status')==='done' && !form.get('actual')) entries.push(['actual',day()]);
    if (form.get('status')==='waiting' && !String(form.get('note')).trim()) throw Error('Укажите причину ожидания.');
    if (form.get('link') && !validLink(form.get('link'))) throw Error('Используйте HTTPS-ссылку.');
    await change([...new Map(entries)].map(([field,value])=>[prefix+field,value]));
  });
}
function openShoot() {
  if (!manager()) return;
  const {shoot,episode} = selection();
  const editor=assignedEditor(episode,shoot);
  modal('Материалы и даты',`${manager()?input('Имя гостя или название','guest',shoot.guest)+input('Дата съёмки','date',shoot.date,'date')+shotSelect(shoot.shot)+input('Монтажный план получен','plan',shoot.plan,'date')+input('Расшифровка передана','transcript',shoot.transcript,'date'):''}
    ${manager()?editorSelect(editor):''}${input('Ссылка на папку материалов','link',shoot.link,'url')}`,async form=>{
    if (form.get('date')==='') throw Error('Укажите дату съёмки.');
    if (form.get('link') && !validLink(form.get('link'))) throw Error('Используйте HTTPS-ссылку.');
    const old = {...shoot,shot:shoot.shot?'yes':'no'};
    const {selected,entries}=readEditorForm(form);
    if (selected!==null && selected!==editor) entries.push([editorField(episode,shoot),selected]);
    const fields = [...form.entries()].filter(([key])=>key!=='editor' && key!=='editorName').map(([key,value])=>[key,value.trim()]);
    const guest = fields.find(([key])=>key==='guest')?.[1];
    if (guest!==undefined && (!guest || guest.length>120)) throw Error('Введите имя гостя или название до 120 символов.');
    await change([...entries,...fields.filter(([key,value])=>value!==(old[key] || '')).map(([key,value])=>[`shoot/${shoot.id}/${key}`,value])]);
  });
}
function renumber() {
  if (!manager()) return;
  const {episode}=selection();
  if (!episode) return;
  const current=episodeNumber(episode.number);
  modal('Номер выпуска',`<label>Номер в сезоне ${episode.season}<select name="number">
    ${Array.from({length:10},(_,index)=>`<option value="${index+1}" ${index+1===current?'selected':''}>№${index+1}</option>`).join('')}
    </select></label><p id="number-note" class="muted"></p>`,async form=>{
    const selected=Number(form.get('number'));
    if (!Number.isInteger(selected) || selected<1 || selected>10) throw Error('Выберите номер от 1 до 10.');
    const target=(episode.season-1)*10+selected;
    const order=state.data.episodes.map(item=>releaseNumber(item.number,read));
    const previous=order[episode.number-1];
    if (previous===target) return;
    const other=order.indexOf(target);
    order[episode.number-1]=target;
    order[other]=previous;
    await change([['release-order',JSON.stringify(order)]]);
  });
  const select=dialog.querySelector('select');
  const explain=()=>{
    const selected=Number(select.value);
    const otherEpisode=state.data.episodes.find(item=>item.season===episode.season && episodeNumber(item.number)===selected);
    const other=shoots().find(item=>item.number===otherEpisode?.number);
    dialog.querySelector('#number-note').textContent=selected===current ? 'Выберите новый номер.' :
      other ? `Номера поменяются местами с выпуском «${other.guest}». Все даты, этапы и монтажёры сохранятся у своих выпусков.` :
        `Текущий выпуск получит №${selected}. Даты, этапы и монтажёр сохранятся.`;
  };
  select.addEventListener('change',explain);
  explain();
}
function bind() {
  const {shoot} = selection();
  const taken = new Set(shoots().map(s=>s.number));
  const options = state.data.episodes.filter(e=>!taken.has(e.number));
  modal('Привязать съёмку к КПП',`<label>Выпуск<select id="number" name="number" required><option value="">Выберите выпуск</option>${options.map(e=>`<option value="${e.number}">Сезон ${e.season} · №${episodeNumber(e.number)}</option>`).join('')}</select></label><p id="preview" class="muted"></p>`,form=>change([[`shoot/${shoot.id}/number`,form.get('number')]]));
  dialog.querySelector('#number').onchange = event => {
    const e = planFor(Number(event.target.value));
    const x = e ? compute(e,shoot) : null;
    dialog.querySelector('#preview').textContent = x ? `Прогноз: рыба до ${fmt(x.items.find(t=>t.key==='fish').end)}, сдача мастера до ${fmt(x.items.find(t=>t.key==='delivery').end)}.` : '';
  };
}
function shotSelect(shot) {
  return `<label>Статус съёмки<select name="shot"><option value="no">Запланирована</option><option value="yes" ${shot?'selected':''}>Снято</option></select></label>`;
}
function addRelease(prefill) {
  const occupied = new Set(shoots().map(shoot=>shoot.number));
  const available = state.data.episodes.filter(episode=>!occupied.has(episode.number));
  if (!available.length) return notify('Все 20 выпусков уже добавлены.');
  const first = available.find(e=>e.number===prefill) || available.find(e=>e.season===state.season) || available[0];
  modal('Добавить выпуск',`<label>Сезон<select name="season">${[1,2].map(season=>`<option value="${season}" ${season===first.season?'selected':''}>${seasonLabel(season)}</option>`).join('')}</select></label>
    <label>Номер выпуска<select name="number" required></select></label>
    <label>Имя гостя или название<input name="guest" maxlength="120" placeholder="Можно заполнить позже"></label>
    <label>Дата съёмки<input type="date" name="date" required></label>${shotSelect(false)}${editorSelect(assignedEditor(first))}`,async form=>{
    const number = Number(form.get('number'));
    const date = form.get('date');
    const guest = String(form.get('guest')).trim() || `Выпуск №${episodeNumber(number)}`;
    const shot = form.get('shot')==='yes';
    if (!date || !available.some(episode=>episode.number===number)) throw Error('Укажите номер выпуска и дату съёмки.');
    const {selected,entries}=readEditorForm(form);
    const details={guest,date,shot};
    if (selected!==assignedEditor(planFor(number))) details.editor=selected;
    await change([...entries,[`shoot/p${number}/create`,JSON.stringify(details)]]);
    state.season = planFor(number).season;
    state.selected = 'p'+number;
    go('detail');
    notify('Выпуск добавлен.');
  });
  const form = dialog.querySelector('form');
  const {season,number,editor}=form.elements;
  const resetFields=()=>{
    const episode=planFor(Number(number.value));
    editor.value=assignedEditor(episode);
    editor.dispatchEvent(new Event('change'));
  };
  const showNumbers = selected => {
    number.innerHTML = available.filter(e=>e.season===Number(season.value)).map(e=>`<option value="${e.number}" ${e.number===selected?'selected':''}>№${episodeNumber(e.number)}</option>`).join('');
    resetFields();
  };
  season.onchange=()=>showNumbers();
  number.onchange=resetFields;
  showNumbers(first.number);
}
function go(page) {state.page=page;render();workspaceScroll.scrollTop=0;if(page==='settings' && state.data.member.role==='owner') loadTeam();}
document.addEventListener('click',async event=>{
  const button = event.target.closest('button');
  if (!button) return;
  const d = button.dataset;
  if (button.id==='home' && state.data) return go('home');
  if (d.page) return go(d.page);
  if (d.season) {state.season=Number(d.season);return render();}
  if (d.card) {state.selected=d.card;return go('detail');}
  if (d.stage) return openStage(d.stage);
  if (d.check) {
    const {shoot,episode} = selection();
    const item = compute(episode,shoot).items.find(x=>x.key===d.check);
    const prefix = `stage/${episode.number}/${d.check}/`;
    const reopen = item.status==='done';
    return change([[prefix+'status',reopen?'working':'done'],[prefix+'actual',reopen?'':item.actual || day()]]).catch(error=>notify(error.message));
  }
  try {
    if (d.copyDetailsButton!==undefined) return await copyDetails();
    if (d.accountName || d.accountReset || d.accountCredentials || d.accountCopy) {
      const account=state.team.find(item=>item.id===(d.accountName || d.accountReset || d.accountCredentials || d.accountCopy));
      if (!account || state.data?.member.role!=='owner') return;
      if (d.accountCopy) {
        try {
          await navigator.clipboard.writeText(account.login);
          notify('Логин скопирован.');
        } catch {
          showCopyDetails(account.login);
        }
        return;
      }
      if (d.accountName) return modal('Имя участника',input('Имя','name',account.name),form=>updateAccount(account,'name',form.get('name')),false);
      if (d.accountCredentials) return modal('Логин и пароль участника',`
        <p>${sanitize(account.name)}</p>
        <label>Логин<input name="login" value="${sanitize(account.login)}" autocomplete="off" autocapitalize="none" spellcheck="false" pattern="[A-Za-z0-9]{3,30}" minlength="3" maxlength="30" required></label>
        <small>От 3 до 30 латинских букв и цифр.</small>
        <label>Новый пароль<input type="password" name="newPassword" autocomplete="new-password" minlength="12" maxlength="200"></label>
        <label>Повторите пароль<input type="password" name="confirmPassword" autocomplete="new-password" maxlength="200"></label>
        <label class="password-visibility"><input type="checkbox" data-show-password> Показать пароль</label>
        <p class="muted">Оставьте пароль пустым, чтобы сохранить текущий. После смены данных участнику потребуется войти заново.</p>`,async form=>{
          if (form.get('newPassword')!==form.get('confirmPassword')) throw Error('Пароли не совпадают.');
          const login=form.get('login').trim().toLowerCase();
          const password=form.get('newPassword');
          await updateAccount(account,'credentials',{login,password});
          if (password) showCopyDetails(login,password);
          else notify('Логин сохранён.');
        },false);
      if (!confirm('Назначить новый пароль и завершить все сессии участника?')) return;
      const result=await updateAccount(account,'reset');
      showCopyDetails(account.login,result.password);
      return;
    }
    if (d.discard || d.keep) {
      const op = state.pending.find(x=>x.id===(d.discard || d.keep));
      for (const entry of state.pending.filter(x=>x.field===op.field)) await remove('op:'+entry.id);
      state.pending = state.pending.filter(x=>x.field!==op.field);
      if (d.keep) {
        state.data.fields[op.field] = {version:op.server.version,value:op.server.value};
        await change([[op.field,op.value]]);
      } else await synchronize();
      return render();
    }
    switch (d.action) {
      case 'close': dialog.close(); break;
      case 'shoot': openShoot(); break;
      case 'editor': openEditor(); break;
      case 'materials-received': {
        const {episode,shoot}=selection();
        if (!canConfirmMaterials(episode,shoot)) break;
        const field=materialsField(episode,shoot);
        const editor=state.data.member.editorKey;
        button.disabled=true;
        try {await change([[field,savedOrQueued(field)===editor ? '' : editor]]);}
        finally {button.disabled=false;}
        break;
      }
      case 'renumber': renumber(); break;
      case 'bind': bind(); break;
      case 'add-release': addRelease(Number(d.number)); break;
      case 'calendar-pdf': await prepareCalendarPdf(d.seasonDownload ? Number(d.seasonDownload) : undefined); break;
      case 'share-calendar-pdf':
        if (preparedPdf) {
          try {await navigator.share({files:[preparedPdf.file]});}
          catch (error) {if (error.name!=='AbortError') notify('Воспользуйтесь кнопкой «Скачать PDF» или «Открыть PDF».');}
        }
        break;
      case 'sync': await synchronize(); notify(state.last ? 'Последняя синхронизация '+state.last : 'Синхронизация ожидает связи'); break;
      case 'team': await loadTeam(); break;
      case 'change-password': ownPassword(); break;
      case 'logout':
        if (state.busy) throw Error('Дождитесь завершения синхронизации.');
        if (state.pending.length && !confirm('Выйти и удалить несинхронизированные правки с этого устройства?')) return;
        try {await api('logout',{});} catch (error) {if(error.status!==401) throw error;}
        await clearSession();
        render();
        break;
    }
  } catch (error) {notify(error.message);}
});
main.addEventListener('input',event=>{
  if (event.target.id!=='search') return;
  state.search=event.target.value;
  const cursor=event.target.selectionStart;
  render();
  const search=document.querySelector('#search');
  search.focus();search.setSelectionRange(cursor,cursor);
});
window.addEventListener('online',synchronize);
window.addEventListener('pageshow',synchronize);
window.addEventListener('focus',synchronize);
document.addEventListener('visibilitychange',()=>{if (!document.hidden) synchronize();});
setInterval(()=>{if (!document.hidden) synchronize();},5000);
document.addEventListener('change',async event=>{
  const target=event.target;
  if (target.matches('[data-show-password]')) {
    for (const input of target.closest('form').querySelectorAll('input[name*=assword]')) input.type=target.checked?'text':'password';
  }
  if (target.dataset.accountEdit || target.dataset.accountBlock) {
    const account=state.team.find(item=>item.id===(target.dataset.accountEdit || target.dataset.accountBlock));
    if (!account) return;
    target.disabled=true;
    try {await updateAccount(account,target.dataset.accountEdit?'edit':'block',target.checked);}
    catch (error) {notify(error.message);}
  }
});
// Start shell updates before opening IndexedDB or waiting for the API.
if ('serviceWorker' in navigator) {
  const hadController=Boolean(navigator.serviceWorker.controller);
  let shellChanged=false;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if (!hadController || shellChanged) return;
    shellChanged=true;
    if (state.pending.length) notify('Обновление готово. Перезапустите приложение после синхронизации правок.');
    else location.reload();
  });
  navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(registration=>{
    const check=()=>{if(navigator.onLine) registration.update().catch(()=>{});};
    check();
    window.addEventListener('online',check);
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible') check();});
    setInterval(check,60000);
  }).catch(()=>{});
}
try {
  const saved=await get('account-session');
  if (saved) {
    teamSession=saved.token;
    const snapshot=await get('snapshot:'+saved.id);
    if (snapshot?.member.id===saved.id && snapshot.member.authVersion===saved.authVersion) state.data=snapshot;
    if (navigator.onLine) {
      try {sessionMember=(await api('me')).member;}
      catch (error) {if(error.status===401) await clearSession();else throw error;}
    }
    if (state.data) state.pending=(await changeList()).filter(op=>op.member===state.data.member.id).sort((a,b)=>a.order-b.order);
  }
  render();
  await synchronize();
} catch (error) {notify('Не удалось открыть приложение. '+error.message);render();}
