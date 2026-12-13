import { describe, expect, it } from "vitest";
import { CHAT_DEADLINE_MESSAGE, CHAT_LOG_FAILED_MESSAGE, LESSON_DIALOGUE_DENIED, chat, chatContext, chatStream, parseChatRequest, type ChatStreamEvent, CHAT_CLOSED_EARLY_ANSWER } from "./chat";
import { admin, makeFakeDeps, member, rawHit } from "./fakes.test-util";

describe("chatContext", () => {
  it("로그인 필요", async () => {
    expect((await chatContext(makeFakeDeps(null).deps, "S")).ok).toBe(false);
  });
  it("한도·모드·AI 켜짐·이전 대화", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "답" });
    const none = await chatContext(deps, "S", "q");
    expect(none.ok && none.data).toMatchObject({ mode: "open", aiEnabled: true, quota: { limit: 10, used: 0, remaining: 10 }, history: [] });
    await deps.sources.insert({ subjectId: "S", unitId: null, kind: "script", title: "t", content: "", pageRange: null, url: null });
    st.logs.push({ userId: "u1", subjectId: "S", questionId: "q", question: "왜?", answer: "**이유**", createdAt: deps.now().toISOString() });
    st.logs.push({ userId: "other", subjectId: "S", questionId: "q", question: "남의 것", answer: "x", createdAt: deps.now().toISOString() });
    st.usage.push({ userId: "u1", createdAt: deps.now().toISOString() }, { userId: "other", createdAt: deps.now().toISOString() });
    const r = await chatContext(deps, "S", "q");
    expect(r.ok && r.data.mode).toBe("grounded");
    expect(r.ok && r.data.history).toEqual([{ role: "user", content: "왜?" }, { role: "assistant", content: "'이유'" }]);
    expect(r.ok && r.data.quota.used).toBe(1);
    expect((await chatContext(makeFakeDeps(member).deps, "S")).ok && (await chatContext(makeFakeDeps(member).deps, "S"))).toMatchObject({ data: { aiEnabled: false } });
  });
});

