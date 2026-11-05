import { Directory, File, Paths } from 'expo-file-system';
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { measure, runOnJS, runOnUI, useAnimatedRef, useFrameCallback, useSharedValue, type AnimatedRef } from 'react-native-reanimated';

/**
 * 逐帧探针：每帧在 UI 线程量出被跟踪消息行和输入栏的屏幕位置，结束后判定是否只沿预期方向移动。
 *
 * - newest：最新一条消息行；anchor：场景指定的参照行（如加载更早时视口里的一条）。
 * - gap：输入栏顶部 − 最新消息底部。停在底部时它应恒定，即列表与输入栏贴着一起动。
 * 结果写到 App 文档目录 chat-probe/<场景>-<步骤>.json，用 adb run-as 取出。
 */

export type Direction = 'up' | 'down' | 'none';
/** 探针对一条坐标序列的期望：在 Direction 之外，oneway 为只朝一个方向动（或不动），不限哪个方向 */
export type SeriesExpect = Direction | 'oneway';
export type Series = 'newestTop' | 'newestBottom' | 'anchorTop' | 'anchorBottom' | 'composerTop';

export interface ProbeExpect {
  series?: Partial<Record<Series, SeriesExpect>>;
  /** 过程中 gap 恒定（列表与输入栏同步移动） */
  lockGap?: boolean;
  /** 结束时停在底部：gap 回到场景开始时的基准值 */
  settleAtBottom?: boolean;
}

export interface TrackIds {
  newest?: string;
  anchor?: string;
}

interface ProbeRefs {
  newest: AnimatedRef;
  anchor: AnimatedRef;
}

export const ProbeContext = createContext<{ ids: TrackIds; refs: ProbeRefs } | null>(null);

/** 消息行取自己的跟踪 ref（未被跟踪时为 undefined） */
export function useProbeRef(id: string): AnimatedRef | undefined {
  const ctx = useContext(ProbeContext);
  if (!ctx) return undefined;
  if (ctx.ids.newest === id) return ctx.refs.newest;
  if (ctx.ids.anchor === id) return ctx.refs.anchor;
  return undefined;
}

// 每帧一行：[时间 ms, newestTop, newestBottom, anchorTop, anchorBottom, composerTop]，量不到为 null（行在屏幕外时坐标可以为负）
type Pos = number | null;
type Sample = [number, Pos, Pos, Pos, Pos, Pos];
const SERIES_INDEX: Record<Series, number> = { newestTop: 1, newestBottom: 2, anchorTop: 3, anchorBottom: 4, composerTop: 5 };

// 判定阈值（单位 dp，measure 返回的是逻辑像素）：单帧 0.5 以内视为静止（亚像素取整），累计违规 1 以内算通过
const STILL = 0.5;
const TOLERANCE = 1;

export interface ProbeResult {
  scenario: string;
  step: string;
  platform: string;
  pass: boolean;
  frames: number;
  checks: Record<string, { pass: boolean; value: number; detail: string }>;
  samples: Sample[];
}

function round(n: number) {
  return Math.round(n * 10) / 10;
}

function analyze(samples: Sample[], expect: ProbeExpect, baselineGap: number | null) {
  const checks: ProbeResult['checks'] = {};
  for (const [name, dir] of Object.entries(expect.series ?? {}) as [Series, SeriesExpect][]) {
    const values = samples.map((s) => s[SERIES_INDEX[name]]).filter((v): v is number => v != null);
    if (values.length < 2) {
      checks[name] = { pass: false, value: values.length, detail: '量不到（行未渲染或不在屏幕上）' };
      continue;
    }
    if (dir === 'none') {
      const drift = Math.max(...values.map((v) => Math.abs(v - values[0])));
      checks[name] = { pass: drift <= TOLERANCE, value: round(drift), detail: `应静止，最大偏移 ${round(drift)}dp` };
      continue;
    }
    if (dir === 'oneway') {
      let up = 0;
      let down = 0;
      for (let i = 1; i < values.length; i++) {
        const d = values[i] - values[i - 1];
        if (d < -STILL) up -= d;
        else if (d > STILL) down += d;
      }
      const against = Math.min(up, down);
      checks[name] = { pass: against <= TOLERANCE, value: round(against), detail: `应单向，上移 ${round(up)}dp，下移 ${round(down)}dp` };
      continue;
    }
    // 屏幕坐标向下为正：up 期望 delta < 0
    const sign = dir === 'up' ? -1 : 1;
    let against = 0;
    let reversals = 0;
    let lastSign = 0;
    for (let i = 1; i < values.length; i++) {
      const d = values[i] - values[i - 1];
      if (Math.abs(d) <= STILL) continue;
      const s = Math.sign(d);
      if (s !== sign) against += Math.abs(d);
      if (lastSign !== 0 && s !== lastSign) reversals += 1;
      lastSign = s;
    }
    const total = values[values.length - 1] - values[0];
    checks[name] = {
      // 不仅不能反向，还必须真的沿预期方向动了
      pass: against <= TOLERANCE && total * sign > TOLERANCE,
      value: round(against),
      detail: `应向${dir === 'up' ? '上' : '下'}，反向累计 ${round(against)}dp，换向 ${reversals} 次，总位移 ${round(total)}dp`,
    };
  }
  const gaps = samples.flatMap((s) => (s[2] != null && s[5] != null ? [s[5] - s[2]] : []));
  if (expect.lockGap) {
    const drift = gaps.length ? Math.max(...gaps.map((g) => Math.abs(g - gaps[0]))) : Infinity;
    checks.lockGap = { pass: drift <= TOLERANCE, value: round(drift), detail: `列表与输入栏相对偏移最大 ${round(drift)}dp` };
  }
  if (expect.settleAtBottom) {
    const last = gaps[gaps.length - 1];
    const diff = baselineGap == null || last == null ? Infinity : Math.abs(last - baselineGap);
    checks.settleAtBottom = { pass: diff <= TOLERANCE, value: round(diff), detail: `结束时与底部基准差 ${round(diff)}dp` };
  }
  return checks;
}

