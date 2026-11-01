#!/usr/bin/env python3
"""
chat-lab 录像像素级裁决：按头部步骤标记切分录像，逐帧求列表内容区的纵向平移，判定是否只沿预期方向移动。

为什么需要它：Android 上列表插入新行时，maintainVisibleContentPosition 的滚动补偿在原生层完成，
影子树里的滚动状态要晚几帧才同步，Reanimated measure() 会量到画面上并不存在的回跳。
所以「内容是否抖动」以录像像素为准，探针 JSON 只用来判定列表与输入栏是否同步（lockGap 等）。

用法: analyze-video.py <场景结果目录>
目录内需有 video.mp4 与 <场景>-manifest.json（run-scenario.sh 的产物）。
输出 video-check.json 与 sheet.jpg（联系表：每个被裁决的步骤一行，均匀取 6 帧），并打印每步结论。
"""
import glob
import json
import os
import re
import subprocess
import sys

import numpy as np

MAX_SHIFT_RATIO = 0.6  # 单帧最大搜索位移占采样带高度的比例，保证重叠区不少于 40%
COARSE = 4        # 粗搜时纵向缩小倍数
TRUST_RATIO = 0.8  # 单帧位移超过搜索范围的这个比例即视为测不准
TOLERANCE = 1.0   # 反向累计 / 静止偏移允许值（dp）
SCALE_W = 270     # 横向缩小以提速，纵向保持原分辨率
SHEET_COLS = 6    # 联系表每行帧数
SHEET_W = 180     # 联系表单帧宽度


def decode(video, vf, w, h, channels):
    cmd = ['ffmpeg', '-v', 'info', '-i', video, '-vf', f'{vf},showinfo', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-']
    r = subprocess.run(cmd, capture_output=True, check=True)
    times = [float(t) for t in re.findall(rb'pts_time:([0-9.]+)', r.stderr)]
    frames = np.frombuffer(r.stdout, dtype=np.uint8).reshape(-1, h, w, channels) if channels > 1 \
        else np.frombuffer(r.stdout, dtype=np.uint8).reshape(-1, h, w)
    return times[:len(frames)], frames


def hex_rgb(c):
    return np.array([int(c[i:i + 2], 16) for i in (1, 3, 5)])


def shift_score(prev, cur, s):
    h = len(prev)
    d = np.abs(cur[s:] - prev[:h - s]) if s >= 0 else np.abs(cur[:h + s] - prev[-s:])
    return d.mean()


def search(prev, cur, candidates):
    """在候选位移里取残差最小者，同分取绝对值小的"""
    best, best_s = None, 0
    for s in candidates:
        score = shift_score(prev, cur, s)
        if best is None or score < best - 1e-9 or (abs(score - best) < 1e-9 and abs(s) < abs(best_s)):
            best, best_s = score, s
    return best_s, best


def best_shift(prev, cur):
    """cur 相对 prev 的纵向位移 s（cur[y] ≈ prev[y - s]），以及是否顶到搜索边界。
    录屏约 30fps，键盘动画单帧可移动 300px 以上，所以先在纵向 1/4 分辨率上粗搜，再在原分辨率附近细搜。
    接近边界说明真实位移可能超出范围（掉帧时键盘一帧走完大半），此时找到的是错配，结果不可信。"""
    k = COARSE
    h = len(prev) // k * k
    small = lambda f: f[:h].reshape(h // k, k, -1).mean(axis=1)
    m = int(len(prev) * MAX_SHIFT_RATIO) // k
    coarse, _ = search(small(prev), small(cur), range(-m, m + 1))
    s, res = search(prev, cur, range(coarse * k - k - 1, coarse * k + k + 2))
    # 错配会落在范围外缘附近任意位置（实测 -230/236），外缘 20% 一律视为不可信
    return s, res, abs(s) > TRUST_RATIO * m * k


def write_sheet(video, rows, path):
    """按帧序号抽帧拼成联系表，行与 video-check.json 里的步骤一一对应"""
    if not rows:
        return
    wanted = sorted({i for row in rows for i in row})
    expr = '+'.join(f'eq(n\\,{i})' for i in wanted)
    probe = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height',
                            '-of', 'csv=p=0', video], capture_output=True, text=True, check=True)
    w, h = map(int, probe.stdout.strip().split(','))
    sh = round(h * SHEET_W / w / 2) * 2
    _, picked = decode(video, f"select='{expr}',scale={SHEET_W}:{sh},format=rgb24", SHEET_W, sh, 3)
    by_index = dict(zip(wanted, picked))
    gap = 4
    sheet = np.full((len(rows) * (sh + gap), SHEET_COLS * (SHEET_W + gap), 3), 128, dtype=np.uint8)
    for r, row in enumerate(rows):
        for c, i in enumerate(row):
            y, x = r * (sh + gap), c * (SHEET_W + gap)
            sheet[y:y + sh, x:x + SHEET_W] = by_index[i]
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s',
                    f'{sheet.shape[1]}x{sheet.shape[0]}', '-i', '-', '-q:v', '4', path], input=sheet.tobytes(), check=True)