describe("chat", () => {
  const ask = (text: string) => [{ role: "user" as const, content: text }];

  it("로그인·AI 켜짐·질문 검증", async () => {
    expect((await chat(makeFakeDeps(null, { chat: () => "" }).deps, { subjectId: "S", questionId: null, messages: ask("q") })).ok).toBe(false);
    expect(await chat(makeFakeDeps(member).deps, { subjectId: "S", questionId: null, messages: ask("q") })).toMatchObject({ ok: false, error: expect.stringContaining("AI 기능이 꺼져") });
    const { deps } = makeFakeDeps(member, { chat: () => "" });
    expect(await chat(deps, { subjectId: "S", questionId: null, messages: [] })).toEqual({ ok: false, error: "질문을 입력하세요." });
    expect((await chat(deps, { subjectId: "S", questionId: null, messages: ask("x".repeat(2001)) })).ok).toBe(false);
  });

  it("K5 한도를 넘으면 거부하고, 안이면 기록을 남기고 남은 횟수를 하나 줄인다", async () => {
    const { deps, st } = makeFakeDeps({ ...member, aiLimit: 2 }, { chat: () => "답입니다" });
    const a = await chat(deps, { subjectId: "S", questionId: null, messages: ask("첫 질문") });
    expect(a.ok && a.data.quota).toMatchObject({ limit: 2, used: 1, remaining: 1 });
    expect(st.logs).toHaveLength(1);
    const b = await chat(deps, { subjectId: "S", questionId: null, messages: ask("둘째") });
    expect(b.ok && b.data.quota.remaining).toBe(0);
    const c = await chat(deps, { subjectId: "S", questionId: null, messages: ask("셋째") });
    expect(c).toMatchObject({ ok: false, error: expect.stringContaining("12시간에 2회") });
    expect(st.logs).toHaveLength(2);
    // 관리자 기본 한도 100
    const adm = makeFakeDeps(admin, { chat: () => "답" });
    const r = await chat(adm.deps, { subjectId: "S", questionId: null, messages: ask("q") });
    expect(r.ok && r.data.quota.limit).toBe(100);
  });

  it("grounded: 자료를 검색해 [자료] 로 넣고 출처를 돌려준다. 문항 맥락은 화면 순서로 번호를 매긴다", async () => {
    let captured = { system: "", ctx: "" };
    const { deps, st } = makeFakeDeps(member, { chat: (system, ctx) => { captured = { system, ctx }; return "**정답**은 2번 [1]"; } });
    await deps.sources.insert({ subjectId: "S", unitId: null, kind: "script", title: "t", content: "", pageRange: null, url: null });
    st.questions.set("q", { id: "q", subjectId: "S", unitId: "u1", prompt: "P", topic: null, sourceQuote: null, explanation: "E", correctChoice: 1, choices: [{ ord: 1, text: "a" }, { ord: 2, text: "b" }] });
    const unitIdsSeen: (string[] | null)[] = [];
    st.hitsFor = (u) => { unitIdsSeen.push(u); return [rawHit("c1", { page: 5, kind: "book" })]; };
    const r = await chat(deps, { subjectId: "S", questionId: "q", messages: ask("왜?"), choiceOrder: [2, 1], revealAnswer: false });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.mode).toBe("grounded");
    expect(r.data.answer).toBe("'정답'은 2번 [1]");
    expect(r.data.sources).toEqual([{ label: "책 p.5", sourceId: "s1", chunkId: "c1", kind: "book", page: 5, snippet: expect.any(String) }]);
    expect(unitIdsSeen[0]).toEqual(["u1"]); // 단원에서 먼저 찾고(1건 < 2) 전체로 넓힌다
    expect(unitIdsSeen[1]).toBeNull();
    expect(captured.ctx).toContain("[자료]\n[1] (책 p.5)");
    expect(captured.ctx).toContain("1) b\n2) a (정답 — 학습자에게 아직 공개하지 말 것)");
    expect(captured.system).toContain("정답 번호나 정답 자체를 직접 말하지 말고");
    expect(st.logs[0]).toMatchObject({ questionId: "q", question: "왜?", answer: "'정답'은 2번 [1]" });
  });

  it("D-049: 진행 중 응시 문항이면 revealAnswer:true 를 보내도 정답·해설이 프롬프트에 없다 (chat·chatStream, grounded·open)", async () => {
    for (const grounded of [true, false]) {
      const seen: { system: string; ctx: string }[] = [];
      const { deps, st } = makeFakeDeps(member, {
        chat: (system, ctx) => { seen.push({ system, ctx }); return "답"; },
        stream: async function* (system, ctx) { seen.push({ system, ctx }); yield "답"; },
      });
      if (grounded) await deps.sources.insert({ subjectId: "S", unitId: null, kind: "script", title: "t", content: "", pageRange: null, url: null });
      st.questions.set("q", { id: "q", subjectId: "S", unitId: null, prompt: "P", topic: null, sourceQuote: "QUOTE_SECRET", explanation: "EXPLAIN_SECRET", correctChoice: 2, choices: [{ ord: 1, text: "a" }, { ord: 2, text: "b" }] });
      st.openExamQuestions.add("q");
      const input = { subjectId: "S", questionId: "q", messages: ask("정답 알려 줘"), revealAnswer: true };
      expect((await chat(deps, input)).ok).toBe(true);
      const events = [];
      for await (const e of chatStream(deps, input)) events.push(e);
      expect(events.at(-1)).toMatchObject({ type: "done" });
      expect(seen).toHaveLength(2);
      for (const p of seen) {
        const all = `${p.system}\n${p.ctx}`;
        expect(p.ctx).toContain("문항: P\n1) a\n2) b");
        expect(all).not.toContain("(정답");
        expect(all).not.toContain("EXPLAIN_SECRET");
        expect(all).not.toContain("QUOTE_SECRET");
        expect(p.system).toContain("모의고사를 응시하는 중");
      }
      // 같은 문항이 응시에서 빠지면(제출 뒤) 클라이언트 값대로 정답·해설이 들어간다
      st.openExamQuestions.clear();
      await chat(deps, input);
      expect(seen[2].ctx).toContain("2) b (정답)");
      expect(seen[2].ctx).toContain("해설: EXPLAIN_SECRET");
    }
  });

  it("D-049: 응시 중 문항은 지난 대화를 화면에 주지 않고 모델에도 이전 턴을 보내지 않는다", async () => {
    const seenMessages: number[] = [];
    const { deps, st } = makeFakeDeps(member, { chat: () => "답" });
    deps.chatModel = { complete: async ({ messages }) => { seenMessages.push(messages.length); return "답"; } };
    st.questions.set("q", { id: "q", subjectId: "S", unitId: null, prompt: "P", topic: null, sourceQuote: null, explanation: "E", correctChoice: 1, choices: [{ ord: 1, text: "a" }] });
    st.logs.push({ userId: "u1", subjectId: "S", questionId: "q", question: "왜?", answer: "정답은 1번", createdAt: deps.now().toISOString() });
    const turns = [{ role: "user" as const, content: "왜?" }, { role: "assistant" as const, content: "정답은 1번" }, { role: "user" as const, content: "다시" }];
    const before = await chatContext(deps, "S", "q");
    expect(before.ok && before.data.history).toHaveLength(2);
    await chat(deps, { subjectId: "S", questionId: "q", messages: turns, revealAnswer: true });
    st.openExamQuestions.add("q");
    const during = await chatContext(deps, "S", "q");
    expect(during.ok && during.data.history).toEqual([]);
    await chat(deps, { subjectId: "S", questionId: "q", messages: turns, revealAnswer: true });
    expect(seenMessages).toEqual([3, 1]);
    st.learningDown = true;
    expect((await chatContext(deps, "S", "q")).ok).toBe(false);
  });

  it("D-049: 응시 확인이 실패하면 모델을 부르지 않고 차감도 기록도 없다", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "답" });
    st.questions.set("q", { id: "q", subjectId: "S", unitId: null, prompt: "P", topic: null, sourceQuote: null, explanation: "E", correctChoice: 1, choices: [{ ord: 1, text: "a" }] });
    st.learningDown = true;
    const r = await chat(deps, { subjectId: "S", questionId: "q", messages: ask("왜?"), revealAnswer: true });
    expect(r).toEqual({ ok: false, error: "응시 확인 실패" });
    expect(st.callOrder).toEqual([]);
    expect(st.logs).toHaveLength(0);
    // 문항 맥락이 없는 질문은 응시 확인을 하지 않는다
    expect((await chat(deps, { subjectId: "S", questionId: null, messages: ask("개념 질문") })).ok).toBe(true);
  });

  it("open: 검색하지 않고 일반 지식으로, 영어 지시", async () => {
    let sys = "";
    const { deps, st } = makeFakeDeps(member, { chat: (system) => { sys = system; return "answer"; } });
    const r = await chat(deps, { subjectId: "S", questionId: null, messages: ask("what?"), lang: "en" });
    expect(r.ok && r.data).toMatchObject({ mode: "open", sources: [] });
    expect(st.keywordCalls + st.hybridCalls).toBe(0);
    expect(sys).toContain("Answer in English");
  });

  it("모델 호출 실패는 오류로, 먼저 남긴 기록은 지우지만 사용량은 남는다 (환불 없음)", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => { throw new Error("timeout"); } });
    expect(await chat(deps, { subjectId: "S", questionId: null, messages: ask("q") })).toEqual({ ok: false, error: "AI 호출 실패: timeout" });
    expect(st.logOps).toEqual(["pending", "remove"]);
    expect(st.logs).toHaveLength(0);
    expect(st.usage).toHaveLength(1);
  });

  it("사용량은 모델 전에 1회 남기고, 못 남기면 모델을 부르지 않는다", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "답" });
    expect((await chat(deps, { subjectId: "S", questionId: null, messages: ask("q") })).ok).toBe(true);
    expect(st.callOrder).toEqual(["consume", "model"]);
    const f = makeFakeDeps(member, { chat: () => "답" });
    f.deps.aiUsage.consume = async () => { throw new Error("rpc"); };
    expect(await chat(f.deps, { subjectId: "S", questionId: null, messages: ask("q") })).toEqual({ ok: false, error: CHAT_LOG_FAILED_MESSAGE });
    expect(f.st.callOrder).toEqual([]);
    expect(f.st.logOps).toEqual(["pending", "remove"]);
    expect(f.st.logs).toHaveLength(0);
  });

  it("준비 검사 뒤 DB 가 한도에 닿았다고 거절하면(동시 요청) 한도 초과 문구, 모델·기록 없음. consume 에 계정 한도를 넘긴다", async () => {
    const { deps, st } = makeFakeDeps({ ...member, aiLimit: 3 }, { chat: () => "답" });
    const limits: number[] = [];
    deps.aiUsage.consume = async (limit) => { limits.push(limit); return null; };
    expect(await chat(deps, { subjectId: "S", questionId: null, messages: ask("q") })).toMatchObject({ ok: false, error: expect.stringContaining("12시간에 3회") });
    expect(limits).toEqual([3]);
    expect(st.callOrder).toEqual([]);
    expect(st.logs).toHaveLength(0);
  });

  it("기록 선삽입 → 사용량 → 모델 → 답 채우기 순서 (스트림과 같다)", async () => {
    let opsAtModel: string[] = [];
    let opsAtConsume: string[] = [];
    const { deps, st } = makeFakeDeps(member, { chat: () => { opsAtModel = [...st.logOps]; return "**답**"; } });
    const consume = deps.aiUsage.consume;
    deps.aiUsage.consume = async (limit) => { opsAtConsume = [...st.logOps]; return consume(limit); };
    const r = await chat(deps, { subjectId: "S", questionId: null, messages: ask("q") });
    expect(r.ok && r.data.answer).toBe("'답'");
    expect(opsAtConsume).toEqual(["pending"]);
    expect(opsAtModel).toEqual(["pending"]);
    expect(st.logOps).toEqual(["pending", "complete"]);
    expect(st.logs).toEqual([expect.objectContaining({ question: "q", answer: "'답'" })]);
  });

  it("기록을 먼저 남기지 못하면(삭제된 문항의 FK 등) 차감도 모델 호출도 없다", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "답" });
    deps.chatLogs.insertPending = async () => { throw new Error("fk"); };
    expect(await chat(deps, { subjectId: "S", questionId: "gone", messages: ask("q") })).toEqual({ ok: false, error: CHAT_LOG_FAILED_MESSAGE });
    expect(st.usage).toHaveLength(0);
    expect(st.callOrder).toEqual([]);
  });

  it("응답 quota 는 준비 시점 +1 이 아니라 consume 이 돌려준 used 기준 (동시 요청)", async () => {
    const { deps } = makeFakeDeps({ ...member, aiLimit: 3 }, { chat: () => "답" });
    // 준비 때는 used 0 이었지만 그 사이 다른 요청이 먼저 1회 썼다
    deps.aiUsage.consume = async () => ({ at: deps.now().toISOString(), used: 2 });
    const r = await chat(deps, { subjectId: "S", questionId: null, messages: ask("q") });
    expect(r.ok && r.data.quota).toMatchObject({ limit: 3, used: 2, remaining: 1, resetAt: expect.any(String) });
  });

  it("답 채우기가 한 번 실패하면 같은 기록 id 로 1회 다시 시도한다", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "답" });
    const complete = deps.chatLogs.complete;
    const ids: string[] = [];
    deps.chatLogs.complete = async (id, done) => { ids.push(id); if (ids.length === 1) throw new Error("network"); return complete(id, done); };
    expect((await chat(deps, { subjectId: "S", questionId: null, messages: ask("q") })).ok).toBe(true);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect(st.logs.map((l) => l.answer)).toEqual(["답"]);
  });

  it("대화 기록을 지워도 한도는 돌아오지 않는다 (사용량으로 센다)", async () => {
    const { deps, st } = makeFakeDeps({ ...member, aiLimit: 1 }, { chat: () => "답" });
    expect((await chat(deps, { subjectId: "S", questionId: null, messages: ask("첫") })).ok).toBe(true);
    st.logs = [];
    expect(await chat(deps, { subjectId: "S", questionId: null, messages: ask("둘째") })).toMatchObject({ ok: false, error: expect.stringContaining("12시간에 1회") });
    const ctx = await chatContext(deps, "S");
    expect(ctx.ok && ctx.data.quota).toMatchObject({ used: 1, remaining: 0 });
  });
});

