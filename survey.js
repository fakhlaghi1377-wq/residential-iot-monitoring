const params=new URLSearchParams(location.search),eventId=params.get("event"),accessToken=params.get("token");
const views={loading:document.getElementById("loading-view"),error:document.getElementById("error-view"),intro:document.getElementById("intro-view"),survey:document.getElementById("survey-form"),success:document.getElementById("success-view"),closed:document.getElementById("closed-view")};
const form=document.getElementById("survey-form"),previousButton=document.getElementById("previous-button"),nextButton=document.getElementById("next-button"),submitButton=document.getElementById("submit-button"),progressLabel=document.getElementById("progress-label"),progressBar=document.getElementById("progress-bar"),formError=document.getElementById("form-error"),airSourceStep=document.getElementById("air-source-step");
let currentStepIndex=0,loadedSurvey=null;

const imagePreloadCache = new Set();

function preloadImagesIn(element) {
    if (!element) return;

    element.querySelectorAll("img").forEach(function (img) {
        const source = img.currentSrc || img.getAttribute("src");
        if (!source) return;

        img.loading = "eager";
        img.decoding = "async";

        if (imagePreloadCache.has(source)) return;
        imagePreloadCache.add(source);

        const preloadImage = new Image();
        preloadImage.decoding = "async";
        preloadImage.src = source;
    });
}

function preloadCurrentAndNextSteps(steps, index) {
    preloadImagesIn(steps[index]);
    preloadImagesIn(steps[index + 1]);
}