def main(folder):
    manifest = json.load(open(glob.glob(os.path.join(folder, '*-manifest.json'))[0]))
    video = os.path.join(folder, 'video.mp4')
    probe = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width',
                            '-of', 'csv=p=0', video], capture_output=True, text=True, check=True)
    # 录屏可能缩小了分辨率：manifest 坐标是物理像素，按录像宽度换算
    scale = int(probe.stdout.strip()) / manifest.get('screenWidth', int(probe.stdout.strip()))
    density = manifest['density'] * scale
    mx, my = round(manifest['marker']['x'] * scale), round(manifest['marker']['y'] * scale)
    y0, y1 = (round(v * scale) for v in manifest['band'])
    palette = [hex_rgb(c) for c in manifest['markerColors']]

    # 1) 每帧标记色 → 步骤序号（认不出记 None，如空白页、结果行出现后标记下移）
    mt, mf = decode(video, f'crop=2:2:{mx - 1}:{my - 1},format=rgb24', 2, 2, 3)
    marks = []
    for f in mf:
        rgb = f.reshape(-1, 3).mean(axis=0)
        dist = [np.abs(rgb - p).sum() for p in palette]
        k = int(np.argmin(dist))
        marks.append(k if dist[k] < 120 else None)
    # 颜色循环使用：每换一次色步骤序号加一（首屏挂载即序号 0）
    index, last, step_of_frame = -1, None, []
    for k in marks:
        if k is not None and k != last:
            if last is not None and k != (last + 1) % len(palette):
                print(f'警告：标记色跳变 {last}→{k}，可能漏帧')
            index, last = index + 1, k
        step_of_frame.append(index if k is not None else None)

    # 2) 列表内容采样带
    height = y1 - y0
    bt, bf = decode(video, f'crop=iw:{height}:0:{y0},scale={SCALE_W}:{height},format=gray', SCALE_W, height, 1)
    bf = bf.astype(np.int16)
    n = min(len(bf), len(step_of_frame))

    results = []
    for step in manifest['steps']:
        if not step.get('video'):
            continue
        idx = [i for i in range(n) if step_of_frame[i] == step['index']]
        if not idx:
            results.append({'step': step['name'], 'pass': False, 'detail': '录像里找不到该步骤的标记'})
            continue
        # 从上一步最后一帧开始比，才能抓到本步第一帧的变化；首屏的上一帧是空白页，不比
        frames = ([idx[0] - 1] if step['index'] > 0 and idx[0] > 0 else []) + idx
        pos, track, residual_max, out_of_range = 0.0, [(bt[frames[0]], 0.0)], 0.0, []
        for a, b in zip(frames, frames[1:]):
            if np.array_equal(bf[a], bf[b]):
                continue
            s, res, edge = best_shift(bf[a], bf[b])
            if edge:
                # 位移超出搜索范围：方向与大小都未知，不计入轨迹
                out_of_range.append(round(bt[b], 3))
                continue
            pos += s / density
            residual_max = max(residual_max, res)
            track.append((bt[b], round(pos, 2)))
        vals = [v for _, v in track]
        deltas = [vals[i] - vals[i - 1] for i in range(1, len(vals))]
        expect = step['video']
        r = {'step': step['name'], 'expect': expect, 'frames': len(idx), 'changed_frames': len(track) - 1,
             'total_dp': round(vals[-1], 1), 'residual_max': round(residual_max, 2),
             'start_s': round(bt[idx[0]], 3), 'end_s': round(bt[idx[-1]], 3), 'out_of_range': out_of_range, 'track': track,
             'frames_idx': [frames[round(i * (len(frames) - 1) / (SHEET_COLS - 1))] for i in range(SHEET_COLS)]}
        skipped = f'，{len(out_of_range)} 帧位移超出搜索范围未计入' if out_of_range else ''
        if expect == 'none':
            drift = max(abs(v) for v in vals)
            # 超出范围本身就是大位移
            r['pass'] = drift <= TOLERANCE and not out_of_range
            r['detail'] = f'应静止，最大偏移 {drift:.1f}dp{skipped}'
        else:
            sign = -1 if expect == 'up' else 1
            against = sum(abs(d) for d in deltas if d * sign < 0)
            ok = against <= TOLERANCE and (vals[-1] * sign > 0 or bool(out_of_range))
            # 测得的部分没有反向、但有帧测不了：录像无法下结论，以探针为准（pass 记 None）
            r['pass'] = None if ok and out_of_range else ok
            r['detail'] = f'应向{"上" if expect == "up" else "下"}，反向累计 {against:.1f}dp，总位移 {vals[-1]:.1f}dp{skipped}'
        results.append(r)

    write_sheet(video, [r['frames_idx'] for r in results if r.get('frames_idx')], os.path.join(folder, 'sheet.jpg'))
    for r in results:
        r.pop('frames_idx', None)

    out = {'scenario': manifest['scenario'], 'pass': all(r['pass'] is not False for r in results), 'steps': results}
    json.dump(out, open(os.path.join(folder, 'video-check.json'), 'w'), ensure_ascii=False)
    for r in results:
        verdict = {True: 'PASS', False: 'FAIL', None: 'INCONCLUSIVE（以探针为准）'}[r['pass']]
        print(f"[video] {manifest['scenario']}/{r['step']} {verdict} {r['detail']}"
              + (f"（{r['start_s']}s–{r['end_s']}s，残差峰值 {r['residual_max']}）" if 'start_s' in r else ''))
    print(f"[video] {manifest['scenario']} {'NO FAIL' if out['pass'] else 'HAS FAIL'}")


if __name__ == '__main__':
    main(sys.argv[1])