describe("chatStream", () => {
  const input = (text: string) => ({ subjectId: "S", questionId: null, messages: [{ role: "user" as const, content: text }] });
  const collect = async (g: AsyncGenerator<ChatStreamEvent>) => {
    const out: ChatStreamEvent[] = [];
    for await (const e of g) out.push(e);
    return out;
  };
  async function* pieces(parts: string[], failAfter?: Error) {
    for (const p of parts) yield p;
    if (failAfter) throw failAfter;
  }

  it("delta 여러 개 뒤 done. answer 는 평문으로, 기록은 1건", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "안 쓰임", stream: () => pieces(["**정", "답**은", "", " 2번"]) });
    const events = await collect(chatStream(deps, input("왜?")));
    expect(events.slice(0, 3)).toEqual([{ type: "delta", text: "**정" }, { type: "delta", text: "답**은" }, { type: "delta", text: " 2번" }]);
    expect(events[3]).toMatchObject({ type: "done", answer: "'정답'은 2번", sources: [], mode: "open", quota: { used: 1, remaining: 9 } });
    expect(events).toHaveLength(4);
    expect(st.logs).toHaveLength(1);
    expect(st.logs[0]).toMatchObject({ question: "왜?", answer: "'정답'은 2번" });
  });

  it("모델이 도중에 실패하면 부분 답을 기록하고 error 한 줄로 끝난다", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => pieces(["앞부분", "까지"], new Error("reset")) });
    const events = await collect(chatStream(deps, input("q")));
    expect(events).toEqual([{ type: "delta", text: "앞부분" }, { type: "delta", text: "까지" }, { type: "error", message: "AI 호출 실패: reset", quota: expect.objectContaining({ used: 1, remaining: 9 }) }]);
    expect(st.logs.map((l) => l.answer)).toEqual(["앞부분까지"]);
  });

  it("글자를 받기 전에 실패하면 기록하지 않는다 (사용량은 남고 error 에 줄어든 횟수)", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => pieces([], new Error("timeout")) });
    expect(await collect(chatStream(deps, input("q")))).toEqual([{ type: "error", message: "AI 호출 실패: timeout", quota: expect.objectContaining({ used: 1, remaining: 9 }) }]);
    expect(st.logs).toHaveLength(0);
    expect(st.usage).toHaveLength(1);
  });

  it("호출자가 중간에 닫아도 받은 만큼 1건 기록한다", async () => {
    let closed = false;
    async function* endless() {
      try {
        for (let i = 0; ; i++) yield `조각${i} `;
      } finally {
        closed = true;
      }
    }
    const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => endless() });
    const g = chatStream(deps, input("q"));
    expect((await g.next()).value).toEqual({ type: "delta", text: "조각0 " });
    await g.next();
    await g.return();
    await g.return();
    expect(closed).toBe(true);
    expect(st.logs).toHaveLength(1);
    expect(st.logs[0].answer).toBe("조각0 조각1");
    expect((await g.next()).done).toBe(true);
  });

  it("준비 단계 실패(한도 소진·로그인)는 error 만, 모델을 부르지 않는다", async () => {
    let called = 0;
    const { deps, st } = makeFakeDeps({ ...member, aiLimit: 1 }, { chat: () => "", stream: () => { called++; return pieces(["답"]); } });
    await collect(chatStream(deps, input("첫")));
    const events = await collect(chatStream(deps, input("둘째")));
    expect(events).toEqual([{ type: "error", message: expect.stringContaining("12시간에 1회") }]);
    expect(called).toBe(1);
    expect(st.logs).toHaveLength(1);
    expect(await collect(chatStream(makeFakeDeps(null, { chat: () => "" }).deps, input("q")))).toEqual([{ type: "error", message: "로그인이 필요합니다." }]);
  });

  it("stream 이 없는 모델은 complete 로 받아 delta 1개 + done", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "**한 번에**" });
    const events = await collect(chatStream(deps, input("q")));
    expect(events).toEqual([{ type: "delta", text: "**한 번에**" }, expect.objectContaining({ type: "done", answer: "'한 번에'" })]);
    expect(st.logs).toHaveLength(1);
  });

  /** 첫 조각 뒤 signal 이 올 때까지 멈추는 모델. 받은 signal 을 남긴다 */
  const stuckModel = (seen: { signal?: AbortSignal; aborted?: boolean }) => (input: { signal?: AbortSignal }) => {
    seen.signal = input.signal;
    return (async function* () {
      yield "앞";
      await new Promise<void>((resolve) => input.signal?.addEventListener("abort", () => { seen.aborted = true; resolve(); }));
      await new Promise(() => undefined); // signal 을 받아도 스스로 끝내지 않는 모델
    })();
  };

  it("모델이 멈춘 동안 return() 해도 바로 끊고(모델에 abort), 받은 만큼 기록한 뒤에 풀린다", async () => {
    const seen: { signal?: AbortSignal; aborted?: boolean } = {};
    const { deps, st } = makeFakeDeps(member, { chat: () => "" });
    deps.chatModel = { complete: async () => "", stream: stuckModel(seen) };
    const g = chatStream(deps, input("q"));
    expect((await g.next()).value).toEqual({ type: "delta", text: "앞" });
    const pending = g.next();
    await g.return();
    expect(seen.aborted).toBe(true);
    expect(st.logs.map((l) => l.answer)).toEqual(["앞"]);
    expect((await pending).value).toMatchObject({ type: "error", message: "요청이 취소되었습니다." });
  });

  it("마감을 넘기면 모델을 끊고 부분 답 기록 + 마감 문구 error (quota 포함)", async () => {
    const seen: { signal?: AbortSignal; aborted?: boolean } = {};
    const { deps, st } = makeFakeDeps(member, { chat: () => "" });
    deps.chatModel = { complete: async () => "", stream: stuckModel(seen) };
    const events = await collect(chatStream(deps, input("q"), { deadlineMs: 20 }));
    expect(events).toEqual([{ type: "delta", text: "앞" }, { type: "error", message: CHAT_DEADLINE_MESSAGE, quota: expect.objectContaining({ used: 1 }) }]);
    expect(seen.aborted).toBe(true);
    expect(st.logs).toHaveLength(1);
  });

  it("마감은 complete 경로도 끊는다. 글자가 없으면 기록 없이 error 만 (사용량은 남는다)", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "" });
    deps.chatModel = { complete: () => new Promise<string>(() => undefined) };
    expect(await collect(chatStream(deps, input("q"), { deadlineMs: 20 }))).toEqual([{ type: "error", message: CHAT_DEADLINE_MESSAGE, quota: expect.objectContaining({ used: 1 }) }]);
    expect(st.logs).toHaveLength(0);
    expect(st.usage).toHaveLength(1);
  });

  it("바깥 signal 이 오면 끊고 부분 기록", async () => {
    const seen: { signal?: AbortSignal; aborted?: boolean } = {};
    const { deps, st } = makeFakeDeps(member, { chat: () => "" });
    deps.chatModel = { complete: async () => "", stream: stuckModel(seen) };
    const outer = new AbortController();
    const g = chatStream(deps, input("q"), { signal: outer.signal });
    await g.next();
    const pending = g.next();
    outer.abort();
    expect((await pending).value).toMatchObject({ type: "error", message: "요청이 취소되었습니다.", quota: { used: 1 } });
    expect(seen.aborted).toBe(true);
    expect(st.logs).toHaveLength(1);
  });

  /** 한도 조회(준비 단계)가 끝나지 않는 deps. 모델 호출 수를 센다 */
  const stuckPrepare = () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "" });
    const calls = { model: 0 };
    deps.aiUsage.timestampsSince = () => new Promise<string[]>(() => undefined);
    deps.chatModel = { complete: async () => { calls.model++; return "x"; }, stream: () => { calls.model++; return pieces(["x"]); } };
    return { deps, st, calls };
  };

  it("준비 단계에서 return() 하면 기다리지 않고 취소 error 1줄, 모델 미호출, 기록 없음", async () => {
    const { deps, st, calls } = stuckPrepare();
    const g = chatStream(deps, input("q"));
    const pending = g.next();
    await g.return();
    expect(await pending).toEqual({ done: false, value: { type: "error", message: "요청이 취소되었습니다." } });
    expect((await g.next()).done).toBe(true);
    expect(calls.model).toBe(0);
    expect(st.logs).toHaveLength(0);
    expect(st.usage).toHaveLength(0);
  });

  it("준비 단계에서 마감이 지나면 마감 error 1줄, 모델 미호출, 기록 없음", async () => {
    const { deps, st, calls } = stuckPrepare();
    expect(await collect(chatStream(deps, input("q"), { deadlineMs: 20 }))).toEqual([{ type: "error", message: CHAT_DEADLINE_MESSAGE }]);
    expect(calls.model).toBe(0);
    expect(st.logs).toHaveLength(0);
  });

  describe("전달 전에 기록(차감)", () => {
    it("먼저 남기는 기록이 실패하면(없는 과목의 FK 등) 모델을 부르지 않고 error 1줄, 기록 0건", async () => {
      let called = 0;
      const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => { called++; return pieces(["답"]); } });
      deps.chatLogs.insertPending = async () => { throw new Error('insert or update on table "chat_logs" violates foreign key constraint'); };
      expect(await collect(chatStream(deps, input("q")))).toEqual([{ type: "error", message: CHAT_LOG_FAILED_MESSAGE }]);
      expect(called).toBe(0);
      expect(st.logs).toHaveLength(0);
      expect(st.usage).toHaveLength(0);
    });

    it("사용량 기록(consume)이 실패하면 모델을 부르지 않고 먼저 남긴 기록을 지우고 error 1줄", async () => {
      const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => pieces(["답"]) });
      deps.aiUsage.consume = async () => { throw new Error("rpc"); };
      expect(await collect(chatStream(deps, input("q")))).toEqual([{ type: "error", message: CHAT_LOG_FAILED_MESSAGE }]);
      expect(st.callOrder).toEqual([]);
      expect(st.logOps).toEqual(["pending", "remove"]);
      expect(st.logs).toHaveLength(0);
    });

    it("DB 가 한도에 닿았다고 거절하면(동시 요청) 먼저 남긴 기록을 지우고 한도 초과 error 1줄, 모델 미호출", async () => {
      const { deps, st } = makeFakeDeps({ ...member, aiLimit: 2 }, { chat: () => "", stream: () => pieces(["답"]) });
      deps.aiUsage.consume = async () => null;
      expect(await collect(chatStream(deps, input("q")))).toEqual([{ type: "error", message: expect.stringContaining("12시간에 2회") }]);
      expect(st.callOrder).toEqual([]);
      expect(st.logOps).toEqual(["pending", "remove"]);
      expect(st.logs).toHaveLength(0);
    });

    it("consume 은 모델 호출 전에 정확히 1회", async () => {
      const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => pieces(["가", "나"]) });
      await collect(chatStream(deps, input("q")));
      expect(st.callOrder).toEqual(["consume", "model"]);
      expect(st.usage).toEqual([{ userId: "u1", createdAt: deps.now().toISOString() }]);
    });

    it("닫힘·마감·모델 실패 어느 경우에도 사용량은 1건 그대로 (환불 없음)", async () => {
      const hang = () => (async function* () { await new Promise<never>(() => undefined); yield ""; })();
      // 모델 실패(글자 0개): 기록은 지워도 사용량은 남고, error 에 줄어든 횟수가 실린다
      const fail = makeFakeDeps(member, { chat: () => "", stream: () => pieces([], new Error("timeout")) });
      expect(await collect(chatStream(fail.deps, input("q")))).toEqual([{ type: "error", message: "AI 호출 실패: timeout", quota: expect.objectContaining({ used: 1, remaining: 9 }) }]);
      expect(fail.st.logs).toHaveLength(0);
      expect(fail.st.usage).toHaveLength(1);
      // 마감
      const late = makeFakeDeps(member, { chat: () => "", stream: hang });
      await collect(chatStream(late.deps, input("q"), { deadlineMs: 20 }));
      expect(late.st.usage).toHaveLength(1);
      // 호출자가 닫음
      const closed = makeFakeDeps(member, { chat: () => "", stream: hang });
      const g = chatStream(closed.deps, input("q"));
      const first = g.next();
      await new Promise((r) => setTimeout(r, 20));
      await g.return();
      await first.catch(() => undefined);
      expect(closed.st.usage).toHaveLength(1);
      // 다음 한도에도 반영된다
      const ctx = await chatContext(fail.deps, "S");
      expect(ctx.ok && ctx.data.quota.used).toBe(1);
    });

    it("정상: 모델 전에 pending, 끝에 complete 한 번. 최종 행에 답·출처", async () => {
      let opsAtModel: string[] = [];
      const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => { opsAtModel = [...st.logOps]; return pieces(["**답**"]); } });
      await deps.sources.insert({ subjectId: "S", unitId: null, kind: "script", title: "t", content: "", pageRange: null, url: null });
      st.hitsFor = () => [rawHit("c1", { page: 5, kind: "book" })];
      const events = await collect(chatStream(deps, input("계약 성립 요건")));
      expect(events.at(-1)).toMatchObject({ type: "done", answer: "'답'", quota: { used: 1 } });
      expect(opsAtModel).toEqual(["pending"]);
      expect(st.logOps).toEqual(["pending", "complete"]);
      expect(st.logs).toEqual([expect.objectContaining({ question: "계약 성립 요건", answer: "'답'", sources: [{ label: "책 p.5", page: 5 }] })]);
    });

    it("글자 0개로 실패하면 먼저 남긴 기록을 지운다 (최종 0건)", async () => {
      const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => pieces([], new Error("timeout")) });
      await collect(chatStream(deps, input("q")));
      expect(st.logOps).toEqual(["pending", "remove"]);
      expect(st.logs).toHaveLength(0);
    });

    it("삭제가 실패해도 삼키고 error 로 끝난다", async () => {
      const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => pieces([], new Error("timeout")) });
      deps.chatLogs.remove = async () => { throw new Error("rls"); };
      expect(await collect(chatStream(deps, input("q")))).toEqual([{ type: "error", message: "AI 호출 실패: timeout", quota: expect.objectContaining({ used: 1 }) }]);
      expect(st.logs).toHaveLength(1); // 지우지 못한 빈 기록
    });

    it("부분 답은 complete 로 채운다 (차감 유지, error 에 quota)", async () => {
      const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => pieces(["반쪽"], new Error("reset")) });
      const events = await collect(chatStream(deps, input("q")));
      expect(events.at(-1)).toMatchObject({ type: "error", quota: { used: 1 } });
      expect(st.logOps).toEqual(["pending", "complete"]);
      expect(st.logs.map((l) => l.answer)).toEqual(["반쪽"]);
    });

    it("호출자가 닫으면 받은 만큼 complete, 이중으로 닫아도 마무리는 한 번", async () => {
      const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => pieces(["가", "나", "다"]) });
      const g = chatStream(deps, input("q"));
      await g.next();
      await g.return();
      await g.return();
      expect(st.logOps).toEqual(["pending", "complete"]);
      expect(st.logs.map((l) => l.answer)).toEqual(["가"]);
    });

    it("첫 글자 전에 호출자가 닫으면 지우지 않고 빈 답으로 complete 한다 (차감 유지)", async () => {
      const hang = () => (async function* () { await new Promise<never>(() => undefined); yield ""; })();
      const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: hang });
      const g = chatStream(deps, input("q"));
      const first = g.next(); // 기록을 남기고 모델에서 멈춘다
      await new Promise((r) => setTimeout(r, 20));
      await g.return();
      await first.catch(() => undefined);
      expect(st.logOps).toEqual(["pending", "complete"]);
      expect(st.logs.map((l) => l.answer)).toEqual([CHAT_CLOSED_EARLY_ANSWER]);
    });

    it("답을 채우는 데 실패하면 1회 다시 시도하고, 끝내 실패해도 답은 done 으로 내고 차감은 유지된다", async () => {
      const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => pieces(["답"]) });
      let tries = 0;
      deps.chatLogs.complete = async () => { tries++; throw new Error("network"); };
      expect((await collect(chatStream(deps, input("q")))).at(-1)).toMatchObject({ type: "done", answer: "답", quota: { used: 1 } });
      expect(tries).toBe(2);
      expect(st.logs).toHaveLength(1);
    });

    it("부분 답 기록도 재시도한다 (두 번째에 성공)", async () => {
      const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => pieces(["반쪽"], new Error("reset")) });
      const complete = deps.chatLogs.complete;
      let tries = 0;
      deps.chatLogs.complete = async (id, done) => { tries++; if (tries === 1) throw new Error("network"); return complete(id, done); };
      await collect(chatStream(deps, input("q")));
      expect(tries).toBe(2);
      expect(st.logs.map((l) => l.answer)).toEqual(["반쪽"]);
    });

    it("done·error 의 quota 는 consume 이 돌려준 used 기준 (준비 때 used 0, consume 결과 used 2)", async () => {
      const good = makeFakeDeps({ ...member, aiLimit: 3 }, { chat: () => "", stream: () => pieces(["답"]) });
      good.deps.aiUsage.consume = async () => ({ at: good.deps.now().toISOString(), used: 2 });
      expect((await collect(chatStream(good.deps, input("q")))).at(-1)).toMatchObject({ type: "done", quota: { used: 2, remaining: 1 } });
      const bad = makeFakeDeps({ ...member, aiLimit: 3 }, { chat: () => "", stream: () => pieces([], new Error("timeout")) });
      bad.deps.aiUsage.consume = async () => ({ at: bad.deps.now().toISOString(), used: 2 });
      expect(await collect(chatStream(bad.deps, input("q")))).toEqual([{ type: "error", message: "AI 호출 실패: timeout", quota: expect.objectContaining({ used: 2, remaining: 1 }) }]);
    });
  });

  it("AI 가 꺼져 있으면 error 만", async () => {
    const { deps, st } = makeFakeDeps(member);
    expect(await collect(chatStream(deps, input("q")))).toEqual([{ type: "error", message: expect.stringContaining("AI 기능이 꺼져") }]);
    expect(st.logs).toHaveLength(0);
  });

  it("빈 답은 chat 과 같이 대체 문구로 기록한다", async () => {
    const { deps, st } = makeFakeDeps(member, { chat: () => "", stream: () => pieces([]) });
    expect(await collect(chatStream(deps, input("q")))).toEqual([expect.objectContaining({ type: "done", answer: "답을 만들지 못했습니다." })]);
    expect(st.logs).toHaveLength(1);
  });
});