function showView(name){Object.values(views).forEach(v=>v?.classList.remove("active"));views[name]?.classList.add("active")}
function showError(message){document.getElementById("error-message").textContent=message;showView("error")}
function setBusy(button,busy){button.disabled=busy;button.dataset.originalText||=button.textContent;button.textContent=busy?"در حال ثبت...":button.dataset.originalText}
function visibleSteps(){return [...document.querySelectorAll(".survey-step:not(.conditional-hidden)")]}
function hasAirflow(){return document.querySelector('input[name="air_movement"]:checked')?.value==="1"}
function syncAirSourceStep(){const show=hasAirflow();airSourceStep.classList.toggle("conditional-hidden",!show);airSourceStep.classList.toggle("hidden",!show);const inputs=[...airSourceStep.querySelectorAll('input[name="air_source"]')];inputs.forEach((input,index)=>{input.required=show&&index===0;if(!show)input.checked=false});const steps=visibleSteps();if(!steps.includes(document.querySelector(".survey-step.active")))currentStepIndex=Math.min(currentStepIndex,steps.length-1)}
function updateWizard(){syncAirSourceStep();const steps=visibleSteps();steps.forEach((step,index)=>step.classList.toggle("active",index===currentStepIndex));document.querySelectorAll(".survey-step.conditional-hidden").forEach(s=>s.classList.remove("active"));const step=steps[currentStepIndex],number=step?.dataset.number||currentStepIndex+1;progressLabel.textContent=`سؤال ${number} از ۸`;progressBar.style.width=`${(Number(number)/8)*100}%`;previousButton.classList.toggle("hidden",currentStepIndex===0);nextButton.classList.toggle("hidden",currentStepIndex===steps.length-1);submitButton.classList.toggle("hidden",currentStepIndex!==steps.length-1);preloadCurrentAndNextSteps(steps,currentStepIndex);formError.textContent="";scrollTo({top:0,behavior:"smooth"})}
function validateCurrentStep(){const step=visibleSteps()[currentStepIndex];if(!step)return false;const requiredGroups=new Set([...step.querySelectorAll('input[type="radio"][required]')].map(i=>i.name));for(const name of requiredGroups){if(!step.querySelector(`input[name="${name}"]:checked`)){formError.textContent="لطفاً یک گزینه انتخاب کنید.";return false}}for(const field of step.querySelectorAll('textarea[required],input[type="text"][required]')){if(!field.value.trim()){formError.textContent="لطفاً گزینه «سایر» را توضیح دهید.";field.focus();return false}}formError.textContent="";return true}
function updateOther(){const other=document.querySelector('input[name="opening_reason"]:checked')?.value==="other",wrap=document.getElementById("opening-reason-other-wrap"),field=document.getElementById("opening_reason_other");wrap.classList.toggle("hidden",!other);field.required=other;if(!other)field.value=""}
function formatDateTime(value){if(!value)return"زمان نامشخص";return new Date(value).toLocaleString("fa-IR",{timeZone:"Asia/Tehran",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit"})}
function closeSurvey(title,message){document.querySelector('#closed-view h2').textContent=title;document.querySelector('#closed-view p').textContent=message;showView('closed')}
async function loadSurvey(){
 if(!accessToken||!eventId){showError('شناسه رویداد یا توکن در لینک وجود ندارد.');return}
 try{const loaded=await window.CloudSurveyApi.load(accessToken,eventId);loadedSurvey=loaded.event;
 if(loadedSurvey.survey_type!=='WINDOW_OPEN'||![1,2].includes(Number(loadedSurvey.window_id))||![1,2].includes(Number(loadedSurvey.unit_id))){showError('رویداد پنجره معتبر نیست.');return}
 document.getElementById('event-time').textContent=formatDateTime(loadedSurvey.window_opened_at||loadedSurvey.scheduled_for);
 document.getElementById('occupant-code').textContent=`کد ناشناس شما: ${loadedSurvey.occupant_code||'---'}`;
 document.getElementById('event-location').textContent=`واحد ${loadedSurvey.unit_id} — پنجره ${loadedSurvey.window_id}`;
 if(loadedSurvey.status==='COMPLETED'){closeSurvey('پرسشنامه تکمیل شده است','پاسخ این رویداد قبلاً ثبت شده است.');return}
 if(!(Date.parse(loadedSurvey.expires_at)>Date.now())||['EXPIRED','UNANSWERED','CLOSED'].includes(loadedSurvey.status)){closeSurvey('مهلت پاسخ پایان یافته است','این پرسشنامه دیگر قابل تکمیل نیست.');return}
 if(loadedSurvey.status==='CLAIMED'&&!loadedSurvey.already_claimed_by_this_occupant){closeSurvey('پرسشنامه پذیرفته شده است','این پرسشنامه توسط یکی دیگر از ساکنان واحد پذیرفته شده است و نیازی به پاسخ‌دهی شما نیست.');return}
 if(!['PENDING','CLAIMED'].includes(loadedSurvey.status)){showError('وضعیت پرسشنامه معتبر نیست.');return}
 showView('intro');if(loaded.offline)document.getElementById('intro-error').textContent='برای پذیرش یا ثبت پاسخ اولیه، اتصال اینترنت لازم است.';
 }catch(error){console.error(error);showError(window.CloudSurveyApi.errorMessage(error))}
}
function getTehranTimestamp(){const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Tehran",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(new Date()),v=Object.fromEntries(parts.filter(p=>p.type!=="literal").map(p=>[p.type,p.value]));return`${v.year}-${v.month}-${v.day}T${v.hour}:${v.minute}:${v.second}+03:30`}
function numericValue(data,key){const value=data.get(key);return value===null||value===""?null:Number(value)}
async function submitSurvey(event){event.preventDefault();if(submitButton.disabled||!validateCurrentStep())return;if(!(Date.parse(loadedSurvey?.expires_at)>Date.now())){closeSurvey("مهلت پاسخ پایان یافته است","این پرسشنامه دیگر قابل تکمیل نیست.");return}const data=new FormData(form),airflow=data.get("air_movement")==="1",answers={questionnaire_version:loadedSurvey?.questionnaire_version||"EMA_WINDOW_OPEN_CLOUD_V3",opening_reason:data.get("opening_reason"),opening_reason_other:data.get("opening_reason")==="other"?String(data.get("opening_reason_other")||"").trim():null,activity:data.get("activity"),activity_other:null,thermal_sensation:numericValue(data,"thermal_sensation"),thermal_preference:numericValue(data,"thermal_preference"),air_freshness:numericValue(data,"air_freshness"),air_movement:numericValue(data,"air_movement"),hvac_mode:null,hvac_speed:null,air_source:airflow?data.get("air_source"):null,overall_comfort:numericValue(data,"overall_comfort"),answer_client_submitted_at:getTehranTimestamp(),answer_client_submitted_at_utc:new Date().toISOString(),answer_client_timezone:"Asia/Tehran"};setBusy(submitButton,true);try{const submitted=await window.CloudSurveyApi.submit(accessToken,eventId,answers);setBusy(submitButton,false);if(submitted.queued)document.querySelector("#success-view p").textContent="پاسخ روی گوشی ذخیره شد، اما هنوز در سرور ثبت نشده است. ارسال مجدد هنگام اتصال اینترنت و پیش از پایان مهلت انجام می‌شود.";showView("success")}catch(error){console.error(error);setBusy(submitButton,false);await handleActionError(error,formError)}}
async function handleActionError(error,box){
 if(!(error instanceof TypeError)){
  try{
   const state=await window.CloudSurveyApi.currentState(accessToken,eventId);
   if(state.status==='COMPLETED'){closeSurvey('پرسشنامه تکمیل شده است','این پرسشنامه قبلاً تکمیل شده است.');return}
   if(['EXPIRED','UNANSWERED','CLOSED'].includes(state.status)||!(Date.parse(state.expires_at)>Date.now())){closeSurvey('مهلت پاسخ پایان یافته است','مهلت پاسخ‌دهی به این پرسشنامه به پایان رسیده است.');return}
   if(state.status==='CLAIMED'&&!state.already_claimed_by_this_occupant){closeSurvey('پرسشنامه پذیرفته شده است','این پرسشنامه توسط یکی دیگر از ساکنان واحد پذیرفته شده است و نیازی به پاسخ‌دهی شما نیست.');return}
  }catch(refreshError){box.textContent=window.CloudSurveyApi.errorMessage(refreshError);return}
 }
 box.textContent=window.CloudSurveyApi.errorMessage(error);
}
function on(id,event,fn){document.getElementById(id)?.addEventListener(event,fn)}
function start(){currentStepIndex=0;showView("survey");updateWizard()}
let introBusy=false;
async function respondToIntro(action){
 if(introBusy||!loadedSurvey)return;
 const errorBox=document.getElementById('intro-error');errorBox.textContent='';
 if(!(Date.parse(loadedSurvey.expires_at)>Date.now())){closeSurvey('مهلت پاسخ پایان یافته است','این پرسشنامه دیگر قابل تکمیل نیست.');return}
 introBusy=true;const buttons=['claim-button','decline-button','unsure-button'].map(id=>document.getElementById(id));buttons.forEach(b=>b.disabled=true);
 try{
 if(action==='CLAIM'){const result=await window.CloudSurveyApi.claim(accessToken,eventId);if(result.success!==true)throw new Error('Claim not confirmed');loadedSurvey.status='CLAIMED';loadedSurvey.already_claimed_by_this_occupant=true;start()}
 else {if(loadedSurvey.already_claimed_by_this_occupant){errorBox.textContent='شما قبلاً این پرسشنامه را پذیرفته‌اید. لطفاً گزینه بله را انتخاب کنید.';return}await window.CloudSurveyApi.decline(accessToken,eventId,action);closeSurvey('پاسخ اولیه ثبت شد','از همکاری شما سپاسگزاریم. پرسشنامه برای فرد دیگر قابل تکمیل است.')}
 }catch(error){console.error(error);await handleActionError(error,errorBox)}
 finally{introBusy=false;buttons.forEach(b=>b.disabled=false)}
}
on('claim-button','click',()=>respondToIntro('CLAIM'));on('decline-button','click',()=>respondToIntro('DECLINED'));on('unsure-button','click',()=>respondToIntro('UNSURE'));on("previous-button","click",()=>{if(currentStepIndex>0){currentStepIndex--;updateWizard()}});on("next-button","click",()=>{if(!validateCurrentStep())return;const stepsBefore=visibleSteps();if(currentStepIndex<stepsBefore.length-1){currentStepIndex++;updateWizard()}});form.addEventListener("submit",submitSurvey);document.querySelectorAll('input[name="opening_reason"]').forEach(i=>i.addEventListener("change",updateOther));document.querySelectorAll('input[name="air_movement"]').forEach(i=>i.addEventListener("change",updateWizard));updateOther();syncAirSourceStep();preloadImagesIn(document.getElementById("intro-view"));loadSurvey();
