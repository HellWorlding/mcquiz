import { describe, expect, it, vi } from "vitest";
import { err, ok, type Result } from "@/shared/result";
import { MAX_SEND_TRIES, OTHER_USER_ATTEMPT, isFinalRecordError, type UnsentAttempt } from "../domain/unsent-attempts";
import { BAD_INPUT_MESSAGE } from "./action-errors";
import { createAttemptSender, type AttemptSenderDeps } from "./attempt-sender";

const rec = (key: string, over: Partial<UnsentAttempt> = {}): UnsentAttempt => ({ key, userId: "u1", questionId: "q1", selectedOrds: [3], confused: false, elapsedSec: 12, ...over });
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup(over: Partial<AttemptSenderDeps> = {}, initial: UnsentAttempt[] = []) {
  let n = 0;
  const state = { online: true, notices: [] as boolean[], unsent: initial };
  const deps: AttemptSenderDeps = {
    record: vi.fn(async (): Promise<Result<string | null>> => ok("a1")),
    setConfused: vi.fn(async (): Promise<Result<void>> => ok(undefined)),
    isGuest: false,
    userId: "u1",
    isOnline: () => state.online,
    isHidden: () => false,
    newKey: () => `new${++n}`,
    onChange: (x) => {
      state.unsent = x.unsent;
      state.notices.push(x.notice);
    },
    onRecorded: vi.fn(),
    onDropped: vi.fn(),
    onLinked: vi.fn(),
    onOtherError: vi.fn(),
    ...over,
  };
  return { deps, state, sender: createAttemptSender(deps, initial) };
}

