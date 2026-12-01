(function () {
    "use strict";
    const PREFIX = "residential-survey-v1:";
    const QUEUE = PREFIX + "outbox";
    const keyFor = (token, eventId) => PREFIX + JSON.stringify([token, eventId || null]);
    function fail(message, status = 400) {
        return Object.assign(new Error(message), {status, data: {message}});
    }
    async function rpc(name, body) {
        const c = window.SURVEY_CLOUD_CONFIG || {};
        if (!c.SUPABASE_URL || !c.SUPABASE_ANON_KEY) throw fail("Missing configuration", 500);
        const r = await fetch(c.SUPABASE_URL.replace(/\/+$/, "") + "/rest/v1/rpc/" + name, {
            method: "POST", headers: {apikey: c.SUPABASE_ANON_KEY, "Content-Type": "application/json"}, body: JSON.stringify(body)
        });
        let d;
        try { d = await r.json(); } catch (_) { throw fail("Invalid server response", r.ok ? 502 : r.status); }
        if (!r.ok) throw fail(d?.message || "Cloud request failed", r.status);
        return Array.isArray(d) ? d[0] : d;
    }
    function read(k, fallback) { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch (_) { return fallback; } }
    function write(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
    function check(d) { if (!d || d.error || d.success === false) throw fail(d?.error || d?.message || "Invalid survey response"); return d; }
    function requireEvent(id) { if (!id) throw fail("Missing event ID"); }
    async function load(token, eventId) {
        requireEvent(eventId);
        const k = keyFor(token, eventId);
        let event;
        try { event = check(await rpc("get_survey_by_token", {p_token: token, p_event_id: eventId})); }
        catch (e) {
            if (!(e instanceof TypeError)) { localStorage.removeItem(k); throw e; }
            event = read(k, null);
            if (!event || !(Date.parse(event.expires_at) > Date.now())) throw e;
            return {event, offline: true};
        }
        if (event.survey_event_id !== eventId) throw fail("Event mismatch");
        write(k, event);
        return {event, offline: false};
    }
    function errorMessage(error) {
        if (error instanceof TypeError) return "ارتباط با سرور برقرار نشد. لطفاً اتصال اینترنت خود را بررسی کنید.";
        if (error?.status >= 500) return "سرور موقتاً در دسترس نیست. لطفاً دوباره تلاش کنید.";
        if ([401,403,404].includes(error?.status) || /invalid.*(token|link)|access denied|not found|unauthorized|forbidden/i.test(error?.message || "")) return "شما به این پرسشنامه دسترسی ندارید یا لینک معتبر نیست.";
        return "انجام درخواست ممکن نشد. لطفاً دوباره تلاش کنید.";
    }
    async function currentState(token,eventId) {
        return check(await rpc("get_survey_by_token", {p_token:token,p_event_id:eventId}));
    }
    async function claim(token, eventId) {
        requireEvent(eventId);
        const d = check(await rpc("claim_window_survey", {p_event_id: eventId, p_access_token: token}));
        if (d.success !== true) throw fail("Claim not confirmed");
        localStorage.removeItem(keyFor(token,eventId));
        return d;
    }
    async function decline(token, eventId, responseType = "DECLINED") {
        requireEvent(eventId);
        if (!["DECLINED", "UNSURE"].includes(responseType)) throw fail("Invalid response type");
        // PostgreSQL void RPC can return an empty response body.
        const c = window.SURVEY_CLOUD_CONFIG;
        const r = await fetch(c.SUPABASE_URL.replace(/\/+$/, "") + "/rest/v1/rpc/decline_window_survey", {method:"POST", headers:{apikey:c.SUPABASE_ANON_KEY,"Content-Type":"application/json"},body:JSON.stringify({p_event_id:eventId,p_access_token:token,p_response_type:responseType})});
        if (!r.ok) throw fail("Decline not recorded",r.status);
        return {success:true};
    }
    async function send(token,eventId,answers) {
        const d = check(await rpc("submit_survey_by_token", {p_token:token,p_event_id:eventId,p_answers:answers}));
        if (d.success !== true) throw fail("Submission not confirmed");
        return d;
    }
    async function submit(token,eventId,answers) {
        requireEvent(eventId);
        const k = keyFor(token,eventId);
        let result;
        try { result = await send(token,eventId,answers); }
        catch(e) {
            if (!(e instanceof TypeError)) throw e;
            const items = read(QUEUE, {});
            items[k] = {token,eventId,answers,queued_at:new Date().toISOString(),state:"pending"};
            write(QUEUE,items);
            return {result:null,queued:true};
        }
        localStorage.removeItem(k);
        const items = read(QUEUE,{}); delete items[k]; write(QUEUE,items);
        return {result,queued:false};
    }
    let flushing;
    async function flush() {
        let sent = 0;
        for (const [k,item] of Object.entries(read(QUEUE,{}))) {
            if (item.state !== "pending") continue;
            let error;
            try { await send(item.token,item.eventId,item.answers); } catch(e) { error=e; }
            const latest=read(QUEUE,{});
            if (JSON.stringify(latest[k]) !== JSON.stringify(item)) continue;
            if (!error) { delete latest[k]; localStorage.removeItem(k); sent++; }
            else if (error.status && error.status < 500) { latest[k]={...item,state:"rejected",message:error.message}; }
            write(QUEUE,latest);
        }
        return sent;
    }
    function flushQueue() { if (!flushing) flushing=flush().finally(()=>{flushing=null;}); return flushing; }
    window.CloudSurveyApi={load,submit,claim,decline,flushQueue,errorMessage,currentState};
    window.addEventListener("online",()=>flushQueue().catch(console.error));
    if (navigator.onLine) flushQueue().catch(console.error);
})();
