import{icon}from"./icons.js?v=113";
import{empty,esc,heading}from"./ui.js?v=110";
import{avatarHtml}from"./profile-photo.js?v=110";
import{renderAbsenceBars}from"./pages-statistics.js?v=114";

const TABS=[["bars","Мой рейтинг БАРС","/rating"],["group","Рейтинг группы","/rating?view=group"]];
const averageFormat=new Intl.NumberFormat("ru",{minimumFractionDigits:2,maximumFractionDigits:2});
const markFormat=new Intl.NumberFormat("ru",{maximumFractionDigits:2});
const averageLabel=value=>value==null?"—":averageFormat.format(value);
const placeLabel=value=>value==null?"—":`№ ${Number(value)}`;
const placeClass=value=>({1:"place-gold",2:"place-silver",3:"place-bronze"}[value]||"");
const podiumAttributes=place=>place>=1&&place<=3?` data-podium="${place}"`:"";

export function ratingTabs(active){
  return `<nav class="tabs study-source-tabs rating-tabs" aria-label="Разделы рейтинга">${TABS.map(([key,title,url])=>`<a class="tab ${active===key?"active":""}" href="${url}" ${active===key?'aria-current="page"':""}>${title}</a>`).join("")}</nav>`;
}
function personalStats(average,position){
  return `<div class="group-rating-personal"><div><p class="muted">Средний балл</p><strong class="group-rating-number">${esc(averageLabel(average))}</strong></div><div><p class="muted">Место в группе</p><strong class="group-rating-number ${placeClass(position)}">${esc(placeLabel(position))}</strong></div></div>`;
}
function studentList(board,currentUser){
  return board.items.length?board.items.map(person=>`<a class="group-rating-student"${podiumAttributes(person.position)} href="/rating?view=group&amp;student=${encodeURIComponent(person.id)}"><span class="group-rating-position ${placeClass(person.position)}" aria-label="Место ${esc(person.position??"пока не определено")}"><span>${esc(placeLabel(person.position))}</span></span><span class="group-rating-student-name"><strong>${esc(person.name||"—")}</strong>${person.id===currentUser?'<span class="muted small">Вы</span>':""}</span><span class="group-rating-score" aria-label="Средний балл ${esc(averageLabel(person.average))}"><strong>${esc(averageLabel(person.average))}</strong>${icon("chevron")}</span></a>`).join(""):empty(board.group?"Участников пока нет":"Группа не подтверждена","","rating");
}
function gradeMark(value){
  const text=String(value??"").trim(),number=Number(text.replace(",","."));
  const tone=Number.isFinite(number)?number>=4.5?"good":number>=3?"pass":"low":/^зач[её]т$/i.test(text)?"good":/^не\s*зач[её]т$/i.test(text)?"low":"";
  const label=Number.isFinite(number)?markFormat.format(number):text;
  return `<span class="grade-score group-rating-mark-small ${tone}${label.length>4?" grade-score-text":""}">${esc(label||"—")}</span>`;
}
function subjectGrades(subjects){
  return subjects.length?`<div class="group-rating-subjects">${subjects.map(subject=>{
    const marks=[["Текущий балл",subject.current],["Промежуточная аттестация",subject.exam],["Итоговая оценка",subject.final],...(subject.assessments||[]).map(item=>[item.title,item.mark])].filter(([,value])=>value!=null&&value!=="");
    return `<section class="group-rating-subject"><header class="group-rating-subject-head"><h3>${esc(subject.title||"—")}</h3><span class="group-rating-subject-place ${placeClass(subject.place)}" aria-label="${subject.place==null?"Место по предмету не определено":esc(`Место по предмету ${subject.place}`)}">${esc(placeLabel(subject.place))}</span></header>${marks.length?`<dl class="group-rating-marks">${marks.map(([title,value])=>`<div><dt>${esc(title)}</dt><dd>${gradeMark(value)}</dd></div>`).join("")}</dl>`:'<p class="muted small">Оценок пока нет.</p>'}</section>`;
  }).join("")}</div>`:'<p class="muted">Выставленных оценок пока нет.</p>';
}
const pairPlural=new Intl.PluralRules("ru"),pairNumber=new Intl.NumberFormat("ru",{maximumFractionDigits:1}),pairForms={one:"пара",few:"пары",many:"пар",other:"пары"};
function absenceWithPairs(count,isHours,suffix=""){
  const pairs=isHours?count/2:count;
  return `${count}${suffix} (${pairNumber.format(pairs)} ${pairForms[pairPlural.select(pairs)]})`;
}
function attendanceSummary(attendance){
  if(attendance?.total==null)return '<p class="muted">Пропуски пока не загружены из БАРС.</p>';
  if(attendance.total===0)return `<p class="group-rating-no-absences">${icon("check")} Пропусков нет</p>`;
  const hours=attendance.unit==="hours",suffix=hours?" ч":"";
  const total=`<p class="row group-rating-absence-total">${hours?"Пропущено часов":"Всего пропусков"} <strong>${esc(absenceWithPairs(attendance.total,hours))}</strong></p>`;
  if(!Number.isInteger(attendance.excused))return `${total}<p class="muted">БАРС пока не указал причины пропусков.</p>`;
  const excused=attendance.excused>0?`<p class="muted small">По уважительной причине — ${esc(absenceWithPairs(attendance.excused,hours,suffix))}</p>`:"";
  const unclassified=attendance.unclassified||0,unexcused=Math.max(0,attendance.total-attendance.excused-unclassified);
  if(unexcused===0)return total+excused+(unclassified?'<p class="muted">Пропуски без уважительной причины пока не подтверждены.</p>':`<p class="group-rating-no-absences">${icon("check")} Пропусков без уважительной причины нет</p>`);
  const bars=renderAbsenceBars(attendance.subjects||[],"unexcused",value=>absenceWithPairs(value,hours,suffix));
  return `${total}${excused}<p class="row group-rating-absence-total">Без уважительной причины <strong>${esc(absenceWithPairs(unexcused,hours,suffix))}</strong></p>${bars||'<p class="muted small">Разбивка по предметам пока недоступна.</p>'}`;
}
async function studentCard(ctx,id){
  const back='<a class="btn rating-back" href="/rating?view=group">'+icon("left")+'К рейтингу группы</a>';
  try{
    const person=await ctx.api(`/rating/group/students/${encodeURIComponent(id)}`),podium=podiumAttributes(person.position),wings=person.position===1?icon("podiumWings","podium-symbol"):"";
    return `${ratingTabs("group")}<div class="stack group-rating-layout"><div>${back}</div><section class="card card-pad stack group-rating-profile"${podium}><div class="group-rating-portrait">${wings}${avatarHtml(person.id||id,person.name,person.avatarVersion,"large")}</div><h1>${esc(person.name||"—")}</h1>${personalStats(person.average,person.position)}</section><section class="card card-pad stack group-rating-attendance"><h2>Пропуски</h2>${attendanceSummary(person.attendance)}</section><section class="card card-pad stack"><h2>Оценки</h2>${subjectGrades(person.subjects||[])}</section></div>`;
  }catch(error){
    if(error.code!=="GROUP_RATING_CARD")throw error;
    return ratingTabs("group")+heading("Рейтинг группы","",back)+`<section class="card">${empty("Карточка недоступна","","rating")}</section>`;
  }
}