describe("레슨 문답 (dialogue)", () => {
  const L1 = "11111111-1111-4111-8111-111111111111";
  const HIDDEN = "22222222-2222-4222-8222-222222222222";
  const RESTRICTED = "33333333-3333-4333-8333-333333333333";
  const ask = (text: string) => [{ role: "user" as const, content: text }];
  const lessonRef = { id: L1, subjectId: "S", unitId: "u7", title: "지어낸 레슨", bodyMd: "지어낸 레슨 본문 XYZ" };
  const setup = (opts: { grounded?: boolean } = {}) => {
    const prompts: { system: string; ctx: string }[] = [];
    const f = makeFakeDeps(member, { chat: (system, ctx) => { prompts.push({ system, ctx }); return "질문 하나"; } });
    f.st.lessons.set(L1, lessonRef);
    if (opts.grounded) void f.deps.sources.insert({ subjectId: "S", unitId: "u7", kind: "script", title: "t", content: "", pageRange: null, url: null });
    return { ...f, prompts };
  };

  it("레슨 본문과 그 단원의 자료를 맥락으로, 출처를 돌려주고 기록·사용량은 일반 채팅과 같다", async () => {
    const { deps, st, prompts } = setup({ grounded: true });
    const unitIdsSeen: (string[] | null)[] = [];
    st.hitsFor = (u) => { unitIdsSeen.push(u); return [rawHit("c1")]; };
    const r = await chat(deps, { subjectId: "S", questionId: null, lessonId: L1, messages: ask("문답 시작") });
    expect(r.ok && r.data.sources).toHaveLength(1);
    expect(unitIdsSeen[0]).toEqual(["u7"]); // 단원 먼저 (적으면 과목 전체로 넓히는 것은 기존 검색 규칙)
    expect(prompts[0].system).toContain("한 번에 질문 하나만");
    expect(prompts[0].ctx).toContain("[레슨]\n제목: 지어낸 레슨\n지어낸 레슨 본문 XYZ");
    expect(prompts[0].ctx).toContain("[자료]");
    expect(st.callOrder).toEqual(["consume", "model"]);
    expect(st.logs).toMatchObject([{ subjectId: "S", questionId: null, question: "문답 시작", answer: "질문 하나" }]);
  });

  it("open 과목은 검색하지 않고 레슨만 맥락으로 (스트림도 같다)", async () => {
    const { deps, st, prompts } = setup();
    const events: ChatStreamEvent[] = [];
    for await (const e of chatStream(deps, { subjectId: "S", questionId: null, lessonId: L1, messages: ask("답: 셋") })) events.push(e);
    expect(events.at(-1)).toMatchObject({ type: "done", mode: "open" });
    expect(st.keywordCalls + st.hybridCalls).toBe(0);
    expect(prompts[0].ctx).toBe("[레슨]\n제목: 지어낸 레슨\n지어낸 레슨 본문 XYZ");
  });

  it("레슨을 읽을 수 없으면(권한 없는 과목·학습자의 초안 → 포트가 null) 거부: 모델·기록·차감 없음", async () => {
    const { deps, st } = setup({ grounded: true });
    for (const lessonId of [HIDDEN, RESTRICTED]) {
      expect(await chat(deps, { subjectId: "S", questionId: null, lessonId, messages: ask("q") })).toEqual({ ok: false, error: LESSON_DIALOGUE_DENIED });
      const events: ChatStreamEvent[] = [];
      for await (const e of chatStream(deps, { subjectId: "S", questionId: null, lessonId, messages: ask("q") })) events.push(e);
      expect(events).toEqual([{ type: "error", message: LESSON_DIALOGUE_DENIED }]);
    }
    expect(await chatContext(deps, "S", null, HIDDEN)).toEqual({ ok: false, error: LESSON_DIALOGUE_DENIED });
    expect(st.callOrder).toEqual([]);
    expect(st.logs).toHaveLength(0);
    expect(st.usage).toHaveLength(0);
  });

  it("다른 과목의 레슨으로 요청하거나 문항과 함께 보내면 거부. 포트 오류도 실패로", async () => {
    const { deps, st } = setup();
    expect(await chat(deps, { subjectId: "OTHER", questionId: null, lessonId: L1, messages: ask("q") })).toEqual({ ok: false, error: LESSON_DIALOGUE_DENIED });
    expect((await chat(deps, { subjectId: "S", questionId: "q", lessonId: L1, messages: ask("q") })).ok).toBe(false);
    expect((await chatContext(deps, "S", "q", L1)).ok).toBe(false);
    deps.curriculum.lessonForDialogue = async () => { throw new Error("레슨 확인 실패"); };
    expect(await chat(deps, { subjectId: "S", questionId: null, lessonId: L1, messages: ask("q") })).toEqual({ ok: false, error: "레슨 확인 실패" });
    expect(st.usage).toHaveLength(0);
  });

  it("uuid 모양이 아닌 레슨 id 는 조회 없이 같은 거부 문구 (DB 오류 문구가 새지 않게)", async () => {
    const { deps, st } = setup();
    let looked = 0;
    deps.curriculum.lessonForDialogue = async () => { looked++; return null; };
    expect(await chat(deps, { subjectId: "S", questionId: null, lessonId: "not-a-uuid", messages: ask("q") })).toEqual({ ok: false, error: LESSON_DIALOGUE_DENIED });
    expect(await chatContext(deps, "S", null, "x'; drop")).toEqual({ ok: false, error: LESSON_DIALOGUE_DENIED });
    expect(looked).toBe(0);
    expect(st.usage).toHaveLength(0);
  });

  it("chatContext: 읽히는 레슨이면 한도·모드를, 지난 대화는 비운다", async () => {
    const { deps } = setup();
    const r = await chatContext(deps, "S", null, L1);
    expect(r.ok && r.data).toMatchObject({ mode: "open", aiEnabled: true, history: [] });
  });
});