/** 写到 App 文档目录 chat-probe/ 下，供 adb run-as 取出 */
export function writeProbeFile(name: string, data: unknown) {
  const dir = new Directory(Paths.document, 'chat-probe');
  dir.create({ idempotent: true });
  new File(dir, name).write(JSON.stringify(data));
}

export function useProbe(scenario: string, initialIds: TrackIds) {
  const newest = useAnimatedRef();
  const anchor = useAnimatedRef();
  const refs = useMemo(() => ({ newest, anchor }), [newest, anchor]);
  const composerRef = useAnimatedRef();
  const [ids, setIds] = useState<TrackIds>(initialIds);
  const recording = useSharedValue(false);
  const samples = useSharedValue<Sample[]>([]);
  // 用 ref 而非 state：场景脚本在一个异步流程里先后调用 captureBaseline 与 stop
  const baselineGap = useRef<number | null>(null);

  useFrameCallback((frame) => {
    'worklet';
    if (!recording.value) return;
    const n = measure(newest);
    const a = measure(anchor);
    const c = measure(composerRef);
    const row: Sample = [
      frame.timestamp,
      n ? n.pageY : null,
      n ? n.pageY + n.height : null,
      a ? a.pageY : null,
      a ? a.pageY + a.height : null,
      c ? c.pageY : null,
    ];
    samples.modify((list) => {
      'worklet';
      list.push(row);
      return list;
    });
  });

  const start = useCallback(() => {
    samples.set([]);
    recording.set(true);
  }, [samples, recording]);

  const stop = useCallback((step: string, expect: ProbeExpect): Promise<ProbeResult> => new Promise((resolve) => {
    recording.set(false);
    const finish = (raw: Sample[]) => {
      const list = raw.map((s) => s.map((v) => (v == null ? null : round(v))) as Sample);
      const t0 = list[0]?.[0] ?? 0;
      list.forEach((s) => { s[0] = round(s[0] - t0); });
      const checks = analyze(list, expect, baselineGap.current);
      const result: ProbeResult = {
        scenario, step, platform: Platform.OS,
        pass: Object.values(checks).every((c) => c.pass),
        frames: list.length, checks, samples: list,
      };
      writeProbeFile(`${scenario}-${step}.json`, result);
      console.log(`[chat-probe] ${scenario}/${step} ${result.pass ? 'PASS' : 'FAIL'}`, JSON.stringify(checks));
      resolve(result);
    };
    // 从 UI 线程取回样本
    runOnUI(() => {
      'worklet';
      runOnJS(finish)(samples.value);
    })();
  }), [recording, samples, scenario]);

  /** 记录停在底部时的 gap，作为 settleAtBottom 的基准 */
  const captureBaseline = useCallback(() => new Promise<number | null>((resolve) => {
    const done = (gap: number | null) => {
      baselineGap.current = gap;
      resolve(gap);
    };
    runOnUI(() => {
      'worklet';
      const n = measure(newest);
      const c = measure(composerRef);
      runOnJS(done)(n && c ? c.pageY - (n.pageY + n.height) : null);
    })();
  }), [newest, composerRef]);

  const context = useMemo(() => ({ ids, refs }), [ids, refs]);

  return { context, composerRef, setIds, start, stop, captureBaseline };
}