export async function renderGroupRating(ctx,query){
  const student=query.get("student");
  if(/^[a-f0-9-]{36}$/i.test(student??""))return studentCard(ctx,student);
  let board=await ctx.api("/rating/group");
  const user=ctx.state.user,id=user.id;
  const when=value=>value?"Обновлено "+new Date(value).toLocaleString("ru-RU"):"Время обновления пока неизвестно";
  const own=profile=>{
    const person=board.items.find(item=>item.id===id),node=document.querySelector("[data-rating-own]");
    if(!node?.isConnected)return;
    const version=user.avatarVersion,avatar=version?'<img class="avatar" alt="" src="/api/v1/profile/avatar/'+encodeURIComponent(id)+'?v='+encodeURIComponent(version)+'">':'';
    node.innerHTML=avatar+'<strong>'+esc(user.displayName??person?.name??"")+'</strong>'+personalStats(profile.average,person?.position)+'<p class="muted">Пропуски · '+esc(profile.absenceCount??"—")+'</p><details class="group-rating-own-grades"><summary>Мои оценки</summary>'+subjectGrades(profile.subjects??[])+'</details>';
  };
  let refreshing=false;
  const refreshReport=async(force)=>{
    const status=document.querySelector("[data-rating-report-status]");
    if(refreshing||!status)return;
    refreshing=true;
    status.textContent="Получаем данные из БАРС…";
    try{
      const response=await ctx.api("/rating/group/report",{method:"POST",body:{force},timeout:55000});
      if(!status.isConnected)return;board=response.board;
      document.querySelector("[data-rating-board]").innerHTML=studentList(board,id);
      if(response.own)own(response.own);
      status.textContent=[when(board.reportAt),response.warning].filter(Boolean).join(" · ");
    }catch(error){if(status.isConnected)status.textContent=[when(board.reportAt),error.message].join(" · ");}
    finally{refreshing=false;}
  };
  ctx.actions.refreshRatingReport=()=>refreshReport(true);
  ctx.mounted=async()=>{
    const node=document.querySelector("[data-rating-own]");
    try{const profile=await ctx.api("/rating/group/me");if(node.isConnected)own(profile);}catch(error){if(node.isConnected)node.textContent=error.message;}
    if(node.isConnected&&board.reportDue&&navigator.onLine)await refreshReport(false);
  };
  return ratingTabs("group")+heading("Рейтинг группы",board.group??"")+`<div class="stack group-rating-layout"><section class="card card-pad stack group-rating-own-card"><h2>Моя карточка</h2><div class="stack" data-rating-own aria-live="polite"><p class="muted">Загружаем оценки…</p></div></section><section class="card card-pad group-rating-own-card"><button class="btn" type="button" data-action="refreshRatingReport" data-online-only>${icon("refresh")} Обновить ведомость</button><p class="muted small mt-sm" data-rating-report-status role="status">${esc(when(board.reportAt))}</p></section><section class="card card-pad stack"><h2>Участники группы</h2><div class="stack" data-rating-board>${studentList(board,id)}</div></section></div>`;
}