describe("답 기록 보내기 (2026-12-29 사건)", () => {
  it("응답 전 헷갈림: 기록 응답을 기다린 뒤 그 기록에 헷갈림을 붙인다 (채점 기록은 하나)", async () => {
    let resolve!: (r: Result<string | null>) => void;
    const record = vi.fn(() => new Promise<Result<string | null>>((r) => (resolve = r)));
    const { deps, sender } = setup({ record });
    const sent = sender.send(rec("k1"));
    const toggled = sender.syncConfused("q1", { selectedOrds: [3], attemptId: null, recordKey: "k1" }, true, 12);
    resolve(ok("a1"));
    await sent;
    await toggled;
    expect(record).toHaveBeenCalledTimes(1);
    expect(deps.setConfused).toHaveBeenCalledWith("a1", true);
    expect(deps.onRecorded).toHaveBeenCalledWith(rec("k1"), "a1");
  });

  it("실패한 뒤 헷갈림: 줄의 기록 헷갈림을 바꿔 다시 보낸다 (선지 없는 새 기록 없음)", async () => {
    const record = vi.fn<AttemptSenderDeps["record"]>().mockRejectedValueOnce(new Error("Failed to find Server Action")).mockResolvedValue(ok("a1"));
    const { state, sender } = setup({ record });
    await sender.send(rec("k1"));
    expect(state.unsent).toEqual([rec("k1")]);
    expect(sender.notice).toBe(true);
    await sender.syncConfused("q1", { selectedOrds: [3], attemptId: null, recordKey: "k1" }, true, 12);
    await tick();
    expect(record).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenLastCalledWith({ questionId: "q1", selectedOrds: [3], confused: true, elapsedSec: 12, expectedUserId: "u1" });
    expect(state.unsent).toEqual([]);
    expect(sender.notice).toBe(false);
  });

  it("입력·대상 오류는 버리고 안내 없음 (첫 보내기도, 다시 보내기도)", async () => {
    const first = setup({ record: vi.fn(async () => err("invalid_choice")) });
    await first.sender.send(rec("k1"));
    expect(first.sender.unsent).toEqual([]);
    expect(first.state.notices).toEqual([]);

    const again = setup({ record: vi.fn(async () => err("question_not_found")) }, [rec("k1")]);
    again.sender.flush();
    await tick();
    expect(again.state.unsent).toEqual([]);
    expect(again.sender.notice).toBe(false);
  });

  it(`예외는 이 화면에서 ${MAX_SEND_TRIES}번까지, 넘으면 그만 보내되 줄(스냅샷)과 안내는 남긴다`, async () => {
    const record = vi.fn(async (): Promise<Result<string | null>> => {
      throw new Error("Failed to fetch");
    });
    const { state, sender } = setup({ record });
    await sender.send(rec("k1"));
    for (let i = 0; i < MAX_SEND_TRIES + 3; i++) {
      sender.flush();
      await tick();
    }
    expect(record).toHaveBeenCalledTimes(MAX_SEND_TRIES);
    expect(state.unsent).toEqual([rec("k1")]);
    expect(sender.notice).toBe(true);
  });

  it("새로고침 뒤: 스냅샷 줄을 다시 보내고(횟수는 새로) 들어가면 줄을 비운다", async () => {
    const { deps, state, sender } = setup({}, [rec("k1"), rec("k2", { questionId: "q2" })]);
    sender.flush();
    sender.flush(); // 보내는 중인 기록은 다시 보내지 않는다
    await tick();
    expect(deps.record).toHaveBeenCalledTimes(2);
    expect(state.unsent).toEqual([]);
    expect(deps.onRecorded).toHaveBeenCalledWith(rec("k2", { questionId: "q2" }), "a1");
  });

  it("오프라인이면 보내지 않고 횟수도 세지 않는다. 온라인이 되면 보낸다", async () => {
    const { deps, state, sender } = setup();
    state.online = false;
    await sender.send(rec("k1"));
    for (let i = 0; i < MAX_SEND_TRIES + 1; i++) sender.flush();
    expect(deps.record).not.toHaveBeenCalled();
    expect(sender.notice).toBe(true);
    state.online = true;
    sender.flush();
    await tick();
    expect(deps.record).toHaveBeenCalledTimes(1);
    expect(state.unsent).toEqual([]);
  });

  it("이어 풀기로 되살린 답(기록 키 없음)의 헷갈림은 예전처럼 선지 없는 기록", async () => {
    const { deps, sender } = setup();
    await sender.syncConfused("q1", { selectedOrds: [3], attemptId: null }, true, 40);
    expect(deps.onLinked).toHaveBeenCalledWith("q1", "new1");
    expect(deps.record).toHaveBeenCalledWith({ questionId: "q1", selectedOrds: [], confused: true, elapsedSec: null, expectedUserId: "u1" });
  });

  it("다른 sync 오류와 안내를 섞지 않는다: 헷갈림 바꾸기 실패는 onOtherError, 기록 다시 보내기는 자기 안내만", async () => {
    const setConfused = vi.fn(async (): Promise<Result<void>> => {
      throw new Error("down");
    });
    const { deps, sender } = setup({ setConfused }, [rec("k1")]);
    await sender.syncConfused("q2", { selectedOrds: [1], attemptId: "a9" }, true, 0);
    expect(deps.onOtherError).toHaveBeenCalledTimes(1);
    expect(sender.notice).toBe(false);
    sender.flush();
    await tick();
    expect(sender.notice).toBe(false);
    expect(deps.onOtherError).toHaveBeenCalledTimes(1);
  });

  it("들어간 기록은 답이 다시 그려지기 전(키만 가진 답)에 헷갈림을 눌러도 그 기록에 붙인다", async () => {
    const { deps, sender } = setup();
    await sender.send(rec("k1"));
    await sender.syncConfused("q1", { selectedOrds: [3], attemptId: null, recordKey: "k1" }, true, 12);
    expect(deps.record).toHaveBeenCalledTimes(1);
    expect(deps.setConfused).toHaveBeenCalledWith("a1", true);
  });

  it("영구 오류로 버린 기록: 답의 키를 지우게 알리고, 그 뒤 헷갈림은 선지 없는 기록", async () => {
    const record = vi.fn<AttemptSenderDeps["record"]>().mockResolvedValueOnce(err("invalid_choice")).mockResolvedValue(ok("a2"));
    const { deps, sender } = setup({ record });
    await sender.send(rec("k1"));
    expect(deps.onDropped).toHaveBeenCalledWith(rec("k1"));
    await sender.syncConfused("q1", { selectedOrds: [3], attemptId: null, recordKey: "k1" }, true, 12);
    expect(record).toHaveBeenLastCalledWith({ questionId: "q1", selectedOrds: [], confused: true, elapsedSec: null, expectedUserId: "u1" });
  });

  it("다른 계정에서 만든 기록(서버가 OTHER_USER_ATTEMPT)은 줄에서 버리고 안내 없음", async () => {
    const record = vi.fn(async () => err(OTHER_USER_ATTEMPT));
    const { deps, state, sender } = setup({ record }, [rec("k1", { userId: "uA" })]);
    sender.flush();
    await tick();
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ expectedUserId: "uA" }));
    expect(state.unsent).toEqual([]);
    expect(sender.notice).toBe(false);
    expect(deps.onDropped).toHaveBeenCalledWith(rec("k1", { userId: "uA" }));
  });

  it("게스트는 보내지도 다시 보내지도 않는다", async () => {
    const { deps, sender } = setup({ isGuest: true }, [rec("k1")]);
    sender.flush();
    await sender.send(rec("k2"));
    await sender.syncConfused("q1", undefined, true, 0);
    expect(deps.record).not.toHaveBeenCalled();
  });

  it("서버 액션 입력 오류 문구는 다시 보내지 않는 오류로 판정된다 (대조)", () => {
    expect(isFinalRecordError(BAD_INPUT_MESSAGE)).toBe(true);
  });
});