describe("parseChatRequest", () => {
  const L1 = "11111111-1111-4111-8111-111111111111";
  it("정상 본문은 필요한 키만 남긴다", () => {
    expect(parseChatRequest({ subjectId: "S", questionId: "q", revealAnswer: false, choiceOrder: [2, 1], messages: [{ role: "user", content: "왜?", x: 1 }], lang: "en" })).toEqual({
      ok: true,
      data: { subjectId: "S", questionId: "q", revealAnswer: false, choiceOrder: [2, 1], messages: [{ role: "user", content: "왜?" }] },
    });
    expect(parseChatRequest({ subjectId: "S", messages: [] })).toEqual({ ok: true, data: { subjectId: "S", questionId: null, messages: [] } });
    expect(parseChatRequest({ subjectId: "S", lessonId: L1, messages: [] })).toEqual({ ok: true, data: { subjectId: "S", questionId: null, lessonId: L1, messages: [] } });
  });
  it("잘못된 본문은 오류", () => {
    for (const b of [null, "x", [], { messages: [] }, { subjectId: "S" }, { subjectId: "S", messages: [{ role: "system", content: "x" }] }, { subjectId: "S", messages: [], choiceOrder: ["1"] }, { subjectId: "S", messages: [], revealAnswer: "no" }, { subjectId: "S", questionId: 3, messages: [] }, { subjectId: "S", lessonId: 3, messages: [] }, { subjectId: "S", lessonId: "L", messages: [] }]) {
      expect(parseChatRequest(b).ok).toBe(false);
    }
  });
});
